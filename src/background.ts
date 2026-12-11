import { scanTree, selectBookmarks, fingerprintInventory } from './bookmarks.js';
import { CoreStore, validateSettings } from './storage.js';
import { endpointFor, classify, libraryAnalysis } from './ai.js';
import { snapshotHtml } from './backup.js';
import { analysisStep, configuredPolicy, mutationStep, startTask, webPackages, acceptWebResult } from './organize.js';
import { decideAutoSave, assertLockedMove, createLockedPolicy, assertUrlPrivacy } from './policy.js';
import { NativeBookmarks } from './native.js';
import { startLibrary, libraryMutation, editLibrary, validateLibraryPlan, validateLibraryAssignments, beginLibraryUndo, confirmCreateRetry } from './build-library.js';
import type { IndexedNode, OrganizeTask, QuickJob, Scope, Settings } from './types.js';

const store = new CoreStore(chrome.storage.local);
const native = new NativeBookmarks(store, authorizeAI, exclusive);
native.install();
const controllers = new Map<string, AbortController>();
const stepping = new Set<string>();
let writeQueue: Promise<void> = Promise.resolve();
function exclusive<T>(work: () => Promise<T>): Promise<T> {
  const result = writeQueue.then(work); writeQueue = result.then(() => undefined, () => undefined); return result;
}
const errorText = (e: unknown): string => e instanceof Error ? e.message : '操作失败。';
const text = (v: unknown): string => { if (typeof v !== 'string' || v.length > 8192) throw new Error('参数无效。'); return v; };
async function inventory() { return scanTree(await chrome.bookmarks.getTree()); }
async function credential(settings: Settings): Promise<string> {
  for (const area of [chrome.storage.session, chrome.storage.local]) {
    const c = (await area.get('api.credential'))['api.credential'] as { origin: string; value: string } | undefined;
    if (c?.origin === endpointFor(settings.baseUrl).origin && typeof c.value === 'string') return c.value;
  }
  return '';
}
async function authorizeAI(s: Settings, suppliedKey = ''): Promise<string> {
  if (!s.aiConsent) throw new Error('请先在设置页同意发送所选页面信息。');
  if (!await chrome.permissions.contains({ origins: [endpointFor(s.baseUrl).origin] })) throw new Error('请在设置页授权模型域名。');
  if (/[\r\n]/.test(suppliedKey)) throw new Error('API Key 含非法换行。');
  const key = suppliedKey || await credential(s);
  if (!key || !s.model.trim()) throw new Error('请先填写模型和 API Key；会话 Key 在退出浏览器后清除。');
  return key;
}
async function setupMenu(): Promise<void> {
  await chrome.contextMenus.removeAll();
  chrome.contextMenus.create({ id: 'ai-save-page', title: chrome.i18n?.getMessage?.('contextMenuSave') || 'AI Smart Save', contexts: ['page'], documentUrlPatterns: ['https://*/*', 'http://*/*'] });
}
chrome.runtime.onInstalled.addListener(() => {
  void setupMenu().catch(() => undefined);
  if (typeof chrome.storage.local.setAccessLevel === 'function') void chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }).catch(() => undefined);
});
async function getJob(id: string): Promise<QuickJob> {
  const jobs = (await chrome.storage.session.get('quick.jobs'))['quick.jobs'] as QuickJob[] | undefined;
  const job = jobs?.find(j => j.id === id && Date.now() - j.createdAt < 600_000);
  if (!job) throw new Error('收藏预览已过期，请重新打开扩展。'); return job;
}
async function putJob(job: QuickJob): Promise<void> {
  const jobs = (await chrome.storage.session.get('quick.jobs'))['quick.jobs'] as QuickJob[] | undefined;
  await chrome.storage.session.set({ 'quick.jobs': [job, ...(jobs ?? []).filter(j => j.id !== job.id && Date.now() - j.createdAt < 600_000)].slice(0, 3) });
}
async function capture(tab: chrome.tabs.Tab): Promise<QuickJob> {
  if (tab.id === undefined || !tab.url || !/^https?:\/\//i.test(tab.url)) throw new Error('请在普通 HTTP(S) 网页触发收藏。');
  let description = '';
  try {
    const results = await chrome.scripting.executeScript({ target: { tabId: tab.id }, world: 'ISOLATED', func: () => ({
      url: location.href, title: document.title,
      description: (document.querySelector<HTMLMetaElement>('meta[name="description"]')?.content ?? document.querySelector<HTMLMetaElement>('meta[property="og:description"]')?.content ?? '').slice(0, 800)
    }) });
    const page = results[0]?.result;
    if (page?.url === tab.url) { tab.title = page.title; description = page.description; }
  } catch { /* Metadata unavailable: use activeTab title/URL only. */ }
  if ((await chrome.tabs.get(tab.id)).url !== tab.url) throw new Error('页面已跳转，请重新触发。');
  const job: QuickJob = { id: crypto.randomUUID(), tabId: tab.id, createdAt: Date.now(), page: { title: (tab.title || new URL(tab.url).hostname).slice(0, 500), url: tab.url, description } };
  await exclusive(() => putJob(job)); return job;
}
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== 'ai-save-page' || !tab) return;
  void (async () => {
    const job = await capture(tab);
    await chrome.storage.session.set({ 'quick.pending': { id: job.id, tabId: job.tabId, at: Date.now() } });
    try { await chrome.action.openPopup({ windowId: tab.windowId }); }
    catch { await chrome.windows.create({ url: chrome.runtime.getURL('ui/index.html?job=' + encodeURIComponent(job.id)), type: 'popup', width: 470, height: 650 }); }
  })().catch(() => { void chrome.action.setBadgeText({ text: '!' }); });
});
async function checkedDownload(task: OrganizeTask): Promise<boolean> {
  if (task.downloadId === null || !await chrome.permissions.contains({ permissions: ['downloads'] })) return false;
  const item = (await chrome.downloads.search({ id: task.downloadId }))[0];
  if (!item || item.exists === false || item.state === 'interrupted') throw new Error('HTML 备份不可用，禁止移动。');
  return item.state === 'complete';
}
async function stepTask(id: string): Promise<OrganizeTask> {
  if (stepping.has(id)) throw new Error('任务正在执行，请稍候。');
  stepping.add(id);
  try {
    let task = await store.getTask(id);
    if (task.status !== 'active') return task;
    if(task.source==='web' && ['taxonomy','analysis'].includes(task.phase)) return store.updateTask(id,t=>{t.status='paused';});
    if (task.library) {
      if (task.phase === 'taxonomy' || task.phase === 'analysis') {
        const key = await authorizeAI(task.settings), controller = new AbortController(); controllers.set(id, controller);
        return await libraryAnalysis(store, chrome.bookmarks, task, key, controller.signal);
      }
      return await exclusive(async () => {
        const current = await store.getTask(id);
        if (current.status !== 'active') return current;
        if (current.phase === 'backup') {
          if (!await checkedDownload(current) || !(await store.listSnapshots()).some(s => s.taskId === id)) throw new Error('双重备份未完成。');
          if (await fingerprintInventory(await inventory()) !== current.baseline) throw new Error('备份前书签已改变，禁止执行。');
          current.backupComplete = true; current.phase = 'apply'; await store.saveTask(current); return current;
        }
        if (current.phase === 'apply' || current.phase === 'undo') {
          if (current.phase === 'apply' && !await checkedDownload(current)) throw new Error('物理备份已不可用，禁止继续写入。');
          return libraryMutation(store, chrome.bookmarks, current);
        }
        return current;
      });
    }
    if (task.phase === 'backup') {
      if (!await checkedDownload(task)) throw new Error('请先完成 HTML 备份下载。');
      task = await store.updateTask(id, t => { t.backupComplete = true; t.phase = t.source==='web' ? 'apply' : 'analysis'; });
    } else if (task.phase === 'analysis') {
      const key = await authorizeAI(task.settings);
      const controller = new AbortController(); controllers.set(id, controller);
      task = await analysisStep(store, chrome.bookmarks, task, key, controller.signal);
    } else if (task.phase === 'apply' || task.phase === 'undo') {
      task = await exclusive(async () => { const t = await store.getTask(id); return t.status === 'active' ? mutationStep(store, chrome.bookmarks, t) : t; });
    }
    return task;
  } catch (e) {
    await exclusive(async () => {
      const t = await store.getTask(id);
      if (t.status !== 'paused') { t.status = 'error'; t.error = errorText(e); await store.saveTask(t); }
    });
    throw e;
  } finally { stepping.delete(id); controllers.delete(id); }
}
async function route(r: Record<string, unknown>): Promise<unknown> {
  const type = r.type;
  if (type === 'CORE_SCAN' || type === 'GET_STATE') {
    const tree = await inventory(), snapshots = await store.listSnapshots();
    const stats = { total: tree.bookmarks.length, classifiable: selectBookmarks(tree, { kind: 'all' }).length, scattered: selectBookmarks(tree, { kind: 'scattered' }).length, recent: selectBookmarks(tree, { kind: 'recent' }).length, snapshots: snapshots.length };
    const folders = tree.folders.filter(f => f.writable && !f.systemRoot).map(({ id, path, parentId }) => ({ id, path, parentId }));
    if (type === 'CORE_SCAN') return { ...stats, folders, warnings: tree.warnings };
    const settings = await store.getSettings();
    return { stats, folders, libraryParents: tree.folders.filter(f => f.writable).map(({id,path,parentId}) => ({id,path,parentId})), settings, nativeCaptureSupported: native.supportsCapture(), keyPresent: Boolean(await credential(settings)), tasks: await store.listTasks(), nativeNotice: await native.notice() };
  }
  if (type === 'ENSURE_MENU') { await setupMenu(); return true; }
  if (type === 'CLEAR_KEY') { native.cancel(); await chrome.storage.local.remove('api.credential'); await chrome.storage.session.remove('api.credential'); return true; }
  if (type === 'SAVE_SETTINGS') return exclusive(async () => {
    const s = validateSettings(r.settings), previous = await store.getSettings();
    if ((await store.listTasks()).some(t => !['done', 'undone'].includes(t.phase)) && JSON.stringify(s) !== JSON.stringify(previous)) throw new Error('先结束或撤销当前任务，再修改配置。');
    if (s.fallbackFolderId) configuredPolicy(await inventory(), s);
    const supplied = text(r.apiKey ?? '').trim();
    if (/[\r\n]/.test(supplied)) throw new Error('API Key 含非法换行。');
    const key = supplied || await credential(s);
    if(key && !await chrome.permissions.contains({origins:[endpointFor(s.baseUrl).origin]}))throw new Error('API 域名授权未通过。');
    if (key) {
      await (s.rememberApiKey ? chrome.storage.local : chrome.storage.session).set({ 'api.credential': { origin: endpointFor(s.baseUrl).origin, value: key } });
      await (s.rememberApiKey ? chrome.storage.session : chrome.storage.local).remove('api.credential');
    }
    await store.saveSettings(s); native.cancel(); await setupMenu(); return { keyPresent: Boolean(key) };
  });
  if (type === 'TEST_AI' || type === 'TEST_AI_DRAFT' || type === 'QUICK_RECOMMEND') {
    const saved = await store.getSettings();
    let s = saved;
    if (type === 'TEST_AI_DRAFT') {
      const draft = r.settings;
      if (!draft || typeof draft !== 'object' || Array.isArray(draft) || Object.keys(draft).some(k => !['provider', 'baseUrl', 'model', 'aiConsent'].includes(k))) throw new Error('测试配置无效。');
      s = validateSettings({ ...saved, ...draft });
    }
    const key = await authorizeAI(s, type === 'TEST_AI_DRAFT' ? text(r.apiKey ?? '').trim() : '');
    const job = type === 'QUICK_RECOMMEND' ? await getJob(text(r.jobId)) : null;
    const tree = job ? await inventory() : scanTree([{ id: '0', title: '', children: [{ id: 'bar', title: 'Synthetic bar', folderType: 'bookmarks-bar', children: [{ id: 'test-folder', title: 'Synthetic folder', children: [] }] }] }]);
    const policy = job ? configuredPolicy(tree, s) : createLockedPolicy(tree, ['test-folder'], 'test-folder');
    const fake: IndexedNode = { ...tree.nodes[0]!, id: 'quick-input', parentId: policy.fallbackFolderId, title: job?.page.title ?? 'Synthetic connection test', url: job?.page.url ?? 'https://example.com/', writable: true, systemRoot: false };
    const moves = await classify(s, key, { ...tree, nodes: [...tree.nodes, fake], bookmarks: [...tree.bookmarks, fake] }, policy, [fake], job?.page);
    if (!job) return true;
    const m = moves[0]!;
    const recommendation = { folderId: m.targetFolderId, confidence: m.confidence, fallback: m.fallback };
    const { autoSaveBlockReason } = decideAutoSave({ ...recommendation, fallbackFolderId: s.fallbackFolderId, autoSaveThreshold: s.autoSaveThreshold });
    job.recommendation = { ...recommendation, autoSaveBlockReason };
    await exclusive(() => putJob(job)); return job.recommendation;
  }
  if (type === 'QUICK_PREPARE') {
    let job: QuickJob;
    if (typeof r.jobId === 'string' && r.jobId) job = await getJob(r.jobId);
    else {
      const tab = (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
      if (!tab) throw new Error('找不到当前标签页。');
      const p = (await chrome.storage.session.get('quick.pending'))['quick.pending'] as { id: string; tabId: number; at: number } | undefined;
      job = p && p.tabId === tab.id && Date.now() - p.at < 60_000 ? await getJob(p.id) : await capture(tab);
      await chrome.storage.session.remove('quick.pending');
    }
    const settings = await store.getSettings(), tree = await inventory(), existing = await chrome.bookmarks.search({ url: job.page.url });
    let candidates: readonly string[] = [];
    try { candidates = configuredPolicy(tree, settings).candidateFolderIds; } catch { /* Show setup requirement. */ }
    return { job, settings, nativeCaptureSupported: native.supportsCapture(), keyPresent: Boolean(await credential(settings)), existing: existing[0] ?? null, nativeNotice: await native.notice(), folders: tree.folders.filter(f => candidates.includes(f.id)).map(({ id, path }) => ({ id, path })) };
  }
  if (type === 'QUICK_SAVE') return exclusive(async () => {
    if ((await store.listTasks()).some(t => !['done', 'undone'].includes(t.phase))) throw new Error('请先结束批量任务，再快存新书签。');
    const job = await getJob(text(r.jobId)), s = await store.getSettings(), tree = await inventory(), policy = configuredPolicy(tree, s), folderId = text(r.folderId);
    if (!policy.candidateFolderIds.includes(folderId) || !tree.folders.some(f => f.id === folderId && f.writable)) throw new Error('目标不在锁定目录中。');
    if ((await chrome.tabs.get(job.tabId)).url !== job.page.url) throw new Error('源页面已跳转，请重新触发。');
    if (r.automatic === true) {
      const recommendation = job.recommendation;
      if (!s.autoSave || !recommendation) throw new Error('请先启用直接保存并完成 AI 推荐。');
      const { targetFolderId: expected, autoSaveBlockReason } = decideAutoSave({ ...recommendation, fallbackFolderId: s.fallbackFolderId, autoSaveThreshold: s.autoSaveThreshold });
      if (folderId !== expected) throw new Error('自动保存位置与推荐或待核对位置不一致。');
      recommendation.autoSaveBlockReason = autoSaveBlockReason;
    }
    assertUrlPrivacy(tree, job.page.url, s.excludedFolderIds);
    const existing = (await chrome.bookmarks.search({ url: job.page.url }))[0];
    if (existing) return { id: existing.id, existing: true };
    const saved = await native.createInternal({ title: text(r.title ?? job.page.title).slice(0, 500), url: job.page.url, parentId: folderId });
    job.savedId = saved.id; await putJob(job); return { id: saved.id, existing: false };
  });
  if (type === 'TASK_START') return exclusive(async () => {
    native.cancel();
    const s = await store.getSettings(); const web=r.source==='web'; if(!web)await authorizeAI(s);
    if (r.consent !== true || !await chrome.permissions.contains({ permissions: ['downloads'] })) throw new Error('请确认范围并授权 HTML 备份。');
    if (!r.scope || typeof r.scope !== 'object' || Array.isArray(r.scope) || Object.keys(r.scope).some(k => !['kind', 'rootFolderId', 'since', 'until'].includes(k))) throw new Error('范围无效。');
    if(r.source!==undefined && r.source!=='api' && r.source!=='web')throw new Error('分析方式无效。');
    const result=r.mode==='A' ? {task:await startLibrary(store,chrome.bookmarks,s,r.scope as Scope,text(r.parentId),r.containerTitle),html:''} : await startTask(store,chrome.bookmarks,s,r.scope as Scope);
    result.task.locale=typeof r.locale==='string' && ['en','zh-CN','zh-TW','ja','ko','es'].includes(r.locale)?r.locale:'en';
    if(web){result.task.source='web';result.task.web={version:result.task.library?.version??1,completed:[],assignments:[]};result.task.status='paused';if(!result.task.library)result.task.phase='analysis';result.html='';} await store.saveTask(result.task);return result;
  });
  if(type==='WEB_PACKAGES')return webPackages(store,chrome.bookmarks,await store.getTask(text(r.id)),typeof r.locale==='string'?r.locale:'en');
  if(type==='WEB_ACCEPT')return exclusive(()=>acceptWebResult(store,chrome.bookmarks,text(r.id),r.result));
  if (type === 'LIBRARY_EDIT' || type === 'LIBRARY_LOCK') {
    controllers.get(text(r.id))?.abort();
    return exclusive(() => editLibrary(store, text(r.id), r.plan, type === 'LIBRARY_LOCK'));
  }
  if (type === 'LIBRARY_RETRY_CREATE') return exclusive(async () => {
    if (r.confirm !== true) throw new Error('请人工确认尚未创建目录。');
    return confirmCreateRetry(store, chrome.bookmarks, await store.getTask(text(r.id)));
  });
  if (type === 'TASK_GET' || type === 'TASK_HTML') {
    const task = await store.getTask(text(r.id)), snapshot = (await store.listSnapshots()).find(s => s.taskId === task.id);
    if (!snapshot) throw new Error('回滚快照已不可用。');
    if (type === 'TASK_HTML') { if (task.phase !== 'backup') throw new Error('备份阶段已结束。'); return snapshotHtml(snapshot); }
    return { task, positions: snapshot.positions };
  }
  if (type === 'TASK_DOWNLOAD') return exclusive(async () => {
    const t = await store.getTask(text(r.id));
    if (t.phase !== 'backup' || !Number.isInteger(r.downloadId)) throw new Error('下载关联无效。');
    const item = (await chrome.downloads.search({ id: Number(r.downloadId) }))[0];
    if (!item?.url.startsWith('blob:' + chrome.runtime.getURL(''))) throw new Error('只接受本扩展生成的 HTML。');
    t.downloadId = Number(r.downloadId); t.status = 'active'; t.error = null; await store.saveTask(t); return t;
  });
  if (type === 'TASK_STEP') return stepTask(text(r.id));
  if (type === 'TASK_PAUSE' || type === 'TASK_DISCARD') {
    const id = text(r.id); controllers.get(id)?.abort();
    return exclusive(() => store.updateTask(id, t => {
      t.status = 'paused'; t.error = null;
      if (type === 'TASK_DISCARD') { if (t.applied.length || t.intent || t.library?.createdFolders.length || t.library?.preCreateIntent) throw new Error('已有写入或创建断点，请先撤销。'); t.phase = 'done'; t.error = '已结束，未移动书签。'; }
    }));
  }
  if (type === 'TASK_RESUME') return exclusive(() => store.updateTask(text(r.id), t => {
    t.status = 'active'; t.error = null;
    for (const b of t.batches) if (b.state === 'failed') { b.state = 'pending'; b.attempts = 0; b.retryAt = 0; }
  }));
  if (type === 'TASK_APPLY') return exclusive(async () => {
    const t = await store.getTask(text(r.id)), tree = await inventory();
    if (t.library) {
      const a = t.library;
      if (t.phase !== 'preview' || !a.locked) throw new Error('先完成并核对最终分类预览。');
      const plan = validateLibraryPlan(a.plan, t.id, a.version);
      validateLibraryAssignments({taskId:t.id,version:a.version,assignments:a.assignments},plan,Object.keys(a.aliases));
      if (await fingerprintInventory(tree) !== t.baseline) throw new Error('预览后书签已变化，请重新开始。');
      t.phase = 'backup'; t.status = 'active'; t.error = null; await store.saveTask(t); return t;
    }
    if(t.source==='web' && t.phase==='preview' && !t.library){
      if(await fingerprintInventory(tree)!==t.baseline)throw new Error('预览后书签已变化，请重新开始。');
      const ids=t.batches.flatMap(b=>b.ids);
      if(t.moves.length!==ids.length||new Set(t.moves.map(m=>m.bookmarkId)).size!==ids.length||t.web?.completed.length!==t.batches.length)throw new Error('分类结果不完整。');
      for(const m of t.moves)assertLockedMove(tree,t.policy,{type:'move',bookmarkId:m.bookmarkId,targetFolderId:m.targetFolderId});
      t.phase='backup';t.status='active';t.error=null;await store.saveTask(t);return t;
    }
    if (t.phase !== 'preview' || !t.backupComplete || !await checkedDownload(t)) throw new Error('备份或分析尚未完成。');
    if (await fingerprintInventory(tree) !== t.baseline) throw new Error('预览后书签已变化，请结束并重新分析。');
    const ids = t.batches.flatMap(b => b.ids);
    if (t.moves.length !== ids.length || new Set(t.moves.map(m => m.bookmarkId)).size !== ids.length || t.moves.some(m => !ids.includes(m.bookmarkId))) throw new Error('分类结果不完整。');
    for (const m of t.moves) assertLockedMove(tree, t.policy, { type: 'move', bookmarkId: m.bookmarkId, targetFolderId: m.targetFolderId });
    t.phase = 'apply'; t.status = 'active'; t.error = null; await store.saveTask(t); return t;
  });
  if (type === 'TASK_UNDO') return exclusive(async () => {
    const t = await store.getTask(text(r.id));
    if ((await store.listTasks()).some(other => other.id !== t.id && !['done', 'undone'].includes(other.phase))) throw new Error('先结束其他活动任务。');
    if (t.library) return beginLibraryUndo(store, chrome.bookmarks, t);
    const actual = await fingerprintInventory(await inventory());
    if (t.intent) {
      if (t.intent.direction !== 'apply') throw new Error('已有撤销断点，请继续。');
      if (actual === t.intent.after) { t.applied.push(t.intent.record); t.cursor++; t.expected = actual; }
      else if (actual !== t.intent.before) throw new Error('存在外部变更，不能安全撤销。');
      t.intent = null;
    }
    if (actual !== t.expected || !t.applied.length) throw new Error('没有可撤销移动，或整理后已有其他变化；本版不会覆盖。');
    t.phase = 'undo'; t.status = 'active'; t.error = null; t.undoCursor = t.applied.length - 1; await store.saveTask(t); return t;
  });
  throw new Error('不支持的请求。');
}
chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
  const root = chrome.runtime.getURL('');
  if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(root) || sender.tab?.url && !sender.tab.url.startsWith(root)) return false;
  if (!message || typeof message !== 'object' || Array.isArray(message) || typeof (message as Record<string, unknown>).type !== 'string') return false;
  const r = message as Record<string, unknown>;
  if (r.type === 'CORE_SCAN' && Object.keys(r).length !== 1) { sendResponse({ ok: false, error: 'Invalid scan request.' }); return false; }
  void route(r).then(data => sendResponse({ ok: true, data }), e => sendResponse({ ok: false, error: errorText(e) })); return true;
});
