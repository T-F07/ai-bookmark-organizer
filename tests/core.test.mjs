import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { scanTree, selectBookmarks, fingerprintInventory } from '../dist/bookmarks.js';
import { sanitizeUrl, createLockedPolicy, createAliases, normalizeAlias, assertLockedMove, validateRecommendations } from '../dist/policy.js';
import { CoreStore, createSnapshot, DEFAULT_SETTINGS, SNAPSHOTS_KEY, SETTINGS_KEY } from '../dist/storage.js';

const now = Date.UTC(2026, 11, 3);
const day = 86_400_000;
const folder = (id, title, children = [], extra = {}) => ({ id, title, children, ...extra });
const link = (id, url = `https://example.com/${id}`, dateAdded = now - day) => ({ id, title: id, url, dateAdded });

function tree() {
  const result = [folder('root', '', [
    folder('account-bar', '书签栏', [
      link('loose-ai'),
      folder('container', '我的收藏夹｜已分类', [
        folder('ai', '01 AI与编程', [link('classified-old', undefined, now - 40 * day)]),
        folder('network', '02 网络与VPS'),
        folder('fallback', '99 待核对'),
        link('container-loose'),
        link('same-url-1', 'https://example.com/same'),
        link('same-url-2', 'https://example.com/same'),
        { id: 'missing-date', title: '无日期', url: 'https://example.com/unknown' }
      ])
    ], { folderType: 'bookmarks-bar', syncing: true }),
    folder('local-bar', '书签栏', [link('local-loose')], { folderType: 'bookmarks-bar', syncing: false }),
    folder('other-root', '其他书签', [link('other-loose'), link('script', 'javascript:alert(1)'), link('invalid', 'not a URL')], { folderType: 'other' }),
    folder('mobile-root', '移动设备书签', [link('mobile-link')], { folderType: 'mobile' }),
    folder('managed-root', '托管', [folder('managed-sub', '公司', [link('managed-link')])], { folderType: 'managed' })
  ])];
  function number(nodes, parentId) {
    nodes.forEach((node, index) => {
      if (parentId !== undefined) { node.parentId = parentId; node.index = index; }
      if (node.children) number(node.children, node.id);
    });
  }
  number(result);
  return result;
}

function context() {
  const inventory = scanTree(tree());
  const policy = createLockedPolicy(inventory, ['ai', 'network'], 'fallback');
  const bookmarks = ['same-url-1', 'same-url-2'].map(id => inventory.bookmarks.find(b => b.id === id));
  return { inventory, policy, aliases: createAliases(bookmarks, policy) };
}

class MemoryArea {
  data = {};
  failNext = false;
  async get(keys) {
    const names = keys === null ? Object.keys(this.data) : typeof keys === 'string' ? [keys] : keys;
    return structuredClone(Object.fromEntries(names.filter(key => Object.hasOwn(this.data, key)).map(key => [key, this.data[key]])));
  }
  async set(items) {
    if (this.failNext) { this.failNext = false; throw new Error('Simulated storage failure'); }
    await Promise.resolve();
    Object.assign(this.data, structuredClone(items));
  }
  async remove(keys) { for (const key of typeof keys === 'string' ? [keys] : keys) delete this.data[key]; }
  async getBytesInUse(keys) {
    const data = await this.get(keys);
    return Object.entries(data).reduce((sum, [key, value]) => sum + new TextEncoder().encode(key + JSON.stringify(value)).byteLength, 0);
  }
}

test('scan preserves Chrome IDs, sibling order and account/local root identities', () => {
  const inventory = scanTree(tree());
  assert.deepEqual(inventory.childOrder['account-bar'], ['loose-ai', 'container']);
  assert.equal(inventory.folders.find(f => f.id === 'account-bar').syncing, true);
  assert.equal(inventory.folders.find(f => f.id === 'local-bar').syncing, false);
  assert.equal(inventory.bookmarks.find(b => b.id === 'managed-link').writable, false);
  assert.equal(inventory.folders.find(f => f.id === 'managed-sub').writable, false);
});

test('scattered means direct links in bar/other roots, not links in user containers or mobile', () => {
  assert.deepEqual(selectBookmarks(scanTree(tree()), { kind: 'scattered' }).map(n => n.id), ['loose-ai', 'local-loose', 'other-loose']);
});

