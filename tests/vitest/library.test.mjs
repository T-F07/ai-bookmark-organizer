import { test, expect } from 'vitest';
import { CoreStore, DEFAULT_SETTINGS } from '../../dist/storage.js';
import { startLibrary, editLibrary, acceptLibraryAssignments, libraryMutation, beginLibraryUndo, validateLibraryPlan, validateLibraryAssignments } from '../../dist/build-library.js';

class Area {
  data={};fail=false;
  async get(k){return structuredClone(k===null?this.data:{[k]:this.data[k]});}
  async set(v){if(this.fail){this.fail=false;throw Error('Crash at checkpoint');}Object.assign(this.data,structuredClone(v));}
  async getBytesInUse(){return JSON.stringify(this.data).length;}
}
function mock() {
  const area=new Area(),store=new CoreStore(area);
  let tree=[{id:'0',title:'',children:[{id:'bar',title:'Bar',folderType:'bookmarks-bar',children:[{id:'b-real-1',title:'AI',url:'https://a.example/?v=1',dateAdded:1},{id:'existing',title:'Keep',children:[]},{id:'b-real-2',title:'Games',url:'https://b.example/',dateAdded:2}]}]}];
  let count=0;const removed=[];let crash=false;
  const normalize=()=>{const walk=(nodes,p)=>nodes.forEach((n,i)=>{if(p){n.parentId=p;n.index=i;}if(n.children)walk(n.children,n.id);});walk(tree);};normalize();
  const nodes=()=>{const out=[];const walk=ns=>ns.forEach(n=>{out.push(n);if(n.children)walk(n.children);});walk(tree);return out;};
  const api={getTree:async()=>structuredClone(tree),create:async d=>{const n={id:'new-'+(++count),title:d.title,parentId:d.parentId,children:[],dateAdded:Date.now()};nodes().find(n=>n.id===d.parentId).children.push(n);normalize();if(crash){crash=false;area.fail=true;}return structuredClone(n);},move:async(id,d)=>{const n=nodes().find(n=>n.id===id);const from=nodes().find(x=>x.id===n.parentId),to=nodes().find(x=>x.id===d.parentId);from.children.splice(from.children.indexOf(n),1);to.children.splice(d.index??to.children.length,0,n);normalize();return structuredClone(n);},remove:async id=>{const n=nodes().find(n=>n.id===id);expect(n.children).toHaveLength(0);const parent=nodes().find(x=>x.id===n.parentId);parent.children.splice(parent.children.indexOf(n),1);removed.push(id);normalize();}};
  return {api,store,area,removed,nodes,normalize,crashCreate:()=>{crash=true;},get creates(){return count;}};
}
async function ready(h){
  let t=await startLibrary(h.store,h.api,{...DEFAULT_SETTINGS,allowLibrary:true},{kind:'scattered'},'bar','Smart');
  const plan={taskId:t.id,version:1,folders:[{id:'f1',parentId:null,title:'Root'},{id:'f2',parentId:'f1',title:'Child'},{id:'f3',parentId:null,title:'Review'}],fallbackId:'f3'};
  t.phase='draft';t.library.plan=plan;await h.store.saveTask(t);t=await editLibrary(h.store,t.id,plan,true);
  t=await acceptLibraryAssignments(h.store,h.api,t.id,{taskId:t.id,version:t.library.version,assignments:[{bookmarkId:'b2',folderId:'f2',confidence:1},{bookmarkId:'b1',folderId:'f2',confidence:1}]});
  t.phase='apply';t.status='active';t.backupComplete=true;t.downloadId=9;await h.store.saveTask(t);return t;
}
async function finish(h,t){for(let i=0;i<100&&!['done','undone'].includes(t.phase);i++)t=await libraryMutation(h.store,h.api,await h.store.getTask(t.id));return t;}
test('untrusted plans reject omissions, duplicates, unknown folders and depth; shuffled IDs remain correctly bound without writes',()=>{
  const h=mock(),p=validateLibraryPlan({taskId:'t',version:1,folders:[{id:'f1',parentId:null,title:'A'}],fallbackId:'f1'},'t',1);
  const wrap=assignments=>({taskId:'t',version:1,assignments});const a={bookmarkId:'b1',folderId:'f1',confidence:1};
  expect(validateLibraryAssignments(wrap([{...a,bookmarkId:'b2'},a]),p,['b1','b2'])[0].bookmarkId).toBe('b2');
  for(const rows of [[a],[a,a],[a,{...a,bookmarkId:'b2',folderId:'f9'}]])expect(()=>validateLibraryAssignments(wrap(rows),p,['b1','b2'])).toThrow();
  expect(()=>validateLibraryPlan({...p,folders:[...p.folders,{id:'f2',parentId:'f1',title:'B'},{id:'f3',parentId:'f2',title:'C'}]},'t',1)).toThrow();
  expect(h.creates).toBe(0);
});
test('restart after create before mapping persistence claims one matching folder without another create',async()=>{
  const h=mock();let t=await ready(h);h.crashCreate();await expect(libraryMutation(h.store,h.api,t)).rejects.toThrow();
  // Re-read all state through a new store, as a new Worker would.
  h.store=new CoreStore(h.area);t=await libraryMutation(h.store,h.api,await h.store.getTask(t.id));expect(h.creates).toBe(1);expect(t.library.createdMap._container).toBe('new-1');
});
test('ambiguous same-name recovery stops and never creates duplicates',async()=>{
  const h=mock();let t=await ready(h);h.crashCreate();await expect(libraryMutation(h.store,h.api,t)).rejects.toThrow();
  await h.api.create({parentId:'bar',title:'Smart'});await expect(libraryMutation(h.store,h.api,await h.store.getTask(t.id))).rejects.toThrow(/唯一/);expect(h.creates).toBe(2);
});
test('two-phase rollback restores the exact tree then deletes children before parents',async()=>{
  const h=mock(),before=await h.api.getTree();let t=await finish(h,await ready(h));const ids=t.library.createdFolders.map(f=>f.id);
  t=await beginLibraryUndo(h.store,h.api,t);t=await finish(h,t);expect(t.phase).toBe('undone');expect(await h.api.getTree()).toEqual(before);expect(h.removed).toEqual([ids[2],ids[3],ids[1],ids[0]]);
});
test('rollback keeps subsequent user bookmarks and reports retained non-empty folders',async()=>{
  const h=mock();let t=await finish(h,await ready(h));const id=t.library.createdMap.f2;
  h.nodes().find(n=>n.id===id).children.push({id:'user',title:'User',url:'https://user.example/',dateAdded:3});h.normalize();
  t=await finish(h,await beginLibraryUndo(h.store,h.api,t));expect(t.phase).toBe('undone');expect(h.nodes().some(n=>n.id==='user')).toBe(true);expect(h.removed).not.toContain(id);expect(t.library.rollbackReport.length).toBeGreaterThan(0);
});
