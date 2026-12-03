import { fingerprintInventory } from './bookmarks.js';
import type { Inventory, MoveIntent, MoveRecord, Snapshot } from './types.js';

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, value => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[value]!);
}

export function snapshotHtml(snapshot: Snapshot): string {
  const byId = new Map(snapshot.positions.map(node => [node.id, node]));
  const root = snapshot.positions.find(node => node.parentId === null);
  if (!root) throw new Error('快照缺少根节点。');
  const render = (id: string): string => {
    const node = byId.get(id);
    if (!node) throw new Error('快照引用了不存在的节点。');
    const date = node.dateAdded === null ? '' : ` ADD_DATE="${Math.floor(node.dateAdded / 1000)}"`;
    if (node.url !== null) return `<DT><A HREF="${escapeHtml(node.url)}"${date}>${escapeHtml(node.title)}</A>\n`;
    return `<DT><H3${date}>${escapeHtml(node.title)}</H3>\n<DL><p>\n${(snapshot.childOrder[id] ?? []).map(render).join('')}</DL><p>\n`;
  };
  return '<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">\n<TITLE>Bookmarks</TITLE>\n<H1>Bookmarks</H1>\n<DL><p>\n' + (snapshot.childOrder[root.id] ?? []).map(render).join('') + '</DL><p>\n';
}

export async function moveIntent(inventory: Inventory, record: MoveRecord, direction: 'apply' | 'undo'): Promise<MoveIntent> {
  const parentId = direction === 'apply' ? record.toParentId : record.fromParentId;
  const predicted = structuredClone(inventory);
  const node = predicted.nodes.find(item => item.id === record.id);
  if (!node || node.parentId === null || node.url === null || !node.writable) throw new Error('移动源不可用。');
  const oldOrder = predicted.childOrder[node.parentId];
  const newOrder = predicted.childOrder[parentId];
  if (!oldOrder || !newOrder) throw new Error('目标目录不可用。');
  const position = oldOrder.indexOf(node.id);
  if (position < 0) throw new Error('移动源顺序不一致。');
  oldOrder.splice(position, 1);
  const index = direction === 'apply' ? newOrder.length : Math.min(record.fromIndex, newOrder.length);
  newOrder.splice(index, 0, node.id);
  node.parentId = parentId;
  const target = predicted.nodes.find(item => item.id === parentId);
  if (target?.syncing !== null && target?.syncing !== undefined) node.syncing = target.syncing;
  for (const id of new Set([...oldOrder, ...newOrder])) {
    const entry = predicted.nodes.find(item => item.id === id)!;
    entry.index = (entry.parentId === parentId ? newOrder : oldOrder).indexOf(id);
  }
  return { direction, record, parentId, index, before: await fingerprintInventory(inventory), after: await fingerprintInventory(predicted) };
}

export async function waitForDownload(id: number): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const finish = (error?: Error): void => {
      clearTimeout(timer); chrome.downloads.onChanged.removeListener(listener);
      if (error) reject(error); else resolve();
    };
    const inspect = (): void => {
      void chrome.downloads.search({ id }).then(items => {
        const item = items[0];
        if (!item || item.state === 'interrupted' || (item.state === 'complete' && item.exists === false)) finish(new Error('HTML 备份下载中断或文件不可用。'));
        else if (item.state === 'complete') finish();
      }, () => finish(new Error('无法检查 HTML 备份下载。')));
    };
    const listener = (delta: chrome.downloads.DownloadDelta): void => { if (delta.id === id) inspect(); };
    const timer = setTimeout(() => finish(new Error('等待下载超时；可在重新打开整理页后继续。')), 120_000);
    chrome.downloads.onChanged.addListener(listener);
    inspect();
  });
}