test('recent uses dateAdded, subtree restrictions, inclusive boundaries and excludes unknown timestamps', () => {
  const inventory = scanTree(tree());
  const recent = selectBookmarks(inventory, { kind: 'recent', rootFolderId: 'container', since: now - day, until: now });
  assert.deepEqual(recent.map(b => b.id), ['container-loose', 'same-url-1', 'same-url-2']);
  assert.throws(() => selectBookmarks(inventory, { kind: 'recent', since: now, until: now - 1 }));
  assert.throws(() => selectBookmarks(inventory, { kind: 'all', rootFolderId: 'managed-sub' }));
});

test('all scope excludes managed nodes and non-HTTP(S) URLs, but includes old classified bookmarks', () => {
  const selected = selectBookmarks(scanTree(tree()), { kind: 'all', rootFolderId: 'container' });
  assert.ok(selected.some(b => b.id === 'classified-old'));
  const ids = selectBookmarks(scanTree(tree()), { kind: 'all' }).map(b => b.id);
  assert.ok(!['managed-link', 'script', 'invalid'].some(id => ids.includes(id)));
});

test('malformed trees fail before generating a plan', () => {
  const duplicate = tree();
  duplicate[0].children[0].children[0].id = 'container';
  assert.throws(() => scanTree(duplicate), /Duplicate/);
  const inconsistent = tree();
  inconsistent[0].children[0].children[0].parentId = 'wrong';
  assert.throws(() => scanTree(inconsistent), /parent/);
});

test('missing folderType is reported without guessing bar/other from translated titles', () => {
  const source = tree();
  delete source[0].children[0].folderType;
  const inventory = scanTree(source);
  assert.equal(inventory.warnings.length, 1);
  assert.ok(!selectBookmarks(inventory, { kind: 'scattered' }).some(b => b.id === 'loose-ai'));
});

test('default URL privacy strips trackers case-insensitively and keeps functional parameters and their encoding', () => {
  const source = 'https://youtube.com/watch?v=abc%2Fdef&q=a+b&utm_source=x&UTM_MEDIUM=y&fbclid=z&spm=1#chapter';
  assert.equal(sanitizeUrl(source), 'https://youtube.com/watch?v=abc%2Fdef&q=a+b');
  assert.equal(sanitizeUrl('https://forum.example/thread.php?id=123&page=2&%75tm_campaign=x'), 'https://forum.example/thread.php?id=123&page=2');
  assert.equal(sanitizeUrl('https://example.com/?tag=one&tag=two&spm=x'), 'https://example.com/?tag=one&tag=two');
});

test('strict privacy removes all parameters; original URL is unchanged; credentials are never forwarded', () => {
  const original = 'https://user:secret@example.com/watch?v=123#x';
  assert.equal(sanitizeUrl(original, true), 'https://example.com/watch');
  assert.equal(original, 'https://user:secret@example.com/watch?v=123#x');
  assert.throws(() => sanitizeUrl('javascript:alert(1)'));
});

test('policy requires an existing writable user folder as fallback and rejects system roots', () => {
  const inventory = scanTree(tree());
  assert.throws(() => createLockedPolicy(inventory, ['ai'], 'missing'));
  assert.throws(() => createLockedPolicy(inventory, ['account-bar'], 'fallback'));
  assert.throws(() => createLockedPolicy(inventory, ['managed-sub'], 'fallback'));
  const policy = createLockedPolicy(inventory, ['ai', 'ai'], 'fallback');
  assert.deepEqual(policy.candidateFolderIds, ['ai', 'fallback']);
  assert.throws(() => policy.candidateFolderIds.push('network'));
});

test('aliases have no leading zeroes and normalize letter case only', () => {
  const { aliases } = context();
  assert.deepEqual([...aliases.bookmarks.keys()], ['b1', 'b2']);
  assert.deepEqual([...aliases.folders.keys()], ['f1', 'f2', 'f3']);
  assert.equal(normalizeAlias(' B1 ', 'b'), 'b1');
  for (const bad of ['b01', 'b0', 'b-1', '1', 1]) assert.throws(() => normalizeAlias(bad, 'b'));
});

test('AI output order and duplicate URLs cannot swap bookmark identities', () => {
  const { inventory, policy, aliases } = context();
  const result = validateRecommendations([
    { bookmarkId: 'b2', folderId: 'f2', confidence: 0.99 },
    { bookmarkId: 'B1', folderId: 'F1', confidence: 0.96 }
  ], inventory, policy, aliases);
  assert.deepEqual(result.moves.map(m => [m.bookmarkId, m.targetFolderId]), [['same-url-2', 'network'], ['same-url-1', 'ai']]);
  assert.deepEqual(result.missingIds, []);
});

