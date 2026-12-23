import { describe, expect, it } from 'vitest';
import { BUILTIN_SYMBOLS } from '../../src/services/libraries/database';
import { padNumbersForPin } from '../../src/core/pcb/pinMapping';
import { FootprintSynthesizer } from '../../src/core/pcb/footprintSynthesizer';

describe('Library data', () => {
  const parts = BUILTIN_SYMBOLS.filter((s) => s.defaultFootprint && !s.id.startsWith('pwr_'));

  it.each(parts.map((s) => [s.id, s] as const))('%s: every pin has its own pad on the default footprint', (_id, symbol) => {
    const footprint = FootprintSynthesizer.resolveOrSynthesizeFootprint({ ...symbol, symbolDefId: symbol.id, footprint: symbol.defaultFootprint } as never);
    const used = new Map<string, string>();
    symbol.pins.forEach((pin) => {
      const pads = padNumbersForPin(pin, footprint.id, footprint.pads);
      expect(pads.length, `${pin.number} ${pin.name}`).toBeGreaterThan(0);
      pads.forEach((n) => {
        expect(used.get(n), `pad ${n} is used by two pins`).toBeUndefined();
        used.set(n, pin.number);
      });
    });
  });

  it('numbers the pads of leaded packages counter-clockwise seen from above', () => {
    ['SOIC-8_3.9x4.9mm_P1.27mm', 'SOT-23', 'SOT-23-5'].forEach((name) => {
      const id = `${name.startsWith('SOIC') ? 'Package_SO' : 'Package_TO_SOT_SMD'}:${name}`;
      const fp = FootprintSynthesizer.resolveOrSynthesizeFootprint({ reference: 'U1', value: '', symbolDefId: '', footprint: id, pins: [] } as never);
      const pts = fp.pads.slice().sort((p, q) => Number(p.number) - Number(q.number));
      let doubled = 0;
      pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length]; doubled += p.x * q.y - q.x * p.y; });
      // With Y pointing down, counter-clockwise on screen gives a negative area
      expect(doubled, id).toBeLessThan(0);
    });
  });
});
