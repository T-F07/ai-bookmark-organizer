import { fingerprintInventory } from './bookmarks.js';
import type { Inventory, OrganizeTask, Settings, Snapshot, StorageArea } from './types.js';

export const SNAPSHOTS_KEY = 'core.snapshots.v1';
export const SETTINGS_KEY = 'core.settings.v1';
export const TASKS_KEY = 'core.tasks.v1';
export const MAX_SNAPSHOTS = 2;
const QUOTA_BYTES = 10 * 1024 * 1024;
const RESERVED_BYTES = 128 * 1024;
export const DEFAULT_SETTINGS: Readonly<Settings> = Object.freeze({
  schemaVersion: 1, provider: 'deepseek', baseUrl: 'https://api.deepseek.com', model: '',
  strictPrivacy: false, rememberApiKey: false, batchSize: 20, concurrency: 2,
  candidateRootId: '', fallbackFolderId: '', minConfidence: 0.85, autoSave: false, autoSaveThreshold: 0.95, aiConsent: false,
  nativeCapture: true, excludedFolderIds: [], allowLibrary: false
});

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected a data object.');
  return value as Record<string, unknown>;
}

export function validateSettings(value: unknown): Settings {
  const data = object(value);
  const keys = Object.keys(DEFAULT_SETTINGS);
  if (Object.keys(data).some(key => !keys.includes(key))) throw new Error('Unknown settings field; API keys must not be stored here.');
  if (data.schemaVersion !== 1 || !['deepseek', 'openai', 'gemini', 'siliconflow', 'qwen', 'custom'].includes(String(data.provider))) throw new Error('Unsupported settings version or provider.');
  if (typeof data.model !== 'string' || data.model.length > 200 || typeof data.baseUrl !== 'string') throw new Error('Invalid model or Base URL.');
  const url = new URL(data.baseUrl);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new Error('Base URL must be HTTPS without credentials, parameters or fragments.');
  if (typeof data.strictPrivacy !== 'boolean' || typeof data.rememberApiKey !== 'boolean') throw new Error('Invalid settings switches.');
  if (!Number.isInteger(data.batchSize) || Number(data.batchSize) < 1 || Number(data.batchSize) > 100) throw new Error('Batch size must be 1–100.');
  if (!Number.isInteger(data.concurrency) || Number(data.concurrency) < 1 || Number(data.concurrency) > 4) throw new Error('Concurrency must be 1–4.');
  if (typeof data.candidateRootId !== 'string' || typeof data.fallbackFolderId !== 'string') throw new Error('Invalid folder settings.');
  for (const key of ['minConfidence', 'autoSaveThreshold']) {
    if (typeof data[key] !== 'number' || !Number.isFinite(data[key]) || data[key] < 0 || data[key] > 1) throw new Error('Invalid confidence setting.');
  }
  if (typeof data.autoSave !== 'boolean' || typeof data.aiConsent !== 'boolean' || Number(data.autoSaveThreshold) < Number(data.minConfidence)) throw new Error('Invalid automatic-save setting.');
  if (typeof data.nativeCapture !== 'boolean' || !Array.isArray(data.excludedFolderIds) || data.excludedFolderIds.length > 1000 || data.excludedFolderIds.some(id => typeof id !== 'string' || !id || id.length > 100) || new Set(data.excludedFolderIds).size !== data.excludedFolderIds.length) throw new Error('隐私文件夹或自动收藏选项无效。');
  if (typeof data.allowLibrary !== 'boolean') throw new Error('建库授权无效。');
  return structuredClone(data) as unknown as Settings;
}

export async function createSnapshot(inventory: Inventory, taskId: string = crypto.randomUUID(), createdAt = Date.now()): Promise<Snapshot> {
  const snapshot: Snapshot = {
    schemaVersion: 1, taskId, createdAt, fingerprint: await fingerprintInventory(inventory),
    positions: inventory.nodes.map(({ id, parentId, index, title, url, dateAdded }) => ({ id, parentId, index, title, url, dateAdded })),
    childOrder: structuredClone(inventory.childOrder)
  };
  validateSnapshot(snapshot);
  return snapshot;
}

