/**
 * FLOZ ECA - Serpentine length tuning
 * Measures routed length and replaces a straight run with square meanders of an exact length.
 */

import { PCBTrackSegment, Point2D } from '@core/types';

export interface TuningResult {
  currentLength: number; // in mm
  targetLength: number;
  skew: number; // targetLength - currentLength
  meanders: Array<{ x1: number; y1: number; x2: number; y2: number }>;
}

export class LengthTuner {
  public static calculateNetLength(tracks: PCBTrackSegment[], netName: string): number {
    let totalLength = 0;
    tracks.forEach((t) => {
      if (t.netName === netName) {
        totalLength += Math.hypot(t.x2 - t.x1, t.y2 - t.y1);
      }
    });
    return totalLength;
  }

  /**
   * Replaces the straight run p1 to p2 with square meanders that add `targetExtraLength`.
   * Returns the complete path. When the run is too short for the whole amount, as many full-height
   * meanders as fit are used, so callers should compare the result with `calculatePathLength`.
   */
  public static generateSerpentine(
    p1: Point2D,
    p2: Point2D,
    targetExtraLength: number,
    amplitude: number = 2.0, // peak height in mm
    pitch: number = 1.0 // distance between neighbouring legs in mm
  ): Array<{ x1: number; y1: number; x2: number; y2: number }> {
    const base = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    if (targetExtraLength <= 0 || amplitude <= 0 || pitch <= 0 || base < pitch * 2) return [];

    // Each tooth goes out and back once, adding twice its height
    const fits = Math.floor((base - pitch) / (2 * pitch));
    const teeth = Math.min(Math.max(fits, 1), Math.ceil(targetExtraLength / (2 * amplitude)));
    const height = Math.min(amplitude, targetExtraLength / (2 * teeth));

    const ux = (p2.x - p1.x) / base;
    const uy = (p2.y - p1.y) / base;
    const at = (along: number, up: number): Point2D => ({ x: p1.x + ux * along - uy * up, y: p1.y + uy * along + ux * up });

    const points: Point2D[] = [p1];
    let along = (base - (2 * teeth - 1) * pitch) / 2;
    for (let i = 0; i < teeth; i++) {
      points.push(at(along, 0), at(along, height), at(along + pitch, height), at(along + pitch, 0));
      along += 2 * pitch;
    }
    points.push(p2);

    const segments: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
    for (let i = 0; i + 1 < points.length; i++) {
      const a = points[i];
      const b = points[i + 1];
      if (Math.hypot(a.x - b.x, a.y - b.y) > 1e-9) segments.push({ x1: a.x, y1: a.y, x2: b.x, y2: b.y });
    }
    return segments;
  }

  public static calculatePathLength(segments: Array<{ x1: number; y1: number; x2: number; y2: number }>): number {
    return segments.reduce((n, s) => n + Math.hypot(s.x2 - s.x1, s.y2 - s.y1), 0);
  }
}
