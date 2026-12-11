import { test, expect, vi, afterEach } from 'vitest';
import { mock } from './memory.mjs';
import { CoreStore, DEFAULT_SETTINGS } from '../../dist/storage.js';
import { startLibrary, editLibrary, acceptLibraryAssignments } from '../../dist/build-library.js';
import { startTask, analysisStep, acceptWebResult } from '../../dist/organize.js';
import { libraryAnalysis } from '../../dist/ai.js';

afterEach(() => vi.unstubAllGlobals());

async function setup(mode, source) {
  const h = mock();
  // Synthetic tree only; no browser storage, credentials or network access.
  h.nodes().find(n => n.id === 'bar').children.push({id:'review',title:'Review',children:[]});
  h.normalize();
  const settings = {...DEFAULT_SETTINGS, allowLibrary:true, fallbackFolderId:'review', model:'mock-model'};
  let task = mode === 'A'
    ? await startLibrary(h.store,h.api,settings,{kind:'all'},'bar','Smart')
    : (await startTask(h.store,h.api,settings,{kind:'all'})).task;
  task.source = source;
  if (source === 'web') task.web = {version:1,completed:[],assignments:[]};
  if (mode === 'A') {
    task.phase = 'draft';
    await h.store.saveTask(task);
    task = await editLibrary(h.store,task.id,{taskId:task.id,version:1,folders:[{id:'f1',parentId:null,title:'Topic'},{id:'f2',parentId:null,title:'Review'}],fallbackId:'f2'},true);
  } else {
    task.phase = 'analysis';
    await h.store.saveTask(task);
  }
  return {h,task};
}

const cases = [
  ['threshold',0.85,false,'f1','f1',null],
  ['low score',0.84,false,'f1','f2','SCORE_BELOW_CLASSIFY'],
  ['ambiguous',0.99,true,'f1','f2','MODEL_AMBIGUOUS'],
  ['ambiguity wins',0.1,true,'f2','f2','MODEL_AMBIGUOUS'],
  ['direct review',1,false,'f2','f2','MODEL_CHOSE_REVIEW'],
  ['low direct review',0,false,'f2','f2','SCORE_BELOW_CLASSIFY']
];
for (const mode of ['A','B']) for (const source of ['api','web']) {
  test.each(cases)(`${mode} ${source} persists recommendation diagnostics: %s`, async (_name,confidence,ambiguous,folderId,target,reason) => {
    const {h,task} = await setup(mode,source), before = await h.api.getTree();
    const rows = ['b2','b1'].map(bookmarkId => ({bookmarkId,folderId,confidence,ambiguous}));
    let next;
    if (source === 'api') {
      const request = vi.fn(async () => new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({recommendations:rows})}}]})));
      vi.stubGlobal('fetch',request);
      next = await (mode === 'A' ? libraryAnalysis : analysisStep)(h.store,h.api,task,'synthetic-test-key',new AbortController().signal);
      expect(request).toHaveBeenCalledTimes(1);
    } else {
      next = await acceptWebResult(h.store,h.api,task.id,JSON.stringify({taskId:task.id,version:task.library?.version ?? task.web.version,batch:1,assignments:rows}));
    }
    const native = alias => alias === 'f1' ? 'existing' : 'review';
    expect(next.phase).toBe('preview');
    expect(next.moves.map(m => m.bookmarkId)).toEqual(['b-real-2','b-real-1']);
    for (const move of next.moves) expect(move).toMatchObject({
      recommendedFolderId:mode === 'A' ? folderId : native(folderId),
      targetFolderId:mode === 'A' ? target : native(target),
      confidence,fallback:reason !== null,fallbackReason:reason
    });
    const restored = await new CoreStore(h.area).getTask(task.id);
    expect(restored.moves).toEqual(next.moves);
    if (mode === 'A') expect(restored.library.assignments).toEqual(rows);
    if (source === 'web') expect(restored.web.assignments).toEqual(rows);
    expect(await h.api.getTree()).toEqual(before);
    expect(next.backupComplete).toBe(false);
    expect(h.creates).toBe(0);
  });
}

for (const mode of ['A','B']) test(`${mode} legacy moves without diagnostic fields survive reload`,async () => {
  const {h,task} = await setup(mode,'api');
  const legacy = {bookmarkId:'b-real-1',sourceParentId:'bar',sourceIndex:0,targetFolderId:mode === 'A' ? 'f1' : 'existing',confidence:1,fallback:false};
  task.moves = [legacy]; task.phase = 'preview'; task.status = 'paused';
  await h.store.saveTask(task);
  const restored = await new CoreStore(h.area).getTask(task.id);
  expect(restored.schemaVersion).toBe(1);
  expect(restored.moves).toEqual([legacy]);
  expect(restored.moves[0]).not.toHaveProperty('recommendedFolderId');
  expect(restored.moves[0]).not.toHaveProperty('fallbackReason');
});

test('shared A receiver rejects assignments from an old draft version without saving diagnostics',async () => {
  const {h,task} = await setup('A','api');
  const raw = {taskId:task.id,version:task.library.version,assignments:['b1','b2'].map(bookmarkId => ({bookmarkId,folderId:'f1',confidence:1}))};
  await editLibrary(h.store,task.id,task.library.plan,true);
  const before = await h.store.getTask(task.id);
  await expect(acceptLibraryAssignments(h.store,h.api,task.id,raw)).rejects.toThrow(/版本/);
  expect(await h.store.getTask(task.id)).toEqual(before);
  expect(h.creates).toBe(0);
});

test('web A rejects a previous version after draft edit without retaining partial results',async () => {
  const {h,task} = await setup('A','web');
  const text = JSON.stringify({taskId:task.id,version:task.library.version,batch:1,assignments:['b1','b2'].map(bookmarkId => ({bookmarkId,folderId:'f1',confidence:1}))});
  await editLibrary(h.store,task.id,task.library.plan,true);
  const before = await h.store.getTask(task.id);
  await expect(acceptWebResult(h.store,h.api,task.id,text)).rejects.toThrow(/版本/);
  expect(await h.store.getTask(task.id)).toEqual(before);
  expect(h.creates).toBe(0);
});
