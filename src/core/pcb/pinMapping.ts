/**
 * FLOZ ECA - Which pads belong to a schematic pin
 *
 * Usually pin and pad carry the same number. Two cases need more care:
 * - a pin may stand for several pads, written as `A4_A9_B4_B9` (USB-C power contacts);
 * - KiCad numbers the cathode of every diode and LED as pad 1, while symbols name the pins A and K.
 */

import { PCBPad } from '../types';

export interface PinRefLike {
  number: string;
  name?: string;
}

const CATHODE = /^(K|C|CATHODE)$/i;
const ANODE = /^(A|ANODE)$/i;

function polarity(pin: PinRefLike): 'A' | 'K' | null {
  for (const text of [pin.name || '', pin.number]) {
    if (CATHODE.test(text)) return 'K';
    if (ANODE.test(text)) return 'A';
  }
  return null;
}

function isTwoPadDiode(footprintId: string, padNumbers: Set<string>): boolean {
  return /^(Diode|LED)_/i.test(footprintId) && padNumbers.size === 2 && padNumbers.has('1') && padNumbers.has('2');
}

/** Pad numbers that a pin connects to; empty when the footprint has no matching pad */
export function padNumbersForPin(pin: PinRefLike, footprintId: string, pads: Pick<PCBPad, 'number'>[]): string[] {
  const available = new Set(pads.map((p) => p.number).filter(Boolean));
  if (isTwoPadDiode(footprintId, available)) {
    const side = polarity(pin);
    if (side) return [side === 'K' ? '1' : '2'];
  }
  if (available.has(pin.number)) return [pin.number];
  const parts = pin.number.split(/[_,;/\s]+/).filter((n) => available.has(n));
  if (parts.length > 0) return parts;
  return pin.name && available.has(pin.name) ? [pin.name] : [];
}

/** Net of every pad number of a footprint, from the nets of the symbol pins */
export function padNets(
  pins: Array<PinRefLike & { netName: string }>,
  footprintId: string,
  pads: Pick<PCBPad, 'number'>[]
): Map<string, string> {
  const nets = new Map<string, string>();
  pins.forEach((pin) => {
    if (!pin.netName) return;
    padNumbersForPin(pin, footprintId, pads).forEach((n) => {
      if (!nets.has(n)) nets.set(n, pin.netName);
    });
  });
  return nets;
}
