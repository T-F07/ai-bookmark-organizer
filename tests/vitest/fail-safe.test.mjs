import { test, expect, vi, afterEach } from 'vitest';
import { mock } from './memory.mjs';
import { DEFAULT_SETTINGS } from '../../dist/storage.js';
import { classify, libraryAnalysis } from '../../dist/ai.js';
import { scanTree } from '../../dist/bookmarks.js';
import { createLockedPolicy } from '../../dist/policy.js';
import { startLibrary, editLibrary, acceptLibraryAssignments } from '../../dist/build-library.js';
import { startTask, analysisStep, webPackages, acceptWebResult } from '../../dist/organize.js';
afterEach(()=>vi.unstubAllGlobals());
const signal=()=>new AbortController().signal;
const rows=['b1','b2'].map(bookmarkId=>({bookmarkId,folderId:'f1',confidence:1}));
const envelope=content=>new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content}}]}));
const good=()=>envelope(JSON.stringify({recommendations:rows}));
const bad=[
  ['empty body',()=>new Response('')],
  ['empty content',()=>envelope('')],
  ['non JSON',()=>envelope('not JSON')],
  ['empty rows',()=>envelope('{"recommendations":[]}')],
  ['missing row',()=>envelope(JSON.stringify({recommendations:[rows[0]]}))],
  ['missing score',()=>envelope('{"recommendations":[{"bookmarkId":"b1","folderId":"f1"}]}')]
];
async function setup(mode){
  const h=mock();h.nodes().find(n=>n.id==='bar').children.push({id:'review',title:'Review',children:[]});h.normalize();
  const settings={...DEFAULT_SETTINGS,allowLibrary:true,candidateRootId:'',fallbackFolderId:'review',model:'mock-model'};
  let task;
  if(mode==='A'){
    task=await startLibrary(h.store,h.api,settings,{kind:'all'},'bar','Smart');
    task.phase='draft';await h.store.saveTask(task);
    task=await editLibrary(h.store,task.id,{taskId:task.id,version:1,folders:[{id:'f1',parentId:null,title:'Topic'},{id:'f2',parentId:null,title:'Review'}],fallbackId:'f2'},true);
  }else{task=(await startTask(h.store,h.api,settings,{kind:'all'})).task;task.phase='analysis';await h.store.saveTask(task);}
  return {h,task};
}
const run=(mode,h,task)=>(mode==='A'?libraryAnalysis:analysisStep)(h.store,h.api,task,'synthetic-test-key',signal());
test('empty direct classification returns no moves and makes zero model requests even without credentials',async()=>{
  const h=mock(),tree=scanTree(await h.api.getTree()),request=vi.fn(()=>{throw Error('unexpected network');});
  vi.stubGlobal('fetch',request);
  await expect(classify(DEFAULT_SETTINGS,'',tree,createLockedPolicy(tree,['existing'],'existing'),[])).resolves.toEqual([]);
  expect(request).not.toHaveBeenCalled();expect(h.creates).toBe(0);
});
for(const mode of ['A','B']){
  test.each(bad)(`${mode} invalid output %s never creates fallback moves or completes the batch`,async(_name,response)=>{
    const {h,task}=await setup(mode),tree=await h.api.getTree();vi.stubGlobal('fetch',vi.fn(async()=>response()));
    const next=await run(mode,h,task);
    expect(next.phase).toBe('analysis');expect(next.moves).toEqual([]);
    expect(next.batches[0].state).not.toBe('done');expect(next.batches[0].attempts).toBe(1);expect(next.batches[0].error).toBeTruthy();
    if(mode==='A')expect(next.library.assignments).toEqual([]);
    expect(await h.api.getTree()).toEqual(tree);expect(h.creates).toBe(0);
  });
  test(`${mode} invalid response retries stop after three attempts and expose the error`,async()=>{
    const {h,task}=await setup(mode),tree=await h.api.getTree();const request=vi.fn(async()=>envelope('not JSON'));vi.stubGlobal('fetch',request);
    let next=task;
    for(let i=0;i<3;i++){
      next.batches[0].retryAt=0;await h.store.saveTask(next);next=await run(mode,h,next);
      if(i===0){const calls=request.mock.calls.length;await run(mode,h,next);expect(request).toHaveBeenCalledTimes(calls);}
    }
    expect(request).toHaveBeenCalledTimes(3);expect(next.batches[0].state).toBe('failed');
    expect(next.error).toBeTruthy();expect(['error','paused']).toContain(next.status);
    expect(next.phase).toBe('analysis');expect(next.moves).toEqual([]);
    await run(mode,h,next);expect(request).toHaveBeenCalledTimes(3);
    expect(await h.api.getTree()).toEqual(tree);expect(h.creates).toBe(0);
  });
  test(`${mode} a valid retry recovers without synthetic fallback results`,async()=>{
    const {h,task}=await setup(mode),tree=await h.api.getTree();const request=vi.fn().mockImplementationOnce(async()=>envelope('bad')).mockImplementationOnce(async()=>good());vi.stubGlobal('fetch',request);
    let next=await run(mode,h,task);expect(next.moves).toEqual([]);
    next.batches[0].retryAt=0;await h.store.saveTask(next);next=await run(mode,h,next);
    expect(next.phase).toBe('preview');expect(next.moves).toHaveLength(2);expect(next.moves.every(m=>!m.fallback)).toBe(true);
    expect(next.moves.map(m=>m.bookmarkId)).toEqual(['b-real-1','b-real-2']);
    expect(await h.api.getTree()).toEqual(tree);expect(h.creates).toBe(0);
  });
  test.each(['no batches','empty batch'])(`${mode} persisted task with %s is rejected before API or web work`,async kind=>{
    const {h,task}=await setup(mode);task.batches=kind==='no batches'?[]:[{...task.batches[0],ids:[]}];await h.store.saveTask(task);
    const request=vi.fn(()=>{throw Error('unexpected network');});vi.stubGlobal('fetch',request);
    await expect(run(mode,h,task)).rejects.toThrow(/没有可分析/);
    task.source='web';task.web={version:task.library?.version??1,completed:[],assignments:[]};await h.store.saveTask(task);const before=await h.store.getTask(task.id);
    await expect(webPackages(h.store,h.api,task)).rejects.toThrow(/没有可分析/);
    const raw={taskId:task.id,version:task.web.version,batch:1,assignments:[]};
    await expect(acceptWebResult(h.store,h.api,task.id,JSON.stringify(raw))).rejects.toThrow(/没有可分析/);
    if(mode==='A')await expect(acceptLibraryAssignments(h.store,h.api,task.id,{taskId:task.id,version:task.library.version,assignments:[]})).rejects.toThrow(/没有可分析/);
    expect(await h.store.getTask(task.id)).toEqual(before);expect(request).not.toHaveBeenCalled();expect(h.creates).toBe(0);
  });
}
test.each(['taxonomy','analysis'])('A empty alias inventory blocks %s without a model request',async phase=>{
  const {h,task}=await setup('A');task.phase=phase;task.library.aliases={};await h.store.saveTask(task);
  const request=vi.fn(()=>{throw Error('unexpected network');});vi.stubGlobal('fetch',request);
  await expect(libraryAnalysis(h.store,h.api,task,'',signal())).rejects.toThrow(/没有可分析/);
  expect(request).not.toHaveBeenCalled();expect((await h.store.getTask(task.id)).phase).toBe(phase);
});
test.each(['taxonomy','analysis'])('A batch without a mapped bookmark blocks %s without a model request',async phase=>{
  const {h,task}=await setup('A');task.phase=phase;task.library.aliases={b1:'not-in-batch'};await h.store.saveTask(task);
  const request=vi.fn(()=>{throw Error('unexpected network');});vi.stubGlobal('fetch',request);
  await expect(libraryAnalysis(h.store,h.api,task,'',signal())).rejects.toThrow(/没有可分析/);
  expect(request).not.toHaveBeenCalled();expect((await h.store.getTask(task.id)).phase).toBe(phase);
});
