import test from 'node:test';
import assert from 'node:assert/strict';
import { scanTree, fingerprintInventory } from '../dist/bookmarks.js';
import { CoreStore, DEFAULT_SETTINGS } from '../dist/storage.js';
import { snapshotHtml, moveIntent, waitForDownload } from '../dist/backup.js';
import { endpointFor, callAI, retryTime } from '../dist/ai.js';
import { exclusionMatcher, partnerConfig } from '../dist/policy.js';
import { validateLibraryPlan, validateLibraryAssignments } from '../dist/build-library.js';

class Area {
  data = {}; failNext = false;
  async get(keys) { const names = keys === null ? Object.keys(this.data) : typeof keys === 'string' ? [keys] : keys; return structuredClone(Object.fromEntries(names.filter(k => Object.hasOwn(this.data, k)).map(k => [k, this.data[k]]))); }
  async set(items) { if (this.failNext) { this.failNext = false; throw new Error('Simulated durable-state write failure'); } Object.assign(this.data, structuredClone(items)); }
  async remove(keys) { for (const key of typeof keys === 'string' ? [keys] : keys) delete this.data[key]; }
  async getBytesInUse(keys) { return Object.entries(await this.get(keys)).reduce((n, [k, v]) => n + Buffer.byteLength(k + JSON.stringify(v)), 0); }
  async setAccessLevel() {}
}
function fixture() {
  return [{ id: '0', title: '', children: [{ id: 'bar', title: 'Bookmarks bar', folderType: 'bookmarks-bar', syncing: true, children: [
    { id: 'a', title: 'AI compiler', url: 'https://example.com/thread.php?id=123&utm_source=x#anchor', dateAdded: 1234567890000 },
    { id: 'b', title: 'Games', url: 'https://games.example/play?v=abc&spm=x', dateAdded: 1234567891000 },
    { id: 'scope', title: 'Private secret container', children: [
      { id: 'ai', title: '01 AI', children: [{ id: 'kept', title: '<b>keep</b>', url: 'https://example.com/?q=%22&n=1', dateAdded: 1234567892000 }] },
      { id: 'games', title: '08 游戏', children: [] }, { id: 'fallback', title: '99 待核对', children: [] }
    ] }
  ] }] }];
}
function normalize(tree) {
  const visit = (nodes, parentId, syncing = null) => nodes.forEach((n, index) => {
    if (parentId !== undefined) { n.parentId = parentId; n.index = index; }
    if (n.syncing === undefined && syncing !== null) n.syncing = syncing;
    if (n.children) visit(n.children, n.id, n.syncing ?? syncing);
  }); visit(tree); return tree;
}
const response = recommendations => new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ recommendations }) } }] }), { status: 200 });

