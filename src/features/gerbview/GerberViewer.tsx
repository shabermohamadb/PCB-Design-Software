/**
 * FLOZ ECA - Gerber and drill viewer
 *
 * Shows the fabrication files of the project exactly as they will be exported, by generating and
 * reading them back. Files from elsewhere can be opened as well.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApexProject, PCBLayerId } from '@core/types';
import { GerberGenerator } from '@features/manufacturing/gerberGenerator';
import { ExcellonDrillGenerator } from '@features/manufacturing/excellonDrill';
import { GerberDrawPrimitive, GerberParser, ParsedGerberLayer } from './gerberParser';
import { Layers, Eye, EyeOff, ZoomIn, ZoomOut, Maximize2, FileCode, FolderOpen, RotateCcw, AlertTriangle } from 'lucide-react';

interface Props {
  project: ApexProject;
}

const COLORS: Record<string, string> = {
  'F.Cu': '#e05638', 'B.Cu': '#3b82f6', 'F.Silkscreen': '#f8fafc', 'B.Silkscreen': '#a5b4fc', 'F.Mask': '#a855f7', 'B.Mask': '#14b8a6',
  'F.Paste': '#94a3b8', 'B.Paste': '#64748b', 'Edge.Cuts': '#eab308',
};
const OTHER_COLORS = ['#22c55e', '#f97316', '#ec4899', '#06b6d4', '#84cc16', '#f43f5e'];
/** Layers that would hide the copper are off to begin with */
const HIDDEN: PCBLayerId[] = ['F.Mask', 'B.Mask', 'F.Paste', 'B.Paste'];
const NAMES: Record<string, string> = {
  'F.Cu': 'Top copper', 'B.Cu': 'Bottom copper', 'F.Silkscreen': 'Top silkscreen', 'B.Silkscreen': 'Bottom silkscreen', 'F.Mask': 'Top mask openings',
  'B.Mask': 'Bottom mask openings', 'F.Paste': 'Top paste', 'B.Paste': 'Bottom paste', 'Edge.Cuts': 'Board outline',
};

function projectLayers(project: ApexProject): ParsedGerberLayer[] {
  const layers = GerberGenerator.fabricationLayers(project).map(({ id }, i) => {
    const layer = GerberParser.parseGerber(GerberGenerator.generateLayer(project, id), `${id} (${NAMES[id] ?? 'Inner copper'})`, COLORS[id] ?? OTHER_COLORS[i % OTHER_COLORS.length]);
    return { ...layer, visible: !HIDDEN.includes(id) };
  });
  // Bottom layers first, so that the top side is drawn over them
  const order = [...layers].reverse();
  const drills = ExcellonDrillGenerator.generateFiles(project).map((f) =>
    GerberParser.parseExcellon(f.content, f.suffix === '-PTH.drl' ? 'Plated holes' : f.suffix === '-NPTH.drl' ? 'Unplated holes' : `Vias ${f.suffix.slice(1, -4)}`, f.suffix === '-NPTH.drl' ? '#fbbf24' : '#ffffff')
  );
  return [...order, ...drills];
}

function bounds(layers: ParsedGerberLayer[]): { minX: number; minY: number; maxX: number; maxY: number } | null {
  const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  const add = (x: number, y: number, r = 0) => {
    box.minX = Math.min(box.minX, x - r); box.maxX = Math.max(box.maxX, x + r);
    box.minY = Math.min(box.minY, y - r); box.maxY = Math.max(box.maxY, y + r);
  };
  layers.forEach((l) =>
    l.primitives.forEach((p) => {
      if (p.points) p.points.forEach((q) => add(q.x, q.y));
      else {
        add(p.x1, p.y1, p.radius ?? Math.max(p.width ?? 0, p.height ?? 0) / 2);
        if (p.x2 !== undefined && p.y2 !== undefined) add(p.x2, p.y2);
      }
    })
  );
  return Number.isFinite(box.minX) ? box : null;
}

