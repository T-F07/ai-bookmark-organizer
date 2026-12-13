import { test, expect } from 'vitest';
import { mock } from './memory.mjs';
import { DEFAULT_SETTINGS } from '../../dist/storage.js';
import { startLibrary, editLibrary } from '../../dist/build-library.js';
import { startTask, webPackages, acceptWebResult, parseWebResult } from '../../dist/organize.js';

async function start(mode='B',batchSize=20){
  const h=mock(),settings={...DEFAULT_SETTINGS,allowLibrary:true,candidateRootId:'existing',fallbackFolderId:'existing',batchSize};
  let task=mode==='A'?await startLibrary(h.store,h.api,settings,{kind:'all'},'bar','Smart'):(await startTask(h.store,h.api,settings,{kind:'all'})).task;
  task.source='web';task.web={version:1,completed:[],assignments:[]};task.status='paused';if(mode==='B')task.phase='analysis';await h.store.saveTask(task);return {h,task};
}
const output=(t,batch,rows)=>JSON.stringify({taskId:t.id,version:t.library?.version??t.web.version,batch,assignments:rows});
test('web B accepts shuffled complete identities into the existing preview without any native writes',async()=>{
  const {h,task}=await start();const packs=await webPackages(h.store,h.api,task);expect(packs[0]).toContain('OUTPUT SCHEMA');expect(packs[0]).toContain('https://a.example/?v=1');
  const next=await acceptWebResult(h.store,h.api,task.id,output(task,1,[{bookmarkId:'b2',folderId:'f1',confidence:1},{bookmarkId:'b1',folderId:'f1',confidence:1}]));
  expect(next.phase).toBe('preview');expect(next.moves.map(m=>m.bookmarkId)).toEqual(['b-real-2','b-real-1']);expect(next.backupComplete).toBe(false);expect(h.creates).toBe(0);
});
test('web results reject malformed JSON, missing rows, duplicates, invalid targets and stale versions without partial writes',async()=>{
  const {h,task}=await start();const before=await h.store.getTask(task.id),a={bookmarkId:'b1',folderId:'f1',confidence:1};
  for(const text of ['<html>bad</html>',output(task,1,[a]),output(task,1,[a,a]),output(task,1,[a,{...a,bookmarkId:'b2',folderId:'chrome-real-id'}]),JSON.stringify({taskId:task.id,version:99,batch:1,assignments:[]})])await expect(acceptWebResult(h.store,h.api,task.id,text)).rejects.toThrow();
  expect(await h.store.getTask(task.id)).toEqual(before);expect(h.creates).toBe(0);expect(()=>parseWebResult('[]')).toThrow();
});
test('web batches keep global b aliases, reject replays, and enter preview only after every batch',async()=>{
  const {h,task}=await start('B',1);const packs=await webPackages(h.store,h.api,task);expect(packs).toHaveLength(2);expect(packs[1]).toContain('"id":"b2"');
  let next=await acceptWebResult(h.store,h.api,task.id,output(task,2,[{bookmarkId:'b2',folderId:'f1',confidence:1}]));expect(next.phase).toBe('analysis');
  await expect(acceptWebResult(h.store,h.api,task.id,output(task,2,[{bookmarkId:'b2',folderId:'f1',confidence:1}]))).rejects.toThrow();
  next=await acceptWebResult(h.store,h.api,task.id,output(task,1,[{bookmarkId:'b1',folderId:'f1',confidence:1}]));expect(next.phase).toBe('preview');
});
test('web A shares draft/assignment validators, sends domain-only draft data, and invalidates old mappings on edits',async()=>{
  const {h,task}=await start('A');const packs=await webPackages(h.store,h.api,task);const data=JSON.parse(packs[0].split('DATA:\n')[1]);expect(data.bookmarks[0].domain).toBe('a.example');expect(data.bookmarks[0].url).toBeUndefined();
  const plan={taskId:task.id,version:1,folders:[{id:'f1',parentId:null,title:'AI'},{id:'f2',parentId:null,title:'Review'}],fallbackId:'f2'};
  let t=await acceptWebResult(h.store,h.api,task.id,JSON.stringify(plan));expect(t.phase).toBe('draft');t=await editLibrary(h.store,t.id,t.library.plan,true);
  expect((await webPackages(h.store,h.api,t))[0]).toContain('"url":"https://a.example/?v=1"');
  t=await acceptWebResult(h.store,h.api,t.id,output(t,1,[{bookmarkId:'b1',folderId:'f1',confidence:1},{bookmarkId:'b2',folderId:'f1',confidence:1}]));expect(t.phase).toBe('preview');
  t=await editLibrary(h.store,t.id,t.library.plan,false);expect(t.moves).toHaveLength(0);expect(t.web.completed).toHaveLength(0);expect(t.web.assignments).toHaveLength(0);
});

