/**
 * FLOZ ECA - Drawing of the board
 * Everything is drawn in board coordinates (mm). Shapes that do not change between two frames are
 * kept, keyed by the object they come from.
 */

import { BoundingBox2D, PCBData, PCBFootprintInstance, PCBLayerId, PCBTrackSegment, PCBZone, Point2D } from '@core/types';
import { SelectedItem } from '@core/selection';
import { CopperShape, shapeBounds } from '@core/geometry/shapes';
import { boardCopperLayers, courtyardWorldPolygon, footprintWorldBounds, normalizeNet, padCopperLayers, padHoleShape, padWorldShape, viaCopperLayers } from '@core/pcb/boardItems';
import { boardItemBounds, dimensionLine } from '@core/pcb/boardEdit';
import { boardGraphics, canonicalLayer, footprintGraphics, padOpensLayer, PlotStroke } from '@core/pcb/layerPlot';
import { LayerManagerUtils, STANDARD_PCB_LAYERS } from '@core/pcb/layers';
import { RatsnestLine } from '@core/pcb/ratsnest';
import { textStrokes, uprightAngle } from '@core/pcb/strokeText';
import { CanvasColorTokens } from '../../theme/themeManager';
import { CanvasView } from '../../ui/canvas/useCanvasView';

export type ObjectVisibility = Record<string, boolean>;

export interface BoardScene {
  pcb: PCBData;
  selection: SelectedItem[];
  colors: CanvasColorTokens;
  view: CanvasView;
  size: { width: number; height: number };
  activeLayer: PCBLayerId;
  dimInactive: boolean;
  layerVisible: (layer: PCBLayerId) => boolean;
  /** Missing entries are shown */
  objects: ObjectVisibility;
  highlightedNet: string | null;
  ratsnest: RatsnestLine[];
}

/** Layers that would hide the copper; they are shown when asked for */
export const HIDDEN_AT_START: PCBLayerId[] = STANDARD_PCB_LAYERS.filter((l) => ['mask', 'paste', 'adhesive', 'fab'].includes(l.category)).map((l) => l.id);

const PLATED = '#d4a72c';
const HOLE_EDGE = '#8a6d1a';

const layerColor = (layer: PCBLayerId, light: boolean): string => {
  // White silkscreen would vanish on a white canvas
  if (light && layer === 'F.Silkscreen') return '#525252';
  return LayerManagerUtils.getLayerColor(layer);
};

// ----- Paths -----

function trace(path: Path2D, points: Point2D[], closed: boolean) {
  points.forEach((p, i) => (i === 0 ? path.moveTo(p.x, p.y) : path.lineTo(p.x, p.y)));
  if (closed) path.closePath();
}

/** A pad or hole: its core, drawn with round edges */
function drawShape(ctx: CanvasRenderingContext2D, shape: CopperShape, path: Path2D) {
  if (shape.core.length !== 2) ctx.fill(path);
  if (shape.radius > 0 && shape.core.length > 1) {
    ctx.lineWidth = shape.radius * 2;
    ctx.stroke(path);
  }
}

function shapePath(shape: CopperShape): Path2D {
  const path = new Path2D();
  if (shape.core.length === 1) {
    // Browsers do not draw a line without length, round ends or not
    path.arc(shape.core[0].x, shape.core[0].y, shape.radius, 0, Math.PI * 2);
  } else trace(path, shape.core, shape.core.length >= 3);
  return path;
}

interface PadPath {
  shape: CopperShape;
  path: Path2D;
  hole: { shape: CopperShape; path: Path2D } | null;
  center: Point2D;
  size: { width: number; height: number };
}

interface FootprintPaths {
  bounds: BoundingBox2D;
  pads: PadPath[];
  courtyard: Path2D;
  graphics: Map<PCBLayerId, { strokes: Map<number, Path2D>; regions: Path2D | null }>;
  labelled: boolean;
}

const footprintCache = new WeakMap<PCBFootprintInstance, FootprintPaths>();
const zoneCache = new WeakMap<PCBZone, Path2D>();
const trackCache = new WeakMap<PCBTrackSegment[], { net: string | null; layers: Map<PCBLayerId, Array<{ width: number; highlighted: boolean; path: Path2D }>> }>();
const drawingCache = new WeakMap<object, WeakMap<object, Map<PCBLayerId, { strokes: Map<number, Path2D>; regions: Path2D | null }>>>();

