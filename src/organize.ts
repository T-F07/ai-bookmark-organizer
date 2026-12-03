import { fingerprintInventory, scanTree, selectBookmarks } from './bookmarks.js';
import { AIError, classify } from './ai.js';
import { moveIntent, snapshotHtml } from './backup.js';
import { assertLockedMove, createLockedPolicy, exclusionMatcher } from './policy.js';
import { CoreStore, createSnapshot } from './storage.js';
import type { BookmarkNode, Inventory, OrganizeTask, Scope, Settings } from './types.js';

export interface BookmarkAPI {
  getTree(): Promise<BookmarkNode[]>;
  move(id: string, destination: { parentId: string; index?: number }): Promise<BookmarkNode>;
}

export function configuredPolicy(inventory: Inventory, settings: Settings) {
  const excluded = exclusionMatcher(inventory, settings.excludedFolderIds);
  const byId = new Map(inventory.nodes.map(node => [node.id, node]));
  const root = settings.candidateRootId ? byId.get(settings.candidateRootId) : null;
  if (settings.candidateRootId && (!root || root.url !== null || !root.writable)) throw new Error('分类范围目录已不存在，请重新设置。');
  const inside = (id: string): boolean => {
    if (!root) return true;
    let node = byId.get(id);
    while (node) { if (node.id === root.id) return true; node = node.parentId ? byId.get(node.parentId) : undefined; }
    return false;
  };
  let candidates = inventory.folders.filter(folder => folder.writable && !folder.systemRoot && inside(folder.id) && folder.id !== root?.id && !excluded(folder.id));
  if (!candidates.length && root && !root.systemRoot && !excluded(root.id)) candidates = [root];
  if (!candidates.some(folder => folder.id === settings.fallbackFolderId)) throw new Error('请在分类范围内选择现有的兜底目录，例如 99 待核对。');
  return createLockedPolicy(inventory, candidates.map(folder => folder.id), settings.fallbackFolderId, settings.minConfidence);
}

export async function startTask(store: CoreStore, api: BookmarkAPI, settings: Settings, scope: Scope) {
  if ((await store.listTasks()).some(task => !['done', 'undone'].includes(task.phase))) throw new Error('请先继续或结束已有任务。');
  const inventory = scanTree(await api.getTree());
  const policy = configuredPolicy(inventory, settings);
  const excluded = exclusionMatcher(inventory, settings.excludedFolderIds);
  const selected = selectBookmarks(inventory, scope).filter(node => !excluded(node.id));
  if (!selected.length) throw new Error('该范围内没有可整理的 HTTP(S) 书签。');
  const snapshot = await createSnapshot(inventory);
  const batches = [];
  for (let i = 0; i < selected.length; i += settings.batchSize) batches.push({ ids: selected.slice(i, i + settings.batchSize).map(node => node.id), attempts: 0, state: 'pending' as const, retryAt: 0, error: null });
  const task: OrganizeTask = {
    schemaVersion: 1, id: snapshot.taskId, createdAt: snapshot.createdAt, phase: 'backup', status: 'active', error: null,
    scope, policy, settings, baseline: snapshot.fingerprint, expected: snapshot.fingerprint, batches, moves: [], cursor: 0,
    applied: [], intent: null, undoCursor: -1, downloadId: null, backupComplete: false
  };
  await store.saveSnapshot(snapshot);
  await store.saveTask(task);
  return { task, html: snapshotHtml(snapshot) };
}

