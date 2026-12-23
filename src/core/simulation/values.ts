/**
 * FLOZ ECA - Component values and source descriptions as written on a schematic
 */

const PREFIX: Record<string, number> = {
  f: 1e-15, p: 1e-12, n: 1e-9, u: 1e-6, µ: 1e-6, μ: 1e-6, m: 1e-3, k: 1e3, K: 1e3, M: 1e6, meg: 1e6, G: 1e9,
};

/**
 * Reads '4.7k', '4k7', '100nF 50V', '10 µH', '1M', '1Meg', '0R1', '100R', '2.2'. Upper-case M is mega and
 * lower-case m is milli, as written on schematics (unlike SPICE). Null when the text is not a value.
 */
export function parseComponentValue(text: string): number | null {
  const s = text.trim().replace(/,(?=\d)/g, '.');
  // Prefix or unit letter in place of the decimal point
  const infix = /^(\d+)([RrΩpnuµμmkKMG])(\d+)(?![\d.])/.exec(s);
  if (infix) return Number(`${infix[1]}.${infix[3]}`) * (PREFIX[infix[2]] ?? 1);
  const plain = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*(meg(?=$|[^a-z])|[fpnuµμmkKMG])?(?:Ohms?|[ΩRrFHhVAz]+)?(?![\w.])/i.exec(s);
  if (!plain) return null;
  const letter = plain[2] ?? '';
  const factor = letter ? (letter.length > 1 ? 1e6 : PREFIX[letter] ?? PREFIX[letter.toLowerCase()]) : 1;
  return Number(plain[1]) * factor;
}

/** Voltage named by a supply net, such as +3.3V, 3V3, 5V, +12V_IN or VBUS. Null when the name does not say. */
export function voltageFromNetName(name: string): number | null {
  const n = name.trim().toUpperCase();
  if (n === 'VBUS') return 5;
  const infix = /^([+-]?\d+)V(\d+)/.exec(n);
  if (infix) return Number(`${infix[1]}.${infix[2]}`);
  const plain = /^([+-]?\d+(?:\.\d+)?)V(?![A-Z0-9])/.exec(n);
  return plain ? Number(plain[1]) : null;
}

export interface SourceWave {
  dc: number;
  /** Small-signal amplitude for AC analysis */
  ac: number;
  /** Value at a time in seconds */
  at(t: number): number;
}

/**
 * Reads a source value in the SPICE style: '5V', 'DC 5', 'SIN(offset amplitude freq [delay])',
 * 'PULSE(low high delay rise fall width period)', each optionally with 'AC magnitude'.
 */
export function parseSource(text: string): SourceWave | null {
  const s = text.trim();
  const acMatch = /\bAC\s+([^\s(]+)/i.exec(s);
  const ac = acMatch ? parseComponentValue(acMatch[1]) : null;
  const call = /\b(SINE?|PULSE)\s*\(([^)]*)\)/i.exec(s);
  if (call) {
    const args = call[2].split(/[\s,]+/).filter(Boolean).map(parseComponentValue);
    if (args.some((a) => a === null)) return null;
    const v = args as number[];
    if (/^SIN/i.test(call[1])) {
      if (v.length < 3 || v[2] <= 0) return null;
      const [offset, amplitude, frequency, delay = 0] = v;
      return { dc: offset, ac: ac ?? 1, at: (t) => (t < delay ? offset : offset + amplitude * Math.sin(2 * Math.PI * frequency * (t - delay))) };
    }
    if (v.length < 7 || v[6] <= 0) return null;
    const [low, high, delay, rise, fall, width, period] = v;
    return {
      dc: low,
      ac: ac ?? 1,
      at: (t) => {
        if (t < delay) return low;
        const p = (t - delay) % period;
        if (p < rise) return low + ((high - low) * p) / rise;
        if (p < rise + width) return high;
        if (p < rise + width + fall) return high - ((high - low) * (p - rise - width)) / fall;
        return low;
      },
    };
  }
  const dc = parseComponentValue(s.replace(/^DC\s+/i, '').replace(/\bAC\s.*$/i, '') || '0');
  return dc === null ? null : { dc, ac: ac ?? 1, at: () => dc };
}
