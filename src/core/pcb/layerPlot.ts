/**
 * FLOZ ECA - What is on each physical layer of the board
 *
 * One description of every layer, in board coordinates (mm, Y down), shared by the exports and
 * the 3D view.
 */

import { FootprintGraphicShape, PCBData, PCBFootprintInstance, PCBLayerId, PCBPad, Point2D } from '../types';
import { CopperShape, circleShape, segmentShape } from '../geometry/shapes';
import { BoardHole, boardCopperLayers, boardHoles, localToWorld, padCopperLayers, padWorldShape, viaCopperLayers } from './boardItems';
import { shapeStrokes } from './graphics';
import { textStrokes, uprightAngle } from './strokeText';

export interface PlotStroke {
  points: Point2D[];
  closed: boolean;
  width: number;
}

export interface LayerPlot {
  /** Pads, vias and mask openings */
  shapes: CopperShape[];
  strokes: PlotStroke[];
  /** Filled areas. Holes are joined to the outline by zero-width cuts. */
  regions: Point2D[][];
}

/** Gap between the edge of a pad and the solder mask, on every side */
export const MASK_EXPANSION_MM = 0.05;
/** Circles on Edge.Cuts up to this size are drilled; larger ones are milled with the outline */
export const LARGEST_DRILL_MM = 6.3;

/** Text of a footprint with its reference and value filled in */
export function footprintText(fp: Pick<PCBFootprintInstance, 'reference' | 'value'>, text: string): string {
  return text.replace(/\$\{REFERENCE\}|REF\*\*/g, fp.reference).replace(/\$\{VALUE\}/g, fp.value);
}

const ALIASES: Partial<Record<PCBLayerId, PCBLayerId>> = { 'F.CrtYd': 'F.Courtyard', 'B.CrtYd': 'B.Courtyard' };
export const canonicalLayer = (layer: PCBLayerId): PCBLayerId => ALIASES[layer] ?? layer;

/** True when a pad has an opening on a mask or paste layer */
export function padOpensLayer(pad: PCBPad, layer: PCBLayerId): boolean {
  const names = (pad.layers || []) as string[];
  return names.includes(layer) || names.includes(`*${layer.slice(1)}`);
}

/** True when a polygon is an area and not just an outline */
export const isFilledPolygon = (shape: Pick<FootprintGraphicShape, 'type' | 'layer' | 'filled'>): boolean =>
  shape.type === 'polygon' && shape.layer !== 'Edge.Cuts' && (shape.filled ?? !/\.(Fab|Courtyard|CrtYd)$/.test(shape.layer));

/** Graphics of a footprint on one layer, in board coordinates */
export function footprintGraphics(fp: PCBFootprintInstance, layer: PCBLayerId): Pick<LayerPlot, 'strokes' | 'regions'> {
  const out: Pick<LayerPlot, 'strokes' | 'regions'> = { strokes: [], regions: [] };
  (fp.shapes || []).forEach((shape) => {
    if (canonicalLayer(shape.layer) !== layer) return;
    if (shape.type === 'text') {
      const at = localToWorld(fp, { x: shape.x || 0, y: shape.y || 0 });
      const size = shape.fontSize || 1;
      const back = layer.startsWith('B.');
      textStrokes(footprintText(fp, shape.text || ''), { ...at, size, rotation: uprightAngle(fp.rotation || 0), mirror: back }).forEach((points) =>
        out.strokes.push({ points, closed: false, width: shape.strokeWidth || size * 0.15 })
      );
      return;
    }
    shapeStrokes(shape).forEach((s) => {
      const points = s.points.map((p) => localToWorld(fp, p));
      out.strokes.push({ ...s, points });
      if (isFilledPolygon(shape)) out.regions.push(points);
    });
  });
  return out;
}

