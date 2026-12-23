/**
 * FLOZ ECA - Gerber (RS-274X / X2) and Excellon drill reader
 *
 * Reads fabrication files into drawable shapes in millimetres, with Y pointing up as in the files.
 * Block apertures and step-and-repeat are reported as unsupported rather than drawn wrongly.
 */

import { Point2D } from '@core/types';

export interface GerberDrawPrimitive {
  type: 'line' | 'rect' | 'circle' | 'polygon';
  /** Start of a line, centre of a rectangle or circle */
  x1: number;
  y1: number;
  x2?: number;
  y2?: number;
  width?: number;
  height?: number;
  radius?: number;
  strokeWidth?: number;
  points?: Point2D[];
  /** Removes what was drawn before it (clear polarity) */
  clear?: boolean;
}

export interface ParsedGerberLayer {
  layerName: string;
  color: string;
  visible: boolean;
  opacity: number;
  primitives: GerberDrawPrimitive[];
  /** Commands that could not be read */
  warnings: string[];
}

const ARC_STEP = Math.PI / 36;

function arc(from: Point2D, to: Point2D, centre: Point2D, clockwise: boolean): Point2D[] {
  const r = Math.hypot(from.x - centre.x, from.y - centre.y);
  const start = Math.atan2(from.y - centre.y, from.x - centre.x);
  let sweep = Math.atan2(to.y - centre.y, to.x - centre.x) - start;
  if (clockwise) while (sweep >= -1e-9) sweep -= 2 * Math.PI;
  else while (sweep <= 1e-9) sweep += 2 * Math.PI;
  const steps = Math.max(2, Math.ceil(Math.abs(sweep) / ARC_STEP));
  return Array.from({ length: steps }, (_, i) => {
    const a = start + (sweep * (i + 1)) / steps;
    return i === steps - 1 ? to : { x: centre.x + r * Math.cos(a), y: centre.y + r * Math.sin(a) };
  });
}

/** Arithmetic of aperture macros: + - x X / parentheses and $n variables */
function evaluate(expression: string, variables: Map<number, number>): number {
  let i = 0;
  const s = expression.replace(/\s+/g, '');
  const atom = (): number => {
    if (s[i] === '-') return i++, -atom();
    if (s[i] === '+') return i++, atom();
    if (s[i] === '(') {
      i++;
      const v = sum();
      i++;
      return v;
    }
    const m = /^(\$(\d+)|\d*\.?\d+)/.exec(s.slice(i));
    if (!m) throw new Error(`bad expression '${expression}'`);
    i += m[0].length;
    return m[2] ? variables.get(Number(m[2])) ?? 0 : Number(m[1]);
  };
  const product = (): number => {
    let v = atom();
    while (/[xX/]/.test(s[i] ?? '')) v = s[i++] === '/' ? v / atom() : v * atom();
    return v;
  };
  function sum(): number {
    let v = product();
    while (s[i] === '+' || s[i] === '-') v = s[i++] === '+' ? v + product() : v - product();
    return v;
  }
  return sum();
}

const turned = (p: Point2D, degrees: number): Point2D => {
  const a = (degrees * Math.PI) / 180;
  return { x: p.x * Math.cos(a) - p.y * Math.sin(a), y: p.x * Math.sin(a) + p.y * Math.cos(a) };
};

interface Aperture {
  /** Shapes around the origin */
  shapes: GerberDrawPrimitive[];
  /** Pen width when the aperture is moved along a line */
  pen: number;
}

