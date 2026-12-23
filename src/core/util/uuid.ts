/** FLOZ ECA - Identifiers. Repeatable UUIDs make exporting the same design twice give the same file. */

/** 32-bit FNV-1a with a final mix */
function hash(text: string, seed: number): number {
  let h = 0x811c9dc5 ^ seed;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

export function stableUuid(text: string): string {
  const hex = [1, 2, 3, 4].map((seed) => hash(text, seed * 0x9e3779b9).toString(16).padStart(8, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${((parseInt(hex[16], 16) & 3) | 8).toString(16)}${hex.slice(17, 20)}-${hex.slice(20)}`;
}

let lastId = 0;

/** Short id for a new item, unique also when many are made in the same moment */
export function newId(prefix: string): string {
  lastId = Math.max(lastId + 1, Date.now());
  return `${prefix}_${lastId.toString(36)}${Math.floor(Math.random() * 1296).toString(36).padStart(2, '0')}`;
}