function group(strokes: PlotStroke[], regions: Point2D[][]) {
  const byWidth = new Map<number, Path2D>();
  strokes.forEach((s) => {
    let path = byWidth.get(s.width);
    if (!path) byWidth.set(s.width, (path = new Path2D()));
    trace(path, s.points, s.closed);
  });
  const filled = regions.length > 0 ? new Path2D() : null;
  regions.forEach((r) => trace(filled!, r, true));
  return { strokes: byWidth, regions: filled };
}

function footprintPaths(fp: PCBFootprintInstance): FootprintPaths {
  let paths = footprintCache.get(fp);
  if (paths) return paths;
  const graphics: FootprintPaths['graphics'] = new Map();
  new Set(fp.shapes.map((s) => canonicalLayer(s.layer))).forEach((layer) => {
    const g = footprintGraphics(fp, layer);
    graphics.set(layer, group(g.strokes, g.regions));
  });
  const courtyard = new Path2D();
  trace(courtyard, courtyardWorldPolygon(fp), true);
  const drawnBounds = footprintWorldBounds(fp);
  paths = {
    // Text and drawings may stick out of the courtyard
    bounds: { minX: drawnBounds.minX - 3, minY: drawnBounds.minY - 3, maxX: drawnBounds.maxX + 3, maxY: drawnBounds.maxY + 3 },
    courtyard,
    graphics,
    labelled: fp.shapes.some((s) => s.type === 'text' && /\$\{REFERENCE\}|REF\*\*/.test(s.text ?? '') && s.layer.endsWith('Silkscreen')) || fp.shapes.some((s) => s.type === 'text' && s.text === fp.reference),
    pads: fp.pads.map((pad) => {
      const shape = padWorldShape(fp, pad);
      const hole = pad.drillDiameter ? padHoleShape(fp, pad) : null;
      const b = shapeBounds(shape);
      return {
        shape,
        path: shapePath(shape),
        hole: hole && { shape: hole, path: shapePath(hole) },
        center: { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 },
        size: { width: b.maxX - b.minX, height: b.maxY - b.minY },
      };
    }),
  };
  footprintCache.set(fp, paths);
  return paths;
}

function trackPaths(tracks: PCBTrackSegment[], net: string | null) {
  const cached = trackCache.get(tracks);
  if (cached && cached.net === net) return cached.layers;
  const layers = new Map<PCBLayerId, Array<{ width: number; highlighted: boolean; path: Path2D }>>();
  tracks.forEach((t) => {
    let list = layers.get(t.layer);
    if (!list) layers.set(t.layer, (list = []));
    const highlighted = net !== null && normalizeNet(t.netName) === net;
    let entry = list.find((e) => e.width === t.width && e.highlighted === highlighted);
    if (!entry) list.push((entry = { width: t.width, highlighted, path: new Path2D() }));
    entry.path.moveTo(t.x1, t.y1);
    entry.path.lineTo(t.x2, t.y2);
  });
  trackCache.set(tracks, { net, layers });
  return layers;
}

function zonePath(zone: PCBZone): Path2D {
  let path = zoneCache.get(zone);
  if (!path) {
    path = new Path2D();
    zone.filledPolygons?.forEach((p) => trace(path!, p, true));
    zoneCache.set(zone, path);
  }
  return path;
}

function boardDrawings(pcb: PCBData, layer: PCBLayerId) {
  let byText = drawingCache.get(pcb.graphics);
  if (!byText) drawingCache.set(pcb.graphics, (byText = new WeakMap()));
  let layers = byText.get(pcb.texts);
  if (!layers) byText.set(pcb.texts, (layers = new Map()));
  let found = layers.get(layer);
  if (!found) {
    const g = boardGraphics(pcb, layer);
    layers.set(layer, (found = group(g.strokes, g.regions)));
  }
  return found;
}

// ----- Board -----

