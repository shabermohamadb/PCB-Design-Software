/**
 * FLOZ ECA - Schematic editor
 * Tools, keyboard and pointer handling. The changes themselves are in core/schematic/sheetEdit and
 * the drawing is in drawSheet.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Binary,
  Cable,
  CheckCircle2,
  Cpu,
  FileSpreadsheet,
  FlipHorizontal,
  GitCommit,
  Grid,
  Hand,
  LucideIcon,
  Maximize2,
  Move,
  Plus,
  Plug,
  RotateCw,
  SlidersHorizontal,
  Spline,
  Tag,
  Trash2,
  Type,
  X,
  Zap,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { ApexProject, DiagnosticViolation, Point2D, SchematicNetLabel, SchematicSheet, SymbolDefinition } from '@core/types';
import { FocusRequest, isBoardItem, sameItem, SchematicItemKind, SelectedItem } from '@core/selection';
import { eventBus } from '@core/models/eventBus';
import { SchematicAnnotator } from '@core/schematic/annotator';
import { NetConnectivitySolver } from '@core/schematic/connectivity';
import { emptySheet } from '@core/models/projectDefaults';
import { newId } from '@core/util/uuid';
import {
  addJunction,
  addWirePath,
  allItems,
  copyItems,
  createLabel,
  createSymbol,
  deleteItems,
  elbowPath,
  flipItems,
  hitTest,
  itemsInBox,
  mirrorItems,
  moveItems,
  moveWireEnd,
  nearestCrossing,
  pasteItems,
  pasteTouches,
  rotateItems,
  SelectionFilter,
  SheetClip,
  sheetBounds,
  snapToConnection,
  tidyWires,
} from '@core/schematic/sheetEdit';
import { libraryRegistry } from '@services/libraries/libraryRegistry';
import { platform } from '../../platform';
import { AppThemeId, getCanvasColors } from '../../theme/themeManager';
import { drawGrid, prepareCanvas, useCanvasView } from '../../ui/canvas/useCanvasView';
import { isDialogOpen, isTyping } from '../../ui/keyboard';
import { ERCEngine } from '../erc/ercEngine';
import { BOMGenerator } from '../manufacturing/bomGenerator';
import { drawSheet, drawSymbol, FRAME } from './drawSheet';
import { SymbolLibrarySidebar } from './SymbolLibrarySidebar';

export type EditorTool = 'select' | 'pan' | 'wire' | 'bus' | 'bus_entry' | 'no_connect' | 'junction' | 'label' | 'power' | 'text' | 'place_symbol';

export interface PlacingSymbol {
  symbol: SymbolDefinition;
  unit?: number;
  /** Go on until every unit of the part is placed */
  allUnits?: boolean;
}

interface Props {
  project: ApexProject;
  onUpdateProject: (updater: (prev: ApexProject) => ApexProject, actionName?: string) => void;
  onCancelUpdate: () => void;
  onShowSheet: (id: string) => void;
  selection: SelectedItem[];
  onSelect: (items: SelectedItem[]) => void;
  focus: FocusRequest | null;
  /** Symbol that follows the cursor until it is placed */
  placing: PlacingSymbol | null;
  onPlaceSymbol: (placing: PlacingSymbol | null) => void;
  onOpenSymbolChooser: () => void;
  notify: (text: string, kind?: 'info' | 'error') => void;
  theme: AppThemeId;
}

/** What the pointer is doing between press and release */
type Gesture =
  | { kind: 'pan'; clientX: number; clientY: number; panX: number; panY: number; button: number }
  | { kind: 'box'; from: Point2D; add: boolean }
  /** Pressed on a pin: a click goes on drawing, a drag draws until the button is released */
  | { kind: 'wire'; clientX: number; clientY: number }
  | { kind: 'end'; wire: string; which: 'start' | 'end'; sheet: SchematicSheet; to: Point2D | null }
  | { kind: 'move'; from: Point2D; sheet: SchematicSheet; items: SelectedItem[]; moved: boolean; turned?: boolean; dx: number; dy: number };

interface TextEntry {
  tool: 'label' | 'power' | 'text';
  at: Point2D;
  text: string;
  labelType: SchematicNetLabel['type'];
  /** Set when an existing item is being changed */
  item?: SelectedItem;
}

const LIMITS = { minZoom: 0.4, maxZoom: 40 };
const COMMON_SUPPLIES = ['GND', '+3.3V', '+5V', '+12V', 'VCC', 'VBUS', 'VBAT', 'AGND'];
const FILTERS: Array<{ label: string; kinds: SchematicItemKind[] }> = [
  { label: 'Symbols', kinds: ['symbol', 'sheet'] },
  { label: 'Wires', kinds: ['wire', 'junction'] },
  { label: 'Buses', kinds: ['bus', 'busEntry'] },
  { label: 'Labels', kinds: ['label', 'text'] },
  { label: 'Power', kinds: ['power'] },
  { label: 'No-Connects', kinds: ['noConnect'] },
];

/** Kept outside the component so that parts can be copied from one sheet or project to another */
let clipboard: { clip: SheetClip; origin: Point2D } | null = null;

