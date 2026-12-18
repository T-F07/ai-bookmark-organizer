import { test, expect, vi, afterEach } from 'vitest';
import { mock } from './memory.mjs';
import { scanTree, selectBookmarks } from '../../dist/bookmarks.js';
import { createAliases, createLockedPolicy, validateRecommendations, sanitizeUrl } from '../../dist/policy.js';
import { DEFAULT_SETTINGS } from '../../dist/storage.js';
import { startLibrary, editLibrary } from '../../dist/build-library.js';
import { startTask, analysisStep, webPackages, acceptWebResult } from '../../dist/organize.js';
import { libraryAnalysis } from '../../dist/ai.js';
afterEach(()=>vi.unstubAllGlobals());
const first='b-real-1',second='b-real-2';
const rows=[{bookmarkId:'b2',folderId:'f2',confidence:1},{bookmarkId:'b1',folderId:'f1',confidence:1}];
function fixture(urls){
  const h=mock();h.nodes().find(n=>n.id===first).url=urls[0];h.nodes().find(n=>n.id===second).url=urls[1];
  h.nodes().find(n=>n.id==='bar').children.push({id:'review',title:'Review',children:[]});h.normalize();return h;
}
test('same URL remains two native identities with independent dates, positions and aliases',async()=>{
  const h=fixture(['https://example.test/shared','https://example.test/shared']),raw=await h.api.getTree(),tree=scanTree(raw);
  const selected=selectBookmarks(tree,{kind:'all'}),policy=createLockedPolicy(tree,['existing'],'review');
  expect(selected.map(b=>[b.id,b.dateAdded,b.index])).toEqual([[first,1,0],[second,2,2]]);
  const aliases=createAliases(selected,policy);
  expect([...aliases.bookmarks]).toEqual([['b1',first],['b2',second]]);
  const result=validateRecommendations(rows,tree,policy,aliases);
  expect(result.missingIds).toEqual([]);
  expect(result.moves.map(m=>[m.bookmarkId,m.targetFolderId,m.sourceIndex])).toEqual([[second,'review',2],[first,'existing',0]]);
  expect(await h.api.getTree()).toEqual(raw);expect(h.removed).toEqual([]);
});
test('duplicate native input identity is refused before an alias can hide it',async()=>{
  const h=fixture(['https://example.test/same','https://example.test/same']),tree=scanTree(await h.api.getTree()),policy=createLockedPolicy(tree,['existing'],'review');
  expect(()=>createAliases([tree.bookmarks[0],{...tree.bookmarks[1],id:first}],policy)).toThrow(/unique/);
});
test.each(['b1',' B1 ','B1'])('duplicate model identity %j is rejected even if URL and folder differ',async duplicate=>{
  const h=fixture(['https://example.test/?id=1','https://example.test/?id=2']),tree=scanTree(await h.api.getTree()),policy=createLockedPolicy(tree,['existing'],'review'),aliases=createAliases(tree.bookmarks,policy);
  expect(()=>validateRecommendations([{bookmarkId:'b1',folderId:'f1',confidence:1},{bookmarkId:duplicate,folderId:'f2',confidence:1}],tree,policy,aliases)).toThrow(/duplicate/);
});
test.each(['bookmark','folder','root'])('duplicate native ID colliding with a %s stops scanning and task startup',async collision=>{
  const h=fixture(['https://example.test/a','https://example.test/b']);
  h.nodes().find(n=>n.id===second).id=collision==='bookmark'?first:collision==='folder'?'existing':'0';h.normalize();
  expect(()=>scanTree(h.nodes().filter(n=>n.id==='0').slice(0,1))).toThrow(/Duplicate/);
  await expect(startTask(h.store,h.api,{...DEFAULT_SETTINGS,fallbackFolderId:'review'},{kind:'all'})).rejects.toThrow(/Duplicate/);
  await expect(startLibrary(h.store,h.api,{...DEFAULT_SETTINGS,allowLibrary:true},{kind:'all'},'bar','Smart')).rejects.toThrow(/Duplicate/);
  expect(await h.store.listTasks()).toEqual([]);expect(await h.store.listSnapshots()).toEqual([]);expect(h.creates).toBe(0);
});
async function setup(mode,source,urls,strictPrivacy){
  const h=fixture(urls),settings={...DEFAULT_SETTINGS,allowLibrary:true,model:'synthetic',fallbackFolderId:'review',strictPrivacy};
  let task=mode==='A'?await startLibrary(h.store,h.api,settings,{kind:'all'},'bar','Smart'):(await startTask(h.store,h.api,settings,{kind:'all'})).task;
  task.source=source;if(source==='web')task.web={version:1,completed:[],assignments:[]};
  if(mode==='A'){
    task.phase='draft';await h.store.saveTask(task);
    task=await editLibrary(h.store,task.id,{taskId:task.id,version:1,folders:[{id:'f1',parentId:null,title:'Topic'},{id:'f2',parentId:null,title:'Review'}],fallbackId:'f2'},true);
  }else{task.phase='analysis';await h.store.saveTask(task);}
  return {h,task};
}
for(const mode of ['A','B'])for(const source of ['api','web'])test.each([
  ['exact duplicate',['https://example.test/shared','https://example.test/shared'],false],
  ['functional queries',['https://example.test/page?id=1&utm_source=tracker','https://example.test/page?id=2&utm_source=tracker'],false],
  ['strict privacy collision',['https://example.test/page?id=1','https://example.test/page?id=2'],true]
])(`${mode} ${source} keeps both bookmark identities for %s`,async(_label,urls,strictPrivacy)=>{
  const {h,task}=await setup(mode,source,urls,strictPrivacy),before=await h.api.getTree();let next;
  const expectedUrls=urls.map(url=>sanitizeUrl(url,strictPrivacy));
  if(source==='api'){
    const request=vi.fn(async(_url,init)=>{
      const input=JSON.parse(JSON.parse(init.body).messages[1].content);
      expect(input.bookmarks.map(b=>b.id)).toEqual(['b1','b2']);
      expect(input.bookmarks.map(b=>b.url)).toEqual(expectedUrls);
      return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({recommendations:rows})}}]}));
    });vi.stubGlobal('fetch',request);
    next=await(mode==='A'?libraryAnalysis:analysisStep)(h.store,h.api,task,'synthetic-test-key',new AbortController().signal);
    expect(request).toHaveBeenCalledTimes(1);
  }else{
    const data=JSON.parse((await webPackages(h.store,h.api,task))[0].split('DATA:\n')[1]);
    expect(data.bookmarks.map(b=>b.id)).toEqual(['b1','b2']);expect(data.bookmarks.map(b=>b.url)).toEqual(expectedUrls);
    next=await acceptWebResult(h.store,h.api,task.id,JSON.stringify({taskId:task.id,version:task.library?.version??1,batch:1,assignments:rows}));
  }
  expect(next.phase).toBe('preview');expect(next.moves).toHaveLength(2);
  expect(next.moves.map(m=>[m.bookmarkId,m.targetFolderId])).toEqual([[second,mode==='A'?'f2':'review'],[first,mode==='A'?'f1':'existing']]);
  expect((await h.store.getTask(task.id)).moves).toEqual(next.moves);
  const snapshot=(await h.store.listSnapshots())[0];
  expect(snapshot.positions.filter(p=>[first,second].includes(p.id)).map(p=>[p.id,p.url,p.dateAdded])).toEqual([[first,urls[0],1],[second,urls[1],2]]);
  expect(await h.api.getTree()).toEqual(before);expect(h.creates).toBe(0);expect(h.removed).toEqual([]);
});
