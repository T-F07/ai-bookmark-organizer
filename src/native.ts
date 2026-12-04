import { classify } from './ai.js';
import { scanTree } from './bookmarks.js';
import { configuredPolicy } from './organize.js';
import { assertLockedMove, assertUrlPrivacy, isExcluded } from './policy.js';
import type { CoreStore } from './storage.js';
import type { BookmarkNode, NativeNotice, Settings } from './types.js';

const KEY = 'native.runtime.v1';
interface RuntimeState {
  importing: boolean;
  seen: { id: string; at: number }[];
  internal: { token: string; url: string; parentId: string; until: number }[];
  last: NativeNotice | null;
  badge: { token: string; expiresAt: number } | null;
}
type Exclusive = <T>(work: () => Promise<T>) => Promise<T>;

export class NativeBookmarks {
  private stateQueue: Promise<void> = Promise.resolve();
  private jobs: Promise<void> = Promise.resolve();
  private badgeQueue: Promise<void> = Promise.resolve();
  private internalDepth = 0;
  private importing = false;
  private generation = 0;
  private pending = 0;
  private controllers = new Set<AbortController>();

  constructor(private readonly store: CoreStore, private readonly authorize: (s: Settings) => Promise<string>, private readonly exclusive: Exclusive) {}

  private async read(): Promise<RuntimeState> {
    const raw = (await chrome.storage.session.get(KEY))[KEY] as RuntimeState | undefined;
    return raw ?? { importing: false, seen: [], internal: [], last: null, badge: null };
  }
  private update<T>(work: (state: RuntimeState) => T): Promise<T> {
    const operation = this.stateQueue.then(async () => {
      const state = await this.read();
      state.seen = state.seen.filter(item => Date.now() - item.at < 10 * 60_000).slice(-200);
      state.internal = state.internal.filter(item => item.until > Date.now());
      const result = work(state);
      await chrome.storage.session.set({ [KEY]: state });
      return result;
    });
    this.stateQueue = operation.then(() => undefined, () => undefined);
    return operation;
  }

  supportsCapture(): boolean {
    return typeof chrome.bookmarks.onImportBegan?.addListener === 'function' && typeof chrome.bookmarks.onImportEnded?.addListener === 'function';
  }

