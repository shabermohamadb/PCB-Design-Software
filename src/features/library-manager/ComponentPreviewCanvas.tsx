/**
 * FLOZ ECA - Preview of a symbol or footprint
 * Uses the drawing code of the two editors, so a part looks the same here as on the sheet or board.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Grid, Layers, Maximize2, ZoomIn, ZoomOut } from 'lucide-react';
import { BoundingBox2D, FootprintDefinition, PCBData, PCBFootprintInstance, SchematicSymbolInstance, SymbolDefinition, SymbolGraphicShape } from '@core/types';
import { footprintWorldBounds } from '@core/pcb/boardItems';
import { drawBoard } from '../pcb-editor/drawBoard';
import { drawSymbol, unitShapes } from '../schematic-editor/drawSheet';
import { AppThemeId, getCanvasColors } from '../../theme/themeManager';
import { drawGrid, prepareCanvas, useCanvasView } from '../../ui/canvas/useCanvasView';

interface Props {
  symbol?: SymbolDefinition;
  footprint?: FootprintDefinition;
  activeUnitIndex?: number | 'all';
  onSelectUnitIndex?: (index: number | 'all') => void;
  theme?: AppThemeId;
  className?: string;
}

const LIMITS = { minZoom: 0.5, maxZoom: 120 };
/** Small parts do not fill the whole preview */
const LARGEST_FIT = 28;
const GRID_MM = 1.27;
const FOOTPRINT_LAYERS = ['F.Cu', 'B.Cu', 'F.Silkscreen', 'B.Silkscreen', 'F.Courtyard', 'B.Courtyard', 'F.Fab'];

interface PlacedUnit {
  instance: SchematicSymbolInstance;
  shapes: SymbolGraphicShape[];
}

function union(boxes: BoundingBox2D[]): BoundingBox2D {
  return {
    minX: Math.min(...boxes.map((b) => b.minX)),
    minY: Math.min(...boxes.map((b) => b.minY)),
    maxX: Math.max(...boxes.map((b) => b.maxX)),
    maxY: Math.max(...boxes.map((b) => b.maxY)),
  };
}

