import { isClassifiable } from './bookmarks.js';
import type { AliasMap, ClassificationFallbackReason, IndexedNode, Inventory, LockedPolicy, PlannedMove } from './types.js';

export function exclusionMatcher(inventory: Inventory, excludedIds: readonly string[]): (id: string) => boolean {
  const byId = new Map(inventory.nodes.map(node => [node.id, node]));
  const excluded = new Set(excludedIds);
  const memo = new Map<string, boolean>();
  return id => {
    const path: string[] = [];
    let current = byId.get(id), result = false;
    while (current) {
      if (excluded.has(current.id)) { result = true; break; }
      if (memo.has(current.id)) { result = memo.get(current.id)!; break; }
      path.push(current.id);
      current = current.parentId === null ? undefined : byId.get(current.parentId);
    }
    for (const visited of path) memo.set(visited, result);
    return result;
  };
}

export function isExcluded(inventory: Inventory, id: string, excludedIds: readonly string[]): boolean { return exclusionMatcher(inventory, excludedIds)(id); }

export function assertUrlPrivacy(inventory: Inventory, url: string, excludedIds: readonly string[]): void {
  const excluded = exclusionMatcher(inventory, excludedIds);
  const normalized = sanitizeUrl(url);
  if (inventory.bookmarks.some(node => {
    if (!excluded(node.id) || !node.url) return false;
    try { return sanitizeUrl(node.url) === normalized; } catch { return false; }
  })) throw new Error('这个网页位于你设置的隐私文件夹中，未发送给 AI。');
}

const TRACKERS = new Set(['fbclid', 'gclid', 'dclid', 'msclkid', 'ttclid', 'twclid', 'yclid', 'igshid', 'spm', 'scm', 'mc_cid', 'mc_eid', '_ga', '_gl']);

export function partnerConfig(value: unknown): { items: { name: string; description: string; url: string }[]; projectUrl: string | null; contactUrl: string | null } {
  const projectUrl = (raw: unknown): string | null => {
    if (typeof raw !== 'string' || raw.length > 2000) return null;
    try { const url = new URL(raw); return url.protocol === 'https:' && url.hostname === 'github.com' && !url.port && !url.username && !url.password && !url.search && !url.hash && url.pathname.replace(/\/$/, '') === '/T-F07/ai-bookmark-organizer' ? 'https://github.com/T-F07/ai-bookmark-organizer' : null; } catch { return null; }
  };
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('合作信息格式无效。');
  const data = value as Record<string, unknown>;
  // Store builds expose only the project homepage. Commercial links, payment
  // URLs and contact redirects in a modified local config are ignored as well.
  return { items: [], projectUrl: projectUrl(data.projectUrl), contactUrl: null };
}

export function sanitizeUrl(value: string, strict = false): string {
  const url = new URL(value);
  if (!['https:', 'http:'].includes(url.protocol)) throw new Error('Only HTTP(S) URLs can be sent to AI.');
  url.username = '';
  url.password = '';
  url.hash = '';
  if (strict) url.search = '';
  else {
    // Preserve the original encoding and order of functional query parameters.
    const query = url.search.slice(1).split('&').filter(part => {
      const rawKey = part.split('=', 1)[0] ?? '';
      let key: string;
      try { key = decodeURIComponent(rawKey.replace(/\+/g, ' ')).toLowerCase(); } catch { return true; }
      return !key.startsWith('utm_') && !TRACKERS.has(key);
    }).join('&');
    url.search = query ? `?${query}` : '';
  }
  return url.href;
}