export async function analysisStep(store: CoreStore, api: BookmarkAPI, task: OrganizeTask, key: string, signal: AbortSignal): Promise<OrganizeTask> {
  const inventory = scanTree(await api.getTree());
  if (await fingerprintInventory(inventory) !== task.baseline) throw new Error('书签在备份后发生变化。请结束此分析任务，再重新备份分析。');
  const ready = task.batches.filter(batch => batch.state === 'pending' && batch.retryAt <= Date.now()).slice(0, task.settings.concurrency);
  const results = await Promise.all(ready.map(async batch => {
    try {
      const bookmarks = batch.ids.map(id => inventory.bookmarks.find(node => node.id === id)!);
      return { batch, moves: await classify(task.settings, key, inventory, task.policy, bookmarks, undefined, signal), error: null };
    } catch (error) { return { batch, moves: [], error: error instanceof Error ? error : new Error('分类失败。') }; }
  }));
  // Pause can arrive while requests are pending. Merge into the freshly read state.
  return store.updateTask(task.id, latest => {
  if (latest.phase !== 'analysis') return;
  for (const result of results) {
    const batch = latest.batches.find(item => item.ids[0] === result.batch.ids[0])!;
    if (signal.aborted) continue;
    batch.attempts++;
    if (!result.error) { batch.state = 'done'; batch.error = null; latest.moves.push(...result.moves); }
    else {
      batch.error = result.error.message;
      const retryable = result.error instanceof AIError ? result.error.retryable : true;
      batch.state = retryable && batch.attempts < 3 ? 'pending' : 'failed';
      batch.retryAt = Math.max(result.error instanceof AIError ? result.error.retryAt : 0, Date.now() + Math.min(30_000, 1000 * 2 ** batch.attempts + Math.random() * 500));
      if (result.error instanceof AIError && result.error.message.includes('HTTP 429')) {
        latest.settings.concurrency = 1;
        for (const pending of latest.batches) if (pending.state === 'pending') pending.retryAt = Math.max(pending.retryAt, batch.retryAt);
      }
    }
  }
  if (latest.batches.every(batch => batch.state === 'done')) latest.phase = 'preview';
  else if (latest.batches.some(batch => batch.state === 'failed')) { latest.status = 'paused'; latest.error = '有批次失败；可继续重试，全部分析完成前不能执行移动。'; }
  });
}

export async function mutationStep(store: CoreStore, api: BookmarkAPI, task: OrganizeTask): Promise<OrganizeTask> {
  // Keep each Chrome event short. Every real move has a durable before/after intent.
  for (let count = 0; count < 8; count++) {
    let inventory = scanTree(await api.getTree());
    let actual = await fingerprintInventory(inventory);
    if (task.intent) {
      const intent = task.intent;
      if (actual === intent.before) {
        const current = inventory.bookmarks.find(node => node.id === intent.record.id);
        const destination = inventory.folders.find(node => node.id === intent.parentId);
        if (!current?.writable || !destination?.writable) throw new Error('恢复移动时源或目标不可写。');
        if (intent.direction === 'apply') assertLockedMove(inventory, task.policy, { type: 'move', bookmarkId: current.id, targetFolderId: destination.id });
        await api.move(intent.record.id, { parentId: intent.parentId, index: intent.index });
        inventory = scanTree(await api.getTree());
        actual = await fingerprintInventory(inventory);
      }
      if (actual !== intent.after) throw new Error('检测到外部修改或移动结果不一致，已停止，未盲目重试。');
      if (intent.direction === 'apply') { task.applied.push(intent.record); task.cursor++; }
      else task.undoCursor--;
      task.expected = actual;
      task.intent = null;
      await store.saveTask(task);
      continue;
    }
    if (actual !== task.expected) throw new Error('当前书签与上一步不一致，可能有同步或手动修改；已停止以保留这些变化。');
    if (task.phase === 'apply') {
      const planned = task.moves[task.cursor];
      if (!planned) { task.phase = 'done'; await store.saveTask(task); return task; }
      assertLockedMove(inventory, task.policy, { type: 'move', bookmarkId: planned.bookmarkId, targetFolderId: planned.targetFolderId });
      const source = inventory.bookmarks.find(node => node.id === planned.bookmarkId)!;
      if (source.parentId !== planned.sourceParentId) throw new Error('书签来源已改变，请重新核对。');
      if (source.parentId === planned.targetFolderId) { task.cursor++; await store.saveTask(task); continue; }
      task.intent = await moveIntent(inventory, { id: source.id, fromParentId: source.parentId!, fromIndex: source.index, toParentId: planned.targetFolderId }, 'apply');
    } else if (task.phase === 'undo') {
      const record = task.applied[task.undoCursor];
      if (!record) {
        if (actual !== task.baseline) throw new Error('基础回滚完成，但整体结构不等于原始快照，请人工核对。');
        task.phase = 'undone'; await store.saveTask(task); return task;
      }
      task.intent = await moveIntent(inventory, record, 'undo');
    } else return task;
    await store.saveTask(task);
  }
  return task;
}