let importNumber = 0;
async function libraryHarness() {
  const h=await harness();h.state.allowFolders=true;
  await h.ok('SAVE_SETTINGS',{settings:{...h.settings,allowLibrary:true,nativeCapture:false},apiKey:''});
  h.state.fetchImpl=(_url,_init,body)=>{
    const input=JSON.parse(body.messages[1].content);
    if(input.themes)return response([{id:'f1',parentId:null,title:'AI'},{id:'f2',parentId:'f1',title:'Guides'}]);
    if(input.bookmarks?.[0]?.domain)return response([{topic:'AI and Games'}]);
    return response(input.bookmarks.map(b=>({bookmarkId:b.id,folderId:'f2',confidence:0.99,ambiguous:false})).reverse());
  };
  return h;
}
async function libraryPreview(h) {
  let {task}=await h.ok('TASK_START',{mode:'A',parentId:'bar',containerTitle:'Smart',scope:{kind:'scattered'},consent:true});
  for(let i=0;i<10 && task.phase==='taxonomy';i++)task=await h.ok('TASK_STEP',{id:task.id});
  assert.equal(task.phase,'draft');assert.equal(h.state.creates.length,0);
  task=await h.ok('LIBRARY_LOCK',{id:task.id,plan:task.library.plan});
  for(let i=0;i<10 && task.phase==='analysis';i++)task=await h.ok('TASK_STEP',{id:task.id});
  assert.equal(task.phase,'preview');return task;
}
async function libraryExecute(h,task) {
  task=await h.ok('TASK_APPLY',{id:task.id});assert.equal(task.phase,'backup');
  assert.equal(h.state.creates.length,0);
  await h.ok('TASK_DOWNLOAD',{id:task.id,downloadId:9});
  task=await h.ok('TASK_STEP',{id:task.id});assert.equal(task.phase,'apply');return task;
}
async function libraryFinish(h,id) {
  for(let i=0;i<120;i++){const t=await h.ok('TASK_STEP',{id});if(['done','undone'].includes(t.phase))return t;}
  assert.fail('Library task did not finish');
}
const tick = () => new Promise(resolve => setImmediate(resolve));
async function nativeSettled(h) {
  // Drain microtasks and the serial event queue; no production polling is involved.
  for (let i = 0; i < 100; i++) await tick();
}
function allNodes(h) {
  const result = []; const visit = nodes => nodes.forEach(n => { result.push(n); if (n.children) visit(n.children); });
  visit(h.state.tree); return result;
}
async function harness() {
  const originalChrome = globalThis.chrome, originalFetch = globalThis.fetch;
  const local = new Area(), session = new Area();
  const state = { tree: normalize(fixture()), requests: [], moves: [], creates: [], tabs: { id: 7, windowId: 1, url: 'https://new.example/game?v=1&utm_source=x', title: 'New Games' }, download: { id: 9, url: 'blob:chrome-extension://test/backup', state: 'complete', exists: true }, listener: null, context: null, installed: null, afterMove: null, fetchImpl: null, popupCalls: [], captures: 0 };
  const nodes = () => { const out = []; const visit = children => children.forEach(n => { out.push(n); if (n.children) visit(n.children); }); visit(state.tree); return out; };
  const api = {
    storage: { local, session },
    runtime: { id: 'test', getURL: path => 'chrome-extension://test/' + path, onMessage: { addListener: f => { state.listener = f; } }, onInstalled: { addListener: f => { state.installed = f; } } },
    permissions: { contains: async () => true },
    contextMenus: { removeAll: async () => {}, create: () => {}, onClicked: { addListener: f => { state.context = f; } } },
    action: { setBadgeText: async value => { (state.badges ??= []).push(value.text); }, setBadgeBackgroundColor: async () => {}, openPopup: async value => { state.popupCalls.push(value); } },
    windows: { create: async () => {} },
    tabs: { query: async () => [structuredClone(state.tabs)], get: async () => structuredClone(state.tabs) },
    scripting: { executeScript: async () => { state.captures++; return [{ result: { url: state.tabs.url, title: state.tabs.title, description: 'Small synthetic description' } }]; } },
    downloads: { search: async ({ id }) => id === 9 ? [structuredClone(state.download)] : [] },
    bookmarks: {
      onCreated: { addListener: f => { state.onCreated = f; } },
      onImportBegan: { addListener: f => { state.importBegin = f; } },
      onImportEnded: { addListener: f => { state.importEnd = f; } },
      getTree: async () => structuredClone(state.tree),
      search: async ({ url }) => structuredClone(nodes().filter(n => n.url === url)),
      create: async details => {
        assert.ok(details.url || state.allowFolders, 'folder creation is prohibited in mode B');
        const parent = nodes().find(n => n.id === details.parentId);
        const created = { id: 'created-' + (state.creates.length + 1), title: details.title, ...(details.url ? {url:details.url} : {children:[]}), dateAdded: Date.now() };
        if(state.beforeCreate)state.beforeCreate();
        parent.children.push(created); state.creates.push(details); normalize(state.tree);
        state.onCreated?.(created.id, structuredClone(created));
        if(state.afterCreate)state.afterCreate();
        return structuredClone(created);
      },
      remove: async id => {
        const node=nodes().find(n=>n.id===id); assert.ok(node && !node.url && !node.children.length);
        const parent=nodes().find(n=>n.id===node.parentId);parent.children.splice(parent.children.indexOf(node),1);normalize(state.tree);(state.removes??=[]).push(id);
        if(state.afterRemove)state.afterRemove();
      },
      move: async (id, destination) => {
        const node = nodes().find(n => n.id === id), from = nodes().find(n => n.id === node.parentId), to = nodes().find(n => n.id === destination.parentId);
        assert.ok(node.url, 'folder move is prohibited');
        from.children.splice(from.children.indexOf(node), 1);
        to.children.splice(destination.index ?? to.children.length, 0, node);
        node.syncing = to.syncing;
        normalize(state.tree); state.moves.push({ id, ...destination });
        if (state.afterMove) state.afterMove();
        return structuredClone(node);
      }
    }
  };
  globalThis.chrome = api;
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body); state.requests.push({ url, init, body });
    if (state.fetchImpl) return state.fetchImpl(url, init, body);
    const input = JSON.parse(body.messages[1].content);
    return response(input.bookmarks.map(b => ({ bookmarkId: b.id, folderId: input.folders.find(f => f.path.includes(b.title.includes('Game') ? '08' : '01'))?.id ?? input.folders[0].id, confidence: 0.99, ambiguous: false })).reverse());
  };
  await import('../dist/background.js?harness=' + ++importNumber);
  const send = (type, args = {}, sender = { id: 'test', url: 'chrome-extension://test/ui/organizer.html' }) => new Promise(resolve => {
    const accepted = state.listener({ type, ...args }, sender, resolve);
    if (!accepted) resolve({ ok: false, error: 'rejected sender' });
  });
  const ok = async (type, args) => { const result = await send(type, args); assert.equal(result.ok, true, result.error); return result.data; };
  const settings = { ...DEFAULT_SETTINGS, provider: 'custom', baseUrl: 'https://api.example.test/v1', model: 'test-model', candidateRootId: 'scope', fallbackFolderId: 'fallback', aiConsent: true, batchSize: 1, concurrency: 2 };
  await ok('SAVE_SETTINGS', { settings, apiKey: 'synthetic-test-key' });
  return { state, api, local, session, send, ok, settings, close: () => { globalThis.chrome = originalChrome; globalThis.fetch = originalFetch; } };
}

