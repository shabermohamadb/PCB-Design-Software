/**
 * FLOZ ECA - Drawing of a schematic sheet on a canvas
 * Everything is drawn in mm; the caller's zoom and pan are set on the context.
 */

import { ApexProject, Point2D, SchematicPin, SchematicSheet, SchematicSymbolInstance, SymbolDefinition, SymbolGraphicShape } from '@core/types';
import { APP_NAME } from '@core/appInfo';
import { SelectedItem } from '@core/selection';
import { NetConnectivitySolver } from '@core/schematic/connectivity';
import { SchematicHelper } from '@core/schematic/helper';
import { busEntryEnd, itemBounds } from '@core/schematic/sheetEdit';
import { sheetPinPosition } from '@core/schematic/connectivity';
import { libraryRegistry } from '@services/libraries/libraryRegistry';
import { getCanvasColors } from '../../theme/themeManager';
import { CanvasView } from '../../ui/canvas/useCanvasView';

export type CanvasColors = ReturnType<typeof getCanvasColors>;

const MONO = "'JetBrains Mono', monospace";
const SANS = 'Inter, sans-serif';
/** Drawing frame, A4 landscape */
export const FRAME = { minX: 10, minY: 10, maxX: 287, maxY: 200 };

/** Graphics of the unit a symbol shows, including those shared by all its units */
export function symbolShapes(symbol: Pick<SchematicSymbolInstance, 'symbolDefId' | 'unit'>): SymbolGraphicShape[] {
  const def = libraryRegistry.getSymbolById(symbol.symbolDefId);
  return def ? unitShapes(def, symbol.unit) : [];
}

export function unitShapes(def: Pick<SymbolDefinition, 'shapes' | 'units'>, unit?: number): SymbolGraphicShape[] {
  const units = def.units ?? [];
  const own = units.find((u) => u.unit === unit)?.shapes ?? [];
  if (own.length === 0) return def.shapes;
  const shared = units.find((u) => u.unit === 0)?.shapes ?? [];
  return [...shared.filter((s) => !own.includes(s)), ...own];
}

function path(ctx: CanvasRenderingContext2D, points: Point2D[], close = false): void {
  ctx.beginPath();
  points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  if (close) ctx.closePath();
}

export function drawShape(ctx: CanvasRenderingContext2D, s: SymbolGraphicShape, fill: string): void {
  switch (s.type) {
    case 'rectangle':
      if (!s.width || !s.height) return;
      ctx.beginPath();
      ctx.rect((s.x || 0) - s.width / 2, (s.y || 0) - s.height / 2, s.width, s.height);
      break;
    case 'circle':
      if (!s.radius) return;
      ctx.beginPath();
      ctx.arc(s.x || 0, s.y || 0, s.radius, 0, Math.PI * 2);
      break;
    // Angles of symbol arcs are in radians
    case 'arc':
      if (s.points && s.points.length >= 2 && !s.radius) path(ctx, s.points);
      else if (s.radius) {
        ctx.beginPath();
        ctx.arc(s.x || 0, s.y || 0, s.radius, s.startAngle ?? 0, s.endAngle ?? 2 * Math.PI, s.counterclockwise);
      } else return;
      break;
    case 'bezier': {
      const p = s.points ?? [];
      if (p.length < 4) return;
      ctx.beginPath();
      ctx.moveTo(p[0].x, p[0].y);
      for (let i = 1; i + 2 < p.length; i += 3) ctx.bezierCurveTo(p[i].x, p[i].y, p[i + 1].x, p[i + 1].y, p[i + 2].x, p[i + 2].y);
      break;
    }
    case 'line':
    case 'polygon':
      if (!s.points || s.points.length < 2) return;
      path(ctx, s.points, s.type === 'polygon');
      break;
    default:
      return;
  }
  if (s.filled) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  ctx.stroke();
}

/** Position and direction on the sheet of something in a symbol's own coordinates */
function placed(sym: SchematicSymbolInstance, p: Point2D): Point2D {
  const rad = (sym.rotation * Math.PI) / 180;
  const x = sym.mirrorX ? -p.x : p.x;
  return { x: sym.x + x * Math.cos(rad) - p.y * Math.sin(rad), y: sym.y + x * Math.sin(rad) + p.y * Math.cos(rad) };
}

