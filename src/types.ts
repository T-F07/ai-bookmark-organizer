export type FolderType = 'bookmarks-bar' | 'other' | 'mobile' | 'managed' | 'trash' | 'speed-dial';

export interface BookmarkNode {
  id: string;
  title: string;
  parentId?: string;
  index?: number;
  url?: string;
  dateAdded?: number;
  folderType?: FolderType;
  syncing?: boolean;
  unmodifiable?: string;
  type?: 'bookmark' | 'folder' | 'separator';
  isTrash?: boolean;
  isSpeedDial?: boolean;
  speeddial?: boolean;
  metaInfo?: Record<string, unknown>;
  meta_info?: Record<string, unknown>;
  children?: BookmarkNode[];
}

export interface IndexedNode {
  id: string;
  parentId: string | null;
  index: number;
  title: string;
  url: string | null;
  dateAdded: number | null;
  rootId: string;
  path: string;
  writable: boolean;
  systemRoot: boolean;
  folderType: FolderType | null;
  syncing: boolean | null;
}

export interface Inventory {
  nodes: IndexedNode[];
  bookmarks: IndexedNode[];
  folders: IndexedNode[];
  childOrder: Record<string, string[]>;
  warnings: string[];
}

export interface Scope {
  kind: 'scattered' | 'recent' | 'all';
  rootFolderId?: string;
  since?: number;
  until?: number;
}

export interface LockedPolicy {
  readonly mode: 'B';
  readonly locked: true;
  readonly candidateFolderIds: readonly string[];
  readonly fallbackFolderId: string;
  readonly minConfidence: number;
}

export interface AliasMap {
  bookmarks: ReadonlyMap<string, string>;
  folders: ReadonlyMap<string, string>;
}

export type ClassificationFallbackReason = 'MODEL_AMBIGUOUS' | 'SCORE_BELOW_CLASSIFY' | 'MODEL_CHOSE_REVIEW';

export interface PlannedMove {
  bookmarkId: string;
  sourceParentId: string;
  sourceIndex: number;
  targetFolderId: string;
  confidence: number;
  fallback: boolean;
  // Optional for tasks saved before recommendation diagnostics were introduced.
  // Folder identities use the same namespace as targetFolderId (native B / draft A).
  recommendedFolderId?: string;
  fallbackReason?: ClassificationFallbackReason | null;
}

export interface Position {
  id: string;
  parentId: string | null;
  index: number;
  title: string;
  url: string | null;
  dateAdded: number | null;
}

export interface Snapshot {
  schemaVersion: 1;
  taskId: string;
  createdAt: number;
  fingerprint: string;
  positions: Position[];
  childOrder: Record<string, string[]>;
}

export interface StorageArea {
  get(keys: string | string[] | null): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
  getBytesInUse?(keys: string | string[] | null): Promise<number>;
}

export interface Settings {
  schemaVersion: 1;
  provider: 'deepseek' | 'openai' | 'gemini' | 'siliconflow' | 'qwen' | 'custom';
  baseUrl: string;
  model: string;
  strictPrivacy: boolean;
  rememberApiKey: boolean;
  batchSize: number;
  concurrency: number;
  candidateRootId: string;
  fallbackFolderId: string;
  minConfidence: number;
  autoSave: boolean;
  autoSaveThreshold: number;
  aiConsent: boolean;
  nativeCapture: boolean;
  excludedFolderIds: string[];
  allowLibrary: boolean;
}

export interface NativeNotice { kind: 'ok' | 'error' | 'skipped'; message: string; at: number; }

export interface PageInfo { title: string; url: string; description: string; }
export interface QuickJob {
  id: string; tabId: number; createdAt: number; page: PageInfo;
  recommendation?: { folderId: string; confidence: number; fallback: boolean; autoSaveBlockReason?: 'CLASSIFICATION_FALLBACK' | 'SCORE_BELOW_AUTOSAVE' | null };
  savedId?: string;
}
export interface Batch {
  ids: string[]; attempts: number; state: 'pending' | 'done' | 'failed'; retryAt: number; error: string | null;
}
export interface MoveRecord { id: string; fromParentId: string; fromIndex: number; toParentId: string; }
export interface MoveIntent {
  direction: 'apply' | 'undo'; record: MoveRecord; before: string; after: string; parentId: string; index: number;
}
export interface OrganizeTask {
  schemaVersion: 1; id: string; createdAt: number;
  phase: 'taxonomy' | 'draft' | 'backup' | 'analysis' | 'preview' | 'apply' | 'done' | 'undo' | 'undone';
  status: 'active' | 'paused' | 'error'; error: string | null;
  scope: Scope; policy: LockedPolicy; settings: Settings;
  baseline: string; expected: string; batches: Batch[]; moves: PlannedMove[];
  cursor: number; applied: MoveRecord[]; intent: MoveIntent | null; undoCursor: number;
  downloadId: number | null; backupComplete: boolean;
  library?: LibraryState;
  source?: 'api' | 'web';
  locale?: string;
  web?: { version: number; completed: number[]; assignments: LibraryAssignment[] };
}

export interface DraftFolder { id: string; parentId: string | null; title: string; }
export interface LibraryPlan { taskId: string; version: number; folders: DraftFolder[]; fallbackId: string; }
export interface LibraryAssignment { bookmarkId: string; folderId: string; confidence: number; ambiguous?: boolean; }
export interface CreateFolderIntent {
  tempId: string; parentId: string; title: string; status: 'creating'; at: number;
  before: string; beforeChildren: string[];
}
export interface CreatedFolder { tempId: string; id: string; parentId: string; title: string; dateAdded: number | null; status: 'created'; }
export interface LibraryState {
  version: number; parentId: string; containerTitle: string;
  aliases: Record<string, string>; plan: LibraryPlan | null; locked: boolean;
  themes: string[][]; themeCursor: number;
  assignments: LibraryAssignment[];
  preCreateIntent: CreateFolderIntent | null; createdMap: Record<string, string>;
  createdFolders: CreatedFolder[];
  rollbackStage: 'bookmarks' | 'order' | 'folders'; orderCursor: number; cleanupCursor: number;
  deleteIntent: { id: string; before: string; after: string } | null;
  rollbackReport: string[];
}