test('endpoint normalization preserves Gemini/custom version paths and rejects insecure or credential URLs', () => {
  assert.equal(endpointFor('https://api.example.test/v1/').url, 'https://api.example.test/v1/chat/completions');
  assert.equal(endpointFor('https://api.example.test/v1/chat/completions').url, 'https://api.example.test/v1/chat/completions');
  assert.equal(endpointFor('https://generativelanguage.googleapis.com/v1beta/openai').url, 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions');
  for (const bad of ['http://localhost/v1', 'https://u:p@example.com/', 'https://example.com/?key=x']) assert.throws(() => endpointFor(bad));
});

test('web mode B works without API Key, reuses backup/move/undo gates, and makes zero AI requests',async()=>{
  const h=await harness();try{
    await h.ok('CLEAR_KEY');await h.ok('SAVE_SETTINGS',{settings:{...h.settings,aiConsent:false,nativeCapture:false,batchSize:20},apiKey:''});
    const before=structuredClone(h.state.tree);let {task}=await h.ok('TASK_START',{source:'web',mode:'B',scope:{kind:'scattered'},consent:true});
    assert.equal(task.phase,'analysis');assert.equal(task.status,'paused');
    const packages=await h.ok('WEB_PACKAGES',{id:task.id});const data=JSON.parse(packages[0].split('DATA:\n')[1]);
    task=await h.ok('WEB_ACCEPT',{id:task.id,result:JSON.stringify({taskId:task.id,version:1,batch:1,assignments:data.bookmarks.map(b=>({bookmarkId:b.id,folderId:'f1',confidence:1})).reverse()})});
    assert.equal(task.phase,'preview');assert.equal(h.state.moves.length,0);
    task=await h.ok('TASK_APPLY',{id:task.id});assert.equal(task.phase,'backup');assert.equal((await h.send('TASK_STEP',{id:task.id})).ok,false);assert.equal(h.state.moves.length,0);
    await h.ok('TASK_DOWNLOAD',{id:task.id,downloadId:9});await finish(h,task.id);
    await h.ok('TASK_UNDO',{id:task.id});await finish(h,task.id);
    assert.deepEqual(h.state.tree,before);assert.equal(h.state.requests.length,0);assert.equal(h.state.creates.length,0);
  }finally{h.close();}
});

test('web mode A supports draft paste, lock, mapping paste and the same native create/undo engine without a Key',async()=>{
  const h=await harness();h.state.allowFolders=true;try{
    await h.ok('CLEAR_KEY');await h.ok('SAVE_SETTINGS',{settings:{...h.settings,aiConsent:false,allowLibrary:true,nativeCapture:false,batchSize:20},apiKey:''});
    const before=structuredClone(h.state.tree);let {task}=await h.ok('TASK_START',{source:'web',mode:'A',parentId:'bar',containerTitle:'Web Smart',scope:{kind:'scattered'},consent:true});
    const coarse=await h.ok('WEB_PACKAGES',{id:task.id});assert.ok(!JSON.parse(coarse[0].split('DATA:\n')[1]).bookmarks[0].url);
    task=await h.ok('WEB_ACCEPT',{id:task.id,result:JSON.stringify({taskId:task.id,version:1,folders:[{id:'f1',parentId:null,title:'AI'},{id:'f2',parentId:null,title:'Review'}],fallbackId:'f2'})});
    task=await h.ok('LIBRARY_LOCK',{id:task.id,plan:task.library.plan});assert.equal(task.status,'paused');
    const mapping=await h.ok('WEB_PACKAGES',{id:task.id});const data=JSON.parse(mapping[0].split('DATA:\n')[1]);
    task=await h.ok('WEB_ACCEPT',{id:task.id,result:JSON.stringify({taskId:task.id,version:task.library.version,batch:1,assignments:data.bookmarks.map(b=>({bookmarkId:b.id,folderId:'f1',confidence:1}))})});
    task=await h.ok('TASK_APPLY',{id:task.id});await h.ok('TASK_DOWNLOAD',{id:task.id,downloadId:9});task=await libraryFinish(h,task.id);assert.equal(task.library.createdFolders.length,3);
    await h.ok('TASK_UNDO',{id:task.id});await libraryFinish(h,task.id);assert.deepEqual(h.state.tree,before);assert.equal(h.state.requests.length,0);
  }finally{h.close();}
});

test('mode A validators accept unordered identities and reject missing/duplicate/unknown/stale IDs and cyclic/deep trees',()=>{
  const input={taskId:'t',version:1,folders:[{id:'f2',parentId:'f1',title:'Child'},{id:'f1',parentId:null,title:'Root'},{id:'f3',parentId:null,title:'Review'}],fallbackId:'f3'};
  const plan=validateLibraryPlan(input,'t',1);
  const assignments=[{bookmarkId:'b2',folderId:'f2',confidence:0.9},{bookmarkId:'b1',folderId:'f1',confidence:0.8}];
  assert.equal(validateLibraryAssignments({taskId:'t',version:1,assignments},plan,['b1','b2'])[0].bookmarkId,'b2');
  for(const values of [assignments.slice(0,1),[assignments[0],assignments[0]],[{...assignments[0],bookmarkId:'real-chrome-id'}],[{...assignments[0],folderId:'f99'}]])assert.throws(()=>validateLibraryAssignments({taskId:'t',version:1,assignments:values},plan,['b1','b2']));
  assert.throws(()=>validateLibraryAssignments({taskId:'t',version:2,assignments},plan,['b1','b2']));
  assert.throws(()=>validateLibraryPlan({...input,folders:[{id:'f1',parentId:'f2',title:'A'},{id:'f2',parentId:'f1',title:'B'},{id:'f3',parentId:null,title:'R'}]},'t',1));
  assert.throws(()=>validateLibraryPlan({...input,folders:[...input.folders,{id:'f4',parentId:'f2',title:'Too deep'}]},'t',1));
  assert.throws(()=>validateLibraryPlan({...input,version:2},'t',1));
  assert.throws(()=>validateLibraryPlan({...input,folders:[{id:'f01',parentId:null,title:'A'}]},'t',1));
});

test('mode A API pipeline sends domains then sanitized paths, gates writes on both backups and restores the entire original tree',async()=>{
  const h=await libraryHarness();try{
    const original=structuredClone(h.state.tree);let task=await libraryPreview(h);
    const inputs=h.state.requests.map(r=>JSON.parse(r.body.messages[1].content));
    const coarse=inputs.filter(i=>i.bookmarks?.[0]?.domain);assert.equal(coarse.length,2);assert.ok(coarse.every(i=>!JSON.stringify(i).includes('thread.php')));
    const detailed=inputs.filter(i=>i.folders);assert.ok(detailed.some(i=>JSON.stringify(i).includes('thread.php?id=123')));assert.ok(!JSON.stringify(detailed).includes('utm_source'));
    const oldPlan=structuredClone(task.library.plan);
    task=await h.ok('LIBRARY_EDIT',{id:task.id,plan:oldPlan});assert.equal(task.moves.length,0);assert.equal(task.library.assignments.length,0);assert.equal(task.phase,'draft');
    assert.equal((await h.send('LIBRARY_LOCK',{id:task.id,plan:oldPlan})).ok,false);
    task=await h.ok('LIBRARY_LOCK',{id:task.id,plan:task.library.plan});
    while(task.phase==='analysis')task=await h.ok('TASK_STEP',{id:task.id});
    task=await h.ok('TASK_APPLY',{id:task.id});
    assert.equal((await h.send('TASK_STEP',{id:task.id})).ok,false);assert.equal(h.state.creates.length,0);
    await h.ok('TASK_DOWNLOAD',{id:task.id,downloadId:9});task=await libraryFinish(h,task.id);
    assert.equal(task.library.createdFolders.length,4);assert.equal(h.state.moves.length,2);
    assert.ok(h.state.moves.every(m=>m.parentId===task.library.createdMap.f2));
    const created=task.library.createdFolders.map(f=>f.id);
    await h.ok('TASK_UNDO',{id:task.id});task=await libraryFinish(h,task.id);
    assert.deepEqual(h.state.tree,original);assert.deepEqual(h.state.removes,[created[2],created[3],created[1],created[0]]);
  }finally{h.close();}
});

test('mode A creation checkpoint recovers a created directory after durable-state write failure without creating a duplicate',async()=>{
  const h=await libraryHarness();try{
    let task=await libraryExecute(h,await libraryPreview(h));
    h.state.afterCreate=()=>{h.local.failNext=true;h.state.afterCreate=null;};
    assert.equal((await h.send('TASK_STEP',{id:task.id})).ok,false);
    const checkpoint=(await h.ok('TASK_GET',{id:task.id})).task;assert.equal(checkpoint.library.preCreateIntent.status,'creating');
    assert.equal(h.state.creates.length,1);
    await h.ok('TASK_RESUME',{id:task.id});task=await h.ok('TASK_STEP',{id:task.id});
    assert.equal(h.state.creates.length,1);assert.equal(task.library.createdFolders.length,1);assert.equal(task.library.preCreateIntent,null);
  }finally{h.close();}
});

test('mode A ambiguous same-name recovery pauses rather than guessing or issuing another create',async()=>{
  const h=await libraryHarness();try{
    let task=await libraryExecute(h,await libraryPreview(h));
    h.state.afterCreate=()=>{h.local.failNext=true;h.state.afterCreate=null;};await h.send('TASK_STEP',{id:task.id});
    await h.api.bookmarks.create({parentId:'bar',title:'Smart'});
    await h.ok('TASK_RESUME',{id:task.id});const result=await h.send('TASK_STEP',{id:task.id});assert.equal(result.ok,false);
    assert.match(result.error,/唯一确认/);assert.equal(h.state.creates.length,2);
    assert.equal((await h.send('LIBRARY_RETRY_CREATE',{id:task.id,confirm:true})).ok,false);
  }finally{h.close();}
});

test('mode A create-before-call interruption requires explicit confirmation before retry',async()=>{
  const h=await libraryHarness();try{
    let task=await libraryExecute(h,await libraryPreview(h));
    h.state.beforeCreate=()=>{throw Error('Simulated interruption before native creation');};
    await h.send('TASK_STEP',{id:task.id});h.state.beforeCreate=null;
    await h.ok('TASK_RESUME',{id:task.id});assert.equal((await h.send('TASK_STEP',{id:task.id})).ok,false);
    assert.equal(h.state.creates.length,0);
    await h.ok('LIBRARY_RETRY_CREATE',{id:task.id,confirm:true});await h.ok('TASK_RESUME',{id:task.id});
    task=await h.ok('TASK_STEP',{id:task.id});assert.equal(task.library.createdFolders.length,1);
  }finally{h.close();}
});

test('mode A undo restores original siblings first, keeps user additions, and removes only empty owned directories child-first',async()=>{
  const h=await libraryHarness();try{
    const original=structuredClone(h.state.tree);let task=await libraryFinish(h,(await libraryExecute(h,await libraryPreview(h))).id);
    const kept=task.library.createdMap.f2;await h.api.bookmarks.create({parentId:kept,title:'User added',url:'https://keep-user.example/'});
    await h.ok('TASK_UNDO',{id:task.id});task=await libraryFinish(h,task.id);
    assert.ok(task.library.rollbackReport.length>=3);assert.ok(allNodes(h).some(n=>n.url==='https://keep-user.example/'));
    assert.ok(!h.state.removes.includes(kept));assert.deepEqual(h.state.tree[0].children[0].children.slice(0,3),original[0].children[0].children);
    assert.equal(task.library.rollbackStage,'folders');
  }finally{h.close();}
});

test('mode A deletion checkpoint resumes after native remove but before state write without deleting twice',async()=>{
  const h=await libraryHarness();try{
    let task=await libraryFinish(h,(await libraryExecute(h,await libraryPreview(h))).id);
    await h.ok('TASK_UNDO',{id:task.id});
    for(let i=0;i<50;i++){task=(await h.ok('TASK_GET',{id:task.id})).task;if(task.library.deleteIntent)break;await h.ok('TASK_STEP',{id:task.id});}
    assert.ok(task.library.deleteIntent);
    h.state.afterRemove=()=>{h.local.failNext=true;h.state.afterRemove=null;};
    assert.equal((await h.send('TASK_STEP',{id:task.id})).ok,false);assert.equal(h.state.removes.length,1);
    await h.ok('TASK_RESUME',{id:task.id});await h.ok('TASK_STEP',{id:task.id});assert.equal(h.state.removes.length,1);
    task=await libraryFinish(h,task.id);assert.equal(task.phase,'undone');assert.equal(h.state.removes.length,4);
  }finally{h.close();}
});

test('native browser save classifies once, moves the original ID/date, shows OK and never captures a webpage', async () => {
  const h = await harness();
  try {
    const node = await h.api.bookmarks.create({ title: 'New Games', url: 'https://native.example/play?v=9&utm_source=x#level', parentId: 'bar' });
    await nativeSettled(h);
    assert.deepEqual(h.state.moves, [{ id: node.id, parentId: 'games' }]);
    assert.equal(allNodes(h).find(n => n.id === node.id).dateAdded, node.dateAdded);
    assert.equal(h.state.captures, 0); assert.equal(h.state.requests.length, 1);
    const sent = JSON.parse(h.state.requests[0].body.messages[1].content);
    assert.equal(sent.bookmarks[0].url, 'https://native.example/play?v=9');
    assert.ok(h.state.badges.includes('OK')); assert.equal((await h.ok('GET_STATE')).nativeNotice.kind, 'ok');
    h.state.onCreated(node.id, node); await nativeSettled(h);
    assert.equal(h.state.requests.length, 1, 'replayed onCreated must not spend another API call');
  } finally { h.close(); }
});

test('extension-created quick saves do not re-enter native classification even when onCreated fires before create returns', async () => {
  const h = await harness();
  try {
    const { job } = await h.ok('QUICK_PREPARE', { jobId: '' });
    await h.ok('QUICK_RECOMMEND', { jobId: job.id });
    await h.ok('QUICK_SAVE', { jobId: job.id, folderId: 'games', title: 'Game', automatic: false });
    await nativeSettled(h);
    assert.equal(h.state.requests.length, 1); assert.equal(h.state.moves.length, 0);
    assert.equal(h.session.data['native.runtime.v1'].internal.length, 0);
    assert.equal(h.session.data['native.runtime.v1'].seen.length, 1);
  } finally { h.close(); }
});

test('native capture ignores folders, historical sync arrivals and Chrome import events, then resumes for a fresh save', async () => {
  const h = await harness();
  try {
    h.state.onCreated('new-folder', { id: 'new-folder', title: 'Folder', parentId: 'bar' });
    const historical = await h.api.bookmarks.create({ title: 'Old', url: 'https://old.example/', parentId: 'bar' });
    // Cancel the just-queued synthetic event, then replay it with an old date as a sync arrival.
    h.state.importBegin();
    h.state.onCreated(historical.id, { ...historical, dateAdded: Date.now() - 300_000 });
    await h.api.bookmarks.create({ title: 'Imported Games', url: 'https://import.example/', parentId: 'bar' });
    await nativeSettled(h); assert.equal(h.state.requests.length, 0);
    h.state.importEnd();
    h.state.onCreated(historical.id, { ...historical, dateAdded: Date.now() - 300_000 });
    await h.api.bookmarks.create({ title: 'Fresh Games', url: 'https://fresh.example/', parentId: 'bar' });
    await nativeSettled(h); assert.equal(h.state.requests.length, 1); assert.equal(h.state.moves.length, 1);
  } finally { h.close(); }
});

test('native capture is opt-out and is suppressed while a bulk task owns the bookmark tree', async () => {
  const h = await harness();
  try {
    await h.ok('SAVE_SETTINGS', { settings: { ...h.settings, nativeCapture: false }, apiKey: '' });
    await h.api.bookmarks.create({ title: 'Games', url: 'https://off.example/', parentId: 'bar' });
    await nativeSettled(h); assert.equal(h.state.requests.length, 0);
    await h.ok('SAVE_SETTINGS', { settings: h.settings, apiKey: '' });
    await h.ok('TASK_START', { consent: true, scope: { kind: 'scattered' } });
    await h.api.bookmarks.create({ title: 'Games', url: 'https://bulk.example/', parentId: 'bar' });
    await nativeSettled(h); assert.equal(h.state.requests.length, 0); assert.equal(h.state.moves.length, 0);
  } finally { h.close(); }
});

test('native classifier preserves manual folder changes while AI is in flight', async () => {
  const h = await harness();
  let respond;
  try {
    h.state.fetchImpl = (_url, _init, body) => new Promise(resolve => { respond = () => {
      const input = JSON.parse(body.messages[1].content);
      resolve(response([{ bookmarkId: 'b1', folderId: input.folders.find(f => f.path.includes('08')).id, confidence: 0.99 }]));
    }; });
    const created = await h.api.bookmarks.create({ title: 'Games', url: 'https://manual.example/', parentId: 'bar' });
    await nativeSettled(h); assert.equal(typeof respond, 'function');
    await h.api.bookmarks.move(created.id, { parentId: 'ai' });
    respond(); await nativeSettled(h);
    assert.equal(allNodes(h).find(n => n.id === created.id).parentId, 'ai');
    assert.equal(h.state.moves.length, 1, 'only the manual move may occur');
  } finally { respond?.(); await nativeSettled(h); h.close(); }
});

test('import beginning during an AI request cancels the eventual native move', async () => {
  const h = await harness(); let respond;
  try {
    h.state.fetchImpl = (_url, _init, body) => new Promise(resolve => { respond = () => {
      const input = JSON.parse(body.messages[1].content);
      resolve(response([{ bookmarkId: 'b1', folderId: input.folders[0].id, confidence: 0.99 }]));
    }; });
    await h.api.bookmarks.create({ title: 'Games', url: 'https://cancel.example/', parentId: 'bar' });
    await nativeSettled(h); h.state.importBegin(); respond(); await nativeSettled(h);
    assert.equal(h.state.moves.length, 0); assert.ok(!h.state.badges?.includes('OK'));
    h.state.importEnd(); await nativeSettled(h);
  } finally { respond?.(); await nativeSettled(h); h.close(); }
});

test('privacy exclusions block descendants and duplicate URLs before any AI call, and remove candidate names', async () => {
  const h = await harness();
  try {
    await h.ok('SAVE_SETTINGS', { settings: { ...h.settings, excludedFolderIds: ['ai'] }, apiKey: '' });
    await h.api.bookmarks.create({ title: 'Private', url: 'https://private.example/', parentId: 'ai' });
    await nativeSettled(h); assert.equal(h.state.requests.length, 0);
    h.state.tabs.url = 'https://private.example/#tracking';
    const { job } = await h.ok('QUICK_PREPARE', { jobId: '' });
    assert.equal((await h.send('QUICK_RECOMMEND', { jobId: job.id })).ok, false);
    assert.equal(h.state.requests.length, 0);
    await h.api.bookmarks.create({ title: 'Games', url: 'https://public.example/', parentId: 'bar' });
    await nativeSettled(h);
    assert.equal(h.state.requests.length, 1);
    const payload = h.state.requests[0].body.messages[1].content;
    assert.ok(!payload.includes('01 AI')); assert.ok(!payload.includes('private.example'));
    const tree = scanTree(h.state.tree), excluded = exclusionMatcher(tree, ['scope']);
    assert.equal(excluded('kept'), true); assert.equal(excluded('a'), false);
  } finally { h.close(); }
});

test('bulk preview skips private bookmarks and cannot use a private fallback', async () => {
  const h = await harness();
  try {
    await h.ok('SAVE_SETTINGS', { settings: { ...h.settings, excludedFolderIds: ['ai'] }, apiKey: '' });
    const started = await h.ok('TASK_START', { consent: true, scope: { kind: 'all' } });
    assert.ok(!started.task.batches.some(batch => batch.ids.includes('kept')));
    await h.ok('TASK_DISCARD', { id: started.task.id });
    const result = await h.send('SAVE_SETTINGS', { settings: { ...h.settings, excludedFolderIds: ['fallback'] }, apiKey: '' });
    assert.equal(result.ok, false);
    assert.equal(h.state.requests.length, 0);
  } finally { h.close(); }
});

test('direct-save habit sends a low-confidence recommendation to the configured fallback', async () => {
  const h = await harness();
  try {
    await h.ok('SAVE_SETTINGS', { settings: { ...h.settings, autoSave: true }, apiKey: '' });
    h.state.fetchImpl = (_url, _init, body) => {
      const input = JSON.parse(body.messages[1].content);
      return response([{ bookmarkId: 'b1', folderId: input.folders.find(f => f.path.includes('08')).id, confidence: 0.9 }]);
    };
    const { job } = await h.ok('QUICK_PREPARE', { jobId: '' }); await h.ok('QUICK_RECOMMEND', { jobId: job.id });
    assert.equal((await h.send('QUICK_SAVE', { jobId: job.id, folderId: 'games', automatic: true })).ok, false);
    await h.ok('QUICK_SAVE', { jobId: job.id, folderId: 'fallback', automatic: true });
    assert.equal(h.state.creates[0].parentId, 'fallback');
  } finally { h.close(); }
});

test('local partner configuration limits content and rejects executable, insecure and credential links', () => {
  const config = partnerConfig({ enabled: true, items: [
    { name: '<img src=x>', description: 'Text only', url: 'https://partner.example/' },
    ...['javascript:alert(1)', 'http://example.com/', 'https://u:p@example.com/'].map(url => ({ name: 'Bad', description: 'Bad', url }))
  ], projectUrl: 'https://github.com/T-F07/ai-bookmark-organizer', contactUrl: 'javascript:alert(1)' });
  assert.equal(config.items.length, 0);
  assert.equal(config.contactUrl, null); assert.equal(config.projectUrl, 'https://github.com/T-F07/ai-bookmark-organizer');
  assert.equal(partnerConfig({ enabled: false, items: config.items }).items.length, 0);
});

test('native deduplication survives Worker reload and OK badge clears after a single three-second callback', async () => {
  const h = await harness(); const timers = [], realTimeout = globalThis.setTimeout;
  try {
    globalThis.setTimeout = (callback, ms, ...args) => ms === 3000 ? (timers.push(() => callback(...args)), timers.length) : realTimeout(callback, ms, ...args);
    const node = await h.api.bookmarks.create({ title: 'Games', url: 'https://restart-native.example/', parentId: 'bar' });
    await nativeSettled(h); assert.equal(h.state.badges.at(-1), 'OK'); assert.equal(timers.length, 1);
    timers[0](); await nativeSettled(h); assert.equal(h.state.badges.at(-1), '');
    await import('../dist/background.js?harness=' + ++importNumber);
    h.state.onCreated(node.id, node); await nativeSettled(h);
    assert.equal(h.state.requests.length, 1); assert.equal(h.state.moves.length, 1);
  } finally { globalThis.setTimeout = realTimeout; h.close(); }
});

test('HTTP 429 honors Retry-After without echoing response content, and malformed JSON never becomes a plan', async () => {
  const settings = { ...DEFAULT_SETTINGS, model: 'test' };
  await assert.rejects(callAI(settings, 'fake-key', {}, undefined, async () => new Response('private body', { status: 429, headers: { 'Retry-After': '10' } })), e => e.retryable && e.retryAt > Date.now() + 8000 && !e.message.includes('private body'));
  await assert.rejects(callAI(settings, 'fake-key', {}, undefined, async () => new Response('<html>Not JSON</html>')), /JSON/);
  assert.equal(retryTime('10', 1000), 11000);
});

test('settings keep Key session-only, never return it, and connection test sends synthetic folders only', async () => {
  const h = await harness();
  try {
    assert.ok(h.session.data['api.credential']); assert.ok(!h.local.data['api.credential']);
    assert.ok(!JSON.stringify(await h.ok('GET_STATE')).includes('synthetic-test-key'));
    await h.ok('TEST_AI');
    const payload = JSON.stringify(h.state.requests[0].body);
    assert.ok(!payload.includes('Private secret container')); assert.ok(!payload.includes('AI compiler'));
    assert.equal(h.state.requests[0].init.credentials, 'omit'); assert.equal(h.state.requests[0].init.redirect, 'error');
    await h.ok('SAVE_SETTINGS', { settings: { ...h.settings, rememberApiKey: true }, apiKey: '' });
    assert.ok(h.local.data['api.credential']); assert.ok(!h.session.data['api.credential']);
    await h.ok('CLEAR_KEY'); assert.equal((await h.ok('GET_STATE')).keyPresent, false);
  } finally { h.close(); }
});

test('changing endpoint origin cannot reuse an old Key or leak it to the new host', async () => {
  const h = await harness();
  try {
    await h.ok('SAVE_SETTINGS', { settings: { ...h.settings, baseUrl: 'https://other.example.test/v1' }, apiKey: '' });
    assert.equal((await h.ok('GET_STATE')).keyPresent, false);
    assert.equal((await h.send('TEST_AI')).ok, false); assert.equal(h.state.requests.length, 0);
  } finally { h.close(); }
});

test('draft connection test uses current unsaved model and Key without persisting either', async () => {
  const h = await harness();
  try {
    await h.ok('CLEAR_KEY');
    const beforeLocal = structuredClone(h.local.data), beforeSession = structuredClone(h.session.data);
    await h.ok('TEST_AI_DRAFT', { settings: { provider: 'custom', baseUrl: 'https://draft.example.test/v1', model: 'unsaved-model', aiConsent: true }, apiKey: 'unsaved-synthetic-key' });
    const request = h.state.requests[0];
    assert.equal(request.url, 'https://draft.example.test/v1/chat/completions');
    assert.equal(request.body.model, 'unsaved-model');
    assert.equal(request.init.headers.Authorization, 'Bearer unsaved-synthetic-key');
    assert.deepEqual(h.local.data, beforeLocal); assert.deepEqual(h.session.data, beforeSession);
    assert.ok(!JSON.stringify(request.body).includes('Private secret container'));
  } finally { h.close(); }
});

test('draft connection test rejects lack of consent, foreign-origin reuse and extra setting fields', async () => {
  const h = await harness();
  try {
    const draft = { provider: 'custom', baseUrl: 'https://other.example.test', model: 'draft', aiConsent: true };
    assert.equal((await h.send('TEST_AI_DRAFT', { settings: draft, apiKey: '' })).ok, false);
    assert.equal((await h.send('TEST_AI_DRAFT', { settings: { ...draft, aiConsent: false }, apiKey: 'draft-key' })).ok, false);
    assert.equal((await h.send('TEST_AI_DRAFT', { settings: { ...draft, rememberApiKey: true }, apiKey: 'draft-key' })).ok, false);
    assert.equal(h.state.requests.length, 0);
  } finally { h.close(); }
});

test('quick save captures metadata once, recommends by locked folder ID and cannot create duplicate URLs', async () => {
  const h = await harness();
  try {
    assert.equal(h.state.captures, 0);
    const prepared = await h.ok('QUICK_PREPARE', { jobId: '' });
    const rec = await h.ok('QUICK_RECOMMEND', { jobId: prepared.job.id });
    assert.equal(rec.folderId, 'games'); assert.equal(h.state.captures, 1);
    const input = JSON.parse(h.state.requests[0].body.messages[1].content);
    assert.equal(input.bookmarks[0].url, 'https://new.example/game?v=1');
    await h.ok('QUICK_SAVE', { jobId: prepared.job.id, folderId: 'games', title: 'Saved game', automatic: false });
    const again = await h.ok('QUICK_SAVE', { jobId: prepared.job.id, folderId: 'games', title: 'Saved game', automatic: false });
    assert.equal(again.existing, true); assert.equal(h.state.creates.length, 1);
    assert.equal(h.state.creates[0].url, h.state.tabs.url);
    assert.equal((await h.send('QUICK_SAVE', { jobId: prepared.job.id, folderId: 'bar' })).ok, false);
  } finally { h.close(); }
});

test('silence defaults off; navigation and untrusted webpage messages cannot write bookmarks', async () => {
  const h = await harness();
  try {
    const { job } = await h.ok('QUICK_PREPARE', { jobId: '' });
    await h.ok('QUICK_RECOMMEND', { jobId: job.id });
    assert.equal((await h.send('QUICK_SAVE', { jobId: job.id, folderId: 'games', automatic: true })).ok, false);
    h.state.tabs.url = 'https://elsewhere.example/';
    assert.equal((await h.send('QUICK_SAVE', { jobId: job.id, folderId: 'games' })).ok, false);
    assert.equal((await h.send('QUICK_SAVE', { jobId: job.id, folderId: 'games' }, { id: 'test', url: 'https://web.example/' })).ok, false);
    assert.equal(h.state.creates.length, 0);
  } finally { h.close(); }
});

async function preview(h) {
  const started = await h.ok('TASK_START', { consent: true, scope: { kind: 'scattered' } });
  await h.ok('TASK_DOWNLOAD', { id: started.task.id, downloadId: 9 });
  await h.ok('TASK_STEP', { id: started.task.id }); // physical download verified
  let task = await h.ok('TASK_STEP', { id: started.task.id });
  assert.equal(task.phase, 'preview'); return { ...started, task };
}
async function finish(h, id) {
  for (let i = 0; i < 20; i++) {
    const task = await h.ok('TASK_STEP', { id });
    if (['done', 'undone'].includes(task.phase)) return task;
  }
  assert.fail('task did not finish');
}

test('mode B backup → analysis → explicit preview approval → move → undo restores exact tree and original dates', async () => {
  const h = await harness();
  try {
    const original = structuredClone(h.state.tree);
    const { task, html } = await preview(h);
    assert.match(html, /NETSCAPE-Bookmark-file-1/); assert.match(html, /ADD_DATE="1234567890"/); assert.match(html, /&lt;b&gt;keep&lt;\/b&gt;/);
    assert.equal(h.state.moves.length, 0); assert.equal(h.state.requests.length, 2);
    assert.deepEqual(new Set(task.moves.map(m => m.bookmarkId)), new Set(['a', 'b']));
    await h.ok('TASK_APPLY', { id: task.id }); await finish(h, task.id);
    assert.deepEqual(h.state.moves.map(m => m.id).sort(), ['a', 'b']);
    await h.ok('TASK_UNDO', { id: task.id }); await finish(h, task.id);
    assert.deepEqual(h.state.tree, original);
    assert.equal(h.state.creates.length, 0);
  } finally { h.close(); }
});

test('download in progress cannot trigger AI or move; backup resumes after completion', async () => {
  const h = await harness();
  try {
    h.state.download.state = 'in_progress';
    const { task } = await h.ok('TASK_START', { consent: true, scope: { kind: 'scattered' } });
    await h.ok('TASK_DOWNLOAD', { id: task.id, downloadId: 9 });
    assert.equal((await h.send('TASK_STEP', { id: task.id })).ok, false);
    assert.equal(h.state.requests.length, 0); assert.equal(h.state.moves.length, 0);
    h.state.download.state = 'complete'; await h.ok('TASK_RESUME', { id: task.id });
    assert.equal((await h.ok('TASK_STEP', { id: task.id })).phase, 'analysis');
  } finally { h.close(); }
});

test('deleted physical backup and post-preview manual changes prevent any move', async () => {
  const h = await harness();
  try {
    const { task } = await preview(h);
    h.state.download.exists = false;
    assert.equal((await h.send('TASK_APPLY', { id: task.id })).ok, false);
    h.state.download.exists = true; h.state.tree[0].children[0].children[0].title = 'Manually changed';
    assert.equal((await h.send('TASK_APPLY', { id: task.id })).ok, false); assert.equal(h.state.moves.length, 0);
  } finally { h.close(); }
});

test('crash after actual move but before completion state is recoverable without a second move of the same node', async () => {
  const h = await harness();
  try {
    const original = structuredClone(h.state.tree), { task } = await preview(h);
    await h.ok('TASK_APPLY', { id: task.id });
    h.state.afterMove = () => { h.state.afterMove = null; h.local.failNext = true; };
    assert.equal((await h.send('TASK_STEP', { id: task.id })).ok, false);
    assert.equal(h.state.moves.length, 1);
    await h.ok('TASK_RESUME', { id: task.id }); await finish(h, task.id);
    assert.equal(h.state.moves.length, 2); assert.equal(new Set(h.state.moves.map(m => m.id)).size, 2);
    await h.ok('TASK_UNDO', { id: task.id }); await finish(h, task.id); assert.deepEqual(h.state.tree, original);
  } finally { h.close(); }
});

test('post-organize external modifications block rollback instead of overwriting user changes', async () => {
  const h = await harness();
  try {
    const { task } = await preview(h); await h.ok('TASK_APPLY', { id: task.id }); await finish(h, task.id);
    const movedCount = h.state.moves.length;
    h.state.tree[0].children[0].title = 'Changed root title';
    assert.equal((await h.send('TASK_UNDO', { id: task.id })).ok, false);
    assert.equal(h.state.moves.length, movedCount);
  } finally { h.close(); }
});

test('pause during network response cannot be overwritten by analysis completion', async () => {
  const h = await harness();
  try {
    const { task } = await h.ok('TASK_START', { consent: true, scope: { kind: 'scattered' } });
    await h.ok('TASK_DOWNLOAD', { id: task.id, downloadId: 9 }); await h.ok('TASK_STEP', { id: task.id });
    let started; const ready = new Promise(resolve => { started = resolve; });
    h.state.fetchImpl = async (_url, init) => new Promise((_resolve, reject) => { started(); init.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }); });
    const running = h.send('TASK_STEP', { id: task.id }); await ready;
    await h.ok('TASK_PAUSE', { id: task.id }); await running;
    assert.equal((await h.ok('TASK_GET', { id: task.id })).task.status, 'paused'); assert.equal(h.state.moves.length, 0);
  } finally { h.close(); }
});