export const GerberViewer: React.FC<Props> = ({ project }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  /** Screen position of the origin, in CSS pixels, and pixels per mm */
  const [view, setView] = useState({ x: 0, y: 0, zoom: 6 });
  const [hover, setHover] = useState({ x: 0, y: 0 });
  const [opened, setOpened] = useState<ParsedGerberLayer[] | null>(null);
  const [hidden, setHidden] = useState<Record<string, boolean>>({});

  const generated = useMemo(() => projectLayers(project), [project]);
  const layers = opened ?? generated;
  const isVisible = (l: ParsedGerberLayer) => (hidden[l.layerName] === undefined ? l.visible : !hidden[l.layerName]);
  const warnings = layers.flatMap((l) => l.warnings.map((w) => `${l.layerName}: ${w}`));

  useEffect(() => {
    const parent = canvasRef.current?.parentElement;
    if (!parent) return;
    const observer = new ResizeObserver(() => {
      const canvas = canvasRef.current;
      if (canvas) setSize({ width: canvas.clientWidth, height: canvas.clientHeight });
    });
    observer.observe(parent);
    return () => observer.disconnect();
  }, []);

  const fit = useCallback(() => {
    const box = bounds(layers);
    if (!box || size.width === 0 || size.height === 0) return;
    const zoom = Math.min(size.width / Math.max(box.maxX - box.minX, 1), size.height / Math.max(box.maxY - box.minY, 1)) * 0.9;
    setView({ zoom, x: size.width / 2 - ((box.minX + box.maxX) / 2) * zoom, y: size.height / 2 + ((box.minY + box.maxY) / 2) * zoom });
  }, [layers, size]);

  // Fit when the set of files or the window changes, but not on each edit of the project
  const fitted = useRef('');
  useEffect(() => {
    const key = `${opened ? opened.map((l) => l.layerName).join() : project.metadata.id}/${size.width}x${size.height}`;
    if (size.width === 0 || fitted.current === key) return;
    fitted.current = key;
    fit();
  }, [fit, opened, project.metadata.id, size]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || size.width === 0) return;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(size.width * ratio);
    canvas.height = Math.round(size.height * ratio);
    ctx.fillStyle = '#0f141c';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Each layer is drawn by itself, so that overlapping shapes do not add up and clear shapes cut only their own layer
    const buffer = document.createElement('canvas');
    buffer.width = canvas.width;
    buffer.height = canvas.height;
    const pen = buffer.getContext('2d');
    if (!pen) return;
    const draw = (p: GerberDrawPrimitive) => {
      pen.globalCompositeOperation = p.clear ? 'destination-out' : 'source-over';
      pen.beginPath();
      if (p.type === 'line') {
        pen.lineWidth = Math.max(p.strokeWidth ?? 0, 0.7 / view.zoom);
        pen.moveTo(p.x1, p.y1);
        pen.lineTo(p.x2!, p.y2!);
        pen.stroke();
        if (p.x1 === p.x2 && p.y1 === p.y2) {
          pen.beginPath();
          pen.arc(p.x1, p.y1, pen.lineWidth / 2, 0, Math.PI * 2);
          pen.fill();
        }
        return;
      }
      if (p.type === 'circle') pen.arc(p.x1, p.y1, p.radius ?? 0, 0, Math.PI * 2);
      else if (p.type === 'rect') pen.rect(p.x1 - p.width! / 2, p.y1 - p.height! / 2, p.width!, p.height!);
      else p.points?.forEach((q, i) => (i === 0 ? pen.moveTo(q.x, q.y) : pen.lineTo(q.x, q.y)));
      pen.fill();
    };
    layers.forEach((layer) => {
      if (!isVisible(layer)) return;
      pen.setTransform(1, 0, 0, 1, 0, 0);
      pen.globalCompositeOperation = 'source-over';
      pen.clearRect(0, 0, buffer.width, buffer.height);
      // Y points up in the files
      pen.setTransform(view.zoom * ratio, 0, 0, -view.zoom * ratio, view.x * ratio, view.y * ratio);
      pen.fillStyle = layer.color;
      pen.strokeStyle = layer.color;
      pen.lineCap = 'round';
      layer.primitives.forEach(draw);
      ctx.globalAlpha = layer.opacity;
      ctx.drawImage(buffer, 0, 0);
    });
    ctx.globalAlpha = 1;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- follows only these values on purpose
  }, [layers, hidden, view, size]);

  const zoomAt = useCallback((x: number, y: number, factor: number) => {
    setView((v) => {
      const zoom = Math.max(0.5, Math.min(400, v.zoom * factor));
      const k = zoom / v.zoom;
      return { zoom, x: x - (x - v.x) * k, y: y - (y - v.y) * k };
    });
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      zoomAt(e.clientX - rect.left, e.clientY - rect.top, e.deltaY < 0 ? 1.15 : 1 / 1.15);
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, [zoomAt]);

  const openFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const parsed = await Promise.all(
      [...files].map(async (file, i) => {
        const text = await file.text();
        const color = OTHER_COLORS[i % OTHER_COLORS.length];
        return /^\s*(;.*\s+)*M48/.test(text) ? GerberParser.parseExcellon(text, file.name, '#ffffff') : GerberParser.parseGerber(text, file.name, color);
      })
    );
    setHidden({});
    setOpened(parsed.map((l) => (l.primitives.length === 0 ? { ...l, warnings: [...l.warnings, 'Nothing to draw. Is this a Gerber or drill file?'] } : l)));
  };

  const button = 'p-1 hover:bg-cad-surfaceHover rounded-xs text-cad-text hover:text-cad-textHeading transition-colors duration-fast';

  return (
    <div className="relative w-full h-full flex flex-row bg-cad-bg select-none overflow-hidden font-sans min-w-0 min-h-0">
      <div className="flex-1 flex flex-col min-w-0 min-h-0 relative overflow-hidden">
        <div className="h-8 bg-cad-panel border-b border-cad-border px-2.5 flex items-center justify-between z-10 text-xs shrink-0 min-w-0 overflow-x-auto no-scrollbar">
          <div className="flex items-center space-x-2 shrink-0">
            <FileCode size={14} className="text-amber-500 dark:text-amber-400" />
            <span className="text-xs font-semibold text-cad-textHeading">Gerber &amp; Drill Viewer</span>
            <span className="text-cad-textMuted">{opened ? 'Opened files' : 'Files of this project'}</span>
          </div>

          <div className="flex items-center space-x-2 text-xs text-cad-text font-mono shrink-0 ml-2">
            <span>X: {hover.x.toFixed(2)} mm</span>
            <span>Y: {hover.y.toFixed(2)} mm</span>
            <div className="h-3.5 w-px bg-cad-border" />
            <input ref={fileRef} type="file" multiple className="hidden" onChange={(e) => { void openFiles(e.target.files); e.target.value = ''; }} />
            <button onClick={() => fileRef.current?.click()} title="Open Gerber or drill files" aria-label="Open Gerber or drill files" className={button}>
              <FolderOpen size={13} />
            </button>
            {opened && (
              <button onClick={() => { setOpened(null); setHidden({}); }} title="Back to the files of this project" aria-label="Back to the files of this project" className={button}>
                <RotateCcw size={13} />
              </button>
            )}
            <button onClick={() => zoomAt(size.width / 2, size.height / 2, 1.2)} title="Zoom in" aria-label="Zoom in" className={button}>
              <ZoomIn size={13} />
            </button>
            <button onClick={() => zoomAt(size.width / 2, size.height / 2, 1 / 1.2)} title="Zoom out" aria-label="Zoom out" className={button}>
              <ZoomOut size={13} />
            </button>
            <button onClick={fit} title="Zoom to fit" aria-label="Zoom to fit" className={button}>
              <Maximize2 size={13} />
            </button>
          </div>
        </div>

        <canvas
          ref={canvasRef}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = { x: e.clientX, y: e.clientY };
          }}
          onPointerMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            setHover({ x: (e.clientX - rect.left - view.x) / view.zoom, y: (view.y - (e.clientY - rect.top)) / view.zoom });
            const from = drag.current;
            if (!from) return;
            const [dx, dy] = [e.clientX - from.x, e.clientY - from.y];
            drag.current = { x: e.clientX, y: e.clientY };
            setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
          }}
          onPointerUp={() => (drag.current = null)}
          onPointerCancel={() => (drag.current = null)}
          className="flex-1 w-full cursor-grab active:cursor-grabbing min-w-0 min-h-0 block"
        />
      </div>

      <aside className="w-64 bg-cad-panel border-l border-cad-border flex flex-col shrink-0 min-w-0 overflow-hidden">
        <div className="h-8 px-2.5 bg-cad-header border-b border-cad-border flex items-center justify-between">
          <span className="text-[11px] font-semibold text-cad-textHeading uppercase tracking-wider font-mono flex items-center gap-1.5">
            <Layers size={13} className="text-blue-600 dark:text-blue-400" />
            Fabrication Layers
          </span>
        </div>

        <div className="flex-1 overflow-y-auto p-1.5 space-y-1">
          {[...layers].reverse().map((layer) => {
            const shown = isVisible(layer);
            return (
              <div key={layer.layerName} className={`p-1.5 bg-cad-subpanel border border-cad-border rounded-xs flex items-center justify-between transition-colors duration-fast ${shown ? '' : 'opacity-60'}`}>
                <div className="flex items-center space-x-2 min-w-0">
                  <div className="w-3 h-3 rounded-xs border border-cad-border shrink-0 shadow-xs" style={{ backgroundColor: layer.color }} />
                  <span className="text-xs font-medium text-cad-textHeading truncate" title={layer.layerName}>{layer.layerName}</span>
                </div>
                <button
                  onClick={() => setHidden((prev) => ({ ...prev, [layer.layerName]: shown }))}
                  title={shown ? 'Hide layer' : 'Show layer'}
                  aria-label={`${shown ? 'Hide' : 'Show'} ${layer.layerName}`}
                  className="p-0.5 hover:bg-cad-surfaceHover rounded-xs text-cad-text hover:text-cad-textHeading transition-colors duration-fast"
                >
                  {shown ? <Eye size={13} className="text-blue-600 dark:text-blue-400" /> : <EyeOff size={13} className="text-cad-textMuted" />}
                </button>
              </div>
            );
          })}
          {warnings.length > 0 && (
            <div className="p-1.5 border border-amber-500/40 bg-amber-500/10 rounded-xs text-[11px] text-amber-700 dark:text-amber-300 space-y-1">
              <div className="flex items-center gap-1 font-semibold"><AlertTriangle size={12} /> Not everything could be read</div>
              {warnings.slice(0, 8).map((w) => <div key={w} className="break-words">{w}</div>)}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
};