export class GerberParser {
  public static parseGerber(content: string, layerName: string, color: string): ParsedGerberLayer {
    const primitives: GerberDrawPrimitive[] = [];
    const warnings = new Set<string>();
    const apertures = new Map<number, Aperture>();
    const macros = new Map<string, string[]>();
    let unit = 1;
    let decimals = [6, 6];
    let integers = [4, 4];
    let trailingZeros = false;
    let aperture: Aperture | null = null;
    let at: Point2D = { x: 0, y: 0 };
    let mode: 1 | 2 | 3 = 1;
    let clear = false;
    let region: Point2D[] | null = null;
    let operation = 2;
    let incremental = false;

    const number = (text: string, axis: number): number => {
      if (text.includes('.')) return Number(text) * unit;
      const sign = text.startsWith('-') ? -1 : 1;
      let digits = text.replace(/^[+-]/, '');
      if (trailingZeros) digits = digits.padEnd(integers[axis] + decimals[axis], '0');
      return (sign * Number(digits) * unit) / 10 ** decimals[axis];
    };
    const add = (p: GerberDrawPrimitive) => primitives.push(clear ? { ...p, clear } : p);
    const closeRegion = () => {
      if (region && region.length >= 3) add({ type: 'polygon', x1: region[0].x, y1: region[0].y, points: region });
      if (region) region = [];
    };

    const define = (code: number, template: string, params: number[]) => {
      const mm = params.map((p) => p * unit);
      const [a = 0, b = 0] = mm;
      const origin = { x1: 0, y1: 0 };
      switch (template) {
        case 'C':
          apertures.set(code, { shapes: [{ type: 'circle', ...origin, radius: a / 2 }], pen: a });
          return;
        case 'R':
          apertures.set(code, { shapes: [{ type: 'rect', ...origin, width: a, height: b }], pen: Math.min(a, b) });
          return;
        case 'O': {
          const d = Math.min(a, b);
          const [dx, dy] = [(a - d) / 2, (b - d) / 2];
          apertures.set(code, { shapes: [dx || dy ? { type: 'line', x1: -dx, y1: -dy, x2: dx, y2: dy, strokeWidth: d } : { type: 'circle', ...origin, radius: d / 2 }], pen: d });
          return;
        }
        case 'P': {
          const [, sides = 3, rotation = 0] = params;
          const points = Array.from({ length: sides }, (_, i) => turned({ x: a / 2, y: 0 }, rotation + (360 * i) / sides));
          apertures.set(code, { shapes: [{ type: 'polygon', ...origin, points }], pen: a });
          return;
        }
        default: {
          const body = macros.get(template);
          if (!body) {
            warnings.add(`Aperture ${template} is not defined`);
            return;
          }
          apertures.set(code, { shapes: this.macro(body, params, unit, warnings), pen: 0 });
        }
      }
    };

    // Extended commands stand between percent signs, the others end with an asterisk
    const commands: string[][] = [];
    content.split('%').forEach((block, i) => {
      const words = block.split('*').map((w) => w.replace(/[\r\n]+/g, '').trim()).filter(Boolean);
      if (i % 2 === 1) commands.push(words);
      else words.forEach((w) => commands.push([w]));
    });

    commands.forEach((words) => {
      const w = words[0];
      if (!w || /^(G0?4|T[FAOD]|LN|IN|IP|AS|MI|SF|OF)/.test(w)) return;
      let m: RegExpExecArray | null;
      if ((m = /^FS([LT])([AI])X(\d)(\d)Y(\d)(\d)/.exec(w))) {
        trailingZeros = m[1] === 'T';
        incremental = m[2] === 'I';
        integers = [Number(m[3]), Number(m[5])];
        decimals = [Number(m[4]), Number(m[6])];
        return;
      }
      if ((m = /^MO(MM|IN)/.exec(w))) {
        unit = m[1] === 'IN' ? 25.4 : 1;
        return;
      }
      if ((m = /^AM(.+)/.exec(w))) {
        macros.set(m[1], words.slice(1));
        return;
      }
      if ((m = /^ADD(\d+)([^,]+)(?:,(.*))?$/.exec(w))) {
        define(Number(m[1]), m[2], (m[3] ?? '').split('X').filter(Boolean).map(Number));
        return;
      }
      if (/^LP[DC]/.test(w)) {
        clear = w[2] === 'C';
        return;
      }
      if (/^L[MRS]/.test(w)) {
        if (!/^(LMN|LR0(\.0*)?|LS1(\.0*)?)$/.test(w)) warnings.add(`Aperture transformation ${w} is not supported`);
        return;
      }
      if (/^(SR|AB)/.test(w)) {
        if (w !== 'SR' && w !== 'SRX1Y1I0J0') warnings.add(w.startsWith('SR') ? 'Step and repeat is not supported' : 'Block apertures are not supported');
        return;
      }
      if (/^M0?[0-2]$/.test(w)) return;

      // One word may hold several codes, such as G01X1000Y2000D01
      let rest = w;
      while ((m = /^G(\d+)/.exec(rest))) {
        const g = Number(m[1]);
        rest = rest.slice(m[0].length);
        if (g >= 1 && g <= 3) mode = g as 1 | 2 | 3;
        else if (g === 36) region = [];
        else if (g === 37) {
          closeRegion();
          region = null;
        } else if (g === 70) unit = 25.4;
        else if (g === 71) unit = 1;
        else if (g === 90) incremental = false;
        else if (g === 91) incremental = true;
      }
      if (!rest) return;
      if ((m = /^D(\d+)$/.exec(rest)) && Number(m[1]) >= 10) {
        aperture = apertures.get(Number(m[1])) ?? null;
        if (!aperture) warnings.add(`Aperture D${m[1]} is not defined`);
        return;
      }
      const move = /^(?:X([+-]?[\d.]+))?(?:Y([+-]?[\d.]+))?(?:I([+-]?[\d.]+))?(?:J([+-]?[\d.]+))?(?:D0?([123]))?$/.exec(rest);
      if (!move) {
        warnings.add(`Unknown command ${rest.slice(0, 20)}`);
        return;
      }
      const base = incremental ? at : { x: 0, y: 0 };
      const to = { x: move[1] !== undefined ? base.x + number(move[1], 0) : at.x, y: move[2] !== undefined ? base.y + number(move[2], 1) : at.y };
      if (move[5]) operation = Number(move[5]);
      if (operation === 2) {
        closeRegion();
        if (region) region = [to];
      } else if (operation === 1) {
        const centre = { x: at.x + number(move[3] ?? '0', 0), y: at.y + number(move[4] ?? '0', 1) };
        const path = mode === 1 ? [to] : arc(at, to, centre, mode === 2);
        if (region) region.push(...path);
        else {
          let from = at;
          path.forEach((p) => {
            add({ type: 'line', x1: from.x, y1: from.y, x2: p.x, y2: p.y, strokeWidth: aperture?.pen ?? 0 });
            from = p;
          });
        }
      } else if (aperture) {
        aperture.shapes.forEach((s) =>
          add({
            ...s, x1: s.x1 + to.x, y1: s.y1 + to.y,
            ...(s.x2 !== undefined ? { x2: s.x2 + to.x, y2: s.y2! + to.y } : {}),
            ...(s.points ? { points: s.points.map((p) => ({ x: p.x + to.x, y: p.y + to.y })) } : {}),
          })
        );
      }
      at = to;
    });

    return { layerName, color, visible: true, opacity: 0.75, primitives, warnings: [...warnings] };
  }