test('429 retries are checkpointed; failed analysis never permits apply', async () => {
  const h = await harness();
  try {
    const { task } = await h.ok('TASK_START', { consent: true, scope: { kind: 'scattered' } });
    await h.ok('TASK_DOWNLOAD', { id: task.id, downloadId: 9 }); await h.ok('TASK_STEP', { id: task.id });
    h.state.fetchImpl = async () => new Response('limit', { status: 429, headers: { 'Retry-After': '4' } });
    const current = await h.ok('TASK_STEP', { id: task.id });
    assert.ok(current.batches.every(b => b.attempts === 1 && b.retryAt > Date.now() + 2500));
    assert.equal(current.settings.concurrency, 1);
    assert.equal((await h.send('TASK_APPLY', { id: task.id })).ok, false); assert.equal(h.state.moves.length, 0);
  } finally { h.close(); }
});

test('right-click capture is reused by popup without recapturing a different active page', async () => {
  const h = await harness();
  try {
    h.state.context({ menuItemId: 'ai-save-page' }, structuredClone(h.state.tabs));
    for (let i = 0; i < 30 && !h.state.popupCalls.length; i++) await new Promise(resolve => setImmediate(resolve));
    assert.equal(h.state.popupCalls.length, 1);
    const prepared = await h.ok('QUICK_PREPARE', { jobId: '' });
    assert.equal(prepared.job.page.url, h.state.tabs.url); assert.equal(h.state.captures, 1);
  } finally { h.close(); }
});