/** Text that is always upright: reads left to right, or bottom to top along a vertical line */
function text(ctx: CanvasRenderingContext2D, value: string, x: number, y: number, options: { align?: CanvasTextAlign; baseline?: CanvasTextBaseline; vertical?: boolean } = {}): void {
  ctx.save();
  ctx.translate(x, y);
  if (options.vertical) ctx.rotate(-Math.PI / 2);
  ctx.textAlign = options.align ?? 'left';
  ctx.textBaseline = options.baseline ?? 'middle';
  ctx.fillText(value, 0, 0);
  ctx.restore();
}

/** Pin names and numbers. `out` points from the body to the connection. */
function drawPinText(ctx: CanvasRenderingContext2D, sym: SchematicSymbolInstance, pin: SchematicPin, colors: CanvasColors, showName: boolean): void {
  const base = placed(sym, pin);
  const tip = SchematicHelper.getSymbolPinWorldPosition(sym, pin);
  const dx = Math.sign(Math.round((tip.x - base.x) * 100));
  const dy = Math.sign(Math.round((tip.y - base.y) * 100));
  const vertical = dx === 0 && dy !== 0;
  const mid = { x: (base.x + tip.x) / 2, y: (base.y + tip.y) / 2 };
  ctx.font = `1.7px ${MONO}`;
  ctx.fillStyle = colors.textMutedColor;
  if (vertical) text(ctx, pin.number, mid.x - 0.3, mid.y, { align: 'center', baseline: 'bottom', vertical: true });
  else text(ctx, pin.number, mid.x, mid.y - 0.3, { align: 'center', baseline: 'bottom' });
  if (!showName || !pin.name || pin.name === '~' || pin.name === pin.number) return;
  ctx.fillStyle = colors.textColor;
  if (vertical) text(ctx, pin.name, base.x, base.y - dy * 0.8, { align: dy > 0 ? 'left' : 'right', vertical: true });
  else text(ctx, pin.name, base.x - dx * 0.8, base.y, { align: dx > 0 ? 'right' : 'left' });
}

export function drawSymbol(ctx: CanvasRenderingContext2D, sym: SchematicSymbolInstance, colors: CanvasColors, zoom: number, options: { selected?: boolean; ghost?: boolean; shapes?: SymbolGraphicShape[] } = {}): void {
  const shapes = options.shapes ?? symbolShapes(sym);
  const color = options.selected || options.ghost ? colors.selectionBorder : colors.isLight ? '#1e293b' : '#e2e8f0';
  ctx.save();
  if (options.ghost) ctx.globalAlpha = 0.65;
  ctx.save();
  ctx.translate(sym.x, sym.y);
  ctx.rotate((sym.rotation * Math.PI) / 180);
  if (sym.mirrorX) ctx.scale(-1, 1);
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1.2 / zoom, 0.3);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  shapes.forEach((s) => drawShape(ctx, s, s.type === 'rectangle' ? (colors.isLight ? '#ffffff' : '#141a23') : color));
  ctx.strokeStyle = options.ghost ? color : colors.noConnectColor;
  ctx.lineWidth = Math.max(1 / zoom, 0.22);
  sym.pins.forEach((pin) => {
    const rad = ((pin.orientation || 0) * Math.PI) / 180;
    const length = pin.length ?? 2.54;
    const inverted = pin.graphicStyle === 'inverted' || pin.graphicStyle === 'inverted_clock';
    const bubble = inverted ? 1.2 : 0;
    path(ctx, [
      { x: pin.x + Math.cos(rad) * bubble, y: pin.y + Math.sin(rad) * bubble },
      { x: pin.x + Math.cos(rad) * length, y: pin.y + Math.sin(rad) * length },
    ]);
    ctx.stroke();
    if (inverted) {
      ctx.beginPath();
      ctx.arc(pin.x + Math.cos(rad) * 0.6, pin.y + Math.sin(rad) * 0.6, 0.6, 0, Math.PI * 2);
      ctx.stroke();
    }
  });
  ctx.restore();

  shapes.filter((s) => s.type === 'text' && s.text).forEach((s) => {
    const p = placed(sym, { x: s.x || 0, y: s.y || 0 });
    ctx.fillStyle = color;
    ctx.font = `${s.fontSize || 1.8}px ${SANS}`;
    text(ctx, s.text!, p.x, p.y, { align: 'center', vertical: (sym.rotation + (s.rotation || 0)) % 180 === 90 });
  });

  // Too small to read
  if (zoom >= 1.6 && !options.ghost) {
    const twoPin = sym.pins.length <= 2;
    sym.pins.forEach((pin) => pin.visible && drawPinText(ctx, sym, pin, colors, !twoPin));
  }
  const power = sym.reference.startsWith('#');
  if (zoom >= 0.8) drawSymbolText(ctx, sym, colors, power);
  ctx.restore();
}

