import { fingerprintInventory, scanTree, selectBookmarks } from './bookmarks.js';
import { moveIntent } from './backup.js';
import { decideClassification, exclusionMatcher } from './policy.js';
import { CoreStore, createSnapshot } from './storage.js';
import type { BookmarkNode, CreatedFolder, DraftFolder, Inventory, LibraryAssignment, LibraryPlan, OrganizeTask, PlannedMove, Scope, Settings, Snapshot } from './types.js';

export interface LibraryAPI {
  getTree(): Promise<BookmarkNode[]>;
  create(details: { parentId: string; title: string }): Promise<BookmarkNode>;
  move(id: string, destination: { parentId: string; index?: number }): Promise<BookmarkNode>;
  remove(id: string): Promise<void>;
}
export const object = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('方案必须是对象。');
  return v as Record<string, unknown>;
};
export const keys = (v: Record<string, unknown>, allowed: string[]) => { if (Object.keys(v).some(k => !allowed.includes(k))) throw new Error('方案含未知字段。'); };
// Strip only surrounding whitespace/BOM and one complete JSON/plain code block.
// Check the original size first; never repair JSON, identities or truncated output.
export function normalizeJsonText(value: unknown, maxChars: number): string {
  if (!Number.isSafeInteger(maxChars) || maxChars < 1 || typeof value !== 'string' || value.length > maxChars) throw new Error('JSON input is invalid or too large.');
  const clean = value.trim();
  if (!clean.startsWith('```')) return clean;
  const block = /^```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n```$/i.exec(clean);
  if (!block) throw new Error('Expected one complete JSON code block.');
  return block[1]!.trim();
}
// Only proposed names pass here; existing browser folders are never renamed.
export function folderTitle(v: unknown): string {
  if (typeof v !== 'string' || /\p{Cc}/u.test(v)) throw new Error('目录名称需为 1～100 个有效字符。');
  const title = v.trim();
  if (!title || title.length > 100 || !title.replace(/[\s\p{Default_Ignorable_Code_Point}\u2800]/gu, '')) throw new Error('目录名称需为 1～100 个有效字符。');
  return title;
}
// Shared input contract: future paste adapters call these validators, never the AI client.
export function validateLibraryPlan(raw: unknown, taskId: string, version: number): LibraryPlan {
  const p = object(raw); keys(p, ['taskId', 'version', 'folders', 'fallbackId']);
  if (p.taskId !== taskId || p.version !== version) throw new Error('方案任务或版本已失效，请重新生成。');
  if (!Array.isArray(p.folders) || !p.folders.length || p.folders.length > 60) throw new Error('草案需有 1～60 个目录。');
  const folders: DraftFolder[] = p.folders.map(value => {
    const f = object(value); keys(f, ['id', 'parentId', 'title']);
    if (typeof f.id !== 'string' || !/^f[1-9]\d*$/.test(f.id) || f.id.length > 10 || f.parentId !== null && (typeof f.parentId !== 'string' || !/^f[1-9]\d*$/.test(f.parentId))) throw new Error('目录只能使用 f1、f2 等短编号。');
    return { id: f.id, parentId: f.parentId as string | null, title: folderTitle(f.title) };
  });
  const byId = new Map(folders.map(f => [f.id, f]));
  if (byId.size !== folders.length) throw new Error('目录编号重复。');
  if (typeof p.fallbackId !== 'string' || !byId.has(p.fallbackId) || byId.get(p.fallbackId)!.parentId !== null) throw new Error('必须保留一个一级待核对目录。');
  const siblings = new Set<string>();
  for (const f of folders) {
    let parent: DraftFolder | undefined = f; const seen = new Set<string>();
    while (parent) {
      if (seen.has(parent.id)) throw new Error('目录父子关系存在循环。');
      seen.add(parent.id); if (seen.size > 2) throw new Error('分类目录最多两层（不含容器）。');
      if (parent.parentId !== null && !byId.has(parent.parentId)) throw new Error('目录父编号不存在。');
      parent = parent.parentId === null ? undefined : byId.get(parent.parentId);
    }
    const sibling = JSON.stringify([f.parentId, f.title.normalize('NFC')]);
    if (siblings.has(sibling)) throw new Error('同一父目录下不能有同名草案。'); siblings.add(sibling);
  }
  return { taskId, version, folders, fallbackId: p.fallbackId };
}
// Explicit draft-only merge. Persist through editLibrary to invalidate mappings.
export function mergeLibraryPlan(raw: LibraryPlan, sourceId: string, targetId: string): LibraryPlan {
  const plan = validateLibraryPlan(raw, raw.taskId, raw.version);
  const source = plan.folders.find(folder => folder.id === sourceId);
  const target = plan.folders.find(folder => folder.id === targetId);
  if (!source || !target) throw new Error('目录编号不存在。');
  if (sourceId === plan.fallbackId) throw new Error('必须保留一个一级待核对目录。');
  let ancestor: DraftFolder | undefined = target;
  while (ancestor) {
    if (ancestor.id === sourceId) throw new Error('去向必须位于被移除目录之外。');
    ancestor = plan.folders.find(folder => folder.id === ancestor!.parentId);
  }
  const folders = plan.folders.filter(folder => folder.id !== sourceId).map(folder => folder.parentId === sourceId ? { ...folder, parentId: targetId } : folder);
  return validateLibraryPlan({ ...plan, folders }, plan.taskId, plan.version);
}
export function validateLibraryAssignments(raw: unknown, plan: LibraryPlan, expected: string[]): LibraryAssignment[] {
  const p = object(raw); keys(p, ['taskId', 'version', 'assignments']);
  if (p.taskId !== plan.taskId || p.version !== plan.version) throw new Error('分类结果任务或草案版本已失效。');
  if (!Array.isArray(p.assignments) || p.assignments.length > expected.length) throw new Error('分类条数超出范围。');
  const wanted = new Set(expected), seen = new Set<string>(), folders = new Set(plan.folders.map(f => f.id));
  const result = p.assignments.map(value => {
    const a = object(value); keys(a, ['bookmarkId', 'folderId', 'confidence', 'ambiguous']);
    if (typeof a.bookmarkId !== 'string' || !/^b[1-9]\d*$/.test(a.bookmarkId) || !wanted.has(a.bookmarkId) || seen.has(a.bookmarkId)) throw new Error('未知或重复的书签短编号。');
    if (typeof a.folderId !== 'string' || !folders.has(a.folderId)) throw new Error('目标不在锁定草案中。');
    if (typeof a.confidence !== 'number' || !Number.isFinite(a.confidence) || a.confidence < 0 || a.confidence > 1 || a.ambiguous !== undefined && typeof a.ambiguous !== 'boolean') throw new Error('分类分数或模糊标记无效。');
    seen.add(a.bookmarkId);
    return { bookmarkId: a.bookmarkId, folderId: a.folderId, confidence: a.confidence, ...(a.ambiguous === undefined ? {} : { ambiguous: a.ambiguous as boolean }) };
  });
  const missing = expected.filter(id => !seen.has(id));
  if (missing.length) throw new Error('分类遗漏：' + missing.join(', '));
  return result;
}
// Inputs have passed the locked-plan assignment validator. Both API and paste
// routes retain the recommendation separately from the deterministic destination.
export function libraryMoves(values: LibraryAssignment[], tree: Inventory, aliases: Readonly<Record<string, string>>, fallbackFolderId: string, minConfidence: number): PlannedMove[] {
  return values.map(value => {
    const bookmark = tree.bookmarks.find(node => node.id === aliases[value.bookmarkId]);
    if (!bookmark || bookmark.parentId === null) throw new Error('书签已丢失。');
    const decision = decideClassification({ recommendedFolderId: value.folderId, fallbackFolderId, confidence: value.confidence, minConfidence, ...(value.ambiguous === undefined ? {} : { ambiguous: value.ambiguous }) });
    return { bookmarkId: bookmark.id, sourceParentId: bookmark.parentId, sourceIndex: bookmark.index, ...decision };
  });
}
async function snapshotFor(store: CoreStore, task: OrganizeTask): Promise<Snapshot> {
  const value = (await store.listSnapshots()).find(s => s.taskId === task.id);
  if (!value) throw new Error('本地完整快照不可用，禁止写入。'); return value;
}
export async function unchanged(api: LibraryAPI, task: OrganizeTask): Promise<Inventory> {
  const tree = scanTree(await api.getTree());
  if (await fingerprintInventory(tree) !== task.baseline) throw new Error('分析期间书签发生变化，请结束任务并重新分析。'); return tree;
}
export async function startLibrary(store: CoreStore, api: LibraryAPI, settings: Settings, scope: Scope, parentId: string, title: unknown): Promise<OrganizeTask> {
  if (!settings.allowLibrary) throw new Error('请先在设置中授权批量智能建库。');
  if ((await store.listTasks()).some(t => !['done', 'undone'].includes(t.phase))) throw new Error('请先结束或撤销当前任务。');
  const tree = scanTree(await api.getTree()), excluded = exclusionMatcher(tree, settings.excludedFolderIds);
  const parent = tree.folders.find(f => f.id === parentId);
  if (!parent?.writable || excluded(parentId)) throw new Error('请选择未排除的可写目标位置。');
  const selected = selectBookmarks(tree, scope).filter(b => !excluded(b.id));
  if (!selected.length) throw new Error('该范围没有可分析书签。');
  const snapshot = await createSnapshot(tree);
  const batches = [];
  for (let i = 0; i < selected.length; i += settings.batchSize) batches.push({ ids: selected.slice(i, i + settings.batchSize).map(b => b.id), attempts: 0, state: 'pending' as const, retryAt: 0, error: null });
  const task: OrganizeTask = {
    schemaVersion: 1, id: snapshot.taskId, createdAt: snapshot.createdAt, phase: 'taxonomy', status: 'active', error: null,
    scope, settings, policy: { mode: 'B', locked: true, candidateFolderIds: [], fallbackFolderId: '', minConfidence: settings.minConfidence },
    baseline: snapshot.fingerprint, expected: snapshot.fingerprint, batches, moves: [], cursor: 0, applied: [], intent: null, undoCursor: -1, downloadId: null, backupComplete: false,
    library: { version: 1, parentId, containerTitle: folderTitle(title), aliases: Object.fromEntries(selected.map((b, i) => ['b' + (i + 1), b.id])), plan: null, locked: false, themes: [], themeCursor: 0, assignments: [], preCreateIntent: null, createdMap: {}, createdFolders: [], rollbackStage: 'bookmarks', orderCursor: 0, cleanupCursor: 0, deleteIntent: null, rollbackReport: [] }
  };
  await store.saveSnapshot(snapshot); await store.saveTask(task); return task;
}
export async function editLibrary(store: CoreStore, id: string, raw: unknown, lock: boolean): Promise<OrganizeTask> {
  return store.updateTask(id, task => {
    const a = task.library; if (!a || !['draft', 'analysis', 'preview'].includes(task.phase)) throw new Error('当前阶段不能修改草案。');
    const plan = validateLibraryPlan(raw, id, a.version);
    a.version++; a.plan = { ...plan, version: a.version }; a.locked = lock; a.assignments = []; task.moves = [];
    if (task.web) { task.web.version = a.version; task.web.completed = []; task.web.assignments = []; }
    for (const b of task.batches) { b.state = 'pending'; b.attempts = 0; b.retryAt = 0; b.error = null; }
    task.phase = lock ? 'analysis' : 'draft'; task.status = lock && task.source !== 'web' ? 'active' : 'paused'; task.error = null;
  });
}
// Empty tasks must not reach completion checks or model requests.
export function assertAnalysisInput(task: OrganizeTask): void {
  const mappedIds = task.library ? new Set(Object.values(task.library.aliases)) : null;
  if (!task.batches.length || task.batches.some(batch => !batch.ids.length) || mappedIds && (!mappedIds.size || task.batches.some(batch => !batch.ids.some(id => mappedIds.has(id))))) throw new Error('任务没有可分析的书签，请结束后重新开始。');
}
// Shared complete-result adapter for API orchestration or structured JSON input.
export async function acceptLibraryAssignments(store: CoreStore, api: Pick<LibraryAPI, 'getTree'>, id: string, raw: unknown): Promise<OrganizeTask> {
  const task = await store.getTask(id), a = task.library;
  assertAnalysisInput(task);
  if (!a?.locked || !a.plan || task.phase !== 'analysis') throw new Error('先锁定当前草案。');
  const tree = scanTree(await api.getTree());
  if (await fingerprintInventory(tree) !== task.baseline) throw new Error('书签已变化，不能接受旧结果。');
  const values = validateLibraryAssignments(raw, validateLibraryPlan(a.plan,id,a.version), Object.keys(a.aliases));
  return store.updateTask(id,latest=>{
    if(latest.library?.version!==a.version || latest.phase!=='analysis')throw new Error('任务版本已改变。');
    latest.library.assignments=values;
    latest.moves = libraryMoves(values, tree, a.aliases, a.plan!.fallbackId, latest.settings.minConfidence);
    latest.phase='preview';latest.status='paused';latest.error=null;
    for(const batch of latest.batches)batch.state='done';
  });
}
function stripFolder(raw: BookmarkNode[], id: string): BookmarkNode[] {
  const result = structuredClone(raw);
  const walk = (nodes: BookmarkNode[]) => { const i = nodes.findIndex(n => n.id === id); if (i >= 0) { if (nodes[i]!.children?.length) throw new Error('目录并非空目录。'); nodes.splice(i, 1); } nodes.forEach((n, index) => { if (n.parentId !== undefined) n.index = index; if (n.children) walk(n.children); }); };
  walk(result); return result;
}
async function reconcileCreate(store: CoreStore, api: LibraryAPI, task: OrganizeTask): Promise<void> {
  const a = task.library!, intent = a.preCreateIntent!;
  const raw = await api.getTree(), tree = scanTree(raw);
  const matches = tree.folders.filter(f => f.parentId === intent.parentId && f.title === intent.title);
  const candidate = matches[0];
  if (matches.length !== 1 || !candidate || intent.beforeChildren.includes(candidate.id) || candidate.dateAdded === null || candidate.dateAdded < intent.at - 1000 || tree.childOrder[candidate.id]?.length || await fingerprintInventory(scanTree(stripFolder(raw, candidate.id))) !== intent.before) throw new Error('目录创建断点无法唯一确认，已暂停。请核对后使用人工恢复入口，绝不自动重复创建。');
  a.createdMap[intent.tempId] = candidate.id;
  a.createdFolders.push({ tempId: intent.tempId, id: candidate.id, parentId: intent.parentId, title: intent.title, dateAdded: candidate.dateAdded, status: 'created' });
  a.preCreateIntent = null; task.expected = await fingerprintInventory(tree); await store.saveTask(task);
}
export async function confirmCreateRetry(store: CoreStore, api: LibraryAPI, task: OrganizeTask): Promise<OrganizeTask> {
  const intent = task.library?.preCreateIntent;
  if (!intent || task.phase !== 'apply') throw new Error('没有待确认的创建断点。');
  if (await fingerprintInventory(scanTree(await api.getTree())) !== intent.before) throw new Error('当前结构与创建前不一致；请先人工核对并恢复，不能盲目重试。');
  task.library!.preCreateIntent = null; task.status = 'paused'; task.error = '已确认未创建；点击继续重试。'; await store.saveTask(task); return task;
}
async function reconcileMove(store: CoreStore, api: LibraryAPI, task: OrganizeTask, skipUnexecuted = false): Promise<void> {
  const intent = task.intent!; let actual = await fingerprintInventory(scanTree(await api.getTree()));
  if (skipUnexecuted && actual === intent.before) { task.intent = null; await store.saveTask(task); return; }
  if (actual === intent.before) { await api.move(intent.record.id, { parentId: intent.parentId, index: intent.index }); actual = await fingerprintInventory(scanTree(await api.getTree())); }
  if (actual !== intent.after) throw new Error('移动断点或外部改动冲突，已停止。');
  if (intent.direction === 'apply') { task.applied.push(intent.record); task.cursor++; }
  else if (task.library!.rollbackStage === 'order') task.library!.orderCursor++;
  else task.undoCursor--;
  task.expected = actual; task.intent = null; await store.saveTask(task);
}
// Allows additions only inside owned folders; original nodes and their relative order are protected.
function checkUndo(tree: Inventory, snapshot: Snapshot, task: OrganizeTask): void {
  const a = task.library!, original = new Map(snapshot.positions.map(p => [p.id, p])), owned = new Set(a.createdFolders.map(f => f.id));
  const byId = new Map(tree.nodes.map(n => [n.id, n])), moved = new Map(task.applied.map(m => [m.id, m.toParentId]));
  for (const p of snapshot.positions) {
    const n = byId.get(p.id);
    if (!n || n.title !== p.title || n.url !== p.url || n.dateAdded !== p.dateAdded || n.parentId !== (moved.get(p.id) ?? p.parentId)) throw new Error('原有书签或文件夹被外部修改，不能安全回滚。');
  }
  for (const n of tree.nodes) if (!original.has(n.id) && !owned.has(n.id)) {
    let parent = n.parentId; const seen = new Set<string>();
    while (parent && !owned.has(parent) && !seen.has(parent)) { seen.add(parent); parent = byId.get(parent)?.parentId ?? null; }
    if (!parent || !owned.has(parent)) throw new Error('原目录中有外部新增节点，先人工核对再撤销。');
  }
  for (const [parent, order] of Object.entries(snapshot.childOrder)) {
    const expected = order.filter(id => !moved.has(id));
    const actual = (tree.childOrder[parent] ?? []).filter(id => original.has(id));
    if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error('原目录兄弟顺序被外部修改，停止回滚。');
  }
}
export async function beginLibraryUndo(store: CoreStore, api: LibraryAPI, task: OrganizeTask): Promise<OrganizeTask> {
  if (!task.library || task.phase === 'undone') throw new Error('没有可撤销建库。');
  if (task.library.preCreateIntent) await reconcileCreate(store, api, task);
  if (task.intent) await reconcileMove(store, api, task, true);
  const tree = scanTree(await api.getTree()); checkUndo(tree, await snapshotFor(store, task), task);
  task.expected = await fingerprintInventory(tree); task.phase = 'undo'; task.status = 'active'; task.error = null;
  task.undoCursor = task.applied.length - 1; task.library.rollbackStage = 'bookmarks'; task.library.orderCursor = 0; task.library.cleanupCursor = 0;
  await store.saveTask(task); return task;
}
export async function libraryMutation(store: CoreStore, api: LibraryAPI, task: OrganizeTask): Promise<OrganizeTask> {
  const a = task.library!, snapshot = await snapshotFor(store, task);
  if (task.intent) { await reconcileMove(store, api, task); return task; }
  if (a.preCreateIntent) { await reconcileCreate(store, api, task); return task; }
  let raw = await api.getTree(), tree = scanTree(raw), actual = await fingerprintInventory(tree);
  if (a.deleteIntent) {
    if (actual === a.deleteIntent.before) { const f = tree.folders.find(n => n.id === a.deleteIntent!.id); if (!f || tree.childOrder[f.id]?.length) throw new Error('待删目录已变化。'); await api.remove(f.id); actual = await fingerprintInventory(scanTree(await api.getTree())); }
    if (actual !== a.deleteIntent.after) throw new Error('删除断点冲突，已停止。');
    a.cleanupCursor++; a.deleteIntent = null; task.expected = actual; await store.saveTask(task); return task;
  }
  if (actual !== task.expected) throw new Error('执行期间发现外部变化，已停止；撤销时会单独核对可保留的新内容。');
  if (task.phase === 'apply') {
    if (!task.backupComplete || task.downloadId === null) throw new Error('双重备份未完成。');
    const plan = validateLibraryPlan(a.plan, task.id, a.version);
    if (!a.locked) throw new Error('草案尚未锁定。');
    const pending = [{ id: '_container', parentId: null, title: a.containerTitle }, ...plan.folders].find(f => !a.createdMap[f.id] && (f.id === '_container' || f.parentId === null || a.createdMap[f.parentId]));
    if (pending) {
      const parentId = pending.id === '_container' ? a.parentId : a.createdMap[pending.parentId ?? '_container']!;
      if (!tree.folders.some(f => f.id === parentId && f.writable) || tree.nodes.some(n => n.parentId === parentId && n.title === pending.title)) throw new Error('目标父目录不可写或已有同名节点，请核对。');
      a.preCreateIntent = { tempId: pending.id, parentId, title: pending.title, status: 'creating', at: Date.now(), before: actual, beforeChildren: [...tree.childOrder[parentId]!] };
      await store.saveTask(task);
      await api.create({ parentId, title: pending.title });
      await reconcileCreate(store, api, task); return task;
    }
    const planned = task.moves[task.cursor];
    if (!planned) { task.phase = 'done'; await store.saveTask(task); return task; }
    const source = tree.bookmarks.find(b => b.id === planned.bookmarkId), destination = a.createdMap[planned.targetFolderId];
    if (!source?.writable || source.parentId !== planned.sourceParentId || !destination || !tree.folders.some(f => f.id === destination && f.writable)) throw new Error('移动源或目标不再有效。');
    task.intent = await moveIntent(tree, { id: source.id, fromParentId: source.parentId!, fromIndex: source.index, toParentId: destination }, 'apply');
  } else if (task.phase === 'undo') {
    if (a.rollbackStage === 'bookmarks') {
      const record = task.applied[task.undoCursor];
      if (record) task.intent = await moveIntent(tree, record, 'undo');
      else a.rollbackStage = 'order';
    } else if (a.rollbackStage === 'order') {
      const parents = new Set(task.applied.map(r => r.fromParentId));
      const items = snapshot.positions.filter(p => p.url !== null && p.parentId !== null && parents.has(p.parentId)).sort((x, y) => x.parentId!.localeCompare(y.parentId!) || x.index - y.index);
      const p = items[a.orderCursor];
      if (p) {
        const n = tree.bookmarks.find(b => b.id === p.id); if (!n || n.parentId !== p.parentId) throw new Error('排序恢复节点已变化。');
        if (n.index !== p.index) task.intent = await moveIntent(tree, { id: p.id, fromParentId: p.parentId!, fromIndex: p.index, toParentId: p.parentId! }, 'undo');
        else a.orderCursor++;
      } else {
        const owned = new Set(a.createdFolders.map(f => f.id));
        for (const parent of parents) if (JSON.stringify((tree.childOrder[parent] ?? []).filter(id => !owned.has(id))) !== JSON.stringify(snapshot.childOrder[parent])) throw new Error('原始完整兄弟顺序未恢复。');
        a.rollbackStage = 'folders';
      }
    } else {
      // Sort globally by depth, not merely reverse creation: all second-level
      // categories must precede every first-level category, then the container.
      const parents = new Map(a.createdFolders.map(f => [f.id, f.parentId]));
      const depth = (id: string): number => { let n=0, p=parents.get(id); while(p && parents.has(p)) { n++; p=parents.get(p); } return n; };
      const ordered = [...a.createdFolders].reverse().sort((x,y)=>depth(y.id)-depth(x.id));
      const f: CreatedFolder | undefined = ordered[a.cleanupCursor];
      if (!f) { task.phase = 'undone'; await store.saveTask(task); return task; }
      const current = tree.folders.find(n => n.id === f.id);
      if (!current || current.title !== f.title || current.parentId !== f.parentId || current.dateAdded !== f.dateAdded || tree.childOrder[f.id]?.length || !current.writable) {
        a.rollbackReport.push('保留或跳过目录：' + f.title + '（已修改、非空或不再存在）'); a.cleanupCursor++;
      } else {
        a.deleteIntent = { id: f.id, before: actual, after: await fingerprintInventory(scanTree(stripFolder(raw, f.id))) };
      }
    }
  }
  await store.saveTask(task); return task;
}
