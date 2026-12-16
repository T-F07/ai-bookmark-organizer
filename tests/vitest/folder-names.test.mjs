import { test, expect } from 'vitest';
import { folderTitle, validateLibraryPlan, startLibrary, editLibrary } from '../../dist/build-library.js';
import { acceptWebResult } from '../../dist/organize.js';
import { DEFAULT_SETTINGS } from '../../dist/storage.js';
import { mock } from './memory.mjs';
const plan = (titles,parent=null) => ({taskId:'task',version:1,folders:[{id:'f1',parentId:null,title:'Review'},...titles.map((title,i)=>({id:'f'+(i+2),parentId:parent,title}))],fallbackId:'f1'});

test.each([null,undefined,7,{},'', ' \u3000\u00a0 ', '\u200b', '\u200d\u200c', '\u2060\ufeff', '\ufe0f', '\u3164', '\u2800', ' \u200b\u2060 ', 'a'.repeat(101), '🌍'.repeat(51)])('proposed name rejects blank, invisible, non-text or overlong input: %j',title=>{
  expect(()=>folderTitle(title)).toThrow();
  expect(()=>validateLibraryPlan(plan([title]),'task',1)).toThrow();
});
test.each(['\0','\n','\t','\r','\u001f','\u007f','\u0085','\u009f'])('proposed name rejects control %j, including inside visible text',control=>{
  expect(()=>folderTitle('Name'+control+'Tail')).toThrow();
  expect(()=>folderTitle(control+'Name')).toThrow();
});
test.each(['中文分类','日本語','한국어','Español','العربية','👩‍💻 开发','🌍'.repeat(50),'a'.repeat(100),'CON','NUL','a/b\\c:*?"<>|','name.','Café','Cafe\u0301'])('browser-valid name is preserved without filesystem restrictions: %s',title=>{
  expect(folderTitle(' \u3000'+title+'\u00a0 ')).toBe(title);
  expect(validateLibraryPlan(plan([title]),'task',1).folders[1].title).toBe(title);
});
test.each([['Name',' Name '],['Café','Cafe\u0301'],['가','\u1100\u1161']])('same-parent normalized duplicate is refused: %j / %j',(a,b)=>{
  expect(()=>validateLibraryPlan(plan([a,b]),'task',1)).toThrow(/同名/);
  expect(()=>validateLibraryPlan(plan([a,b],'f1'),'task',1)).toThrow(/同名/);
});
test('canonical comparison neither mutates names nor conflates different parents, case or compatibility characters',()=>{
  const raw=plan(['Café','Cafe\u0301','Name','name','Ａ','A']);raw.folders[2].parentId='f1';
  const copy=structuredClone(raw),result=validateLibraryPlan(raw,'task',1);
  expect(raw).toEqual(copy);expect(result.folders.map(f=>f.title)).toEqual(copy.folders.map(f=>f.title));
});
async function draft(){
  const h=mock();h.nodes().find(n=>n.id==='existing').title='Existing\u200b:folder/';
  const task=await startLibrary(h.store,h.api,{...DEFAULT_SETTINGS,allowLibrary:true},{kind:'all'},'bar','Smart');
  task.source='web';task.web={version:1,completed:[],assignments:[]};task.status='paused';await h.store.saveTask(task);
  return {h,task};
}
test.each(['\u200b','Bad\u0085Name'])('web draft invalid name %j leaves task and native tree untouched',async title=>{
  const {h,task}=await draft(),before=await h.store.getTask(task.id),tree=await h.api.getTree();
  await expect(acceptWebResult(h.store,h.api,task.id,JSON.stringify({...plan([title]),taskId:task.id}))).rejects.toThrow();
  expect(await h.store.getTask(task.id)).toEqual(before);expect(await h.api.getTree()).toEqual(tree);expect(h.creates).toBe(0);
});
test('canonical duplicate draft edit is rejected without incrementing version or clearing the prior plan',async()=>{
  const {h,task}=await draft();
  const valid={...plan(['Topic']),taskId:task.id};
  let t=await acceptWebResult(h.store,h.api,task.id,JSON.stringify(valid));
  t=await editLibrary(h.store,t.id,t.library.plan,true);
  const before=await h.store.getTask(t.id),tree=await h.api.getTree();
  const invalid={...plan(['Café','Cafe\u0301']),taskId:t.id,version:t.library.version};
  await expect(editLibrary(h.store,t.id,invalid,true)).rejects.toThrow(/同名/);
  expect(await h.store.getTask(t.id)).toEqual(before);expect(await h.api.getTree()).toEqual(tree);expect(h.creates).toBe(0);
});