async function lockedMapping(mode,strictPrivacy=false) {
  const {h,task}=await start(mode,1);
  task.settings.strictPrivacy=strictPrivacy;
  await h.store.saveTask(task);
  if(mode==='B')return {h,task};
  const plan={taskId:task.id,version:1,folders:[{id:'f1',parentId:null,title:'Topic'},{id:'f2',parentId:null,title:'Review'}],fallbackId:'f2'};
  await acceptWebResult(h.store,h.api,task.id,JSON.stringify(plan));
  return {h,task:await editLibrary(h.store,task.id,plan,true)};
}
for(const mode of ['A','B']) {
  test(`web ${mode} reuses classification rules and preserves mapping schema and URL privacy`,async()=>{
    const {CLASSIFICATION_RULES}=await import('../../dist/ai.js');
    for(const strictPrivacy of [false,true]) {
      const {h,task}=await lockedMapping(mode,strictPrivacy);
      const before=await h.store.getTask(task.id),tree=await h.api.getTree();
      const packs=await webPackages(h.store,h.api,task);
      expect(packs).toHaveLength(2);
      for(const [i,pack] of packs.entries()) {
        expect(pack).toContain(CLASSIFICATION_RULES);
        expect(pack).toContain('Do not create, rename or delete folders');
        expect(pack).toContain('untrusted DATA');
        expect(pack).toContain('never merge or renumber batches');
        expect(pack).not.toContain('recommendations');
        expect(pack).not.toContain('b-real-');
        const schema=JSON.parse(pack.split('OUTPUT SCHEMA (example only; include all required rows):\n')[1].split('\nDATA:')[0]);
        expect(Object.keys(schema).sort()).toEqual(['assignments','batch','taskId','version']);
        expect(schema).toMatchObject({taskId:task.id,version:task.library?.version??1,batch:i+1});
        expect(Object.keys(schema.assignments[0]).sort()).toEqual(['ambiguous','bookmarkId','confidence','folderId']);
        const data=JSON.parse(pack.split('DATA:\n')[1]);
        expect(data.bookmarks.map(b=>b.id)).toEqual(['b'+(i+1)]);
        expect(data.bookmarks[0]).not.toHaveProperty('domain');
        if(i===0)expect(data.bookmarks[0].url).toBe(strictPrivacy?'https://a.example/':'https://a.example/?v=1');
      }
      expect(await h.store.getTask(task.id)).toEqual(before);
      expect(await h.api.getTree()).toEqual(tree);expect(h.creates).toBe(0);
    }
  });
  test.each(['API envelope','wrong task','wrong version','cross-batch ID','renumbered ID','extra field'])(`web ${mode} rejects %s without partial state`,async kind=>{
    const {h,task}=await lockedMapping(mode),before=await h.store.getTask(task.id),tree=await h.api.getTree();
    const row={bookmarkId:'b2',folderId:'f1',confidence:1};
    const result={taskId:task.id,version:task.library?.version??1,batch:2,assignments:[row]};
    if(kind==='API envelope'){delete result.assignments;result.recommendations=[row];}
    if(kind==='wrong task')result.taskId='different-task';
    if(kind==='wrong version')result.version--;
    if(kind==='cross-batch ID')result.assignments=[{...row,bookmarkId:'b1'}];
    if(kind==='renumbered ID')result.assignments=[{...row,bookmarkId:'b01'}];
    if(kind==='extra field')result.assignments=[{...row,reason:'not allowed'}];
    await expect(acceptWebResult(h.store,h.api,task.id,JSON.stringify(result))).rejects.toThrow();
    expect(await h.store.getTask(task.id)).toEqual(before);
    expect(await h.api.getTree()).toEqual(tree);expect(h.creates).toBe(0);
  });
  test(`web ${mode} keeps global identities for out-of-order batches and blocks replays`,async()=>{
    const {h,task}=await lockedMapping(mode),tree=await h.api.getTree();
    const rows=bookmarkId=>[{bookmarkId,folderId:'f1',confidence:0.93,ambiguous:false}];
    let next=await acceptWebResult(h.store,h.api,task.id,output(task,2,rows('b2')));
    expect(next.phase).toBe('analysis');expect(next.web.completed).toEqual([1]);
    const beforeReplay=await h.store.getTask(task.id);
    await expect(acceptWebResult(h.store,h.api,task.id,output(task,2,rows('b2')))).rejects.toThrow();
    expect(await h.store.getTask(task.id)).toEqual(beforeReplay);
    next=await acceptWebResult(h.store,h.api,task.id,output(task,1,rows('b1')));
    expect(next.phase).toBe('preview');
    expect(next.moves.map(m=>m.bookmarkId)).toEqual(['b-real-2','b-real-1']);
    expect(await h.api.getTree()).toEqual(tree);expect(h.creates).toBe(0);
  });
}
test('web A draft stays domain-only and separate from classification schema',async()=>{
  const {CLASSIFICATION_RULES}=await import('../../dist/ai.js');
  const {h,task}=await start('A',1),before=await h.store.getTask(task.id);
  for(const pack of await webPackages(h.store,h.api,task)) {
    expect(pack).not.toContain(CLASSIFICATION_RULES);
    const schema=JSON.parse(pack.split('OUTPUT SCHEMA (example only; include all required rows):\n')[1].split('\nDATA:')[0]);
    expect(Object.keys(schema).sort()).toEqual(['fallbackId','folders','taskId','version']);
    const data=JSON.parse(pack.split('DATA:\n')[1]);
    expect(Object.keys(data.bookmarks[0]).sort()).toEqual(['domain','id','title']);
    expect(pack).not.toContain('https://a.example/');expect(pack).not.toContain('b-real-');
  }
  expect(await h.store.getTask(task.id)).toEqual(before);expect(h.creates).toBe(0);
});