function drawSymbolText(ctx: CanvasRenderingContext2D, sym: SchematicSymbolInstance, colors: CanvasColors, power: boolean): void {
  const b = SchematicHelper.getSymbolBoundingBox(sym);
  const tall = b.maxY - b.minY > (b.maxX - b.minX) * 1.3 && sym.pins.length <= 3;
  const reference = `${sym.reference}${sym.unitSuffix ?? ''}`;
  const valueColor = colors.isLight ? '#6d28d9' : '#a78bfa';
  if (power) {
    // Power symbols show the net they supply
    const pin = sym.pins[0] && SchematicHelper.getSymbolPinWorldPosition(sym, sym.pins[0]);
    const below = pin ? pin.y < (b.minY + b.maxY) / 2 : false;
    ctx.fillStyle = colors.powerColor;
    ctx.font = `600 2.4px ${SANS}`;
    text(ctx, sym.value, (b.minX + b.maxX) / 2, below ? b.maxY + 0.4 : b.minY - 0.4, { align: 'center', baseline: below ? 'top' : 'bottom' });
    return;
  }
  if (tall) {
    // Upright parts have their text beside them
    const y = (b.minY + b.maxY) / 2;
    ctx.fillStyle = colors.selectionBorder;
    ctx.font = `600 2.6px ${SANS}`;
    text(ctx, reference, b.maxX + 0.6, y - 1.6);
    ctx.fillStyle = valueColor;
    ctx.font = `500 2.2px ${SANS}`;
    text(ctx, sym.value, b.maxX + 0.6, y + 1.6);
    return;
  }
  // Pins that leave upwards or downwards keep the middle free
  const tips = sym.pins.map((p) => SchematicHelper.getSymbolPinWorldPosition(sym, p));
  const left = tips.length > 2 && tips.some((t) => t.y < b.minY + 1);
  ctx.fillStyle = colors.selectionBorder;
  ctx.font = `600 2.6px ${SANS}`;
  const x = left ? b.minX : (b.minX + b.maxX) / 2;
  const align = left ? 'left' : 'center';
  text(ctx, reference, x, b.minY - (left ? 0 : 0.3), { align, baseline: 'bottom' });
  ctx.fillStyle = valueColor;
  ctx.font = `500 2.2px ${SANS}`;
  text(ctx, sym.value, x, b.maxY + 0.3, { align, baseline: 'top' });
}

