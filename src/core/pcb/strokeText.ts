/**
 * FLOZ ECA - Board text as pen strokes
 *
 * Gerber files have no text, so silkscreen text is drawn with a plotter font. The editor, the 3D
 * view and the exports all use these strokes, so what is on screen is what gets printed.
 */

import { Point2D } from '../types';
import font from './strokeFont.json';

type Glyph = [left: number, right: number, strokes: number[][]];
const GLYPHS = font.glyphs as unknown as Record<string, Glyph>;

/** Baseline and capital height of the font, in its own units */
const BASELINE = 9;
const CAP_HEIGHT = 21;

const REPLACED: Record<string, string> = { µ: 'u', μ: 'u', Ω: 'Ohm', '±': '+/-', '°': 'deg', '×': 'x', '–': '-', '—': '-', '‘': "'", '’': "'", '“': '"', '”': '"' };

/** Characters the font can draw; anything it lacks becomes a question mark */
function drawable(text: string): string[] {
  return [...text].flatMap((c) => (GLYPHS[c] ? [c] : [...(REPLACED[c] ?? c.normalize('NFD').replace(/[\u0300-\u036f]/g, ''))].map((d) => (GLYPHS[d] ? d : '?'))));
}

/** Width of a line of text whose capitals are `size` high */
export function textWidth(text: string, size: number): number {
  return drawable(text).reduce((sum, c) => sum + GLYPHS[c][1] - GLYPHS[c][0], 0) * (size / CAP_HEIGHT);
}

export interface TextPlacement {
  x: number;
  y: number;
  /** Height of the capitals, in mm */
  size: number;
  /** Degrees, clockwise on screen */
  rotation?: number;
  /** Mirrored left to right, for text read from the back of the board */
  mirror?: boolean;
}

/** Pen strokes of a text centred on a point. Lines are separated by newlines. */
export function textStrokes(text: string, { x, y, size, rotation = 0, mirror = false }: TextPlacement): Point2D[][] {
  const scale = size / CAP_HEIGHT;
  const rad = (rotation * Math.PI) / 180;
  const [cos, sin] = [Math.cos(rad), Math.sin(rad)];
  const lines = text.split('\n');
  const strokes: Point2D[][] = [];
  lines.forEach((line, row) => {
    const chars = drawable(line);
    let pen = -textWidth(line, size) / 2;
    const top = (row - (lines.length - 1) / 2) * size * 1.6;
    chars.forEach((c) => {
      const [left, right, glyph] = GLYPHS[c];
      glyph.forEach((coords) => {
        const points: Point2D[] = [];
        for (let i = 0; i < coords.length; i += 2) {
          const lx = (pen + (coords[i] - left) * scale) * (mirror ? -1 : 1);
          const ly = top + (coords[i + 1] - BASELINE) * scale + size / 2;
          points.push({ x: x + lx * cos - ly * sin, y: y + lx * sin + ly * cos });
        }
        strokes.push(points);
      });
      pen += (right - left) * scale;
    });
  });
  return strokes;
}

/** Turns an angle so that text drawn at it is never upside down */
export function uprightAngle(degrees: number): number {
  const a = ((degrees % 360) + 360) % 360;
  return a > 90 && a <= 270 ? (a + 180) % 360 : a;
}