/** Drawings and texts placed directly on the board */
export function boardGraphics(pcb: PCBData, layer: PCBLayerId): Pick<LayerPlot, 'strokes' | 'regions'> {
  const out: Pick<LayerPlot, 'strokes' | 'regions'> = { strokes: [], regions: [] };
  (pcb.graphics || []).forEach((g: FootprintGraphicShape) => {
    if (canonicalLayer(g.layer) !== layer) return;
    if (g.type === 'text') {
      textStrokes(g.text || '', { x: g.x || 0, y: g.y || 0, size: g.fontSize || 1, mirror: layer.startsWith('B.') }).forEach((points) =>
        out.strokes.push({ points, closed: false, width: g.strokeWidth || 0.15 })
      );
      return;
    }
    const strokes = shapeStrokes(g);
    out.strokes.push(...strokes);
    if (isFilledPolygon(g)) strokes.forEach((s) => out.regions.push(s.points));
  });
  (pcb.texts || []).forEach((t) => {
    if (canonicalLayer(t.layer) !== layer) return;
    textStrokes(t.text, { x: t.x, y: t.y, size: t.fontSize || 1, rotation: t.rotation, mirror: t.mirror || layer.startsWith('B.') }).forEach((points) =>
      out.strokes.push({ points, closed: false, width: t.strokeWidth || 0.15 })
    );
  });
  return out;
}

export const isDrilledCutout = (hole: BoardHole): boolean => hole.kind !== 'mounting' || hole.diameter <= LARGEST_DRILL_MM;

/** Everything on one layer. Zones must have been filled before. */
export function plotLayer(pcb: PCBData, layer: PCBLayerId): LayerPlot {
  const plot: LayerPlot = { shapes: [], strokes: [], regions: [] };

  if (layer === 'Edge.Cuts') {
    if (pcb.boardOutline.length >= 3) plot.strokes.push({ points: pcb.boardOutline, closed: true, width: 0.1 });
    const drawn = (pcb.graphics || []).filter((g) => !(g.type === 'circle' && (g.radius || 0) * 2 <= LARGEST_DRILL_MM));
    plot.strokes.push(...boardGraphics({ ...pcb, graphics: drawn }, layer).strokes);
    pcb.footprints.forEach((fp) => plot.strokes.push(...footprintGraphics(fp, layer).strokes));
    return plot;
  }

  const copper = boardCopperLayers(pcb);
  if (layer.endsWith('.Cu')) {
    if (!copper.includes(layer)) return plot;
    pcb.zones.forEach((z) => {
      if (z.layer === layer) plot.regions.push(...(z.filledPolygons || []).filter((p) => p.length >= 3));
    });
    pcb.tracks.forEach((t) => {
      if (t.layer === layer) plot.shapes.push(segmentShape(t.x1, t.y1, t.x2, t.y2, t.width));
    });
    pcb.vias.forEach((v) => {
      if (viaCopperLayers(v, copper).includes(layer)) plot.shapes.push(circleShape(v.x, v.y, v.diameter));
    });
    pcb.footprints.forEach((fp) =>
      fp.pads.forEach((pad) => {
        if (padCopperLayers(pad, copper).includes(layer)) plot.shapes.push(padWorldShape(fp, pad));
      })
    );
  } else if (/\.(Mask|Paste)$/.test(layer)) {
    const mask = layer.endsWith('.Mask');
    pcb.footprints.forEach((fp) =>
      fp.pads.forEach((pad) => {
        if (padOpensLayer(pad, layer)) plot.shapes.push(padWorldShape(fp, pad, mask ? MASK_EXPANSION_MM : 0));
        // The mask must also stay clear of holes without a pad
        else if (mask && pad.type === 'npth' && pad.drillDiameter) plot.shapes.push(padWorldShape(fp, pad, MASK_EXPANSION_MM));
      })
    );
    if (mask) {
      boardHoles(pcb).forEach((h) => {
        if (h.kind === 'mounting') plot.shapes.push({ ...h.shape, radius: h.shape.radius + MASK_EXPANSION_MM });
      });
    }
  }

  const graphics = [boardGraphics(pcb, layer), ...pcb.footprints.map((fp) => footprintGraphics(fp, layer))];
  graphics.forEach((g) => {
    plot.strokes.push(...g.strokes);
    plot.regions.push(...g.regions);
  });
  return plot;
}