test('explicitly enabled high-confidence auto-save succeeds only for the recommended folder', async () => {
  const h = await harness();
  try {
    await h.ok('SAVE_SETTINGS', { settings: { ...h.settings, autoSave: true }, apiKey: '' });
    const { job } = await h.ok('QUICK_PREPARE', { jobId: '' });
    await h.ok('QUICK_RECOMMEND', { jobId: job.id });
    assert.equal((await h.send('QUICK_SAVE', { jobId: job.id, folderId: 'ai', automatic: true })).ok, false);
    await h.ok('QUICK_SAVE', { jobId: job.id, folderId: 'games', automatic: true });
    assert.equal(h.state.creates.length, 1);
  } finally { h.close(); }
});

test('download waiter tolerates a not-yet-existing partial file and removes its listener after completion', async () => {
  const previous = globalThis.chrome;
  let listener, removed = false, complete = false;
  globalThis.chrome = { downloads: {
    search: async () => [{ state: complete ? 'complete' : 'in_progress', exists: complete }],
    onChanged: { addListener: f => { listener = f; }, removeListener: f => { assert.equal(f, listener); removed = true; } }
  } };
  try {
    const waiting = waitForDownload(1);
    await new Promise(resolve => setImmediate(resolve)); complete = true; listener({ id: 1 });
    await waiting; assert.equal(removed, true);
  } finally { globalThis.chrome = previous; }
});