  private static macro(body: string[], params: number[], unit: number, warnings: Set<string>): GerberDrawPrimitive[] {
    const variables = new Map(params.map((p, i) => [i + 1, p]));
    const shapes: GerberDrawPrimitive[] = [];
    body.forEach((statement) => {
      if (/^0/.test(statement)) return;
      const assign = /^\$(\d+)=(.*)$/.exec(statement);
      if (assign) {
        variables.set(Number(assign[1]), evaluate(assign[2], variables));
        return;
      }
      const [code, ...v] = statement.split(',').map((e) => evaluate(e, variables));
      const mm = (x = 0) => x * unit;
      const polygon = (points: Point2D[], rotation: number) =>
        shapes.push({ type: 'polygon', x1: 0, y1: 0, points: points.map((p) => turned(p, rotation)), ...(v[0] === 0 ? { clear: true } : {}) });
      switch (code) {
        case 1: {
          const c = turned({ x: mm(v[2]), y: mm(v[3]) }, v[4] ?? 0);
          shapes.push({ type: 'circle', x1: c.x, y1: c.y, radius: mm(v[1]) / 2, ...(v[0] === 0 ? { clear: true } : {}) });
          break;
        }
        case 2:
        case 20: {
          const [a, b] = [{ x: mm(v[2]), y: mm(v[3]) }, { x: mm(v[4]), y: mm(v[5]) }];
          const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
          const side = { x: (-(b.y - a.y) / length) * (mm(v[1]) / 2), y: ((b.x - a.x) / length) * (mm(v[1]) / 2) };
          polygon([{ x: a.x + side.x, y: a.y + side.y }, { x: b.x + side.x, y: b.y + side.y }, { x: b.x - side.x, y: b.y - side.y }, { x: a.x - side.x, y: a.y - side.y }], v[6] ?? 0);
          break;
        }
        case 21: {
          const [w, h, x, y] = [mm(v[1]) / 2, mm(v[2]) / 2, mm(v[3]), mm(v[4])];
          polygon([{ x: x - w, y: y - h }, { x: x + w, y: y - h }, { x: x + w, y: y + h }, { x: x - w, y: y + h }], v[5] ?? 0);
          break;
        }
        case 4: {
          const count = v[1];
          polygon(Array.from({ length: count }, (_, i) => ({ x: mm(v[2 + 2 * i]), y: mm(v[3 + 2 * i]) })), v[4 + 2 * count] ?? 0);
          break;
        }
        case 5:
          polygon(Array.from({ length: v[1] }, (_, i) => {
            const p = turned({ x: mm(v[4]) / 2, y: 0 }, (360 * i) / v[1]);
            return { x: p.x + mm(v[2]), y: p.y + mm(v[3]) };
          }), v[5] ?? 0);
          break;
        default:
          warnings.add(`Macro shape ${code} is not supported`);
      }
    });
    return shapes;
  }