function drawFrame(ctx: CanvasRenderingContext2D, project: ApexProject, sheet: SchematicSheet, colors: CanvasColors, zoom: number): void {
  const { minX, minY, maxX, maxY } = FRAME;
  ctx.strokeStyle = colors.borderColor;
  ctx.lineWidth = 1 / zoom;
  ctx.strokeRect(minX, minY, maxX - minX, maxY - minY);
  ctx.fillStyle = colors.textMutedColor;
  ctx.font = `2.5px ${MONO}`;
  for (let i = 0; i < 4; i++) {
    text(ctx, String(i + 1), minX + ((maxX - minX) * (i + 0.5)) / 4, minY - 3, { align: 'center' });
    text(ctx, String.fromCharCode(65 + i), minX - 4, minY + ((maxY - minY) * (i + 0.5)) / 4, { align: 'center' });
  }
  const box = { x: maxX - 80, y: maxY - 26, w: 80, h: 26 };
  ctx.fillStyle = colors.isLight ? '#f8fafc' : '#111620';
  ctx.fillRect(box.x, box.y, box.w, box.h);
  ctx.strokeRect(box.x, box.y, box.w, box.h);
  path(ctx, [{ x: box.x, y: box.y + 11 }, { x: maxX, y: box.y + 11 }]);
  ctx.stroke();
  path(ctx, [{ x: box.x, y: box.y + 18.5 }, { x: maxX, y: box.y + 18.5 }]);
  ctx.stroke();
  ctx.save();
  ctx.beginPath();
  ctx.rect(box.x, box.y, box.w - 1, box.h);
  ctx.clip();
  ctx.fillStyle = colors.textColor;
  ctx.font = `600 3.6px ${SANS}`;
  text(ctx, project.metadata.name || 'Untitled', box.x + 2.5, box.y + 5.5);
  ctx.fillStyle = colors.textMutedColor;
  ctx.font = `2.4px ${SANS}`;
  text(ctx, `${sheet.title}   Sheet ${project.schematic.sheets.indexOf(sheet) + 1}/${project.schematic.sheets.length}   Rev ${project.metadata.version || '1.0'}`, box.x + 2.5, box.y + 14.8);
  text(ctx, `${APP_NAME}   ${(project.metadata.updatedAt || '').slice(0, 10)}`, box.x + 2.5, box.y + 22.3);
  ctx.restore();
}

function drawPower(ctx: CanvasRenderingContext2D, p: SchematicSheet['powerSymbols'][number], color: string): void {
  const ground = /GND|VSS|EARTH|^0V$/i.test(p.netName);
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate((p.orientation * Math.PI) / 180);
  ctx.strokeStyle = color;
  ctx.lineWidth = 0.35;
  const line = (x1: number, y1: number, x2: number, y2: number) => {
    path(ctx, [{ x: x1, y: y1 }, { x: x2, y: y2 }]);
    ctx.stroke();
  };
  if (ground) {
    line(0, 0, 0, 2);
    line(-1.6, 2, 1.6, 2);
    line(-1, 2.6, 1, 2.6);
    line(-0.4, 3.2, 0.4, 3.2);
  } else {
    line(0, 0, 0, -2);
    line(-1.4, -2, 1.4, -2);
  }
  ctx.restore();
  const rad = (p.orientation * Math.PI) / 180;
  const reach = ground ? 3.6 : -2.5;
  const at = { x: p.x - Math.sin(rad) * reach, y: p.y + Math.cos(rad) * reach };
  ctx.fillStyle = color;
  ctx.font = `600 2.4px ${SANS}`;
  const sideways = p.orientation === 90 || p.orientation === 270;
  if (sideways) text(ctx, p.netName, at.x, at.y, { align: at.x < p.x ? 'right' : 'left' });
  else text(ctx, p.netName, at.x, at.y, { align: 'center', baseline: at.y > p.y ? 'top' : 'bottom' });
}