function unitBounds(pins: SymbolDefinition['pins'], shapes: SymbolGraphicShape[]): BoundingBox2D {
  const box = { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  const add = (x: number, y: number) => Object.assign(box, union([box, { minX: x, minY: y, maxX: x, maxY: y }]));
  pins.forEach((pin) => {
    const rad = ((pin.orientation || 0) * Math.PI) / 180;
    add(pin.x, pin.y);
    add(pin.x + Math.cos(rad) * (pin.length ?? 2.54), pin.y + Math.sin(rad) * (pin.length ?? 2.54));
  });
  shapes.forEach((s) => {
    const x = s.x || 0;
    const y = s.y || 0;
    const w = s.radius ?? (s.width || 0) / 2;
    const h = s.radius ?? (s.height || 0) / 2;
    if (w || h) {
      add(x - w, y - h);
      add(x + w, y + h);
    }
    s.points?.forEach((p) => add(p.x, p.y));
  });
  // Room for the reference above and the value below
  return { minX: box.minX - 1, minY: box.minY - 4, maxX: box.maxX + 1, maxY: box.maxY + 4 };
}

/** The chosen units of a symbol, side by side */
function layOutUnits(symbol: SymbolDefinition, active: number | 'all'): { units: PlacedUnit[]; bounds: BoundingBox2D } {
  const all = symbol.units && symbol.units.length > 1 ? symbol.units : null;
  const wanted = !all ? [null] : active === 'all' ? all : [all[active] ?? all[0]];
  const columns = Math.ceil(Math.sqrt(wanted.length));
  const parts = wanted.map((unit) => {
    const shapes = unitShapes(symbol, unit?.unit);
    const pins = unit?.pins ?? symbol.pins;
    return { unit, shapes, pins, box: unitBounds(pins, shapes) };
  });
  const cellW = Math.max(...parts.map((p) => p.box.maxX - p.box.minX)) + 4;
  const cellH = Math.max(...parts.map((p) => p.box.maxY - p.box.minY)) + 2;
  const boxes: BoundingBox2D[] = [];
  const units = parts.map(({ unit, shapes, pins, box }, i) => {
    const x = parts.length === 1 ? 0 : (i % columns) * cellW;
    const y = parts.length === 1 ? 0 : Math.floor(i / columns) * cellH;
    boxes.push({ minX: box.minX + x, minY: box.minY + y, maxX: box.maxX + x, maxY: box.maxY + y });
    const instance: SchematicSymbolInstance = {
      id: `preview_${i}`,
      symbolDefId: symbol.id,
      reference: `${symbol.defaultPrefix || 'U'}?`,
      value: symbol.name,
      footprint: '',
      x,
      y,
      rotation: 0,
      mirrorX: false,
      unit: unit?.unit ?? 1,
      unitSuffix: unit ? unit.name || String(unit.unit) : undefined,
      fields: {},
      pins,
    };
    return { instance, shapes };
  });
  return { units, bounds: union(boxes) };
}

/** A board with nothing but this footprint on it */
function boardWith(footprint: FootprintDefinition): PCBData {
  const instance: PCBFootprintInstance = {
    id: 'preview',
    footprintDefId: footprint.id,
    reference: 'REF',
    value: footprint.name,
    layer: 'F.Cu',
    x: 0,
    y: 0,
    rotation: 0,
    locked: false,
    pads: footprint.pads,
    // The text for the value is the long footprint name, which would cover the drawing
    shapes: footprint.shapes.filter((s) => !(s.type === 'text' && s.text?.includes('${VALUE}'))),
    courtyard: footprint.courtyard,
  };
  return {
    boardOutline: [],
    stackup: [
      { id: 'top', name: 'F.Cu', type: 'copper', thicknessMm: 0.035 },
      { id: 'bottom', name: 'B.Cu', type: 'copper', thicknessMm: 0.035 },
    ],
    footprints: [instance],
    tracks: [],
    vias: [],
    zones: [],
    keepouts: [],
    graphics: [],
    texts: [],
    dimensions: [],
  };
}

const button = 'p-1 hover:bg-cad-surfaceHover rounded text-cad-text transition-colors';
const unitButton = (active: boolean) =>
  `px-2 py-0.5 rounded text-[10px] font-mono font-semibold transition-colors whitespace-nowrap ${active ? 'bg-blue-600 text-white shadow-sm' : 'bg-cad-subpanel text-cad-text hover:bg-cad-surfaceHover'}`;

export const ComponentPreviewCanvas: React.FC<Props> = ({ symbol, footprint, activeUnitIndex, onSelectUnitIndex, theme, className = '' }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<{ x: number; y: number } | null>(null);
  const [showGrid, setShowGrid] = useState(true);
  const [ownUnit, setOwnUnit] = useState<number | 'all'>(0);
  const activeUnit = activeUnitIndex ?? ownUnit;
  const units = symbol?.units && symbol.units.length > 1 ? symbol.units : null;

  const symbolScene = useMemo(() => (symbol ? layOutUnits(symbol, activeUnit) : null), [symbol, activeUnit]);
  const board = useMemo(() => (footprint && !symbol ? boardWith(footprint) : null), [footprint, symbol]);
  const bounds = useMemo<BoundingBox2D>(
    () => symbolScene?.bounds ?? (board ? footprintWorldBounds(board.footprints[0]) : { minX: -5, minY: -5, maxX: 5, maxY: 5 }),
    [symbolScene, board]
  );
  const { containerRef, view, size, setView, zoomBy, fit } = useCanvasView(LIMITS, () => bounds, LARGEST_FIT);

  useEffect(() => setOwnUnit(0), [symbol?.id]);
  useEffect(() => fit(bounds, LARGEST_FIT), [bounds, fit]);

  useEffect(() => {
    if (!canvasRef.current || size.width === 0) return;
    const ctx = prepareCanvas(canvasRef.current, size.width, size.height);
    if (!ctx) return;
    const colors = getCanvasColors(theme);
    ctx.fillStyle = colors.canvasBg;
    ctx.fillRect(0, 0, size.width, size.height);
    if (showGrid) drawGrid(ctx, view, size.width, size.height, GRID_MM, colors.gridColor);
    if (board) {
      drawBoard(ctx, {
        pcb: board,
        selection: [],
        colors,
        view,
        size,
        activeLayer: 'F.Cu',
        dimInactive: false,
        layerVisible: (layer) => FOOTPRINT_LAYERS.includes(layer),
        objects: {},
        highlightedNet: null,
        ratsnest: [],
      });
    }
    if (symbolScene) {
      ctx.save();
      ctx.translate(view.panX, view.panY);
      ctx.scale(view.zoom, view.zoom);
      symbolScene.units.forEach(({ instance, shapes }) => drawSymbol(ctx, instance, colors, view.zoom, { shapes }));
      ctx.restore();
    }
  }, [board, symbolScene, view, size, showGrid, theme]);

  const chooseUnit = (unit: number | 'all') => {
    setOwnUnit(unit);
    onSelectUnitIndex?.(unit);
  };

  return (
    <div className={`relative w-full bg-cad-bg rounded-lg overflow-hidden border border-cad-border ${className || 'h-full'}`}>
      {units && (
        <div className="absolute top-2 left-2 flex items-center space-x-1 bg-cad-panel p-1 rounded-md border border-cad-border z-10 max-w-[calc(100%-140px)] overflow-x-auto shadow-sm">
          <span className="text-[10px] font-mono text-cad-textMuted px-1.5 flex items-center gap-1">
            <Layers size={11} className="text-blue-600 dark:text-blue-400" />
            Unit:
          </span>
          {units.map((u, i) => (
            <button key={u.unit} onClick={() => chooseUnit(i)} className={unitButton(activeUnit === i)}>
              {u.name || u.unit}
            </button>
          ))}
          <button onClick={() => chooseUnit('all')} className={unitButton(activeUnit === 'all')}>
            All
          </button>
        </div>
      )}

      <div className="absolute top-2 right-2 flex items-center space-x-1 bg-cad-panel p-1 rounded-md border border-cad-border z-10 shadow-sm">
        <button onClick={() => setShowGrid(!showGrid)} title="Grid" aria-label="Grid" aria-pressed={showGrid} className={showGrid ? 'p-1 rounded text-blue-600 dark:text-blue-400 bg-cad-subpanel' : button}>
          <Grid size={13} />
        </button>
        <button onClick={() => zoomBy(1.25)} title="Zoom in" aria-label="Zoom in" className={button}>
          <ZoomIn size={13} />
        </button>
        <button onClick={() => zoomBy(0.8)} title="Zoom out" aria-label="Zoom out" className={button}>
          <ZoomOut size={13} />
        </button>
        <button onClick={() => fit(bounds, LARGEST_FIT)} title="Fit" aria-label="Fit" className={button}>
          <Maximize2 size={13} />
        </button>
      </div>

      <div ref={containerRef} className="absolute inset-0">
        <canvas
          ref={canvasRef}
          style={{ width: size.width, height: size.height }}
          className="block cursor-grab active:cursor-grabbing"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            dragRef.current = { x: e.clientX, y: e.clientY };
          }}
          onPointerMove={(e) => {
            const from = dragRef.current;
            if (!from) return;
            dragRef.current = { x: e.clientX, y: e.clientY };
            setView((v) => ({ ...v, panX: v.panX + e.clientX - from.x, panY: v.panY + e.clientY - from.y }));
          }}
          onPointerUp={() => (dragRef.current = null)}
          onPointerCancel={() => (dragRef.current = null)}
        />
      </div>
    </div>
  );
};