export function validateSnapshot(value: unknown): asserts value is Snapshot {
  const data = object(value);
  if (Object.keys(data).some(key => !['schemaVersion', 'taskId', 'createdAt', 'fingerprint', 'positions', 'childOrder'].includes(key))) throw new Error('Unexpected snapshot field.');
  if (data.schemaVersion !== 1 || typeof data.taskId !== 'string' || !data.taskId || data.taskId.length > 200 ||
      typeof data.createdAt !== 'number' || !Number.isFinite(data.createdAt) || data.createdAt < 0 ||
      typeof data.fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(data.fingerprint) || !Array.isArray(data.positions) || !data.positions.length) {
    throw new Error('Invalid or unsupported snapshot.');
  }
  const positions = new Map<string, Record<string, unknown>>();
  for (const entry of data.positions as unknown[]) {
    const node = object(entry);
    if (Object.keys(node).some(key => !['id', 'parentId', 'index', 'title', 'url', 'dateAdded'].includes(key))) throw new Error('Unexpected position field.');
    if (typeof node.id !== 'string' || !node.id || positions.has(node.id) ||
        !(node.parentId === null || typeof node.parentId === 'string') ||
        !Number.isInteger(node.index) || Number(node.index) < 0 || typeof node.title !== 'string' ||
        !(node.url === null || typeof node.url === 'string') ||
        !(node.dateAdded === null || (typeof node.dateAdded === 'number' && Number.isFinite(node.dateAdded)))) throw new Error('Invalid snapshot position.');
    positions.set(node.id, node);
  }
  const roots = Array.from(positions.values()).filter(node => node.parentId === null);
  if (roots.length !== 1 || roots[0]!.url !== null || roots[0]!.index !== 0) throw new Error('Invalid snapshot root.');
  const orders = object(data.childOrder);
  const orderedIds = new Set<string>();
  for (const [parentId, children] of Object.entries(orders)) {
    const parent = positions.get(parentId);
    if (!parent || parent.url !== null || !Array.isArray(children)) throw new Error('Invalid parent order.');
    for (const [index, id] of children.entries()) {
      const child = typeof id === 'string' ? positions.get(id) : undefined;
      if (!child || child.parentId !== parentId || child.index !== index || orderedIds.has(id)) throw new Error('Invalid child order.');
      orderedIds.add(id);
    }
  }
  for (const node of positions.values()) {
    if (node.url === null && !Object.hasOwn(orders, String(node.id))) throw new Error('Missing folder order.');
    if (node.parentId !== null && !orderedIds.has(String(node.id))) throw new Error('Snapshot has disconnected positions.');
    let parentId = node.parentId;
    let depth = 0;
    while (parentId !== null) {
      if (++depth > 128) throw new Error('Snapshot has a cycle or excessive depth.');
      const parent = positions.get(String(parentId));
      if (!parent) throw new Error('Missing snapshot parent.');
      parentId = parent.parentId;
    }
  }
}

export class CoreStore {
  private queue: Promise<void> = Promise.resolve();
  constructor(private readonly area: StorageArea, private readonly quotaBytes = QUOTA_BYTES, private readonly reserveBytes = RESERVED_BYTES) {}

  private async bytes(keys: string | string[] | null): Promise<number> {
    if (typeof this.area.getBytesInUse === 'function') return this.area.getBytesInUse(keys);
    // Firefox 127 has no local.getBytesInUse. Keep the same application budget
    // using serialized data sizes; never fall back to unlimited storage.
    const data = await this.area.get(keys);
    return Object.entries(data).reduce((total, [key, value]) => total + new TextEncoder().encode(key + JSON.stringify(value)).byteLength, 0);
  }

  private serialize<T>(work: () => Promise<T>): Promise<T> {
    const result = this.queue.then(work);
    this.queue = result.then(() => undefined, () => undefined);
    return result;
  }

  async getSettings(): Promise<Settings> {
    const data = await this.area.get(SETTINGS_KEY);
    return data[SETTINGS_KEY] === undefined ? structuredClone(DEFAULT_SETTINGS) : validateSettings({ ...DEFAULT_SETTINGS, ...object(data[SETTINGS_KEY]) });
  }

  saveSettings(value: unknown): Promise<void> {
    const settings = validateSettings(value);
    return this.serialize(async () => { await this.area.set({ [SETTINGS_KEY]: settings }); });
  }