function drawLabel(ctx: CanvasRenderingContext2D, l: SchematicSheet['labels'][number], color: string): void {
  const size = 2.6;
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineWidth = 0.22;
  ctx.font = `600 ${size}px ${MONO}`;
  const vertical = l.orientation === 90 || l.orientation === 270;
  const back = l.orientation === 180 || l.orientation === 90;
  ctx.save();
  ctx.translate(l.x, l.y);
  if (vertical) ctx.rotate(-Math.PI / 2);
  const dir = back ? -1 : 1;
  if (l.type === 'local') text(ctx, l.text, dir * 0.6, -0.5, { align: back ? 'right' : 'left', baseline: 'bottom' });
  else {
    // Labels that reach other sheets sit in a flag
    const w = ctx.measureText(l.text).width + 1.6;
    const h = size * 0.75;
    path(ctx, [{ x: 0, y: 0 }, { x: dir * h, y: -h }, { x: dir * (w + h), y: -h }, ...(l.type === 'hierarchical' ? [{ x: dir * (w + 2 * h), y: 0 }] : []), { x: dir * (w + h), y: h }, { x: dir * h, y: h }], true);
    ctx.stroke();
    text(ctx, l.text, dir * (h + 0.6), 0, { align: back ? 'right' : 'left' });
  }
  ctx.beginPath();
  ctx.arc(0, 0, 0.45, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

export interface SheetDrawing {
  project: ApexProject;
  sheet: SchematicSheet;
  selection: SelectedItem[];
  colors: CanvasColors;
  view: CanvasView;
  size: { width: number; height: number };
  /** Net of every wire, given only while a net is highlighted */
  highlight: { net: string; wireNets: Record<string, string> } | null;
}

export function drawSheet(ctx: CanvasRenderingContext2D, { project, sheet, selection, colors, view, size, highlight }: SheetDrawing): void {
  const { zoom } = view;
  const visible = { minX: -view.panX / zoom, minY: -view.panY / zoom, maxX: (size.width - view.panX) / zoom, maxY: (size.height - view.panY) / zoom };
  const selected = new Set(selection.map((i) => `${i.kind}:${i.id}`));
  const isSelected = (kind: SelectedItem['kind'], id: string) => selected.has(`${kind}:${id}`);
  ctx.save();
  ctx.translate(view.panX, view.panY);
  ctx.scale(zoom, zoom);
  drawFrame(ctx, project, sheet, colors, zoom);

  const line = (w: { x1: number; y1: number; x2: number; y2: number }, color: string, width: number) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    path(ctx, [{ x: w.x1, y: w.y1 }, { x: w.x2, y: w.y2 }]);
    ctx.stroke();
  };
  ctx.lineCap = 'round';

  sheet.hierarchicalSheets.forEach((b) => {
    ctx.strokeStyle = isSelected('sheet', b.id) ? colors.selectionBorder : colors.busColor;
    ctx.lineWidth = 0.35;
    ctx.fillStyle = colors.isLight ? '#fefce8' : '#1f2430';
    ctx.fillRect(b.x, b.y, b.width, b.height);
    ctx.strokeRect(b.x, b.y, b.width, b.height);
    ctx.fillStyle = colors.busColor;
    ctx.font = `600 2.6px ${SANS}`;
    text(ctx, b.name, b.x, b.y - 0.6, { baseline: 'bottom' });
    ctx.font = `2.2px ${MONO}`;
    b.pins.forEach((pin) => {
      const p = sheetPinPosition(b, pin);
      ctx.beginPath();
      ctx.arc(p.x, p.y, 0.5, 0, Math.PI * 2);
      ctx.fill();
      const inside = pin.side === 'left' ? 1 : pin.side === 'right' ? -1 : 0;
      if (inside) text(ctx, pin.name, p.x + inside, p.y, { align: inside > 0 ? 'left' : 'right' });
      else text(ctx, pin.name, p.x, p.y + (pin.side === 'top' ? 1 : -1), { align: pin.side === 'top' ? 'right' : 'left', vertical: true });
    });
  });

  (sheet.buses ?? []).forEach((b) => {
    const color = isSelected('bus', b.id) ? colors.selectionBorder : colors.busColor;
    line(b, color, Math.max(3 / zoom, 0.9));
    if (!b.name) return;
    ctx.fillStyle = color;
    ctx.font = `600 2.5px ${MONO}`;
    const vertical = Math.abs(b.y2 - b.y1) > Math.abs(b.x2 - b.x1);
    text(ctx, b.name, (b.x1 + b.x2) / 2 - (vertical ? 1 : 0), (b.y1 + b.y2) / 2 - (vertical ? 0 : 1), { align: 'center', baseline: 'bottom', vertical });
  });
  (sheet.busEntries ?? []).forEach((e) => {
    const tip = busEntryEnd(e);
    line({ x1: e.x, y1: e.y, x2: tip.x, y2: tip.y }, isSelected('busEntry', e.id) ? colors.selectionBorder : colors.busColor, Math.max(2 / zoom, 0.45));
  });

  sheet.wires.forEach((w) => {
    if (Math.max(w.x1, w.x2) < visible.minX || Math.min(w.x1, w.x2) > visible.maxX || Math.max(w.y1, w.y2) < visible.minY || Math.min(w.y1, w.y2) > visible.maxY) return;
    const inNet = highlight !== null && highlight.wireNets[w.id] === highlight.net;
    const chosen = isSelected('wire', w.id);
    line(w, inNet ? '#f59e0b' : chosen ? colors.selectionBorder : colors.wireColor, inNet || chosen ? Math.max(2.2 / zoom, 0.55) : Math.max(1.3 / zoom, 0.32));
  });
  sheet.junctions.forEach((j) => {
    ctx.fillStyle = isSelected('junction', j.id) ? colors.wireHighlightColor : colors.junctionColor;
    ctx.beginPath();
    ctx.arc(j.x, j.y, Math.max(2.2 / zoom, 0.6), 0, Math.PI * 2);
    ctx.fill();
  });

  // Pins with nothing on them get a small ring
  const occupied = new Set<string>();
  const occupy = (x: number, y: number) => occupied.add(NetConnectivitySolver.ptKey(x, y));
  sheet.wires.forEach((w) => {
    occupy(w.x1, w.y1);
    occupy(w.x2, w.y2);
  });
  [...sheet.labels, ...sheet.powerSymbols, ...sheet.junctions, ...(sheet.noConnects ?? [])].forEach((p) => occupy(p.x, p.y));

  sheet.symbols.forEach((sym) => {
    const b = SchematicHelper.getSymbolBoundingBox(sym);
    if (b.maxX + 40 < visible.minX || b.minX - 40 > visible.maxX || b.maxY + 5 < visible.minY || b.minY - 5 > visible.maxY) return;
    drawSymbol(ctx, sym, colors, zoom, { selected: isSelected('symbol', sym.id) });
    sym.pins.forEach((pin) => {
      const p = SchematicHelper.getSymbolPinWorldPosition(sym, pin);
      if (pin.electricalType === 'not_connected' || occupied.has(NetConnectivitySolver.ptKey(p.x, p.y))) return;
      ctx.strokeStyle = colors.isLight ? '#b45309' : '#fbbf24';
      ctx.lineWidth = Math.max(1 / zoom, 0.15);
      ctx.beginPath();
      ctx.arc(p.x, p.y, Math.max(2 / zoom, 0.45), 0, Math.PI * 2);
      ctx.stroke();
    });
  });

  (sheet.noConnects ?? []).forEach((n) => {
    const color = isSelected('noConnect', n.id) ? colors.selectionBorder : colors.noConnectColor;
    line({ x1: n.x - 0.9, y1: n.y - 0.9, x2: n.x + 0.9, y2: n.y + 0.9 }, color, Math.max(1.5 / zoom, 0.3));
    line({ x1: n.x + 0.9, y1: n.y - 0.9, x2: n.x - 0.9, y2: n.y + 0.9 }, color, Math.max(1.5 / zoom, 0.3));
  });
  sheet.labels.forEach((l) => drawLabel(ctx, l, isSelected('label', l.id) ? colors.selectionBorder : colors.labelColor));
  sheet.powerSymbols.forEach((p) => drawPower(ctx, p, isSelected('power', p.id) ? colors.selectionBorder : colors.powerColor));
  sheet.texts.forEach((t) => {
    ctx.fillStyle = isSelected('text', t.id) ? colors.selectionBorder : t.color || colors.textMutedColor;
    ctx.font = `${t.fontSize || 2.5}px ${SANS}`;
    text(ctx, t.text, t.x, t.y);
  });

  // Dashed box around what is selected
  selection.forEach((item) => {
    if (item.kind === 'wire' || item.kind === 'bus') return;
    const b = itemBounds(sheet, item);
    if (!b) return;
    ctx.fillStyle = colors.isLight ? 'rgba(2, 132, 199, 0.05)' : 'rgba(56, 189, 248, 0.06)';
    ctx.fillRect(b.minX, b.minY, b.maxX - b.minX, b.maxY - b.minY);
    ctx.strokeStyle = colors.selectionBorder;
    ctx.lineWidth = 1 / zoom;
    ctx.setLineDash([4 / zoom, 3 / zoom]);
    ctx.strokeRect(b.minX, b.minY, b.maxX - b.minX, b.maxY - b.minY);
    ctx.setLineDash([]);
  });
  ctx.restore();
}
