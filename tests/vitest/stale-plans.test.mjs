import { test, expect, vi, afterEach } from 'vitest';
import { mock } from './memory.mjs';
import { CoreStore, DEFAULT_SETTINGS } from '../../dist/storage.js';
import { startLibrary, editLibrary, acceptLibraryAssignments } from '../../dist/build-library.js';
import { libraryMutation } from '../../dist/build-library.js';
import { libraryAnalysis } from '../../dist/ai.js';
import { startTask, analysisStep, acceptWebResult, mutationStep } from '../../dist/organize.js';
afterEach(()=>vi.unstubAllGlobals());
const rows=['b1','b2'].map(bookmarkId=>({bookmarkId,folderId:'f1',confidence:1}));
async function setup(mode,stage){
  const h=mock();h.nodes().find(n=>n.id==='bar').children.push({id:'review',title:'Review',children:[]});h.normalize();
  const settings={...DEFAULT_SETTINGS,allowLibrary:true,fallbackFolderId:'review',model:'synthetic'};
  let task;
  if(mode==='A'){
    task=await startLibrary(h.store,h.api,settings,{kind:'all'},'existing','Smart');task.phase='draft';await h.store.saveTask(task);
    task=await editLibrary(h.store,task.id,{taskId:task.id,version:1,folders:[{id:'f1',parentId:null,title:'Topic'},{id:'f2',parentId:null,title:'Review'}],fallbackId:'f2'},true);
    if(stage==='apply')task=await acceptLibraryAssignments(h.store,h.api,task.id,{taskId:task.id,version:task.library.version,assignments:rows});
  }else{
    task=(await startTask(h.store,h.api,settings,{kind:'all'})).task;task.phase='analysis';await h.store.saveTask(task);
    if(stage==='apply'){
      task.source='web';task.web={version:1,completed:[],assignments:[]};await h.store.saveTask(task);
      task=await acceptWebResult(h.store,h.api,task.id,JSON.stringify({taskId:task.id,version:1,batch:1,assignments:rows}));
    }
  }
  if(stage==='apply'){
    task.phase='apply';task.backupComplete=true;task.downloadId=9;task.status='active';await h.store.saveTask(task);
    if(mode==='A')for(let i=0;i<4&&Object.keys(task.library.createdMap).length<3;i++)task=await libraryMutation(h.store,h.api,await h.store.getTask(task.id));
    expect(task.applied).toEqual([]);
  }
  const calls={move:vi.spyOn(h.api,'move'),create:vi.spyOn(h.api,'create'),remove:vi.spyOn(h.api,'remove')};
  return {h,task,calls};
}
function externalChange(h,kind,target){
  const nodes=h.nodes();
  if(kind==='source removed'||kind==='target removed'){
    const node=nodes.find(n=>n.id===(kind==='source removed'?'b-real-1':target));
    const parent=nodes.find(n=>n.id===node.parentId);parent.children.splice(parent.children.indexOf(node),1);
  }else if(kind==='target managed')nodes.find(n=>n.id===target).unmodifiable='managed';
  else{
    const node=nodes.find(n=>n.id==='b-real-1'),parent=nodes.find(n=>n.id===node.parentId);
    parent.children.splice(parent.children.indexOf(node),1);nodes.find(n=>n.id==='review').children.push(node);
  }
  h.normalize();
}
const mutate=(mode,h,task)=>(mode==='A'?libraryMutation:mutationStep)(h.store,h.api,task);
const noWrites=calls=>{expect(calls.move).not.toHaveBeenCalled();expect(calls.create).not.toHaveBeenCalled();expect(calls.remove).not.toHaveBeenCalled();};
for(const mode of ['A','B'])for(const stage of ['analysis','apply'])test.each(['source removed','target removed','target managed','source moved'])(`${mode} ${stage} rejects %s without rewriting the baseline or native tree`,async kind=>{
  const {h,task,calls}=await setup(mode,stage),snapshots=await h.store.listSnapshots();
  const target=mode==='A'&&stage==='apply'?task.library.createdMap.f1:'existing';
  externalChange(h,kind,target);const changed=await h.api.getTree(),before=await h.store.getTask(task.id);
  const request=vi.fn(()=>{throw Error('unexpected model request');});vi.stubGlobal('fetch',request);
  if(stage==='apply'){
    await expect(mutate(mode,h,await h.store.getTask(task.id))).rejects.toThrow(/变化|不一致/);
    await expect(mutate(mode,h,await h.store.getTask(task.id))).rejects.toThrow();
    expect(await h.store.getTask(task.id)).toEqual(before);
  }else{
    await expect((mode==='A'?libraryAnalysis:analysisStep)(h.store,h.api,task,'synthetic-test-key',new AbortController().signal)).rejects.toThrow(/变化/);
    expect(await h.store.getTask(task.id)).toEqual(before);
    task.source='web';task.web={version:task.library?.version??1,completed:[],assignments:[]};await h.store.saveTask(task);
    const beforeWeb=await h.store.getTask(task.id);
    await expect(acceptWebResult(h.store,h.api,task.id,JSON.stringify({taskId:task.id,version:task.web.version,batch:1,assignments:rows}))).rejects.toThrow(/变化/);
    expect(await h.store.getTask(task.id)).toEqual(beforeWeb);
    expect(request).not.toHaveBeenCalled();
  }
  expect(await h.store.listSnapshots()).toEqual(snapshots);expect(await h.api.getTree()).toEqual(changed);noWrites(calls);
});
for(const mode of ['A','B'])test(`${mode} resume after exact external restoration makes each planned move once and creates no replacement folders`,async()=>{
  const {h,task,calls}=await setup(mode,'apply'),original=await h.api.getTree(),snapshots=await h.store.listSnapshots(),creates=h.creates;
  externalChange(h,'source moved','existing');
  await expect(mutate(mode,h,await h.store.getTask(task.id))).rejects.toThrow();noWrites(calls);
  // Restore only the synthetic user edit, then reload durable state as a new Worker.
  const root=h.nodes()[0];for(const key of Object.keys(root))delete root[key];Object.assign(root,structuredClone(original[0]));h.normalize();h.store=new CoreStore(h.area);
  let next=await h.store.getTask(task.id);
  for(let i=0;i<12&&next.phase!=='done';i++)next=await mutate(mode,h,await h.store.getTask(task.id));
  expect(next.phase).toBe('done');expect(next.applied.map(m=>m.id)).toEqual(['b-real-1','b-real-2']);
  expect(calls.move).toHaveBeenCalledTimes(2);expect(calls.create).not.toHaveBeenCalled();expect(calls.remove).not.toHaveBeenCalled();expect(h.creates).toBe(creates);
  const ids=h.nodes().map(n=>n.id);expect(new Set(ids).size).toBe(ids.length);
  expect(await h.store.listSnapshots()).toEqual(snapshots);expect(next.baseline).toBe(task.baseline);
});