test('ambiguous and low-confidence results go to the exact fallback ID', () => {
  const { inventory, policy, aliases } = context();
  const result = validateRecommendations([
    { bookmarkId: 'b1', folderId: 'f1', confidence: 0.2 },
    { bookmarkId: 'b2', folderId: 'f2', confidence: 0.99, ambiguous: true }
  ], inventory, policy, aliases);
  assert.ok(result.moves.every(m => m.fallback && m.targetFolderId === 'fallback'));
});

test('invalid IDs, duplicates, model-created paths, NaN and coerced scores are rejected', () => {
  const { inventory, policy, aliases } = context();
  const good = { bookmarkId: 'b1', folderId: 'f1', confidence: 0.95 };
  for (const invalid of [
    [{ ...good, folderId: 'f999' }], [{ ...good, bookmarkId: 'b999' }],
    [good, good], [{ ...good, newPath: 'AI/新目录' }],
    [{ ...good, confidence: NaN }], [{ ...good, confidence: '0.99' }]
  ]) assert.throws(() => validateRecommendations(invalid, inventory, policy, aliases));
});

test('missing AI results stay explicitly unresolved', () => {
  const { inventory, policy, aliases } = context();
  const result = validateRecommendations([{ bookmarkId: 'b2', folderId: 'f1', confidence: 0.95 }], inventory, policy, aliases);
  assert.deepEqual(result.missingIds, ['same-url-1']);
});

test('lock blocks directory mutation and rechecks deleted/managed targets against fresh inventory', () => {
  const { inventory, policy } = context();
  for (const type of ['create-folder', 'rename-folder', 'remove-folder', 'create', 'update', 'remove']) {
    assert.throws(() => assertLockedMove(inventory, policy, { type, bookmarkId: 'loose-ai', targetFolderId: 'ai' }));
  }
  assert.throws(() => assertLockedMove({ ...inventory, folders: inventory.folders.filter(f => f.id !== 'ai') }, policy, { type: 'move', bookmarkId: 'loose-ai', targetFolderId: 'ai' }));
});

test('fingerprint is stable and detects title, position and URL drift', async () => {
  const first = scanTree(tree());
  assert.equal(await fingerprintInventory(first), await fingerprintInventory(scanTree(tree())));
  const other = scanTree(tree());
  other.nodes.find(n => n.id === 'loose-ai').url += '?changed=1';
  assert.notEqual(await fingerprintInventory(first), await fingerprintInventory(other));
});

test('snapshot round trip preserves exact positions, title, URL, dates and folder sibling order', async () => {
  const inventory = scanTree(tree());
  const area = new MemoryArea();
  const store = new CoreStore(area);
  const snapshot = await createSnapshot(inventory, 'task-1', now);
  await store.saveSnapshot(snapshot);
  const [saved] = await store.listSnapshots();
  assert.deepEqual(saved, snapshot);
  assert.equal(saved.positions.find(p => p.id === 'classified-old').dateAdded, now - 40 * day);
  assert.deepEqual(saved.childOrder.container, inventory.childOrder.container);
});

test('retention keeps only two newest successfully started tasks, even for queued concurrent writes', async () => {
  const store = new CoreStore(new MemoryArea());
  const inventory = scanTree(tree());
  const snapshots = await Promise.all([1, 2, 3, 4].map(i => createSnapshot(inventory, `task-${i}`, now + i)));
  await Promise.all(snapshots.map(s => store.saveSnapshot(s)));
  assert.deepEqual((await store.listSnapshots()).map(s => s.taskId), ['task-4', 'task-3']);
});

test('failed third write preserves both old snapshots and never deletes first', async () => {
  const area = new MemoryArea();
  const store = new CoreStore(area);
  const inventory = scanTree(tree());
  await store.saveSnapshot(await createSnapshot(inventory, 'task-1', now));
  await store.saveSnapshot(await createSnapshot(inventory, 'task-2', now + 1));
  area.failNext = true;
  await assert.rejects(store.saveSnapshot(await createSnapshot(inventory, 'task-3', now + 2)), /failure/);
  assert.deepEqual((await store.listSnapshots()).map(s => s.taskId), ['task-2', 'task-1']);
});

test('one oversized snapshot and unrelated storage usage cannot evict the previous recovery baseline', async () => {
  const area = new MemoryArea();
  const inventory = scanTree(tree());
  await new CoreStore(area).saveSnapshot(await createSnapshot(inventory, 'old', now));
  const before = structuredClone(area.data);
  const budget = await area.getBytesInUse(null);
  await assert.rejects(new CoreStore(area, budget + 10, 0).saveSnapshot(await createSnapshot(inventory, 'new', now)), /budget/);
  assert.deepEqual(area.data, before);
  area.data.other = 'x'.repeat(20_000);
  await assert.rejects(new CoreStore(area, 20_000, 0).saveSnapshot(await createSnapshot(inventory, 'new', now)), /budget/);
  assert.deepEqual(area.data[SNAPSHOTS_KEY], before[SNAPSHOTS_KEY]);
});

