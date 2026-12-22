import { test, expect } from 'vitest';
import { mock } from './memory.mjs';
import { CoreStore, DEFAULT_SETTINGS } from '../../dist/storage.js';
import { scanTree } from '../../dist/bookmarks.js';
import { startLibrary, editLibrary, acceptLibraryAssignments, libraryMutation, beginLibraryUndo } from '../../dist/build-library.js';
async function finish(h,t){for(let i=0;i<150&&!['done','undone'].includes(t.phase);i++)t=await libraryMutation(h.store,h.api,await h.store.getTask(t.id));expect(['done','undone']).toContain(t.phase);return t;}
async function completed(){
  const h=mock(),original=await h.api.getTree();let t=await startLibrary(h.store,h.api,{...DEFAULT_SETTINGS,allowLibrary:true},{kind:'all'},'bar','Smart');
  const p={taskId:t.id,version:1,folders:[{id:'f1',parentId:null,title:'Topic'},{id:'f2',parentId:'f1',title:'Child'},{id:'f3',parentId:null,title:'Review'}],fallbackId:'f3'};
  t.phase='draft';await h.store.saveTask(t);t=await editLibrary(h.store,t.id,p,true);
  t=await acceptLibraryAssignments(h.store,h.api,t.id,{taskId:t.id,version:t.library.version,assignments:[{bookmarkId:'b2',folderId:'f2',confidence:1},{bookmarkId:'b1',folderId:'f2',confidence:1}]});
  t.phase='apply';t.status='active';t.backupComplete=true;t.downloadId=9;await h.store.saveTask(t);t=await finish(h,t);
  return {h,t,original,snapshots:await h.store.listSnapshots()};
}
async function until(h,t,check){for(let i=0;i<120&&!check(t);i++)t=await libraryMutation(h.store,h.api,await h.store.getTask(t.id));expect(check(t)).toBe(true);return t;}
for(const change of ['rename','move','child bookmark','child folder'])test(`undo preserves user ${change} and every necessary nonempty ancestor`,async()=>{
  const {h,t,original,snapshots}=await completed();const a=t.library,id=a.createdMap.f2,node=h.nodes().find(n=>n.id===id);
  if(change==='rename')node.title='User renamed';
  if(change==='move'){
    h.nodes().find(n=>n.id===node.parentId).children.splice(h.nodes().find(n=>n.id===node.parentId).children.indexOf(node),1);
    h.nodes().find(n=>n.id==='existing').children.push(node);
  }
  if(change==='child bookmark')node.children.push({id:'user',title:'Keep user',url:'https://user.test/',dateAdded:3});
  if(change==='child folder')node.children.push({id:'user-folder',title:'Keep subtree',children:[{id:'user',title:'Keep user',url:'https://user.test/',dateAdded:3}]});
  h.normalize();const keep=structuredClone(h.nodes().find(n=>n.id===id));
  const undone=await finish(h,await beginLibraryUndo(h.store,h.api,await h.store.getTask(t.id)));
  expect(undone.phase).toBe('undone');expect(h.removed).not.toContain(id);
  const kept=h.nodes().find(n=>n.id===id);expect(kept.title).toBe(keep.title);expect(kept.parentId).toBe(keep.parentId);
  expect(kept.children.map(n=>n.id)).toEqual(keep.children.filter(n=>!['b-real-1','b-real-2'].includes(n.id)).map(n=>n.id));
  if(change!=='move'){expect(h.removed).not.toContain(a.createdMap.f1);expect(h.removed).not.toContain(a.createdMap._container);}
  expect(undone.library.rollbackReport.length).toBeGreaterThan(0);
  const inventory=scanTree(await h.api.getTree()),baseline=scanTree(original);
  for(const before of baseline.bookmarks)expect(inventory.bookmarks.find(n=>n.id===before.id)).toMatchObject({parentId:before.parentId,index:before.index,url:before.url,title:before.title});
  expect(await h.store.listSnapshots()).toEqual(snapshots);
});
test('every delete occurs only after exact bookmark order restoration and children precede parents across Worker reloads',async()=>{
  const {h,t,original,snapshots}=await completed(),positions=scanTree(original).bookmarks;
  const remove=h.api.remove;h.api.remove=async id=>{
    const tree=scanTree(await h.api.getTree());for(const p of positions)expect(tree.bookmarks.find(n=>n.id===p.id)).toMatchObject({parentId:p.parentId,index:p.index});
    await remove(id);
  };
  let next=await beginLibraryUndo(h.store,h.api,t);
  for(let i=0;i<150&&next.phase!=='undone';i++){h.store=new CoreStore(h.area);next=await libraryMutation(h.store,h.api,await h.store.getTask(t.id));}
  expect(next.phase).toBe('undone');expect(await h.api.getTree()).toEqual(original);
  const removed=h.removed;expect(removed.indexOf(t.library.createdMap.f2)).toBeLessThan(removed.indexOf(t.library.createdMap.f1));
  expect(removed.at(-1)).toBe(t.library.createdMap._container);expect(new Set(removed).size).toBe(removed.length);expect(await h.store.listSnapshots()).toEqual(snapshots);
});
for(const change of ['add','rename','move'])test(`pending deletion blocks concurrent user ${change} with zero further writes`,async()=>{
  const {h,t,snapshots}=await completed();let next=await beginLibraryUndo(h.store,h.api,t);
  next=await until(h,next,n=>Boolean(n.library.deleteIntent));const id=next.library.deleteIntent.id,node=h.nodes().find(n=>n.id===id);
  if(change==='add')node.children.push({id:'user',title:'User',url:'https://user.test/'});
  if(change==='rename')node.title='User renamed';
  if(change==='move'){
    const parent=h.nodes().find(n=>n.id===node.parentId);parent.children.splice(parent.children.indexOf(node),1);h.nodes().find(n=>n.id==='existing').children.push(node);
  }
  h.normalize();const tree=await h.api.getTree(),before=await h.store.getTask(t.id),removed=[...h.removed];
  h.store=new CoreStore(h.area);
  await expect(libraryMutation(h.store,h.api,await h.store.getTask(t.id))).rejects.toThrow();
  expect(await h.api.getTree()).toEqual(tree);expect(h.removed).toEqual(removed);expect(await h.store.getTask(t.id)).toEqual(before);expect(await h.store.listSnapshots()).toEqual(snapshots);
});
for(const boundary of ['move','delete'])test(`undo survives crash after native ${boundary} before checkpoint persistence without replaying it`,async()=>{
  const {h,t,original,snapshots}=await completed();let next=await beginLibraryUndo(h.store,h.api,t),id;
  if(boundary==='move')next=await until(h,next,n=>Boolean(n.intent));else next=await until(h,next,n=>Boolean(n.library.deleteIntent));
  const calls=[];let armed=true;const operation=boundary==='move'?h.api.move:h.api.remove;
  if(boundary==='move'){
    id=next.intent.record.id;h.api.move=async(...args)=>{calls.push(args[0]);const value=await operation(...args);if(armed){armed=false;h.area.fail=true;}return value;};
  }else{
    id=next.library.deleteIntent.id;h.api.remove=async(...args)=>{calls.push(args[0]);await operation(...args);if(armed){armed=false;h.area.fail=true;}};
  }
  await expect(libraryMutation(h.store,h.api,next)).rejects.toThrow(/Crash/);
  h.store=new CoreStore(h.area);next=await finish(h,await h.store.getTask(t.id));
  expect(next.phase).toBe('undone');expect(calls.filter(value=>value===id)).toHaveLength(1);expect(await h.api.getTree()).toEqual(original);expect(await h.store.listSnapshots()).toEqual(snapshots);
});
