import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DomFixture } from './dom-fixture.mjs';
import { DEFAULT_SETTINGS } from '../dist/storage.js';
import { tr } from '../dist/i18n.js';
let serial=0;
async function until(check){for(let i=0;i<100;i++){if(check())return;await new Promise(r=>setTimeout(r,1));}assert.fail('Organizer did not settle');}
async function boot(mode,lang){
  const dom=new DomFixture(await readFile('dist/ui/organizer.html','utf8'),{url:'chrome-extension://test/ui/organizer.html'}),saved=new Map(),requests=[];
  const reasons=['SCORE_BELOW_CLASSIFY','MODEL_AMBIGUOUS','MODEL_CHOSE_REVIEW',null];
  const task={id:'synthetic',createdAt:0,phase:'preview',status:'paused',error:null,source:'api',settings:DEFAULT_SETTINGS,batches:[{ids:Array.from({length:101},(_,i)=>'b'+i),state:'done'}],applied:[],moves:[],cursor:0};
  const positions=[{id:'root',parentId:null,title:''},{id:'bar',parentId:'root',title:'Bar'},{id:'topic',parentId:'bar',title:'Topic'},{id:'review',parentId:'bar',title:'Review'}];
  for(let i=0;i<101;i++){
    positions.push({id:'b'+i,parentId:'bar',title:i===0?'<img src=x onerror=alert(1)>':'Bookmark '+i});
    const move={bookmarkId:'b'+i,sourceParentId:'bar',targetFolderId:mode==='A'?'f2':'review',confidence:0.8,fallback:true};
    if(i!==4){move.recommendedFolderId=mode==='A'?'f1':'topic';move.fallbackReason=reasons[i%4];}
    task.moves.push(move);
  }
  if(mode==='A')task.library={version:1,locked:true,containerTitle:'Smart',themeCursor:0,createdFolders:[],rollbackReport:[],plan:{fallbackId:'f2',folders:[{id:'f1',parentId:null,title:'Topic'},{id:'f2',parentId:null,title:'Review'}]}};
  const before=structuredClone(task);
  const state={settings:DEFAULT_SETTINGS,keyPresent:false,folders:[],tasks:[task],stats:{total:101,scattered:101,recent:0,snapshots:1}};
  const chrome={i18n:{getUILanguage:()=>lang},storage:{local:{get:async()=>({})}},runtime:{getURL:p=>'chrome-extension://test/'+p,sendMessage:async r=>{requests.push(r);assert.ok(['GET_STATE','TASK_GET'].includes(r.type),'Preview must remain read-only: '+r.type);return {ok:true,data:r.type==='GET_STATE'?structuredClone(state):{task:structuredClone(task),positions:structuredClone(positions)}};}}};
  for(const [key,value]of Object.entries({document:dom.window.document,window:dom.window,location:dom.window.location,Option:dom.window.Option,chrome})){
    saved.set(key,Object.getOwnPropertyDescriptor(globalThis,key));Object.defineProperty(globalThis,key,{configurable:true,writable:true,value});
  }
  const close=()=>{for(const [key,desc]of saved)desc?Object.defineProperty(globalThis,key,desc):delete globalThis[key];};
  const el=id=>dom.window.document.getElementById(id);
  try{await import('../dist/ui.js?organizer-preview='+ ++serial);await until(()=>el('page-info').textContent==='1 / 2');}catch(e){close();throw e;}
  return {el,close,task,before,requests,rows:()=>el('preview').children[0].children};
}
for(const mode of ['A','B'])for(const lang of ['en','zh-CN','zh-TW','ja','ko','es'])test(`${mode} preview diagnostics, legacy rows and pagination remain read-only in ${lang}`,async()=>{
  const ui=await boot(mode,lang);
  try{
    const rows=ui.rows();assert.equal(rows.length,100);assert.equal(rows[0].children.length,7);
    assert.equal(rows[0].children[0].textContent,'<img src=x onerror=alert(1)>');assert.equal(rows[0].children[0].children.length,0);
    assert.ok(rows[0].children[2].textContent.endsWith('Topic'));assert.ok(rows[0].children[3].textContent.endsWith('Review'));
    for(const [i,key]of ['低于分类门槛','模型标记模糊','模型选择待核对','采纳建议'].entries())assert.equal(rows[i].children[5].textContent,tr(key,lang));
    assert.equal(rows[4].children[2].textContent,tr('未记录',lang));assert.equal(rows[4].children[5].textContent,tr('未记录',lang));
    ui.el('next').click();assert.equal(ui.el('page-info').textContent,'2 / 2');assert.equal(ui.rows().length,1);
    ui.el('previous').click();assert.equal(ui.el('page-info').textContent,'1 / 2');
    assert.deepEqual(ui.task,ui.before);assert.ok(ui.requests.every(r=>['GET_STATE','TASK_GET'].includes(r.type)));
  }finally{ui.close();}
});