test('resume cannot overwrite a task baseline; malformed orders and unknown versions are rejected', async () => {
  const store = new CoreStore(new MemoryArea());
  const snapshot = await createSnapshot(scanTree(tree()), 'same-task', now);
  await store.saveSnapshot(snapshot);
  await assert.rejects(store.saveSnapshot(snapshot), /already exists/);
  const bad = structuredClone(snapshot);
  bad.childOrder.container.reverse();
  assert.throws(() => store.saveSnapshot(bad), /order/);
  assert.throws(() => store.saveSnapshot({ ...snapshot, schemaVersion: 99 }));
});

test('corrupt persisted recovery data is reported and is never silently overwritten', async () => {
  const area = new MemoryArea();
  area.data[SNAPSHOTS_KEY] = { schemaVersion: 99, items: [] };
  const before = structuredClone(area.data);
  const store = new CoreStore(area);
  await assert.rejects(store.saveSnapshot(await createSnapshot(scanTree(tree()), 'new', now)), /Invalid snapshot store/);
  assert.deepEqual(area.data, before);
});

test('settings default to normal URL privacy and session key preference; unknown secret fields cannot leak into settings', async () => {
  const area = new MemoryArea();
  const store = new CoreStore(area);
  assert.deepEqual(await store.getSettings(), DEFAULT_SETTINGS);
  await store.saveSettings({ ...DEFAULT_SETTINGS, strictPrivacy: true });
  assert.equal((await store.getSettings()).strictPrivacy, true);
  assert.equal(area.data[SETTINGS_KEY].rememberApiKey, false);
  assert.throws(() => store.saveSettings({ ...DEFAULT_SETTINGS, apiKey: 'secret' }), /API keys/);
  assert.throws(() => store.saveSettings({ ...DEFAULT_SETTINGS, baseUrl: 'https://user:pass@example.com' }));
});

test('manifest has no content scripts or mandatory all-site access, and only optional downloads', async () => {
  const manifest = JSON.parse(await readFile(new URL('../dist/manifest.json', import.meta.url), 'utf8'));
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.minimum_chrome_version, '123');
  for (const key of ['content_scripts', 'host_permissions', 'web_accessible_resources']) assert.ok(!(key in manifest));
  for (const permission of ['tabs', 'alarms', 'offscreen', 'unlimitedStorage', 'downloads', 'history', 'cookies']) assert.ok(!manifest.permissions.includes(permission));
  assert.deepEqual(manifest.optional_permissions, ['downloads']);
  assert.equal(manifest.commands._execute_action.suggested_key.default, 'Alt+Shift+S');
  assert.equal(manifest.commands._execute_action.suggested_key.mac, 'Command+Shift+S');
});

test('worker initialization performs no reads, writes, network calls or navigation registrations; scan accepts only extension UI', async () => {
  let listener;
  let reads = 0;
  const area = new MemoryArea();
  globalThis.chrome = {
    storage: { local: area },
    contextMenus: { onClicked: { addListener: () => {} } },
    bookmarks: { getTree: async () => { reads++; return tree(); }, onCreated: { addListener: () => {} }, onImportBegan: { addListener: () => {} }, onImportEnded: { addListener: () => {} } },
    runtime: { id: 'test-id', getURL: path => `chrome-extension://test-id/${path}`, onInstalled: { addListener: () => {} }, onMessage: { addListener: value => { listener = value; } } }
  };
  try {
    await import(`../dist/background.js?test=${Date.now()}`);
    assert.equal(reads, 0);
    assert.equal(listener({ type: 'CORE_SCAN' }, { id: 'test-id', url: 'https://untrusted.example/' }, () => assert.fail('untrusted sender accepted')), false);
    const response = await new Promise(resolve => {
      assert.equal(listener({ type: 'CORE_SCAN' }, { id: 'test-id', url: 'chrome-extension://test-id/ui/index.html' }, resolve), true);
    });
    assert.equal(response.ok, true);
    assert.equal(response.data.scattered, 3);
    assert.equal(reads, 1);
    assert.deepEqual(area.data, {});
  } finally { delete globalThis.chrome; }
});