  public static parseExcellon(content: string, layerName = 'Drill Hits', color = '#ffffff'): ParsedGerberLayer {
    const primitives: GerberDrawPrimitive[] = [];
    const warnings = new Set<string>();
    const tools = new Map<number, number>();
    let unit = 1;
    /** Digits before the decimal point, for files without one */
    let whole = 3;
    let digits = 6;
    let trailing = false;
    let diameter = 0;
    let at: Point2D = { x: 0, y: 0 };

    const number = (text: string): number => {
      if (text.includes('.')) return Number(text) * unit;
      const sign = text.startsWith('-') ? -1 : 1;
      const raw = text.replace(/^[+-]/, '');
      const full = trailing ? raw.padStart(digits, '0') : raw.padEnd(digits, '0');
      return sign * Number(`${full.slice(0, whole)}.${full.slice(whole)}`) * unit;
    };

    content.split(/\r?\n/).forEach((raw) => {
      const line = raw.trim();
      if (!line || line.startsWith(';')) return;
      let m: RegExpExecArray | null;
      if ((m = /^(METRIC|INCH|M71|M72)(?:,(LZ|TZ))?/.exec(line))) {
        const inch = m[1] === 'INCH' || m[1] === 'M72';
        unit = inch ? 25.4 : 1;
        [whole, digits] = inch ? [2, 6] : [3, 6];
        // LZ means that leading zeros are kept, so trailing ones may be missing
        trailing = m[2] === 'TZ';
        return;
      }
      if ((m = /^T(\d+).*?C([\d.]+)/.exec(line))) {
        tools.set(Number(m[1]), Number(m[2]) * unit);
        return;
      }
      if ((m = /^T(\d+)$/.exec(line))) {
        if (Number(m[1]) === 0) return;
        const size = tools.get(Number(m[1]));
        if (size === undefined) warnings.add(`Tool T${m[1]} is not defined`);
        diameter = size ?? 0;
        return;
      }
      const read = (text: string, from: Point2D): Point2D | null => {
        const c = /^(?:X([+-]?[\d.]+))?(?:Y([+-]?[\d.]+))?$/.exec(text);
        return c && text ? { x: c[1] !== undefined ? number(c[1]) : from.x, y: c[2] !== undefined ? number(c[2]) : from.y } : null;
      };
      const [first, second] = line.split('G85');
      const p = read(first, at);
      if (!p) return;
      const q = second !== undefined ? read(second, p) : null;
      if (q) primitives.push({ type: 'line', x1: p.x, y1: p.y, x2: q.x, y2: q.y, strokeWidth: diameter });
      else primitives.push({ type: 'circle', x1: p.x, y1: p.y, radius: diameter / 2 });
      at = q ?? p;
    });
    return { layerName, color, visible: true, opacity: 0.9, primitives, warnings: [...warnings] };
  }
}