  install(): void {
    // Without import lifecycle events a bulk import cannot be distinguished
    // from ordinary saves. Disable automatic capture rather than flood the AI.
    if (!this.supportsCapture()) return;
    // Register synchronously. No tab/navigation listeners, DOM injection or timers at startup.
    chrome.bookmarks.onImportBegan.addListener(() => {
      this.importing = true; this.cancel();
      void this.update(state => { state.importing = true; }).catch(() => undefined);
    });
    chrome.bookmarks.onImportEnded.addListener(() => {
      this.importing = false;
      void this.update(state => { state.importing = false; }).catch(() => undefined);
    });
    chrome.bookmarks.onCreated.addListener((id, node) => {
      if (this.importing || this.internalDepth || !node.url || !/^https?:\/\//i.test(node.url) || node.unmodifiable || this.pending >= 4) return;
      // Historical sync arrivals are not treated as a new local save. The API still
      // cannot identify the creator, so recent sync/other-extension arrivals remain possible.
      if (node.dateAdded !== undefined && Date.now() - node.dateAdded > 120_000) return;
      const generation = this.generation;
      this.pending++;
      const operation = this.jobs.then(() => generation === this.generation ? this.process(id, node, generation) : undefined);
      this.jobs = operation.catch(() => undefined).finally(() => { this.pending--; });
    });
  }

  cancel(): void {
    this.generation++;
    for (const controller of this.controllers) controller.abort();
  }

  async createInternal(details: { title: string; url: string; parentId: string }): Promise<chrome.bookmarks.BookmarkTreeNode> {
    this.internalDepth++;
    const token = crypto.randomUUID();
    try {
      // Durable exact-match marker precedes the API call; the in-memory depth also
      // covers onCreated arriving before create() has returned its ID.
      await this.update(state => { state.internal.push({ token, url: details.url, parentId: details.parentId, until: Date.now() + 120_000 }); });
      const node = await chrome.bookmarks.create(details);
      await this.update(state => {
        state.seen.push({ id: node.id, at: Date.now() });
        state.internal = state.internal.filter(item => item.token !== token);
      });
      return node;
    } finally { this.internalDepth--; }
  }

  async notice(): Promise<NativeNotice | null> {
    await this.badgeEffect(async () => {
      const clear = await this.update(state => {
        if (!state.badge || state.badge.expiresAt > Date.now()) return false;
        state.badge = null; return true;
      });
      if (clear) await chrome.action.setBadgeText({ text: '' });
    });
    return (await this.read()).last;
  }

  private badgeEffect(work: () => Promise<void>): Promise<void> {
    const operation = this.badgeQueue.then(work);
    this.badgeQueue = operation.catch(() => undefined);
    return operation;
  }

  private async publish(kind: NativeNotice['kind'], message: string): Promise<void> {
    const token = crypto.randomUUID();
    await this.badgeEffect(async () => {
      await this.update(state => { state.last = { kind, message, at: Date.now() }; state.badge = { token, expiresAt: Date.now() + 3000 }; });
      await chrome.action.setBadgeBackgroundColor({ color: kind === 'ok' ? '#23834b' : '#a65b16' });
      await chrome.action.setBadgeText({ text: kind === 'ok' ? 'OK' : '!' });
    });
    // One-shot feedback only, never used to keep the Worker alive. Expiry is also
    // reconciled on the next UI/event if the browser terminates this callback.
    setTimeout(() => {
      void this.badgeEffect(async () => {
        const clear = await this.update(state => {
          if (state.badge?.token !== token) return false;
          state.badge = null; return true;
        });
        if (clear) await chrome.action.setBadgeText({ text: '' });
      }).catch(() => undefined);
    }, 3000);
  }

  private async activeTask(): Promise<boolean> {
    return (await this.store.listTasks()).some(task => !['done', 'undone'].includes(task.phase));
  }

  private async process(id: string, eventNode: BookmarkNode, generation: number): Promise<void> {
    const controller = new AbortController(); this.controllers.add(controller);
    try {
      const settings = await this.store.getSettings();
      if (!settings.nativeCapture || !settings.aiConsent || this.importing || await this.activeTask()) return;
      await this.stateQueue;
      const state = await this.read();
      if (state.importing || state.seen.some(item => item.id === id && Date.now() - item.at < 600_000) || state.internal.some(item => item.until > Date.now() && item.url === eventNode.url && item.parentId === eventNode.parentId)) return;
      const tree = scanTree(await chrome.bookmarks.getTree());
      const source = tree.bookmarks.find(node => node.id === id);
      if (!source?.writable || source.url !== eventNode.url || source.parentId !== eventNode.parentId || isExcluded(tree, id, settings.excludedFolderIds)) return;
      assertUrlPrivacy(tree, source.url!, settings.excludedFolderIds);
      const claimed = await this.update(current => {
        if (current.importing || current.seen.some(item => item.id === id)) return false;
        current.seen.push({ id, at: Date.now() }); return true;
      });
      if (!claimed) return;
      const policy = configuredPolicy(tree, settings);
      const key = await this.authorize(settings);
      if (controller.signal.aborted || generation !== this.generation) return;
      const result = (await classify(settings, key, tree, policy, [source], undefined, controller.signal))[0]!;
      await this.exclusive(async () => {
        const latest = await this.store.getSettings();
        const runtime = await this.read();
        if (controller.signal.aborted || generation !== this.generation || this.importing || runtime.importing || await this.activeTask() || JSON.stringify(latest) !== JSON.stringify(settings)) return;
        const currentTree = scanTree(await chrome.bookmarks.getTree());
        const current = currentTree.bookmarks.find(node => node.id === id);
        // Never fight a user's edit in Chrome's own bookmark bubble.
        if (!current || current.url !== source.url || current.title !== source.title || current.parentId !== source.parentId || isExcluded(currentTree, id, latest.excludedFolderIds)) return;
        assertUrlPrivacy(currentTree, current.url!, latest.excludedFolderIds);
        const currentPolicy = configuredPolicy(currentTree, latest);
        assertLockedMove(currentTree, currentPolicy, { type: 'move', bookmarkId: id, targetFolderId: result.targetFolderId });
        if (current.parentId !== result.targetFolderId) await chrome.bookmarks.move(id, { parentId: result.targetFolderId });
        const destination = currentTree.folders.find(folder => folder.id === result.targetFolderId)!;
        await this.publish('ok', '刚才的新收藏已放到：' + destination.path + (result.fallback ? '（AI 拿不准，先放这里）' : ''));
      });
    } catch {
      if (!controller.signal.aborted) await this.publish('error', '刚才的新收藏未自动归类，仍保留在原位置。请检查 AI 连接与拿不准时的保存位置，或到批量整理中核对。').catch(() => undefined);
    } finally { this.controllers.delete(controller); }
  }
}