  async listSnapshots(): Promise<Snapshot[]> {
    const data = await this.area.get(SNAPSHOTS_KEY);
    const stored = data[SNAPSHOTS_KEY];
    if (stored === undefined) return [];
    const envelope = object(stored);
    if (envelope.schemaVersion !== 1 || !Array.isArray(envelope.items) || envelope.items.length > MAX_SNAPSHOTS) throw new Error('Invalid snapshot store; existing recovery data was left unchanged.');
    const ids = new Set<string>();
    for (const snapshot of envelope.items as unknown[]) {
      validateSnapshot(snapshot);
      if (ids.has(snapshot.taskId)) throw new Error('Duplicate stored task ID.');
      ids.add(snapshot.taskId);
    }
    return structuredClone(envelope.items) as Snapshot[];
  }

  saveSnapshot(value: unknown): Promise<void> {
    validateSnapshot(value);
    const snapshot = structuredClone(value);
    return this.serialize(async () => {
      const current = await this.listSnapshots();
      // A task's original baseline is immutable, including when a run resumes.
      if (current.some(item => item.taskId === snapshot.taskId)) throw new Error('A rollback baseline already exists for this task.');
      const envelope = { schemaVersion: 1, items: [snapshot, ...current].slice(0, MAX_SNAPSHOTS) };
      const [totalBytes, oldBytes] = await Promise.all([this.bytes(null), this.bytes(SNAPSHOTS_KEY)]);
      const newBytes = new TextEncoder().encode(SNAPSHOTS_KEY + JSON.stringify(envelope)).byteLength;
      if (totalBytes - oldBytes + newBytes + this.reserveBytes > this.quotaBytes) {
        throw new Error('Snapshot exceeds the storage budget. Previous rollback snapshots were preserved; do not move bookmarks.');
      }
      // Retention and insertion replace ONE value. Never delete old backups before a successful write.
      await this.area.set({ [SNAPSHOTS_KEY]: envelope });
    });
  }

  async listTasks(): Promise<OrganizeTask[]> {
    const data = (await this.area.get(TASKS_KEY))[TASKS_KEY];
    if (data === undefined) return [];
    if (!Array.isArray(data) || data.length > 2) throw new Error('任务记录损坏，未覆盖原数据。');
    for (const raw of data as unknown[]) {
      const task = object(raw);
      if (task.schemaVersion !== 1 || typeof task.id !== 'string' || !Array.isArray(task.moves) || !Array.isArray(task.batches) ||
          !Array.isArray(task.applied) || !['taxonomy', 'draft', 'backup', 'analysis', 'preview', 'apply', 'done', 'undo', 'undone'].includes(String(task.phase)) ||
          !['active', 'paused', 'error'].includes(String(task.status)) || typeof task.expected !== 'string') throw new Error('任务记录版本或结构无效。');
      task.settings = validateSettings({ ...DEFAULT_SETTINGS, ...object(task.settings) });
    }
    return structuredClone(data) as OrganizeTask[];
  }

  async getTask(id: string): Promise<OrganizeTask> {
    const task = (await this.listTasks()).find(item => item.id === id);
    if (!task) throw new Error('任务不存在或已超出最近两次保留范围。');
    return task;
  }

  saveTask(task: OrganizeTask): Promise<void> {
    const copy = structuredClone(task);
    return this.serialize(() => this.putTask(copy));
  }

  updateTask(id: string, update: (task: OrganizeTask) => void): Promise<OrganizeTask> {
    return this.serialize(async () => {
      const task = await this.getTask(id);
      update(task);
      await this.putTask(task);
      return task;
    });
  }

  private async putTask(copy: OrganizeTask): Promise<void> {
      const retained = new Set((await this.listSnapshots()).map(s => s.taskId));
      if (!retained.has(copy.id)) throw new Error('任务的回滚快照不存在，禁止继续。');
      const current = await this.listTasks();
      const items = [copy, ...current.filter(t => t.id !== copy.id && retained.has(t.id))].slice(0, 2);
      const [total, old] = await Promise.all([this.bytes(null), this.bytes(TASKS_KEY)]);
      const size = new TextEncoder().encode(TASKS_KEY + JSON.stringify(items)).byteLength;
      if (total - old + size + this.reserveBytes > this.quotaBytes) throw new Error('任务状态存储空间不足，已停止后续书签操作。');
      await this.area.set({ [TASKS_KEY]: items });
  }
}
