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
