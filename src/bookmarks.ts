import type { BookmarkNode, IndexedNode, Inventory, Scope } from './types.js';

function protectedNode(node: BookmarkNode, depth: number): boolean {
  const flags = [node.metaInfo, node.meta_info];
  const marked = flags.some(meta => meta && ['Trash', 'trash', 'Speeddial', 'speeddial', 'speedDial'].some(key => meta[key] === true || meta[key] === 1 || meta[key] === '1'));
  // Name matching is limited to system roots. A user's normal folder called
  // "Trash" or "Speed Dial" must not be mistaken for a browser-owned node.
  const specialRoot = depth === 1 && /^(trash|recycle bin|speed[\s_-]*dial|回收站|垃圾桶|废纸篓|廢紙簍|快速拨号|快速撥號)$/i.test(node.title.trim());
  return node.unmodifiable !== undefined || node.folderType === 'managed' || node.folderType === 'trash' || node.folderType === 'speed-dial' || node.type === 'separator' || node.isTrash === true || node.isSpeedDial === true || node.speeddial === true || marked || specialRoot;
}

export function scanTree(tree: readonly BookmarkNode[]): Inventory {
  const root = tree[0];
  if (tree.length !== 1 || !root || root.url !== undefined || root.parentId !== undefined) {
    throw new Error('Expected the complete Chrome getTree() result.');
  }
  const nodes: IndexedNode[] = [];
  const childOrder: Record<string, string[]> = Object.create(null) as Record<string, string[]>;
  const warnings: string[] = [];
  const seen = new Set<string>();
  const pending = [{ node: root, parentId: null as string | null, index: 0, rootId: root.id, path: '', managed: false, depth: 0 }];
  while (pending.length) {
    const item = pending.pop()!;
    const { node, parentId, index, depth } = item;
    if (!node.id || seen.has(node.id)) throw new Error('Duplicate or missing bookmark ID.');
    if (depth > 128 || nodes.length >= 1_000_000) throw new Error('Bookmark tree exceeds safe processing limits.');
    if (node.parentId !== undefined && node.parentId !== parentId) throw new Error('Inconsistent bookmark parent.');
    if (node.index !== undefined && node.index !== index) throw new Error('Inconsistent bookmark order.');
    if (node.url !== undefined && node.children?.length) throw new Error('A bookmark cannot contain children.');
    seen.add(node.id);
    const systemRoot = depth === 1;
    const managed = item.managed || protectedNode(node, depth);
    const rootId = systemRoot ? node.id : item.rootId;
    const path = depth === 0 ? '' : item.path ? `${item.path} / ${node.title}` : node.title;
    if (systemRoot && !node.folderType && !['toolbar_____', 'unfiled_____'].includes(node.id)) warnings.push(`系统根目录 ${node.id} 缺少 folderType；不将其自动判定为散落范围。`);
    nodes.push({
      id: node.id, parentId, index, title: node.title, url: node.url ?? null,
      dateAdded: Number.isFinite(node.dateAdded) ? node.dateAdded! : null,
      rootId, path, writable: depth > 0 && !managed, systemRoot,
      folderType: node.folderType ?? (systemRoot && node.id === 'toolbar_____' ? 'bookmarks-bar' : systemRoot && node.id === 'unfiled_____' ? 'other' : null), syncing: node.syncing ?? null
    });
    if (node.url === undefined) {
      const children = node.children ?? [];
      childOrder[node.id] = children.map(child => child.id);
      for (let i = children.length - 1; i >= 0; i--) {
        pending.push({ node: children[i]!, parentId: node.id, index: i, rootId, path, managed, depth: depth + 1 });
      }
    }
  }
  return { nodes, bookmarks: nodes.filter(n => n.url !== null), folders: nodes.filter(n => n.url === null && n.parentId !== null), childOrder, warnings };
}

export function isClassifiable(node: IndexedNode): boolean {
  if (!node.writable || node.url === null) return false;
  try { return ['http:', 'https:'].includes(new URL(node.url).protocol); } catch { return false; }
}

export function selectBookmarks(inventory: Inventory, scope: Scope, now = Date.now()): IndexedNode[] {
  const byId = new Map(inventory.nodes.map(n => [n.id, n]));
  if (!['scattered', 'recent', 'all'].includes(scope.kind)) throw new Error('Invalid scope.');
  if (scope.rootFolderId !== undefined) {
    const root = byId.get(scope.rootFolderId);
    if (!root || root.url !== null || !root.writable) throw new Error('Scope root is not a writable folder.');
  }
  const since = scope.since ?? now - 7 * 24 * 60 * 60 * 1000;
  const until = scope.until ?? now;
  if (scope.kind === 'recent' && (!Number.isFinite(since) || !Number.isFinite(until) || since > until)) {
    throw new Error('Invalid recent-bookmark time range.');
  }
  const inside = (node: IndexedNode): boolean => {
    if (scope.rootFolderId === undefined) return true;
    let id = node.parentId;
    while (id !== null) {
      if (id === scope.rootFolderId) return true;
      id = byId.get(id)?.parentId ?? null;
    }
    return false;
  };
  return inventory.bookmarks.filter(node => {
    if (!isClassifiable(node) || !inside(node)) return false;
    if (scope.kind === 'all') return true;
    if (scope.kind === 'recent') return node.dateAdded !== null && node.dateAdded >= since && node.dateAdded <= until;
    const parent = node.parentId === null ? undefined : byId.get(node.parentId);
    return parent?.systemRoot === true && ['bookmarks-bar', 'other'].includes(parent.folderType ?? '');
  });
}

export async function fingerprintInventory(inventory: Inventory): Promise<string> {
  const canonical = [...inventory.nodes].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0).map(({ id, parentId, index, title, url, dateAdded, writable, folderType, syncing }) =>
    [id, parentId, index, title, url, dateAdded, writable, folderType, syncing]);
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(canonical)));
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}
