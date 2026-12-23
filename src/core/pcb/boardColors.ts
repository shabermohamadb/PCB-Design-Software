/**
 * FLOZ ECA - Colours of a finished board
 */

export const MASK_COLORS = [
  { name: 'Green', color: '#15803d' },
  { name: 'Black', color: '#1e293b' },
  { name: 'Blue', color: '#1d4ed8' },
  { name: 'Red', color: '#b91c1c' },
  { name: 'White', color: '#f8fafc' },
  { name: 'Purple', color: '#7e22ce' },
];

export const SILKSCREEN_COLORS = [
  { name: 'White', color: '#ffffff' },
  { name: 'Black', color: '#000000' },
  { name: 'Yellow', color: '#eab308' },
];

/** Ink that can be read on a mask colour: white ink cannot be seen on white mask, nor black on black */
export function readableInk(mask: string, ink = '#ffffff'): string {
  if (mask === '#f8fafc' && ink === '#ffffff') return '#000000';
  if (mask !== '#f8fafc' && ink === '#000000') return '#ffffff';
  return ink;
}