export function createLockedPolicy(inventory: Inventory, candidateIds: readonly string[], fallbackId: string, minConfidence = 0.85): LockedPolicy {
  if (!Number.isFinite(minConfidence) || minConfidence < 0 || minConfidence > 1) throw new Error('Invalid confidence threshold.');
  const folders = new Map(inventory.folders.filter(f => f.writable && !f.systemRoot).map(f => [f.id, f]));
  if (!folders.has(fallbackId)) throw new Error('Choose an existing writable fallback folder.');
  const ids = Array.from(new Set([...candidateIds, fallbackId]));
  if (ids.some(id => !folders.has(id))) throw new Error('Candidate contains an unavailable or system folder.');
  return Object.freeze({ mode: 'B', locked: true, candidateFolderIds: Object.freeze(ids), fallbackFolderId: fallbackId, minConfidence });
}

export function createAliases(bookmarks: readonly IndexedNode[], policy: LockedPolicy): AliasMap {
  if (bookmarks.some(b => !isClassifiable(b)) || new Set(bookmarks.map(b => b.id)).size !== bookmarks.length) {
    throw new Error('Alias input must contain unique, classifiable bookmarks.');
  }
  return {
    bookmarks: new Map(bookmarks.map((b, i) => [`b${i + 1}`, b.id])),
    folders: new Map(policy.candidateFolderIds.map((id, i) => [`f${i + 1}`, id]))
  };
}

export function normalizeAlias(value: unknown, prefix: 'b' | 'f'): string {
  if (typeof value !== 'string') throw new Error('Alias must be a string.');
  const normalized = value.trim().toLowerCase();
  if (!new RegExp(`^${prefix}[1-9][0-9]*$`).test(normalized)) throw new Error('Invalid alias; leading zeroes are not accepted.');
  return normalized;
}

export function assertLockedMove(inventory: Inventory, policy: LockedPolicy, operation: { type: string; bookmarkId?: string; targetFolderId?: string }): void {
  if (policy.mode !== 'B' || policy.locked !== true || operation.type !== 'move') throw new Error('Locked mode only permits bookmark moves.');
  const source = inventory.bookmarks.find(b => b.id === operation.bookmarkId);
  const target = inventory.folders.find(f => f.id === operation.targetFolderId);
  if (!source || !isClassifiable(source)) throw new Error('Source bookmark is unavailable or managed.');
  if (!target || !target.writable || target.systemRoot || !policy.candidateFolderIds.includes(target.id)) {
    throw new Error('Target folder is outside the locked candidate pool.');
  }
}

export type { ClassificationFallbackReason } from './types.js';

export interface ClassificationDecisionInput {
  recommendedFolderId: string;
  fallbackFolderId: string;
  confidence: number;
  minConfidence: number;
  ambiguous?: boolean;
}

// This pure decision follows alias/shape validation; it never grants directory
// access or performs writes. Model scores remain uncalibrated recommendations.
export function decideClassification(input: ClassificationDecisionInput): {
  recommendedFolderId: string; targetFolderId: string; confidence: number;
  fallback: boolean; fallbackReason: ClassificationFallbackReason | null;
} {
  if (typeof input.recommendedFolderId !== 'string' || !input.recommendedFolderId || typeof input.fallbackFolderId !== 'string' || !input.fallbackFolderId) throw new Error('Decision requires mapped folder identities.');
  if (typeof input.confidence !== 'number' || !Number.isFinite(input.confidence) || input.confidence < 0 || input.confidence > 1 || typeof input.minConfidence !== 'number' || !Number.isFinite(input.minConfidence) || input.minConfidence < 0 || input.minConfidence > 1) throw new Error('Decision scores and thresholds must be finite numbers between 0 and 1.');
  if (input.ambiguous !== undefined && typeof input.ambiguous !== 'boolean') throw new Error('Invalid ambiguity flag.');
  const fallbackReason: ClassificationFallbackReason | null = input.ambiguous === true ? 'MODEL_AMBIGUOUS' : input.confidence < input.minConfidence ? 'SCORE_BELOW_CLASSIFY' : input.recommendedFolderId === input.fallbackFolderId ? 'MODEL_CHOSE_REVIEW' : null;
  return {
    recommendedFolderId: input.recommendedFolderId,
    targetFolderId: fallbackReason ? input.fallbackFolderId : input.recommendedFolderId,
    confidence: input.confidence, fallback: fallbackReason !== null, fallbackReason
  };
}

