import { test, expect, vi, afterEach } from 'vitest';
import { mergeLibraryPlan, validateLibraryPlan, startLibrary, editLibrary, acceptLibraryAssignments } from '../../dist/build-library.js';
import { acceptWebResult } from '../../dist/organize.js';
import { libraryAnalysis } from '../../dist/ai.js';
import { DEFAULT_SETTINGS } from '../../dist/storage.js';
import { mock } from './memory.mjs';
afterEach(()=>vi.unstubAllGlobals());
const plan=()=>({taskId:'task',version:1,folders:[
  {id:'f1',parentId:null,title:'Source'}, {id:'f2',parentId:null,title:'Target'},
  {id:'f3',parentId:'f1',title:'Source child'}, {id:'f4',parentId:'f2',title:'Target child'},
  {id:'f5',parentId:null,title:'Review'}
],fallbackId:'f5'});
test('explicit root merge keeps child identities and rebinds only their parent without mutating input',()=>{
  const raw=plan(),before=structuredClone(raw),next=mergeLibraryPlan(raw,'f1','f2');
  expect(raw).toEqual(before);expect(next.version).toBe(1);
  expect(next.folders.map(f=>f.id)).toEqual(['f2','f3','f4','f5']);
  expect(next.folders.find(f=>f.id==='f3')).toEqual({...before.folders[2],parentId:'f2'});
  expect(next.folders.filter(f=>f.id!=='f3')).toEqual(before.folders.filter(f=>!['f1','f3'].includes(f.id)));
  expect(validateLibraryPlan(next,'task',1)).toEqual(next);
});
test('merging same-name leaves under different parents is explicit and does not merge their parent folders',()=>{
  const raw=plan();raw.folders[2].title='Shared';raw.folders[3].title='Shared';
  const next=mergeLibraryPlan(raw,'f3','f4');
  expect(next.folders.map(f=>f.id)).toEqual(['f1','f2','f4','f5']);
  expect(next.folders.find(f=>f.id==='f4').parentId).toBe('f2');
  expect(raw.folders).toHaveLength(5);
});
test('merging a leaf into its parent preserves its siblings',()=>{
  const next=mergeLibraryPlan(plan(),'f3','f1');
  expect(next.folders.map(f=>f.id)).toEqual(['f1','f2','f4','f5']);
});
test('Review may receive a merge but retains its root identity',()=>{
  const next=mergeLibraryPlan(plan(),'f1','f5');
  expect(next.fallbackId).toBe('f5');expect(next.folders.find(f=>f.id==='f5').parentId).toBe(null);
  expect(next.folders.find(f=>f.id==='f3').parentId).toBe('f5');
});
test.each([['f5','f2'],['f1','f1'],['f1','f3'],['f1','f4'],['f99','f2'],['f1','f99']])('invalid merge %s -> %s fails without changing the plan',(from,to)=>{
  const raw=plan(),before=structuredClone(raw);
  expect(()=>mergeLibraryPlan(raw,from,to)).toThrow();expect(raw).toEqual(before);
});
test('migration refuses canonical duplicate child names instead of auto-merging either child',()=>{
  const raw=plan();raw.folders[2].title='Café';raw.folders[3].title='Cafe\u0301';const before=structuredClone(raw);
  expect(()=>mergeLibraryPlan(raw,'f1','f2')).toThrow(/同名/);expect(raw).toEqual(before);
});
test.each(['cycle','too deep'])('merge refuses an already invalid source plan: %s',kind=>{
  const raw=plan();if(kind==='cycle')raw.folders[0].parentId='f3';else raw.folders[2].parentId='f4';
  expect(()=>mergeLibraryPlan(raw,'f3','f2')).toThrow();
});
async function setup(source){
  const h=mock();let task=await startLibrary(h.store,h.api,{...DEFAULT_SETTINGS,allowLibrary:true,model:'synthetic'},{kind:'all'},'bar','Smart');
  task.phase='draft';task.source=source;if(source==='web')task.web={version:1,completed:[],assignments:[]};await h.store.saveTask(task);
  task=await editLibrary(h.store,task.id,{...plan(),taskId:task.id},true);return {h,task};
}
const rows=['b1','b2'].map(bookmarkId=>({bookmarkId,folderId:'f3',confidence:1}));
for(const source of ['api','web'])test(`${source} merge save increments version and clears every previous assignment and batch result`,async()=>{
  const {h,task}=await setup(source),tree=await h.api.getTree();
  const old={taskId:task.id,version:task.library.version,assignments:rows};
  let preview=source==='web'?await acceptWebResult(h.store,h.api,task.id,JSON.stringify({...old,batch:1})):await acceptLibraryAssignments(h.store,h.api,task.id,old);
  expect(preview.phase).toBe('preview');expect(preview.moves).toHaveLength(2);
  const merged=mergeLibraryPlan(preview.library.plan,'f1','f2');
  let next=await editLibrary(h.store,task.id,merged,true);
  expect(next.library.version).toBe(preview.library.version+1);expect(next.library.plan.version).toBe(next.library.version);
  expect(next.moves).toEqual([]);expect(next.library.assignments).toEqual([]);
  expect(next.batches.every(b=>b.state==='pending'&&b.attempts===0&&b.retryAt===0&&b.error===null)).toBe(true);
  if(source==='web'){
    expect(next.web).toEqual({version:next.library.version,completed:[],assignments:[]});
    await expect(acceptWebResult(h.store,h.api,task.id,JSON.stringify({...old,batch:1}))).rejects.toThrow(/版本/);
  }else await expect(acceptLibraryAssignments(h.store,h.api,task.id,old)).rejects.toThrow(/版本/);
  expect(await h.store.getTask(task.id)).toEqual(next);
  const fresh={taskId:task.id,version:next.library.version,assignments:rows};
  next=await acceptLibraryAssignments(h.store,h.api,task.id,fresh);
  expect(next.phase).toBe('preview');expect(next.moves.every(m=>m.targetFolderId==='f3')).toBe(true);
  expect(await h.api.getTree()).toEqual(tree);expect(h.creates).toBe(0);
});
test('API response from before a saved merge cannot restore stale mappings',async()=>{
  const {h,task}=await setup('api');let release;let requested;
  const started=new Promise(resolve=>{requested=resolve;});
  vi.stubGlobal('fetch',vi.fn(async()=>{requested();return new Promise(resolve=>{release=()=>resolve(new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({recommendations:rows})}}]})));});}));
  const pending=libraryAnalysis(h.store,h.api,task,'synthetic-test-key',new AbortController().signal);
  await started;
  const next=await editLibrary(h.store,task.id,mergeLibraryPlan(task.library.plan,'f1','f2'),true);
  release();await pending;
  expect(await h.store.getTask(task.id)).toEqual(next);expect(next.moves).toEqual([]);expect(h.creates).toBe(0);
});