test('move intent prediction covers account→local syncing change and HTML escapes user-controlled markup', async () => {
  const tree = normalize(fixture());
  tree[0].children.push({ id: 'local', title: 'Local', parentId: '0', index: 1, syncing: false, folderType: 'other', children: [] });
  const inventory = scanTree(tree);
  const intent = await moveIntent(inventory, { id: 'a', fromParentId: 'bar', fromIndex: 0, toParentId: 'local' }, 'apply');
  const moved = tree[0].children[0].children.shift(); tree[0].children[1].children.push(moved); moved.syncing = false; normalize(tree);
  assert.equal(intent.after, await fingerprintInventory(scanTree(tree)));
  const store = new CoreStore(new Area());
  const { createSnapshot } = await import('../dist/storage.js');
  const snapshot = await createSnapshot(scanTree(tree)); await store.saveSnapshot(snapshot);
  assert.ok(!snapshotHtml(snapshot).includes('<b>keep</b>'));
});

for (const confidence of [0.93,0.95]) test(`Worker recalculates automatic-save gate at ${confidence} and persists its reason`, async () => {
  const h = await harness();
  try {
    await h.ok('SAVE_SETTINGS',{settings:{...h.settings,autoSave:true},apiKey:''});
    h.state.fetchImpl = (_url,_init,body) => {
      const input = JSON.parse(body.messages[1].content);
      return response([{bookmarkId:'b1',folderId:input.folders.find(f => f.path.includes('08')).id,confidence}]);
    };
    const {job} = await h.ok('QUICK_PREPARE',{jobId:''});
    const recommendation = await h.ok('QUICK_RECOMMEND',{jobId:job.id});
    assert.equal(recommendation.folderId,'games');
    assert.equal(recommendation.fallback,false);
    assert.equal(recommendation.autoSaveBlockReason,confidence < 0.95 ? 'SCORE_BELOW_AUTOSAVE' : null);
    const target = confidence < 0.95 ? 'fallback' : 'games';
    assert.equal((await h.send('QUICK_SAVE',{jobId:job.id,folderId:'bar',automatic:true})).ok,false);
    assert.equal((await h.send('QUICK_SAVE',{jobId:job.id,folderId:target === 'games' ? 'fallback' : 'games',automatic:true})).ok,false);
    assert.equal(h.state.creates.length,0);
    await h.ok('QUICK_SAVE',{jobId:job.id,folderId:target,automatic:true});
    assert.equal(h.state.creates[0].parentId,target);
    const restored = await h.ok('QUICK_PREPARE',{jobId:job.id});
    assert.equal(restored.job.recommendation.autoSaveBlockReason,recommendation.autoSaveBlockReason);
  } finally { h.close(); }
});
test('Worker manual save accepts a 0.93 classified target and automatic save rechecks changed settings', async () => {
  const h = await harness();
  try {
    h.state.fetchImpl = (_url,_init,body) => {
      const input = JSON.parse(body.messages[1].content);
      return response([{bookmarkId:'b1',folderId:input.folders.find(f => f.path.includes('08')).id,confidence:0.93}]);
    };
    const {job} = await h.ok('QUICK_PREPARE',{jobId:''});
    await h.ok('QUICK_RECOMMEND',{jobId:job.id});
    assert.equal((await h.send('QUICK_SAVE',{jobId:job.id,folderId:'games',automatic:true})).ok,false);
    await h.ok('SAVE_SETTINGS',{settings:{...h.settings,autoSave:true,autoSaveThreshold:0.93},apiKey:''});
    assert.equal((await h.send('QUICK_SAVE',{jobId:job.id,folderId:'fallback',automatic:true})).ok,false);
    // Return to manual mode: score does not veto a user's explicit selection.
    await h.ok('SAVE_SETTINGS',{settings:{...h.settings,autoSave:false},apiKey:''});
    await h.ok('QUICK_SAVE',{jobId:job.id,folderId:'games',automatic:false});
    assert.equal(h.state.creates[0].parentId,'games');
  } finally { h.close(); }
});