// This gate only decides whether direct save may use the classified folder.
// A blocked recommendation still follows the existing direct-save habit: Review.
export function decideAutoSave(input: {
  folderId: string; confidence: number; fallback: boolean;
  fallbackFolderId: string; autoSaveThreshold: number;
}): { targetFolderId: string; autoSaveBlockReason: 'CLASSIFICATION_FALLBACK' | 'SCORE_BELOW_AUTOSAVE' | null } {
  if (typeof input.folderId !== 'string' || !input.folderId || typeof input.fallbackFolderId !== 'string' || !input.fallbackFolderId || typeof input.fallback !== 'boolean') throw new Error('Invalid automatic-save recommendation.');
  if (typeof input.confidence !== 'number' || !Number.isFinite(input.confidence) || input.confidence < 0 || input.confidence > 1 || typeof input.autoSaveThreshold !== 'number' || !Number.isFinite(input.autoSaveThreshold) || input.autoSaveThreshold < 0 || input.autoSaveThreshold > 1) throw new Error('Invalid automatic-save score or threshold.');
  const autoSaveBlockReason = input.fallback ? 'CLASSIFICATION_FALLBACK' : input.confidence < input.autoSaveThreshold ? 'SCORE_BELOW_AUTOSAVE' : null;
  return { targetFolderId: autoSaveBlockReason ? input.fallbackFolderId : input.folderId, autoSaveBlockReason };
}

export function validateRecommendations(raw: unknown, inventory: Inventory, policy: LockedPolicy, aliases: AliasMap): { moves: PlannedMove[]; missingIds: string[] } {
  if (!Array.isArray(raw) || raw.length > aliases.bookmarks.size) throw new Error('Expected one recommendation per input bookmark.');
  const seen = new Set<string>();
  const byId = new Map(inventory.bookmarks.map(b => [b.id, b]));
  const moves: PlannedMove[] = [];
  for (const item of raw as unknown[]) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('Invalid recommendation.');
    const record = item as Record<string, unknown>;
    const allowed = new Set(['bookmarkId', 'folderId', 'confidence', 'ambiguous']);
    if (Object.keys(record).some(key => !allowed.has(key))) throw new Error('Unexpected recommendation field.');
    const id = aliases.bookmarks.get(normalizeAlias(record.bookmarkId, 'b'));
    const folderId = aliases.folders.get(normalizeAlias(record.folderId, 'f'));
    if (!id || !folderId || seen.has(id)) throw new Error('Unknown or duplicate recommendation identity.');
    if (typeof record.confidence !== 'number' || !Number.isFinite(record.confidence) || record.confidence < 0 || record.confidence > 1) {
      throw new Error('Confidence must be a finite number between 0 and 1.');
    }
    if (record.ambiguous !== undefined && typeof record.ambiguous !== 'boolean') throw new Error('Invalid ambiguity flag.');
    const { fallback, targetFolderId, recommendedFolderId, fallbackReason } = decideClassification({ recommendedFolderId: folderId, fallbackFolderId: policy.fallbackFolderId, confidence: record.confidence, minConfidence: policy.minConfidence, ...(record.ambiguous === undefined ? {} : { ambiguous: record.ambiguous as boolean }) });
    assertLockedMove(inventory, policy, { type: 'move', bookmarkId: id, targetFolderId });
    const source = byId.get(id)!;
    if (source.parentId === null) throw new Error('Bookmark has no parent.');
    seen.add(id);
    moves.push({ bookmarkId: id, sourceParentId: source.parentId, sourceIndex: source.index, targetFolderId, confidence: record.confidence, fallback, recommendedFolderId, fallbackReason });
  }
  return { moves, missingIds: Array.from(aliases.bookmarks.values()).filter(id => !seen.has(id)) };
}