export const SchematicEditor: React.FC<Props> = ({
  project,
  onUpdateProject,
  onCancelUpdate,
  onShowSheet,
  selection: sharedSelection,
  onSelect,
  focus,
  placing,
  onPlaceSymbol,
  onOpenSymbolChooser,
  notify,
  theme,
}) => {
  const { sheets, activeSheetId } = project.schematic;
  const sheet = sheets.find((s) => s.id === activeSheetId) ?? sheets[0];
  const selection = useMemo(() => sharedSelection.filter((i) => !isBoardItem(i)), [sharedSelection]);
  const colors = useMemo(() => getCanvasColors(theme), [theme]);

  const canvas = useCanvasView(LIMITS, () => sheetBounds(sheet) ?? FRAME, 6);
  const { view, size, zoomBy, toWorld } = canvas;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayRef = useRef<HTMLCanvasElement | null>(null);

  const [tool, setToolState] = useState<EditorTool>('select');
  const activeTool: EditorTool = placing ? 'place_symbol' : tool;
  const grid = project.settings.gridSpacingSchematic || 1.27;
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    const wanted = new URLSearchParams(window.location.search).get('sidebar');
    return wanted ? wanted === 'collapsed' : window.innerWidth < 1000;
  });
  const [showFilterBar, setShowFilterBar] = useState(false);
  const [filter, setFilter] = useState<SelectionFilter>({});
  const [highlightedNet, setHighlightedNet] = useState<string | null>(null);
  const [gesture, setGesture] = useState<Gesture | null>(null);
  const [cursor, setCursor] = useState<Point2D>({ x: 0, y: 0 });
  const [path, setPath] = useState<Point2D[]>([]);
  /** The wire was started from a pin with the select tool, which comes back when it is finished */
  const [quickWire, setQuickWire] = useState(false);
  const [elbow, setElbow] = useState<'auto' | 'flipped'>('auto');
  const [turn, setTurn] = useState<{ rotation: 0 | 90 | 180 | 270; mirrorX: boolean }>({ rotation: 0, mirrorX: false });
  const [entry, setEntry] = useState<TextEntry | null>(null);
  const [violations, setViolations] = useState<DiagnosticViolation[]>([]);
  const [openViolation, setOpenViolation] = useState<DiagnosticViolation | null>(null);

  const snap = useCallback((p: Point2D): Point2D => {
    if (!project.settings.snapToGrid) return { x: Math.round(p.x * 1000) / 1000, y: Math.round(p.y * 1000) / 1000 };
    return { x: Math.round((Math.round(p.x / grid) * grid) * 1000) / 1000, y: Math.round((Math.round(p.y / grid) * grid) * 1000) / 1000 };
  }, [grid, project.settings.snapToGrid]);

  /** Changes the active sheet */
  const edit = useCallback(
    (change: (s: SchematicSheet, p: ApexProject) => SchematicSheet, action?: string) =>
      onUpdateProject((prev) => {
        const current = prev.schematic.sheets.find((s) => s.id === sheet.id);
        const next = current && change(current, prev);
        if (!current || !next || next === current) return prev;
        return { ...prev, schematic: { ...prev.schematic, sheets: prev.schematic.sheets.map((s) => (s === current ? next : s)) } };
      }, action),
    [onUpdateProject, sheet.id]
  );
  const allSymbols = (p: ApexProject) => p.schematic.sheets.flatMap((s) => s.symbols);

  const setTool = useCallback(
    (next: EditorTool) => {
      setToolState(next);
      setPath([]);
      setQuickWire(false);
      setEntry(null);
      setOpenViolation(null);
      onPlaceSymbol(null);
    },
    [onPlaceSymbol]
  );

  // Loose pins and wire ends, taken from the same rules as the netlist
  const analysis = useMemo(() => NetConnectivitySolver.solveSheet(sheet), [sheet]);

  // ----- Net highlighting -----
  const connectivity = useMemo(
    () => (highlightedNet === null ? null : NetConnectivitySolver.solveProject(project.schematic)),
    [highlightedNet, project.schematic]
  );
  const highlight = useMemo(
    () => (highlightedNet !== null && connectivity ? { net: highlightedNet, wireNets: connectivity.sheets.get(sheet.id)?.wireNets ?? {} } : null),
    [highlightedNet, connectivity, sheet.id]
  );

  // ----- Rule check while drawing -----
  useEffect(() => {
    if (gesture) return;
    const timer = setTimeout(() => {
      const found = ERCEngine.run(project).filter((v) => !v.ignored);
      setViolations(found);
      setOpenViolation((open) => (open && found.some((v) => v.id === open.id) ? open : null));
    }, 400);
    return () => clearTimeout(timer);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- follows only these values on purpose
  }, [project.schematic, project.ercConfig, gesture]);
  const here = useMemo(() => violations.filter((v) => !v.sheetId || v.sheetId === sheet.id), [violations, sheet.id]);

  // ----- View -----
  // eslint-disable-next-line react-hooks/exhaustive-deps -- follows only these values on purpose
  const fitAll = useCallback(() => canvas.fit(sheetBounds(sheet) ?? FRAME, 6), [canvas.fit, sheet]);
  const fitRef = useRef(fitAll);
  fitRef.current = fitAll;
  const shown = useRef({ project: project.metadata.id, sheet: sheet.id, count: sheet.symbols.length });
  useEffect(() => {
    const before = shown.current;
    shown.current = { project: project.metadata.id, sheet: sheet.id, count: sheet.symbols.length };
    const other = before.project !== project.metadata.id || before.sheet !== sheet.id;
    if (other) {
      setPath([]);
      setEntry(null);
      setHighlightedNet(null);
    }
    // A generated circuit arrives as a whole
    if (other || (before.count === 0 && sheet.symbols.length > 1)) fitRef.current();
  }, [project.metadata.id, sheet.id, sheet.symbols.length]);
  useEffect(() => eventBus.on('FIT_SCHEMATIC', () => fitRef.current()), []);
  useEffect(() => {
    if (!focus || size.width === 0) return;
    canvas.show(focus, 6);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- follows only these values on purpose
  }, [focus?.serial, size.width === 0]);

  // ----- Drawing -----
  useEffect(() => {
    const element = canvasRef.current;
    if (!element || size.width === 0) return;
    const frame = requestAnimationFrame(() => {
      const ctx = prepareCanvas(element, size.width, size.height);
      if (!ctx) return;
      ctx.fillStyle = colors.canvasBg;
      ctx.fillRect(0, 0, size.width, size.height);
      drawGrid(ctx, view, size.width, size.height, grid, colors.gridColor);
      drawSheet(ctx, { project, sheet, selection, colors, view, size, highlight, openPins: analysis.openPins, looseEnds: analysis.danglingWires.map((d) => d.point) });
      here.forEach((v) => {
        const x = v.x * view.zoom + view.panX;
        const y = v.y * view.zoom + view.panY;
        const r = Math.min(6, Math.max(3.5, 0.6 * view.zoom));
        ctx.fillStyle = v.severity === 'error' ? colors.drcColor : colors.ercColor;
        ctx.strokeStyle = v.severity === 'error' ? '#991b1b' : '#92400e';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x, y - r);
        ctx.lineTo(x + r, y);
        ctx.lineTo(x, y + r);
        ctx.lineTo(x - r, y);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [project, sheet, selection, colors, view, size, highlight, here, grid, analysis]);

  const drawing = activeTool === 'wire' || activeTool === 'bus';
  const connecting = activeTool === 'wire' || activeTool === 'no_connect' || activeTool === 'label' || activeTool === 'power' || activeTool === 'junction';
  /** Where a tool that makes connections acts for a cursor position */
  const aim = (world: Point2D): { point: Point2D; connected: boolean } => {
    const point = snap(world);
    if (!connecting && gesture?.kind !== 'end') return { point, connected: false };
    const reach = project.settings.snapToObjects ? Math.min(2, 14 / view.zoom) : 0;
    const crossing = activeTool === 'junction' ? nearestCrossing(sheet, world, Math.max(reach, grid / 2)) : null;
    if (crossing) return { point: crossing, connected: true };
    // The wire in hand must not attract its own end
    const others = gesture?.kind === 'end' ? { ...gesture.sheet, wires: gesture.sheet.wires.filter((w) => w.id !== gesture.wire) } : sheet;
    return snapToConnection(others, world, point, grid, reach);
  };
  const { point: target, connected: pull } = aim(cursor);

  // A click on a loose pin or wire end starts a wire, also with the select tool
  const looseEndAt = (world: Point2D): Point2D | null => {
    if (activeTool !== 'select' || filter.wire === false) return null;
    const close = (p: Point2D) => Math.hypot(p.x - world.x, p.y - world.y) * view.zoom < 6;
    return analysis.openPins.find(close) ?? analysis.danglingWires.find((d) => close(d.point))?.point ?? null;
  };
  /** The end of the one selected wire under the cursor, which can be taken elsewhere */
  const wireEndAt = (world: Point2D): { wire: string; which: 'start' | 'end' } | null => {
    if (activeTool !== 'select' || selection.length !== 1 || selection[0].kind !== 'wire') return null;
    const w = sheet.wires.find((x) => x.id === selection[0].id);
    if (!w) return null;
    const close = (x: number, y: number) => Math.hypot(x - world.x, y - world.y) * view.zoom < 6;
    return close(w.x1, w.y1) ? { wire: w.id, which: 'start' } : close(w.x2, w.y2) ? { wire: w.id, which: 'end' } : null;
  };

  /** The path drawn so far, continued to the cursor */
  const nextPath = (to: Point2D): Point2D[] => {
    const from = path[path.length - 1];
    if (!from) return [to];
    const before = path[path.length - 2];
    // Continue at a right angle to the last piece
    const horizontal = before ? Math.abs(before.x - from.x) < 1e-6 : Math.abs(to.x - from.x) >= Math.abs(to.y - from.y);
    return [...path, ...elbowPath(from, to, horizontal !== (elbow === 'flipped')).slice(1)];
  };

  useEffect(() => {
    const element = overlayRef.current;
    if (!element || size.width === 0) return;
    const ctx = prepareCanvas(element, size.width, size.height);
    if (!ctx) return;
    ctx.save();
    ctx.translate(view.panX, view.panY);
    ctx.scale(view.zoom, view.zoom);
    if (activeTool === 'place_symbol' && placing) {
      drawSymbol(ctx, createSymbol(placing.symbol, snap(cursor), allSymbols(project), { ...turn, unit: placing.unit }), colors, view.zoom, { ghost: true });
    }
    if (drawing && path.length > 0) {
      ctx.strokeStyle = activeTool === 'wire' ? colors.wireHighlightColor : colors.busColor;
      ctx.lineWidth = activeTool === 'wire' ? Math.max(1.6 / view.zoom, 0.35) : Math.max(3 / view.zoom, 0.9);
      ctx.beginPath();
      const points = nextPath(target);
      points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.stroke();
      if (activeTool === 'wire') {
        // The dots this wire would make show what it is going to be connected to
        const present = new Set(sheet.junctions.map((j) => j.id));
        ctx.fillStyle = colors.wireHighlightColor;
        addWirePath(sheet, points).junctions.filter((j) => !present.has(j.id)).forEach((j) => {
          ctx.beginPath();
          ctx.arc(j.x, j.y, Math.max(2.2 / view.zoom, 0.6), 0, Math.PI * 2);
          ctx.fill();
        });
      }
    }
    const hover = gesture ? null : looseEndAt(cursor) ?? (wireEndAt(cursor) && cursor);
    if (hover) {
      ctx.strokeStyle = '#22c55e';
      ctx.lineWidth = 2 / view.zoom;
      ctx.beginPath();
      ctx.arc(hover.x, hover.y, 6 / view.zoom, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (connecting || gesture?.kind === 'end') {
      ctx.strokeStyle = pull ? '#22c55e' : colors.textMutedColor;
      ctx.lineWidth = (pull ? 2 : 1) / view.zoom;
      ctx.beginPath();
      ctx.arc(target.x, target.y, (pull ? 6 : 3) / view.zoom, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (gesture?.kind === 'box') {
      const crossing = cursor.x < gesture.from.x;
      ctx.fillStyle = colors.selectionBg;
      ctx.strokeStyle = colors.selectionBorder;
      ctx.lineWidth = 1 / view.zoom;
      if (crossing) ctx.setLineDash([4 / view.zoom, 4 / view.zoom]);
      ctx.fillRect(gesture.from.x, gesture.from.y, cursor.x - gesture.from.x, cursor.y - gesture.from.y);
      ctx.strokeRect(gesture.from.x, gesture.from.y, cursor.x - gesture.from.x, cursor.y - gesture.from.y);
      ctx.setLineDash([]);
    }
    if (focus) {
      ctx.strokeStyle = focus.severity === 'error' ? colors.drcColor : colors.ercColor;
      ctx.lineWidth = 2 / view.zoom;
      ctx.beginPath();
      ctx.arc(focus.x, focus.y, 14 / view.zoom, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  });

  // ----- Commands on the selection -----
  const has = selection.length > 0;
  const remove = () => {
    if (!has) return;
    edit((s) => deleteItems(s, selection), selection.length === 1 ? 'Delete item' : `Delete ${selection.length} items`);
    onSelect([]);
    setHighlightedNet(null);
  };
  /** Turns what is selected. While it is being moved, the turn becomes part of the move. */
  const turnSelection = (change: typeof rotateItems, name: string) => {
    if (gesture?.kind === 'move') {
      const turned = change(gesture.sheet, gesture.items, grid);
      setGesture({ ...gesture, sheet: turned, moved: true, turned: true });
      edit(() => moveItems(turned, gesture.items, gesture.dx, gesture.dy, grid));
    } else if (has && !gesture) edit((s) => change(s, selection, grid), name);
  };
  const rotate = () => {
    if (placing) setTurn((t) => ({ ...t, rotation: ((t.rotation + 90) % 360) as typeof t.rotation }));
    else turnSelection(rotateItems, 'Rotate');
  };
  const mirror = () => {
    if (placing) setTurn((t) => ({ ...t, mirrorX: !t.mirrorX }));
    else turnSelection(mirrorItems, 'Mirror');
  };
  const flip = () => {
    if (placing) setTurn((t) => ({ rotation: ((540 - t.rotation) % 360) as typeof t.rotation, mirrorX: !t.mirrorX }));
    else turnSelection(flipItems, 'Mirror');
  };
  const copy = (): boolean => {
    const clip = copyItems(sheet, selection);
    const bounds = sheetBounds(sheet, selection);
    if (!clip || !bounds) return false;
    clipboard = { clip, origin: snap({ x: (bounds.minX + bounds.maxX) / 2, y: (bounds.minY + bounds.maxY) / 2 }) };
    return true;
  };
  const paste = (at: Point2D, action = 'Paste') => {
    if (!clipboard) return;
    const { clip, origin } = clipboard;
    const to = snap(at);
    const result = pasteItems(sheet, clip, { x: to.x - origin.x, y: to.y - origin.y }, allSymbols(project));
    edit(() => result.sheet, action);
    onSelect(result.items);
  };
  const nudge = (dx: number, dy: number) => has && edit((s) => moveItems(s, selection, dx * grid, dy * grid, grid), 'Move');

  const annotate = () => {
    const next = SchematicAnnotator.annotateProject(project.schematic);
    if (JSON.stringify(allSymbols({ ...project, schematic: next }).map((s) => s.reference)) === JSON.stringify(allSymbols(project).map((s) => s.reference))) {
      notify('Every part already has a unique reference');
      return;
    }
    onUpdateProject((prev) => ({ ...prev, schematic: SchematicAnnotator.annotateProject(prev.schematic) }), 'Annotate schematic');
  };
  const exportBom = () =>
    platform
      .exportFile(BOMGenerator.exportCSV(project), `${project.metadata.name || 'Project'}_BOM.csv`, [{ name: 'CSV table', extensions: ['csv'] }])
      .then((saved) => saved && notify('Exported the bill of materials'))
      .catch((err) => notify(`The bill of materials was not exported: ${err instanceof Error ? err.message : err}`, 'error'));

  const finishPath = (points: Point2D[]) => {
    if (points.length > 1) {
      if (activeTool === 'wire') edit((s) => addWirePath(s, points), 'Draw wire');
      else {
        const pieces = points.slice(1).map((p, i) => ({ id: newId('bus'), x1: points[i].x, y1: points[i].y, x2: p.x, y2: p.y }));
        edit((s) => ({ ...s, buses: [...(s.buses ?? []), ...pieces] }), 'Draw bus');
      }
    }
    setPath([]);
    setElbow('auto');
    if (quickWire) setTool('select');
  };

  const commitEntry = () => {
    if (!entry) return;
    const value = entry.text.trim();
    setEntry(null);
    if (!value) return;
    const { item, at } = entry;
    if (item) {
      edit((s) => {
        if (item.kind === 'label') return { ...s, labels: s.labels.map((l) => (l.id === item.id ? { ...l, text: value, type: entry.labelType } : l)) };
        if (item.kind === 'power') return { ...s, powerSymbols: s.powerSymbols.map((p) => (p.id === item.id ? { ...p, netName: value } : p)) };
        return { ...s, texts: s.texts.map((t) => (t.id === item.id ? { ...t, text: value } : t)) };
      }, 'Edit text');
      return;
    }
    if (entry.tool === 'label') edit((s) => ({ ...s, labels: [...s.labels, createLabel(value, at, entry.labelType)] }), `Place label ${value}`);
    else if (entry.tool === 'power') edit((s) => tidyWires({ ...s, powerSymbols: [...s.powerSymbols, { id: newId('pwr'), netName: value, x: at.x, y: at.y, orientation: 0 }] }), `Place ${value}`);
    else edit((s) => ({ ...s, texts: [...s.texts, { id: newId('txt'), text: value, x: at.x, y: at.y, fontSize: 2.5 }] }), 'Place text');
  };

  // ----- Pointer -----
  const place = (at: Point2D, symbol: SymbolDefinition, unit?: number, keep = false) => {
    const created = createSymbol(symbol, at, allSymbols(project), { ...turn, unit });
    edit((s) => tidyWires({ ...s, symbols: [...s.symbols, created] }), `Place ${created.reference}`);
    onSelect([{ kind: 'symbol', id: created.id }]);
    const placed = new Set([created, ...allSymbols(project)].filter((s) => s.reference === created.reference).map((s) => s.unit));
    const unitsLeft = placing?.allUnits && (symbol.units ?? []).some((u) => u.unit > 0 && !placed.has(u.unit));
    if (unitsLeft) return;
    if (!keep) onPlaceSymbol(null);
    else if (unit !== undefined) onPlaceSymbol({ symbol });
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (entry) {
      commitEntry();
      return;
    }
    const world = toWorld(e);
    setCursor(world);
    e.currentTarget.focus({ preventScroll: true });
    if (e.button === 1 || e.button === 2 || activeTool === 'pan') {
      e.currentTarget.setPointerCapture(e.pointerId);
      setGesture({ kind: 'pan', clientX: e.clientX, clientY: e.clientY, panX: view.panX, panY: view.panY, button: e.button });
      return;
    }
    if (e.button !== 0) return;
    const { point: at, connected } = aim(world);
    setOpenViolation(null);

    switch (activeTool) {
      case 'place_symbol':
        if (placing) place(at, placing.symbol, placing.unit, e.shiftKey);
        return;
      case 'wire':
      case 'bus': {
        if (path.length === 0) {
          setPath([at]);
          return;
        }
        const next = nextPath(at);
        // A wire ends where it meets something; elsewhere the click adds a corner
        if (activeTool === 'wire' && connected) finishPath(next);
        else setPath(next);
        setElbow('auto');
        return;
      }
      case 'bus_entry':
        edit((s) => ({ ...s, busEntries: [...(s.busEntries ?? []), { id: newId('be'), x: at.x, y: at.y, angle: 45 }] }), 'Place bus entry');
        return;
      case 'no_connect': {
        const existing = (sheet.noConnects ?? []).find((n) => Math.hypot(n.x - at.x, n.y - at.y) < 0.3);
        // A second click takes the flag away again
        if (existing) edit((s) => deleteItems(s, [{ kind: 'noConnect', id: existing.id }]), 'Remove no-connect');
        else edit((s) => ({ ...s, noConnects: [...(s.noConnects ?? []), { id: newId('nc'), x: at.x, y: at.y }] }), 'Place no-connect');
        return;
      }
      case 'junction':
        if (addJunction(sheet, at) !== sheet) edit((s) => addJunction(s, at), 'Place junction');
        else if (!sheet.junctions.some((j) => Math.hypot(j.x - at.x, j.y - at.y) < 0.3)) notify('A junction joins wires that cross. No wires cross here.');
        return;
      case 'label':
      case 'power':
      case 'text':
        e.preventDefault();
        setEntry({ tool: activeTool, at, text: activeTool === 'power' ? 'GND' : '', labelType: 'local' });
        return;
      default:
        break;
    }

    const modifier = e.shiftKey || e.ctrlKey || e.metaKey;
    const wireEnd = modifier ? null : wireEndAt(world);
    if (wireEnd) {
      e.currentTarget.setPointerCapture(e.pointerId);
      setGesture({ kind: 'end', ...wireEnd, sheet, to: null });
      return;
    }
    const loose = modifier ? null : looseEndAt(world);
    if (loose) {
      e.currentTarget.setPointerCapture(e.pointerId);
      setTool('wire');
      setQuickWire(true);
      setPath([loose]);
      onSelect([]);
      setGesture({ kind: 'wire', clientX: e.clientX, clientY: e.clientY });
      return;
    }

    // Select and move
    const marker = here.find((v) => Math.hypot(v.x - world.x, v.y - world.y) * view.zoom < 7);
    const hit = hitTest(sheet, world, 5 / view.zoom, filter);
    if (marker) setOpenViolation(marker);
    e.currentTarget.setPointerCapture(e.pointerId);
    if (!hit) {
      if (marker) return;
      setGesture({ kind: 'box', from: world, add: e.shiftKey });
      if (!e.shiftKey) onSelect([]);
      setHighlightedNet(null);
      return;
    }
    const already = selection.some((i) => sameItem(i, hit));
    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      onSelect(already ? selection.filter((i) => !sameItem(i, hit)) : [...selection, hit]);
      return;
    }
    const items = already ? selection : [hit];
    if (!already) onSelect(items);
    setGesture({ kind: 'move', from: world, sheet, items, moved: false, dx: 0, dy: 0 });
    // Show the net of a wire, label or pin
    const solved = NetConnectivitySolver.solveProject(project.schematic);
    const pin = solved.pins.find((p) => p.sheetId === sheet.id && Math.hypot(p.point.x - world.x, p.point.y - world.y) * view.zoom < 7);
    const named = hit.kind === 'label' ? sheet.labels.find((l) => l.id === hit.id)?.text : hit.kind === 'power' ? sheet.powerSymbols.find((p) => p.id === hit.id)?.netName : undefined;
    setHighlightedNet(hit.kind === 'wire' ? solved.sheets.get(sheet.id)?.wireNets[hit.id] ?? null : pin?.netName ?? named ?? null);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const world = toWorld(e);
    setCursor(world);
    if (gesture?.kind === 'pan') {
      canvas.setView((v) => ({ ...v, panX: gesture.panX + e.clientX - gesture.clientX, panY: gesture.panY + e.clientY - gesture.clientY }));
    } else if (gesture?.kind === 'move') {
      const step = project.settings.snapToGrid ? grid : 0.01;
      const dx = Math.round((world.x - gesture.from.x) / step) * step;
      const dy = Math.round((world.y - gesture.from.y) / step) * step;
      if (dx === gesture.dx && dy === gesture.dy) return;
      // Always from the sheet as it was, so nothing adds up along the way
      edit(() => moveItems(gesture.sheet, gesture.items, dx, dy, grid));
      setGesture({ ...gesture, dx, dy, moved: true });
    } else if (gesture?.kind === 'end') {
      const to = aim(world).point;
      if (gesture.to && gesture.to.x === to.x && gesture.to.y === to.y) return;
      edit(() => moveWireEnd(gesture.sheet, gesture.wire, gesture.which, to));
      setGesture({ ...gesture, to });
    }
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!gesture) return;
    if (gesture.kind === 'move' && gesture.moved) {
      if (gesture.dx === 0 && gesture.dy === 0 && !gesture.turned) onCancelUpdate();
      else edit((s) => ({ ...s }), gesture.items.length === 1 ? 'Move' : `Move ${gesture.items.length} items`);
    }
    if (gesture.kind === 'end' && gesture.to) edit((s) => ({ ...s }), 'Move wire end');
    if (gesture.kind === 'wire' && Math.hypot(e.clientX - gesture.clientX, e.clientY - gesture.clientY) > 8) {
      const { point, connected } = aim(toWorld(e));
      if (connected) finishPath(nextPath(point));
      else setPath(nextPath(point));
    }
    if (gesture.kind === 'box') {
      const to = toWorld(e);
      const box = { minX: Math.min(gesture.from.x, to.x), minY: Math.min(gesture.from.y, to.y), maxX: Math.max(gesture.from.x, to.x), maxY: Math.max(gesture.from.y, to.y) };
      if ((box.maxX - box.minX) * view.zoom > 4 || (box.maxY - box.minY) * view.zoom > 4) {
        const found = itemsInBox(sheet, box, to.x < gesture.from.x, filter);
        onSelect(gesture.add ? [...selection, ...found.filter((f) => !selection.some((s) => sameItem(s, f)))] : found);
      }
    }
    // A right click that did not move the sheet ends what is being drawn
    if (gesture.kind === 'pan' && gesture.button === 2 && Math.hypot(e.clientX - gesture.clientX, e.clientY - gesture.clientY) < 4 && path.length > 0) finishPath(path);
    setGesture(null);
  };

  const cancelGesture = () => {
    if ((gesture?.kind === 'move' && gesture.moved) || (gesture?.kind === 'end' && gesture.to)) onCancelUpdate();
    setGesture(null);
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    if (drawing) {
      if (path.length > 1) finishPath(path);
      return;
    }
    if (activeTool !== 'select') return;
    const hit = hitTest(sheet, toWorld(e), 5 / view.zoom, filter);
    if (hit?.kind === 'label') {
      const l = sheet.labels.find((x) => x.id === hit.id)!;
      setEntry({ tool: 'label', at: l, text: l.text, labelType: l.type, item: hit });
    } else if (hit?.kind === 'power') {
      const p = sheet.powerSymbols.find((x) => x.id === hit.id)!;
      setEntry({ tool: 'power', at: p, text: p.netName, labelType: 'local', item: hit });
    } else if (hit?.kind === 'text') {
      const t = sheet.texts.find((x) => x.id === hit.id)!;
      setEntry({ tool: 'text', at: t, text: t.text, labelType: 'local', item: hit });
    }
  };

  const onDrop = (e: React.DragEvent) => {
    const id = e.dataTransfer.getData('application/floz-symbol-id');
    if (!id) return;
    e.preventDefault();
    const symbol = libraryRegistry.getSymbolById(id);
    if (symbol) place(snap(toWorld(e)), symbol);
  };

  // ----- Keyboard -----
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || isTyping(e.target) || isDialogOpen()) return;
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (e.ctrlKey || e.metaKey) {
      if (e.altKey || e.shiftKey) return;
      if (key === 'c') {
        if (copy()) notify('Copied');
      } else if (key === 'x') {
        if (copy()) remove();
      } else if (key === 'v') paste(cursor);
      else if (key === 'a') onSelect(allItems(sheet));
      else if (key === 'd') {
        const kept = clipboard;
        if (copy()) {
          const { clip, origin } = clipboard!;
          // Beside the original, where the copy does not connect to it
          let step = 2;
          while (step < 60 && pasteTouches(sheet, clip, { x: step * grid, y: step * grid })) step++;
          paste({ x: origin.x + step * grid, y: origin.y + step * grid }, 'Duplicate');
        }
        clipboard = kept;
      } else return;
      e.preventDefault();
      return;
    }
    if (e.altKey) return;
    const tools: Record<string, EditorTool> = { w: 'wire', b: 'bus', e: 'bus_entry', q: 'no_connect', j: 'junction', l: 'label', p: 'power', t: 'text', h: 'pan', v: 'select', s: 'select' };
    const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (key === 'Escape') {
      if (gesture?.kind === 'wire') {
        setGesture(null);
        finishPath([]);
      } else if (gesture) cancelGesture();
      else if (path.length > 0) finishPath([]);
      else if (activeTool !== 'select') setTool('select');
      else {
        onSelect([]);
        setHighlightedNet(null);
        setOpenViolation(null);
      }
    } else if (key === 'Enter' && path.length > 0) finishPath(path);
    else if (key === 'Backspace' && path.length > 0) setPath(path.slice(0, -1));
    else if (key === '/' && drawing) setElbow((v) => (v === 'auto' ? 'flipped' : 'auto'));
    else if (key === 'Delete' || key === 'Backspace') remove();
    else if (key === 'r') rotate();
    else if (key === 'm' || key === 'x') mirror();
    else if (key === 'y') flip();
    else if (key === 'a') onOpenSymbolChooser();
    else if (key === 'Home' || key === 'f') fitAll();
    else if (key === '+' || key === '=') zoomBy(1.25);
    else if (key === '-') zoomBy(0.8);
    else if (tools[key]) setTool(tools[key]);
    else if (arrows[key] && has) nudge(arrows[key][0], arrows[key][1]);
    else return;
    e.preventDefault();
  };
  const onKeyRef = useRef(onKey);
  onKeyRef.current = onKey;
  useEffect(() => {
    const listener = (e: KeyboardEvent) => onKeyRef.current(e);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  // ----- Sheets -----
  const addSheet = () => {
    const created = emptySheet(newId('sheet'), `Sheet ${sheets.length + 1}`, sheets.length + 1);
    onUpdateProject((prev) => ({ ...prev, schematic: { activeSheetId: created.id, sheets: [...prev.schematic.sheets, created] } }), 'Add sheet');
    onSelect([]);
  };
  const removeSheet = () => {
    const parts = sheet.symbols.length;
    if (parts > 0 && !window.confirm(`Delete "${sheet.title}" with its ${parts} parts? You can undo this.`)) return;
    onUpdateProject((prev) => {
      const left = prev.schematic.sheets.filter((s) => s.id !== sheet.id).map((s, i) => ({ ...s, sheetNumber: i + 1 }));
      return { ...prev, schematic: { sheets: left, activeSheetId: left[0].id } };
    }, 'Delete sheet');
    onSelect([]);
  };

  // ----- Toolbar -----
  const toolButton = (id: EditorTool, label: string, title: string, Icon: LucideIcon, color = '') => (
    <button
      key={id}
      onClick={() => setTool(id)}
      title={title}
      aria-pressed={activeTool === id}
      className={`px-2 py-0.5 rounded-xs text-xs flex items-center gap-1.5 font-medium transition-colors duration-fast shrink-0 ${
        activeTool === id ? 'bg-blue-600 text-white font-semibold shadow-xs' : 'text-cad-text hover:bg-cad-surfaceHover'
      }`}
    >
      <Icon size={13} className={activeTool === id ? 'text-white' : color} />
      <span>{label}</span>
    </button>
  );
  const plainButton = 'px-2 py-0.5 disabled:opacity-40 enabled:hover:bg-cad-surfaceHover rounded-xs text-cad-text flex items-center gap-1.5 font-medium transition-colors duration-fast shrink-0';
  const errors = violations.filter((v) => v.severity === 'error').length;
  const entryAt = entry && { left: Math.min(size.width - 230, Math.max(4, entry.at.x * view.zoom + view.panX + 8)), top: Math.min(size.height - 90, Math.max(4, entry.at.y * view.zoom + view.panY + 8)) };

  return (
    <div className="w-full h-full flex select-none overflow-hidden bg-cad-bg relative min-w-0 min-h-0">
      <SymbolLibrarySidebar
        isCollapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed(!sidebarCollapsed)}
        onSelectSymbol={() => onSelect([])}
        onArmPlacement={(symbol) => {
          setTool('select');
          onPlaceSymbol({ symbol });
        }}
      />

      <div className="flex-1 h-full flex flex-col relative overflow-hidden min-w-0 min-h-0">
        <div role="toolbar" aria-label="Schematic tools" className="min-h-8 bg-cad-panel border-b border-cad-border px-2 py-1 flex flex-wrap items-center justify-between gap-y-1 text-xs select-none shrink-0 min-w-0">
          <div className="flex flex-wrap items-center gap-1 min-w-0">
            {toolButton('select', 'Select', 'Select and move (V, Esc)', Move)}
            {toolButton('pan', 'Pan (H)', 'Move the view (H, or drag with the middle or right button)', Hand)}
            {toolButton('wire', 'Wire (W)', 'Draw wires (W), or click a loose pin. / flips the corner, Backspace takes back a corner, Enter or double click ends the wire', Zap, 'text-emerald-600 dark:text-emerald-400')}
            {toolButton('bus', 'Bus (B)', 'Draw a bus (B)', Binary, 'text-indigo-600 dark:text-indigo-400')}
            {toolButton('bus_entry', 'Entry (E)', 'Place a bus entry (E)', Spline, 'text-indigo-600 dark:text-indigo-400')}
            {toolButton('label', 'Label (L)', 'Name a net (L)', Tag, 'text-sky-600 dark:text-sky-400')}
            {toolButton('power', 'Power (P)', 'Place a supply or ground symbol (P)', Plug, 'text-amber-600 dark:text-amber-400')}
            {toolButton('junction', 'Junction (J)', 'Join crossing wires (J)', Cable, 'text-emerald-600 dark:text-emerald-400')}
            {toolButton('no_connect', 'No-Connect (Q)', 'Mark a pin as not connected on purpose (Q)', X, 'text-red-600 dark:text-red-400')}
            {toolButton('text', 'Text (T)', 'Write a note (T)', Type)}
            <button onClick={onOpenSymbolChooser} title="Place a part (A)" className={plainButton}>
              <Cpu size={13} className="text-blue-600 dark:text-blue-400" />
              <span>Symbol (A)</span>
            </button>
            <div className="h-3.5 w-px bg-cad-border mx-0.5" />
            <button onClick={annotate} title="Number parts without a reference, and duplicates (R? to R1, R2...)" className={plainButton}>
              <GitCommit size={13} className="text-purple-600 dark:text-purple-400" />
              <span>Annotate</span>
            </button>
            <button onClick={() => void exportBom()} title="Export the bill of materials (CSV)" className={plainButton}>
              <FileSpreadsheet size={13} className="text-emerald-600 dark:text-emerald-400" />
              <span>BOM CSV</span>
            </button>
            <button
              onClick={() => setShowFilterBar(!showFilterBar)}
              title="Choose what can be selected"
              aria-pressed={showFilterBar}
              className={showFilterBar ? `${plainButton} bg-cad-subpanel !text-cad-textHeading border border-cad-border font-semibold` : plainButton}
            >
              <SlidersHorizontal size={13} />
              <span>Filter</span>
            </button>
            <button onClick={rotate} disabled={!has && !placing} title="Rotate (R)" aria-label="Rotate" className={plainButton}>
              <RotateCw size={13} />
            </button>
            <button onClick={mirror} disabled={!has && !placing} title="Mirror left to right (M or X), top to bottom (Y)" aria-label="Mirror" className={plainButton}>
              <FlipHorizontal size={13} />
            </button>
            <button onClick={remove} disabled={!has} title="Delete the selection (Delete)" aria-label="Delete the selection" className={`${plainButton} enabled:text-red-600 enabled:dark:text-red-400`}>
              <Trash2 size={13} />
            </button>
          </div>

          <div className="flex items-center space-x-2.5 text-[11px] font-mono shrink-0 ml-2">
            {violations.length === 0 ? (
              <span className="flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 font-semibold">
                <CheckCircle2 size={13} />
                <span>ERC Clean</span>
              </span>
            ) : (
              <button
                title={`${errors} errors, ${violations.length - errors} warnings`}
                className="flex items-center gap-1 px-2 py-0.5 rounded-xs bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-400 font-semibold"
                onClick={() => {
                  const first = here[0] ?? violations[0];
                  if (first.sheetId && first.sheetId !== sheet.id) onShowSheet(first.sheetId);
                  canvas.show(first, 6);
                  setOpenViolation(first);
                }}
              >
                <AlertTriangle size={13} />
                <span>{violations.length} ERC</span>
              </button>
            )}
            <div className="flex items-center space-x-1.5 border-l border-cad-border pl-2">
              <Grid size={12} className="text-cad-textMuted" />
              <select
                aria-label="Grid"
                value={grid}
                onChange={(e) => {
                  const next = Number(e.target.value);
                  onUpdateProject((prev) => ({ ...prev, settings: { ...prev.settings, gridSpacingSchematic: next } }), 'Change grid');
                }}
                className="bg-cad-inputBg border border-cad-inputBorder rounded-xs px-1.5 py-0.5 text-xs text-cad-inputText outline-none cursor-pointer focus:border-blue-500"
              >
                {[...new Set([2.54, 1.27, 1, 0.635, 0.5, grid])].sort((a, b) => b - a).map((g) => (
                  <option key={g} value={g}>
                    {g} mm ({Math.round(g / 0.0254)} mil)
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-center space-x-0.5 border-l border-cad-border pl-2">
              {(
                [
                  ['Zoom In (+)', ZoomIn, () => zoomBy(1.25)],
                  ['Zoom Out (-)', ZoomOut, () => zoomBy(0.8)],
                  ['Show everything (Home)', Maximize2, fitAll],
                ] as Array<[string, LucideIcon, () => void]>
              ).map(([title, Icon, action]) => (
                <button key={title} onClick={action} title={title} aria-label={title} className="p-1 hover:bg-cad-surfaceHover rounded-xs text-cad-text transition-colors duration-fast">
                  <Icon size={13} />
                </button>
              ))}
            </div>
          </div>
        </div>

        {showFilterBar && (
          <div className="h-7 bg-cad-subpanel border-b border-cad-border px-3 flex items-center gap-4 text-[11px] text-cad-text select-none shrink-0 min-w-0 overflow-x-auto no-scrollbar">
            <span className="font-semibold text-cad-textHeading flex items-center gap-1 shrink-0">
              <SlidersHorizontal size={11} /> Selection Filter:
            </span>
            {FILTERS.map(({ label, kinds }) => (
              <label key={label} className="flex items-center gap-1 cursor-pointer shrink-0">
                <input
                  type="checkbox"
                  checked={filter[kinds[0]] !== false}
                  onChange={(e) => setFilter((f) => ({ ...f, ...Object.fromEntries(kinds.map((k) => [k, e.target.checked])) }))}
                  className="rounded text-blue-600 focus:ring-0 cursor-pointer"
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
        )}

        <div
          ref={canvas.containerRef}
          data-testid="schematic-canvas"
              data-view={`${view.zoom},${view.panX},${view.panY}`}
          tabIndex={-1}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={cancelGesture}
          onDoubleClick={onDoubleClick}
          onContextMenu={(e) => e.preventDefault()}
          onDragOver={(e) => {
            if (!e.dataTransfer.types.includes('application/floz-symbol-id')) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
          }}
          onDrop={onDrop}
          className={`flex-1 relative min-w-0 min-h-0 overflow-hidden touch-none outline-none ${
            gesture?.kind === 'pan' ? 'cursor-grabbing' : activeTool === 'pan' ? 'cursor-grab' : activeTool === 'select' ? 'cursor-default' : 'cursor-crosshair'
          }`}
        >
          <canvas ref={canvasRef} className="absolute inset-0 w-full h-full" />
          <canvas ref={overlayRef} className="absolute inset-0 w-full h-full pointer-events-none" />
          {sheet.symbols.length === 0 && !placing && path.length === 0 && (
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
              <p className="text-xs text-cad-textMuted bg-cad-panel/80 border border-cad-border rounded px-3 py-2">
                This sheet has no parts yet. Press A to place one, or drag one in from the palette.
              </p>
            </div>
          )}
          {entry && entryAt && (
            <form
              onPointerDown={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
              onSubmit={(e) => {
                e.preventDefault();
                commitEntry();
              }}
              style={entryAt}
              className="absolute z-20 w-56 bg-cad-panel border border-cad-border rounded shadow-xl p-2 space-y-1.5 text-xs"
            >
              <input
                autoFocus
                value={entry.text}
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => setEntry({ ...entry, text: e.target.value })}
                onKeyDown={(e) => e.key === 'Escape' && setEntry(null)}
                list={entry.tool === 'power' ? 'supply-names' : undefined}
                placeholder={entry.tool === 'label' ? 'Net name' : entry.tool === 'power' ? 'Supply name' : 'Text'}
                aria-label={entry.tool === 'label' ? 'Net name' : entry.tool === 'power' ? 'Supply name' : 'Text'}
                className="w-full bg-cad-inputBg border border-cad-inputBorder rounded-xs px-2 py-1 font-mono text-cad-inputText focus:outline-none focus:border-blue-500"
              />
              {entry.tool === 'power' && (
                <div className="flex flex-wrap gap-1">
                  {COMMON_SUPPLIES.map((name) => (
                    <button key={name} type="button" onClick={() => setEntry({ ...entry, text: name })} className="px-1.5 py-0.5 bg-cad-subpanel hover:bg-cad-surfaceHover border border-cad-border rounded-xs font-mono text-[10px]">
                      {name}
                    </button>
                  ))}
                </div>
              )}
              {entry.tool === 'label' && (
                <select
                  value={entry.labelType}
                  onChange={(e) => setEntry({ ...entry, labelType: e.target.value as SchematicNetLabel['type'] })}
                  aria-label="Reach of the label"
                  className="w-full bg-cad-inputBg border border-cad-inputBorder rounded-xs px-1 py-1 text-cad-inputText"
                >
                  <option value="local">Local: this sheet</option>
                  <option value="global">Global: all sheets</option>
                  <option value="hierarchical">Hierarchical: parent sheet</option>
                </select>
              )}
              <button type="submit" className="w-full px-2 py-1 bg-blue-600 hover:bg-blue-500 text-white rounded-xs font-semibold">
                {entry.item ? 'Change' : 'Place'}
              </button>
            </form>
          )}
          <div className="absolute bottom-3 left-3 bg-cad-panel border border-cad-border px-2.5 py-1 rounded text-xs font-mono text-cad-text flex items-center gap-3 shadow-sm pointer-events-none max-w-[calc(100%-24px)] overflow-hidden whitespace-nowrap">
            <span>X: {snap(cursor).x.toFixed(2)} mm</span>
            <span>Y: {snap(cursor).y.toFixed(2)} mm</span>
            <span className="text-cad-textMuted">Zoom: {Math.round((view.zoom / 3.78) * 100)}%</span>
            {has && <span className="text-blue-600 dark:text-blue-400 font-semibold border-l border-cad-border pl-2">Selected: {selection.length}</span>}
            {highlightedNet && <span className="text-amber-600 dark:text-amber-400 font-semibold border-l border-cad-border pl-2">Net: {highlightedNet}</span>}
            {placing && <span className="text-blue-600 dark:text-blue-400 font-semibold border-l border-cad-border pl-2">Placing {placing.symbol.name}: R rotates, M mirrors, Shift keeps placing</span>}
          </div>
        </div>

        {/* Sheets */}
        <div className="h-6 bg-cad-subpanel border-t border-cad-border px-1 flex items-center gap-0.5 text-[11px] shrink-0 overflow-x-auto no-scrollbar" role="tablist" aria-label="Sheets">
          {sheets.map((s) => (
            <button
              key={s.id}
              role="tab"
              aria-selected={s.id === sheet.id}
              onClick={() => {
                onShowSheet(s.id);
                onSelect([]);
              }}
              title="Its name can be changed in the inspector while nothing is selected"
              className={`px-2.5 h-5 rounded-xs shrink-0 ${s.id === sheet.id ? 'bg-cad-panel text-cad-textHeading font-semibold border border-cad-border' : 'text-cad-textMuted hover:text-cad-text hover:bg-cad-surfaceHover'}`}
            >
              {s.title}
            </button>
          ))}
          <button onClick={addSheet} title="Add a sheet" aria-label="Add a sheet" className="p-1 text-cad-textMuted hover:text-cad-text rounded-xs hover:bg-cad-surfaceHover">
            <Plus size={11} />
          </button>
          {sheets.length > 1 && (
            <button onClick={removeSheet} title="Delete this sheet" aria-label="Delete this sheet" className="p-1 text-cad-textMuted hover:text-red-500 rounded-xs hover:bg-cad-surfaceHover">
              <Trash2 size={11} />
            </button>
          )}
        </div>

        {openViolation && (
          <div className="absolute top-12 right-4 bg-cad-panel border border-amber-500/60 p-3 rounded shadow-xl max-w-sm text-xs space-y-2 z-20 text-cad-text animate-in fade-in duration-100">
            <div className="flex items-center justify-between gap-4">
              <span className="font-semibold text-amber-600 dark:text-amber-400 flex items-center gap-1.5">
                <AlertTriangle size={14} /> {openViolation.code} - {openViolation.severity.toUpperCase()}
              </span>
              <button onClick={() => setOpenViolation(null)} aria-label="Close" className="text-cad-textMuted hover:text-cad-text px-1">
                <X size={12} />
              </button>
            </div>
            <div className="font-semibold text-cad-textHeading">{openViolation.title}</div>
            <p className="text-[11px] text-cad-text bg-cad-subpanel p-2 rounded-sm border border-cad-border select-text">{openViolation.description}</p>
          </div>
        )}
      </div>
    </div>
  );
};
