import { test, expect } from 'vitest';
import { normalizeJsonText } from '../../dist/build-library.js';
import { callAI } from '../../dist/ai.js';
import { parseWebResult, startTask, acceptWebResult } from '../../dist/organize.js';
import { startLibrary, editLibrary } from '../../dist/build-library.js';
import { DEFAULT_SETTINGS } from '../../dist/storage.js';
import { mock } from './memory.mjs';

const fenced = text => '\ufeff \r\n```JSON\r\n'+text+'\r\n``` \n';
const wrappers = [text=>text,text=>'\ufeff \r\n'+text+' \t',text=>'```\n'+text+'\n```',fenced];
test.each(wrappers.map((wrap,i)=>[i,wrap]))('bounded normalization accepts complete wrapper %s',(_i,wrap)=>{
  const value={title:'多语 🌍',text:'literal ``` within a string'};
  expect(JSON.parse(normalizeJsonText(wrap(JSON.stringify(value)),200))).toEqual(value);
});
const invalid = [
  '<html>{}</html>', '{} trailing', '{}{}', '{"missing":',
  '```json\n{}', '{}\n```', '```javascript\n{}\n```',
  'before\n```json\n{}\n```','```json\n{}\n```\nafter',
  '```json\n{}\n```\n```json\n{}\n```',
  '```json\n{"missing":\n```', '{"bookmarkId":undefined}', ''
];
const settings={...DEFAULT_SETTINGS,provider:'custom',baseUrl:'https://mock.example/v1',model:'synthetic'};
const response=(content,finish_reason='stop')=>async()=>new Response(JSON.stringify({choices:[{finish_reason,message:{content}}]}));
const api=(content,finish)=>callAI(settings,'synthetic-test-key',{},undefined,response(content,finish));
test.each(invalid)('both routes reject malformed content without JSON repair: %s',async text=>{
  expect(()=>parseWebResult(text)).toThrow();
  await expect(api(text)).rejects.toThrow();
});
test.each(wrappers.map((wrap,i)=>[i,wrap]))('API and web keep their envelopes after wrapper %s',async(_i,wrap)=>{
  const rows=[{bookmarkId:'b1',folderId:'f1',confidence:0.93,ambiguous:false}];
  await expect(api(wrap(JSON.stringify({recommendations:rows})))).resolves.toEqual(rows);
  expect(parseWebResult(wrap(JSON.stringify({taskId:'task',version:1,batch:1,assignments:rows})))).toEqual({taskId:'task',version:1,batch:1,assignments:rows});
  await expect(api(wrap(JSON.stringify({assignments:rows})))).rejects.toThrow();
  await expect(api(wrap(JSON.stringify({recommendations:rows,reason:'extra'})))).rejects.toThrow();
});
test('size limits apply to raw text before trimming or removing fences',async()=>{
  expect(normalizeJsonText(' {} ',4)).toBe('{}');
  expect(()=>normalizeJsonText(' {} ',3)).toThrow();
  expect(()=>normalizeJsonText(fenced('{}'),2)).toThrow();
  for(const value of [null,{},7])expect(()=>normalizeJsonText(value,10)).toThrow();
  expect(parseWebResult('{}'+' '.repeat(1_999_998))).toEqual({});
  expect(()=>parseWebResult('{}'+' '.repeat(1_999_999))).toThrow();
  await expect(api(JSON.stringify({recommendations:[]})+' '.repeat(1024*1024))).rejects.toThrow(/过大/);
});
test('transport truncation remains an error even if wrapped content looks complete',async()=>{
  await expect(api(fenced('{"recommendations":[]}'),'length')).rejects.toThrow();
});
test.each(['[]','null','42','"text"'])('web still requires an object after normalization: %s',text=>{
  expect(()=>parseWebResult(fenced(text))).toThrow();
});

async function setup(mode){
  const h=mock();
  let task=mode==='A'?await startLibrary(h.store,h.api,{...DEFAULT_SETTINGS,allowLibrary:true},{kind:'all'},'bar','Smart'):(await startTask(h.store,h.api,{...DEFAULT_SETTINGS,candidateRootId:'existing',fallbackFolderId:'existing'},{kind:'all'})).task;
  task.source='web';task.web={version:1,completed:[],assignments:[]};task.status='paused';
  if(mode==='B')task.phase='analysis';await h.store.saveTask(task);
  if(mode==='A'){
    const plan={taskId:task.id,version:1,folders:[{id:'f1',parentId:null,title:'Topic'},{id:'f2',parentId:null,title:'Review'}],fallbackId:'f2'};
    task=await acceptWebResult(h.store,h.api,task.id,fenced(JSON.stringify(plan)));
    task=await editLibrary(h.store,task.id,task.library.plan,true);
  }
  return {h,task};
}
for(const mode of ['A','B']){
  test(`web ${mode} accepts a complete fenced result into preview without native writes`,async()=>{
    const {h,task}=await setup(mode),tree=await h.api.getTree();
    const raw={taskId:task.id,version:task.library?.version??1,batch:1,assignments:['b2','b1'].map(bookmarkId=>({bookmarkId,folderId:'f1',confidence:1}))};
    const next=await acceptWebResult(h.store,h.api,task.id,fenced(JSON.stringify(raw)));
    expect(next.phase).toBe('preview');expect(next.moves.map(m=>m.bookmarkId)).toEqual(['b-real-2','b-real-1']);
    expect(await h.api.getTree()).toEqual(tree);expect(h.creates).toBe(0);
  });
  test.each(['API envelope','stale version','missing ID','extra field'])(`web ${mode} normalization does not bypass %s validation`,async kind=>{
    const {h,task}=await setup(mode),before=await h.store.getTask(task.id),tree=await h.api.getTree();
    const rows=['b1','b2'].map(bookmarkId=>({bookmarkId,folderId:'f1',confidence:1}));
    let raw={taskId:task.id,version:task.library?.version??1,batch:1,assignments:rows};
    if(kind==='API envelope')raw={recommendations:rows};
    if(kind==='stale version')raw.version--;
    if(kind==='missing ID')delete rows[0].bookmarkId;
    if(kind==='extra field')rows[0].reason='injected';
    await expect(acceptWebResult(h.store,h.api,task.id,fenced(JSON.stringify(raw)))).rejects.toThrow();
    expect(await h.store.getTask(task.id)).toEqual(before);
    expect(await h.api.getTree()).toEqual(tree);expect(h.creates).toBe(0);
  });
}