/** Draws tracks that are not on the board yet */
export function drawTracks(ctx: CanvasRenderingContext2D, tracks: PCBTrackSegment[], color: (t: PCBTrackSegment) => string) {
  ctx.lineCap = 'round';
  tracks.forEach((t) => {
    ctx.strokeStyle = color(t);
    ctx.lineWidth = t.width;
    ctx.beginPath();
    ctx.moveTo(t.x1, t.y1);
    ctx.lineTo(t.x2, t.y2);
    ctx.stroke();
  });
}

export function drawVia(ctx: CanvasRenderingContext2D, v: { x: number; y: number; diameter: number; drillDiameter: number }, fill: string, hole: string) {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.arc(v.x, v.y, v.diameter / 2, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = hole;
  ctx.beginPath();
  ctx.arc(v.x, v.y, v.drillDiameter / 2, 0, Math.PI * 2);
  ctx.fill();
}

export function drawBoard(ctx: CanvasRenderingContext2D, scene: BoardScene): void {
  const { pcb, colors, view, size, activeLayer, dimInactive, layerVisible, highlightedNet } = scene;
  const shown = (object: string) => scene.objects[object] !== false;
  const hairline = 1 / view.zoom;
  const light = colors.isLight;
  const copper = boardCopperLayers(pcb);
  const window: BoundingBox2D = {
    minX: -view.panX / view.zoom,
    minY: -view.panY / view.zoom,
    maxX: (size.width - view.panX) / view.zoom,
    maxY: (size.height - view.panY) / view.zoom,
  };
  const inView = (b: BoundingBox2D) => b.maxX >= window.minX && b.minX <= window.maxX && b.maxY >= window.minY && b.minY <= window.maxY;
  const footprints = pcb.footprints.map((fp) => ({ fp, paths: footprintPaths(fp) })).filter(({ paths }) => inView(paths.bounds));

  // The active layer is on top, the far side at the bottom
  const fromBelow = activeLayer.startsWith('B.');
  const copperOrder = (fromBelow ? [...copper] : [...copper].reverse()).filter((l) => l !== activeLayer);
  if (copper.includes(activeLayer)) copperOrder.push(activeLayer);
  const others = STANDARD_PCB_LAYERS.map((l) => l.id).filter((l) => !l.endsWith('.Cu') && l !== 'Edge.Cuts' && layerVisible(l));
  const far = fromBelow ? 'F.' : 'B.';

  const layerAlpha = (layer: PCBLayerId) => (dimInactive && layer !== activeLayer && layer.endsWith('.Cu') ? 0.28 : 1);
  const netAlpha = (net?: string) => (highlightedNet === null || normalizeNet(net) === highlightedNet ? 1 : 0.22);
  const isHighlighted = (net?: string) => highlightedNet !== null && normalizeNet(net) === highlightedNet;

  ctx.save();
  ctx.translate(view.panX, view.panY);
  ctx.scale(view.zoom, view.zoom);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (pcb.boardOutline.length >= 3 && shown('outline')) {
    const board = new Path2D();
    trace(board, pcb.boardOutline, true);
    ctx.fillStyle = light ? '#f4f7f4' : '#141a16';
    ctx.fill(board);
  }

  const strokeGroup = (g: { strokes: Map<number, Path2D>; regions: Path2D | null }, color: string) => {
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    if (g.regions) ctx.fill(g.regions);
    g.strokes.forEach((path, width) => {
      ctx.lineWidth = Math.max(width, hairline * 0.7);
      ctx.stroke(path);
    });
  };

  const technical = (layer: PCBLayerId) => {
    const color = layerColor(layer, light);
    const silk = layer.endsWith('Silkscreen');
    ctx.globalAlpha = (silk ? 0.9 : 0.75) * (dimInactive && layer.startsWith(far) ? 0.35 : 1) * (highlightedNet !== null ? 0.4 : 1);
    if (/\.(Mask|Paste)$/.test(layer)) {
      ctx.globalAlpha *= 0.6;
      ctx.fillStyle = color;
      ctx.strokeStyle = color;
      footprints.forEach(({ fp, paths }) => fp.pads.forEach((pad, i) => padOpensLayer(pad, layer) && drawShape(ctx, paths.pads[i].shape, paths.pads[i].path)));
    }
    if ((silk && !shown('silkscreen')) || (layer.endsWith('Courtyard') && !shown('courtyard'))) return;
    if (shown('footprints')) {
      footprints.forEach(({ fp, paths }) => {
        const g = paths.graphics.get(layer);
        if (g) strokeGroup(g, color);
        // Every part shows its reference, also when its footprint has no text for it
        if (silk && !paths.labelled && (fp.layer === 'B.Cu') === layer.startsWith('B.')) {
          const strokes = textStrokes(fp.reference, { x: fp.x, y: fp.y, size: 1, rotation: uprightAngle(fp.rotation), mirror: fp.layer === 'B.Cu' });
          strokeGroup(group(strokes.map((points) => ({ points, closed: false, width: 0.15 })), []), color);
        }
      });
    }
    if (shown('texts')) strokeGroup(boardDrawings(pcb, layer), color);
  };

  others.filter((l) => l.startsWith(far)).forEach(technical);

  // Copper
  const tracks = trackPaths(pcb.tracks, highlightedNet);
  copperOrder.filter(layerVisible).forEach((layer) => {
    const color = layerColor(layer, light);
    const alpha = layerAlpha(layer);
    if (shown('zones')) {
      pcb.zones.forEach((zone) => {
        if (zone.layer !== layer) return;
        ctx.strokeStyle = color;
        ctx.fillStyle = color;
        if (zone.isFilled) {
          ctx.globalAlpha = alpha * (isHighlighted(zone.netName) ? 0.6 : 0.32 * netAlpha(zone.netName));
          ctx.fill(zonePath(zone));
        }
        ctx.globalAlpha = alpha * 0.8 * netAlpha(zone.netName);
        ctx.lineWidth = hairline * 1.2;
        ctx.setLineDash(zone.isFilled ? [] : [6 * hairline, 4 * hairline]);
        const outline = new Path2D();
        trace(outline, zone.points, true);
        ctx.stroke(outline);
        ctx.setLineDash([]);
      });
    }
    if (shown('tracks')) {
      tracks.get(layer)?.forEach(({ width, highlighted, path }) => {
        ctx.globalAlpha = alpha * (highlightedNet !== null && !highlighted ? 0.22 : 0.92);
        ctx.strokeStyle = highlighted ? (light ? '#b45309' : '#fde047') : color;
        ctx.lineWidth = Math.max(width, hairline);
        ctx.stroke(path);
      });
    }
    if (shown('pads')) {
      footprints.forEach(({ fp, paths }) =>
        fp.pads.forEach((pad, i) => {
          if (pad.type === 'through_hole' || !padCopperLayers(pad, copper).includes(layer)) return;
          ctx.globalAlpha = alpha * netAlpha(pad.netName);
          ctx.strokeStyle = ctx.fillStyle = isHighlighted(pad.netName) ? (light ? '#b45309' : '#fde047') : color;
          drawShape(ctx, paths.pads[i].shape, paths.pads[i].path);
        })
      );
    }
    const g = boardDrawings(pcb, layer);
    ctx.globalAlpha = alpha;
    if (shown('texts')) strokeGroup(g, color);
  });

  // Plated holes go through every layer
  const anyCopper = copper.some(layerVisible);
  if (shown('pads')) {
    footprints.forEach(({ fp, paths }) =>
      fp.pads.forEach((pad, i) => {
        const p = paths.pads[i];
        if (pad.type === 'through_hole' && anyCopper) {
          ctx.globalAlpha = netAlpha(pad.netName);
          ctx.strokeStyle = ctx.fillStyle = isHighlighted(pad.netName) ? (light ? '#b45309' : '#fde047') : PLATED;
          drawShape(ctx, p.shape, p.path);
        }
        if (p.hole) {
          ctx.globalAlpha = 1;
          ctx.strokeStyle = ctx.fillStyle = colors.canvasBg;
          drawShape(ctx, p.hole.shape, p.hole.path);
          if (pad.type === 'npth') {
            ctx.strokeStyle = colors.textMutedColor;
            ctx.lineWidth = hairline;
            const b = shapeBounds(p.hole.shape);
            ctx.beginPath();
            ctx.ellipse((b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2, (b.maxX - b.minX) / 2, (b.maxY - b.minY) / 2, 0, 0, Math.PI * 2);
            ctx.stroke();
          }
        }
      })
    );
  }
  if (shown('vias')) {
    pcb.vias.forEach((v) => {
      const layers = viaCopperLayers(v, copper);
      if (!layers.some(layerVisible) || !inView({ minX: v.x - v.diameter, minY: v.y - v.diameter, maxX: v.x + v.diameter, maxY: v.y + v.diameter })) return;
      ctx.globalAlpha = netAlpha(v.netName);
      drawVia(ctx, v, isHighlighted(v.netName) ? (light ? '#b45309' : '#fde047') : light ? '#a3a3a3' : '#c9ced6', colors.canvasBg);
      ctx.strokeStyle = HOLE_EDGE;
      ctx.lineWidth = hairline * 0.8;
      ctx.stroke();
    });
  }

  others.filter((l) => !l.startsWith(far)).forEach(technical);
  ctx.globalAlpha = 1;

  if (shown('outline') && layerVisible('Edge.Cuts')) {
    ctx.strokeStyle = layerColor('Edge.Cuts', light);
    ctx.lineWidth = Math.max(0.15, hairline * 1.6);
    if (pcb.boardOutline.length >= 3) {
      const board = new Path2D();
      trace(board, pcb.boardOutline, true);
      ctx.stroke(board);
    }
    strokeGroup(boardDrawings(pcb, 'Edge.Cuts'), layerColor('Edge.Cuts', light));
    footprints.forEach(({ paths }) => {
      const g = paths.graphics.get('Edge.Cuts');
      if (g) strokeGroup(g, layerColor('Edge.Cuts', light));
    });
  }

  pcb.keepouts.forEach((k) => {
    const area = new Path2D();
    trace(area, k.points, true);
    ctx.fillStyle = 'rgba(239, 68, 68, 0.08)';
    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = hairline * 1.4;
    ctx.setLineDash([4 * hairline, 3 * hairline]);
    ctx.fill(area);
    ctx.stroke(area);
    ctx.setLineDash([]);
  });

  if (shown('dimensions')) {
    pcb.dimensions.forEach((d) => {
      if (!layerVisible(canonicalLayer(d.layer))) return;
      const [a, b] = dimensionLine(d);
      drawMeasure(ctx, a, b, layerColor(d.layer, light), hairline, [{ x: d.x1, y: d.y1 }, { x: d.x2, y: d.y2 }]);
    });
  }

  if (shown('ratsnest')) {
    ctx.lineWidth = hairline;
    scene.ratsnest.forEach((r) => {
      const on = isHighlighted(r.netName);
      ctx.globalAlpha = highlightedNet === null ? 0.75 : on ? 1 : 0.12;
      ctx.strokeStyle = on ? (light ? '#b45309' : '#fde047') : light ? '#475569' : '#e2e8f0';
      ctx.beginPath();
      ctx.moveTo(r.x1, r.y1);
      ctx.lineTo(r.x2, r.y2);
      ctx.stroke();
    });
    ctx.globalAlpha = 1;
  }

  drawSelection(ctx, scene, hairline);
  ctx.restore();

  if (shown('pads') && anyCopper) drawPadLabels(ctx, scene, footprints, copper);
}

function drawSelection(ctx: CanvasRenderingContext2D, { pcb, selection, colors }: BoardScene, hairline: number) {
  if (selection.length === 0) return;
  ctx.strokeStyle = colors.selectionBorder;
  ctx.fillStyle = colors.selectionBg;
  const footprints = new Map(pcb.footprints.map((f) => [f.id, f]));
  const tracks = new Map(pcb.tracks.map((t) => [t.id, t]));
  selection.forEach((item) => {
    if (item.kind === 'track') {
      const t = tracks.get(item.id);
      if (!t) return;
      ctx.lineWidth = Math.max(t.width, hairline * 3);
      ctx.beginPath();
      ctx.moveTo(t.x1, t.y1);
      ctx.lineTo(t.x2, t.y2);
      ctx.stroke();
      return;
    }
    ctx.lineWidth = hairline * 2;
    if (item.kind === 'footprint') {
      const fp = footprints.get(item.id);
      if (!fp) return;
      const { courtyard } = footprintPaths(fp);
      ctx.fill(courtyard);
      ctx.stroke(courtyard);
      return;
    }
    const area = item.kind === 'zone' ? pcb.zones.find((z) => z.id === item.id) : item.kind === 'keepout' ? pcb.keepouts.find((z) => z.id === item.id) : undefined;
    if (area) {
      const path = new Path2D();
      trace(path, area.points, true);
      ctx.stroke(path);
      const r = 3 * hairline;
      area.points.forEach((p) => ctx.strokeRect(p.x - r, p.y - r, 2 * r, 2 * r));
      return;
    }
    const b = boardItemBounds(pcb, item);
    if (!b) return;
    const m = 2 * hairline;
    ctx.fillRect(b.minX - m, b.minY - m, b.maxX - b.minX + 2 * m, b.maxY - b.minY + 2 * m);
    ctx.strokeRect(b.minX - m, b.minY - m, b.maxX - b.minX + 2 * m, b.maxY - b.minY + 2 * m);
  });
}

/** Numbers and nets on pads that are large enough on the screen to read them */
function drawPadLabels(ctx: CanvasRenderingContext2D, { view, layerVisible, highlightedNet }: BoardScene, footprints: Array<{ fp: PCBFootprintInstance; paths: FootprintPaths }>, copper: PCBLayerId[]) {
  if (view.zoom < 8) return;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  footprints.forEach(({ fp, paths }) =>
    fp.pads.forEach((pad, i) => {
      if (!pad.number || !padCopperLayers(pad, copper).some(layerVisible)) return;
      const { center, size } = paths.pads[i];
      const width = size.width * view.zoom;
      const height = size.height * view.zoom;
      const small = Math.min(width, height);
      if (small < 11) return;
      const x = center.x * view.zoom + view.panX;
      const y = center.y * view.zoom + view.panY;
      const net = normalizeNet(pad.netName);
      const both = net !== '' && height > 24 && width > 24;
      const px = Math.min(14, small * 0.42);
      ctx.globalAlpha = highlightedNet === null || net === highlightedNet ? 1 : 0.35;
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(0,0,0,0.55)';
      ctx.fillStyle = '#ffffff';
      const write = (text: string, dy: number, font: number) => {
        ctx.font = `600 ${font}px ui-monospace, monospace`;
        ctx.strokeText(text, x, y + dy, width * 0.95);
        ctx.fillText(text, x, y + dy, width * 0.95);
      };
      if (pad.drillDiameter && !both) write(pad.number, 0, Math.min(px, pad.drillDiameter * view.zoom * 0.7));
      else write(pad.number, both ? -px * 0.55 : 0, px);
      if (both) write(net, px * 0.6, Math.max(7, px * 0.75));
    })
  );
  ctx.globalAlpha = 1;
}

/** A line with its length, used for dimensions and the ruler */
export function drawMeasure(ctx: CanvasRenderingContext2D, a: Point2D, b: Point2D, color: string, hairline: number, feet?: [Point2D, Point2D]) {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = hairline * 1.4;
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  feet?.forEach((f, i) => {
    const end = i === 0 ? a : b;
    ctx.moveTo(f.x, f.y);
    ctx.lineTo(end.x, end.y);
  });
  ctx.stroke();
  if (length > 0) {
    const [ux, uy] = [(b.x - a.x) / length, (b.y - a.y) / length];
    const s = Math.min(8 * hairline, length / 3);
    [[a, 1], [b, -1]].forEach(([p, dir]) => {
      const e = p as Point2D;
      const d = dir as number;
      ctx.beginPath();
      ctx.moveTo(e.x, e.y);
      ctx.lineTo(e.x + d * ux * s - uy * s * 0.35, e.y + d * uy * s + ux * s * 0.35);
      ctx.lineTo(e.x + d * ux * s + uy * s * 0.35, e.y + d * uy * s - ux * s * 0.35);
      ctx.closePath();
      ctx.fill();
    });
    ctx.translate((a.x + b.x) / 2, (a.y + b.y) / 2);
    ctx.scale(hairline, hairline);
    ctx.font = '600 11px ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const text = `${length.toFixed(2)} mm`;
    const w = ctx.measureText(text).width + 8;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
    ctx.fillRect(-w / 2, -8, w, 16);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(text, 0, 0.5);
  }
  ctx.restore();
}
