/**
 * FLOZ ECA - Board editor
 * Tools, keyboard and pointer handling. The changes themselves are in core/pcb/boardEdit and
 * core/routing/routeDraft, and the drawing is in drawBoard.
 */

import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Box,
  CircleDot,
  FlipHorizontal,
  Hand,
  Layers,
  LucideIcon,
  Magnet,
  Maximize2,
  Move,
  RefreshCw,
  RotateCw,
  Route as RouteIcon,
  Ruler,
  Settings,
  ShieldCheck,
  Sliders,
  Square,
  Trash2,
  Wand2,
  Zap,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { ApexProject, PCBData, PCBLayerId, PCBZone, Point2D } from '@core/types';
import { BoardItemKind, FocusRequest, isBoardItem, sameItem, SelectedItem } from '@core/selection';
import { segmentsIntersect } from '@core/geometry/shapes';
import { boardCopperLayers, collectCopperItems, normalizeNet, resolveNetClass } from '@core/pcb/boardItems';
import {
  allBoardItems,
  boardBounds,
  BoardFilter,
  boardItemsInBox,
  deleteBoardItems,
  flipBoardItems,
  hitTestBoard,
  movable,
  moveBoardItems,
  netAt,
  rotateBoardItems,
} from '@core/pcb/boardEdit';
import { LayerManagerUtils } from '@core/pcb/layers';
import { RatsnestGenerator } from '@core/pcb/ratsnest';
import { ZoneEngine } from '@core/pcb/zoneEngine';
import { AutoRouteProgress, AutoRouter } from '@core/routing/autoRouter';
import { RoutingMode } from '@core/routing/router';
import { connectionAt, createVia, draftLength, extendRoute, planLeg, RouteDraft, routeThroughVia, startRoute, trackProblem, viaProblem, withDraft } from '@core/routing/routeDraft';
import { newId } from '@core/util/uuid';
import { AppThemeId, getCanvasColors } from '../../theme/themeManager';
import { drawGrid, prepareCanvas, useCanvasView } from '../../ui/canvas/useCanvasView';
import { isDialogOpen, isTyping } from '../../ui/keyboard';
import { AppearancePanel } from './AppearancePanel';
import { BoardSetupModal } from './BoardSetupModal';
import { drawBoard, drawMeasure, drawTracks, drawVia, HIDDEN_AT_START, ObjectVisibility } from './drawBoard';

type PCBTool = 'select' | 'pan' | 'route' | 'via' | 'zone' | 'measure';

interface Props {
  project: ApexProject;
  onUpdateProject: (updater: (prev: ApexProject) => ApexProject, actionName?: string) => void;
  onCancelUpdate: () => void;
  selection: SelectedItem[];
  onSelect: (items: SelectedItem[]) => void;
  focus: FocusRequest | null;
  activeLayer: PCBLayerId;
  onSelectLayer: (layer: PCBLayerId) => void;
  onRunDRC: () => void;
  onSwitchTo3D: () => void;
  onSyncBoard: () => void;
  notify: (text: string, kind?: 'info' | 'error') => void;
  theme: AppThemeId;
}

/** What the pointer is doing between press and release */
type Gesture =
  | { kind: 'pan'; clientX: number; clientY: number; panX: number; panY: number; button: number }
  | { kind: 'box'; from: Point2D; add: boolean }
  | { kind: 'move'; from: Point2D; anchor: Point2D; pcb: PCBData; items: SelectedItem[]; moved: boolean; dx: number; dy: number };

const LIMITS = { minZoom: 0.5, maxZoom: 250 };
const GRIDS = [0.05, 0.1, 0.25, 0.5, 1, 1.27, 2.54];
const WIDTHS: Array<[number, string]> = [
  [0.15, 'Fine'],
  [0.25, 'Std'],
  [0.4, 'Med'],
  [0.6, 'Power'],
  [1, 'Heavy'],
];
const FILTERS: Array<{ label: string; kinds: BoardItemKind[] }> = [
  { label: 'Footprints', kinds: ['footprint'] },
  { label: 'Tracks', kinds: ['track'] },
  { label: 'Vias', kinds: ['via'] },
  { label: 'Zones', kinds: ['zone', 'keepout'] },
  { label: 'Dimensions', kinds: ['dimension'] },
  { label: 'Graphics', kinds: ['graphic', 'boardText'] },
];
/** Copper areas are refilled after every change as long as that takes less than this */
const AUTO_FILL_LIMIT_MS = 700;

const round = (v: number) => Math.round(v * 1e4) / 1e4;

/** True when the edges of an outline cross each other */
function crossesItself(points: Point2D[]): boolean {
  const n = points.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (segmentsIntersect(points[i], points[(i + 1) % n], points[j], points[(j + 1) % n])) return true;
    }
  }
  return false;
}

export const PCBEditor: React.FC<Props> = ({
  project,
  onUpdateProject,
  onCancelUpdate,
  selection: sharedSelection,
  onSelect,
  focus,
  activeLayer,
  onSelectLayer,
  onRunDRC,
  onSwitchTo3D,
  onSyncBoard,
  notify,
  theme,
}) => {
  const { pcb, designRules: rules, netGraph, settings } = project;
  const selection = useMemo(() => sharedSelection.filter(isBoardItem), [sharedSelection]);
  const colors = useMemo(() => getCanvasColors(theme), [theme]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- follows only these values on purpose
  const copperLayers = useMemo(() => boardCopperLayers(pcb), [pcb.stackup]);
  const copperLayer: PCBLayerId = copperLayers.includes(activeLayer) ? activeLayer : activeLayer.startsWith('B.') ? 'B.Cu' : 'F.Cu';

  const canvas = useCanvasView(LIMITS, () => boardBounds(pcb), 25);
  const { view, size, zoomBy, toWorld } = canvas;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayRef = useRef<HTMLCanvasElement | null>(null);

  const [tool, setToolState] = useState<PCBTool>('select');
  const [gesture, setGesture] = useState<Gesture | null>(null);
  const [cursor, setCursor] = useState<Point2D>({ x: 0, y: 0 });
  const [draft, setDraft] = useState<RouteDraft | null>(null);
  const [mode, setMode] = useState<RoutingMode>('45');
  const [posture, setPosture] = useState<0 | 1>(0);
  const [pairMode, setPairMode] = useState(false);
  const [widthPreset, setWidthPreset] = useState<'netclass' | number>('netclass');
  const [viaNet, setViaNet] = useState('');
  const [zoneNet, setZoneNet] = useState('GND');
  const [zonePoints, setZonePoints] = useState<Point2D[]>([]);
  const [ruler, setRuler] = useState<{ from: Point2D; to?: Point2D } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [routing, setRouting] = useState<AutoRouteProgress | null>(null);
  const cancelRouting = useRef(false);
  const [fillIsOld, setFillIsOld] = useState(false);

  const [showFilterBar, setShowFilterBar] = useState(false);
  const [filter, setFilter] = useState<BoardFilter>({});
  const [showBoardSetup, setShowBoardSetup] = useState(false);
  const [showAppearance, setShowAppearance] = useState(() => window.innerWidth >= 1200);
  const [hiddenLayers, setHiddenLayers] = useState<ReadonlySet<PCBLayerId>>(() => new Set(HIDDEN_AT_START));
  const [objects, setObjects] = useState<ObjectVisibility>({});
  const [dimInactive, setDimInactive] = useState(false);
  const [highlightedNet, setHighlightedNet] = useState<string | null>(null);

  const layerVisible = useCallback((layer: PCBLayerId) => !hiddenLayers.has(layer), [hiddenLayers]);
  const setLayersShown = (layers: PCBLayerId[], shown: boolean) =>
    setHiddenLayers((prev) => {
      const next = new Set(prev);
      layers.forEach((l) => (shown ? next.delete(l) : next.add(l)));
      return next;
    });

  const grid = settings.gridSpacingPCB || 0.5;
  const snap = useCallback(
    (p: Point2D): Point2D => (settings.snapToGrid ? { x: round(Math.round(p.x / grid) * grid), y: round(Math.round(p.y / grid) * grid) } : { x: Math.round(p.x * 1000) / 1000, y: Math.round(p.y * 1000) / 1000 }),
    [grid, settings.snapToGrid]
  );
  const changeSettings = (change: Partial<ApexProject['settings']>, action: string) =>
    onUpdateProject((prev) => ({ ...prev, settings: { ...prev.settings, ...change } }), action);

  // ----- Changes -----
  /** Longest recent time to fill the copper areas of this board */
  const fillTime = useRef(0);
  const refill = useCallback((next: PCBData, p: ApexProject): PCBData => {
    const started = performance.now();
    const filled = ZoneEngine.refillAllZones(next, p.designRules, p.netGraph);
    fillTime.current = performance.now() - started;
    return filled;
  }, []);

  /** Changes the board as one step that can be undone, and brings the copper areas up to date */
  const edit = useCallback(
    (change: (board: PCBData, p: ApexProject) => PCBData, action: string) => {
      let skipped = false;
      onUpdateProject((prev) => {
        const next = change(prev.pcb, prev);
        if (next === prev.pcb) return prev;
        const filled = next.zones.some((z) => z.isFilled);
        skipped = filled && fillTime.current > AUTO_FILL_LIMIT_MS;
        return { ...prev, pcb: filled && !skipped ? refill(next, prev) : next };
      }, action);
      if (skipped) setFillIsOld(true);
    },
    [onUpdateProject, refill]
  );
  const fillZones = () => {
    if (pcb.zones.length === 0) {
      notify('This board has no copper areas yet. Draw one with the Zone tool.');
      return;
    }
    onUpdateProject((prev) => ({ ...prev, pcb: refill(prev.pcb, prev) }), 'Fill copper zones');
    setFillIsOld(false);
  };

  const setTool = useCallback((next: PCBTool) => {
    setToolState(next);
    setZonePoints([]);
    setRuler(null);
    setProblem(null);
    setMenu(null);
  }, []);

  // ----- Connections that are still missing -----
  const settledPcb = useDeferredValue(pcb);
  const ratsnest = useMemo(() => RatsnestGenerator.generate(settledPcb), [settledPcb]);
  const nets = useMemo(() => {
    const names = new Set(Object.keys(netGraph?.nets ?? {}));
    pcb.footprints.forEach((fp) => fp.pads.forEach((p) => normalizeNet(p.netName) && names.add(normalizeNet(p.netName))));
    return [...names].filter((n) => normalizeNet(n)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }, [netGraph, pcb.footprints]);
  const netIdOf = (name: string) => netGraph?.nets?.[name]?.id ?? '';

  // ----- View -----
  // eslint-disable-next-line react-hooks/exhaustive-deps -- follows only these values on purpose
  const fitAll = useCallback(() => canvas.fit(boardBounds(pcb), 40), [canvas.fit, pcb]);
  const fitRef = useRef(fitAll);
  fitRef.current = fitAll;
  const shown = useRef({ project: project.metadata.id, count: pcb.footprints.length });
  useEffect(() => {
    const before = shown.current;
    shown.current = { project: project.metadata.id, count: pcb.footprints.length };
    const other = before.project !== project.metadata.id;
    if (other) {
      setDraft(null);
      setZonePoints([]);
      setHighlightedNet(null);
      setFillIsOld(false);
      fillTime.current = 0;
      cancelRouting.current = true;
    }
    if (other || (before.count === 0 && pcb.footprints.length > 0)) fitRef.current();
  }, [project.metadata.id, pcb.footprints.length]);
  useEffect(() => {
    if (focus && size.width > 0) canvas.show(focus, 14);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- follows only these values on purpose
  }, [focus?.serial, size.width === 0]);
  // Undo while routing may take away the copper that the route started on
  useEffect(() => {
    if (draft && !connectionAt(pcb, draft.tracks[0] ? { x: draft.tracks[0].x1, y: draft.tracks[0].y1 } : draft.at, undefined, 0.01)) setDraft(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- follows only these values on purpose
  }, [pcb]);
  useEffect(() => () => void (cancelRouting.current = true), []);

  useEffect(() => {
    const element = canvasRef.current;
    if (!element || size.width === 0) return;
    const frame = requestAnimationFrame(() => {
      const ctx = prepareCanvas(element, size.width, size.height);
      if (!ctx) return;
      ctx.fillStyle = colors.canvasBg;
      ctx.fillRect(0, 0, size.width, size.height);
      drawGrid(ctx, view, size.width, size.height, grid, colors.gridColor);
      drawBoard(ctx, { pcb, selection, colors, view, size, activeLayer, dimInactive, layerVisible, objects, highlightedNet: highlightedNet ?? (draft ? draft.netName : null), ratsnest });
    });
    return () => cancelAnimationFrame(frame);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- follows only these values on purpose
  }, [pcb, selection, colors, view, size, grid, activeLayer, dimInactive, layerVisible, objects, highlightedNet, draft?.netName, ratsnest]);

  // ----- Where the cursor points to -----
  const reach = 6 / view.zoom;
  const joining = tool === 'route' || tool === 'via' || tool === 'measure';
  const pull = joining && settings.snapToObjects ? connectionAt(pcb, cursor, tool === 'route' ? draft?.layer : undefined, reach) : null;
  // A route only snaps to copper it may join
  const target = pull && (!draft || pull.netName === draft.netName) ? pull.point : snap(cursor);

  // eslint-disable-next-line react-hooks/exhaustive-deps -- follows only these values on purpose
  const copperItems = useMemo(() => (tool === 'route' ? collectCopperItems(pcb) : undefined), [tool === 'route', pcb]);
  const leg = draft ? planLeg(draft, target, { mode, posture }, pcb).tracks : [];
  const legProblem = draft && leg.length > 0 ? trackProblem(leg, project, withDraft(pcb, draft), draft.tracks.length === 0 ? copperItems : undefined) : null;

  useEffect(() => {
    const element = overlayRef.current;
    if (!element || size.width === 0) return;
    const ctx = prepareCanvas(element, size.width, size.height);
    if (!ctx) return;
    const hairline = 1 / view.zoom;
    ctx.save();
    ctx.translate(view.panX, view.panY);
    ctx.scale(view.zoom, view.zoom);
    if (draft) {
      const color = (layer: PCBLayerId) => LayerManagerUtils.getLayerColor(layer);
      drawTracks(ctx, draft.tracks, (t) => color(t.layer));
      draft.vias.forEach((v) => drawVia(ctx, v, colors.isLight ? '#a3a3a3' : '#c9ced6', colors.canvasBg));
      ctx.globalAlpha = 0.75;
      drawTracks(ctx, leg, () => (legProblem ? '#ef4444' : color(draft.layer)));
      ctx.globalAlpha = 1;
    }
    if (tool === 'via') {
      const via = createVia(project, target, viaNet || normalizeNet(netAt(pcb, target) ?? ''), '');
      ctx.globalAlpha = 0.6;
      drawVia(ctx, via, '#c9ced6', colors.canvasBg);
      ctx.globalAlpha = 1;
    }
    if (joining) {
      ctx.strokeStyle = pull ? '#22c55e' : colors.textMutedColor;
      ctx.lineWidth = (pull ? 2 : 1) * hairline;
      ctx.beginPath();
      ctx.arc(target.x, target.y, (pull ? 7 : 3) * hairline, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (tool === 'zone') {
      const points = [...zonePoints, snap(cursor)];
      ctx.strokeStyle = LayerManagerUtils.getLayerColor(copperLayer);
      ctx.fillStyle = 'rgba(148, 163, 184, 0.15)';
      ctx.lineWidth = 1.5 * hairline;
      ctx.beginPath();
      points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      if (points.length > 2) {
        ctx.closePath();
        ctx.fill();
      }
      ctx.stroke();
      const r = 3 * hairline;
      points.forEach((p) => ctx.strokeRect(p.x - r, p.y - r, 2 * r, 2 * r));
    }
    if (tool === 'measure' && ruler) drawMeasure(ctx, ruler.from, ruler.to ?? target, colors.wireHighlightColor, hairline);
    if (gesture?.kind === 'box') {
      const crossing = cursor.x < gesture.from.x;
      ctx.fillStyle = colors.selectionBg;
      ctx.strokeStyle = colors.selectionBorder;
      ctx.lineWidth = hairline;
      if (crossing) ctx.setLineDash([4 * hairline, 4 * hairline]);
      ctx.fillRect(gesture.from.x, gesture.from.y, cursor.x - gesture.from.x, cursor.y - gesture.from.y);
      ctx.strokeRect(gesture.from.x, gesture.from.y, cursor.x - gesture.from.x, cursor.y - gesture.from.y);
      ctx.setLineDash([]);
    }
    if (focus) {
      ctx.strokeStyle = focus.severity === 'error' ? colors.drcColor : colors.ercColor;
      ctx.lineWidth = 2 * hairline;
      ctx.beginPath();
      ctx.arc(focus.x, focus.y, 14 * hairline, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  });

  // ----- Commands on the selection -----
  const has = selection.length > 0;
  const withMovable = (run: (items: SelectedItem[]) => void) => {
    if (!has) return;
    const items = movable(pcb, selection);
    if (items.length === 0) notify('The selection is locked. Unlock it in the inspector first.');
    else run(items);
  };
  const remove = () =>
    withMovable((items) => {
      edit((b) => deleteBoardItems(b, items), items.length === 1 ? 'Delete item' : `Delete ${items.length} items`);
      onSelect([]);
    });
  const rotate = () => withMovable((items) => edit((b) => rotateBoardItems(b, items, 90, grid), 'Rotate'));
  const flip = () =>
    withMovable((items) => {
      if (!items.some((i) => i.kind === 'footprint' || i.kind === 'track' || i.kind === 'boardText')) return;
      edit((b) => flipBoardItems(b, items, grid), 'Flip to the other side');
    });
  const nudge = (dx: number, dy: number) => withMovable((items) => edit((b) => moveBoardItems(b, items, dx * grid, dy * grid), 'Move'));

  // ----- Routing -----
  const commitRoute = (done: RouteDraft | null) => {
    setDraft(null);
    setProblem(null);
    if (!done || done.tracks.length + done.vias.length === 0) return;
    edit((b) => withDraft(b, done), `Route ${done.netName}`);
  };
  const takeStep = (result: ReturnType<typeof extendRoute>) => {
    if ('problem' in result) {
      setProblem(result.problem);
      return;
    }
    setProblem(null);
    setPosture(0);
    if (result.finished) commitRoute(result.draft);
    else setDraft(result.draft);
    if (result.draft.layer !== activeLayer) onSelectLayer(result.draft.layer);
  };
  const changeLayer = (layer: PCBLayerId) => {
    if (!draft || !copperLayers.includes(layer) || layer === draft.layer) {
      onSelectLayer(layer);
      return;
    }
    // While routing, going to another layer needs a via
    takeStep(routeThroughVia(draft, target, layer, { mode, posture }, project));
  };
  const placeVia = () => {
    const existing = connectionAt(pcb, target, undefined, 0.001);
    const netName = viaNet || existing?.netName || normalizeNet(netAt(pcb, target) ?? '');
    if (!netName) {
      setProblem('A via needs a net. Place it on copper that has one, or choose the net in the toolbar.');
      return;
    }
    const via = createVia(project, target, netName, existing?.netId || netIdOf(netName));
    const blocked = viaProblem(via, project);
    if (blocked) {
      setProblem(blocked);
      return;
    }
    setProblem(null);
    edit((b) => ({ ...b, vias: [...b.vias, via] }), `Place via on ${netName}`);
  };

  const closeZone = (points: Point2D[]) => {
    if (points.length < 3) return;
    if (crossesItself(points)) {
      setProblem('The outline of a zone must not cross itself. Backspace takes back the last corner.');
      return;
    }
    const cls = resolveNetClass(zoneNet, rules, netGraph);
    const zone: PCBZone = {
      id: newId('zone'),
      netId: netIdOf(zoneNet),
      netName: zoneNet,
      layer: copperLayer,
      // A new area takes its place from the areas that are already there
      priority: Math.max(-1, ...pcb.zones.filter((z) => z.layer === copperLayer).map((z) => z.priority)) + 1,
      clearance: Math.max(cls.clearance, rules.minClearance),
      minWidth: Math.max(0.25, rules.minTrackWidth),
      thermalReliefWidth: 0.3,
      thermalReliefGap: 0.3,
      points,
      isFilled: true,
      keepIslands: false,
    };
    onUpdateProject((prev) => ({ ...prev, pcb: refill({ ...prev.pcb, zones: [...prev.pcb.zones, zone] }, prev) }), `Draw zone ${zoneNet}`);
    setZonePoints([]);
    setProblem(null);
    setToolState('select');
    onSelect([{ kind: 'zone', id: zone.id }]);
  };

  const autoRoute = async () => {
    if (ratsnest.length === 0) {
      notify(pcb.footprints.length === 0 ? 'There are no parts to connect yet' : 'Every connection is already routed');
      return;
    }
    setTool('select');
    setDraft(null);
    cancelRouting.current = false;
    setRouting({ attempt: 1, netName: '', done: 0, total: 1 });
    try {
      const result = await AutoRouter.routeAsync(project, {}, setRouting, () => cancelRouting.current);
      if (!result) return;
      onUpdateProject((prev) => (prev.pcb === pcb ? { ...prev, pcb: result.project.pcb } : prev), 'Auto route');
      const { routed, requested, unrouted } = result.report;
      if (unrouted.length === 0) notify(`Routed all ${requested} missing connections`);
      else notify(`Routed ${routed} of ${requested} connections. Still open: ${unrouted.map((u) => u.netName).join(', ')}`, 'error');
    } catch (err) {
      notify(`The router stopped: ${err instanceof Error ? err.message : err}`, 'error');
    } finally {
      setRouting(null);
    }
  };

  // ----- Pointer -----
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const world = toWorld(e);
    setCursor(world);
    setMenu(null);
    e.currentTarget.focus({ preventScroll: true });
    if (routing) return;
    if (e.button === 1 || e.button === 2 || tool === 'pan') {
      e.currentTarget.setPointerCapture(e.pointerId);
      setGesture({ kind: 'pan', clientX: e.clientX, clientY: e.clientY, panX: view.panX, panY: view.panY, button: e.button });
      return;
    }
    if (e.button !== 0) return;
    // The cursor may have jumped here without a move, as it does on a touch screen
    const hit = joining && settings.snapToObjects ? connectionAt(pcb, world, tool === 'route' ? draft?.layer : undefined, reach) : null;
    const at = hit && (!draft || hit.netName === draft.netName) ? hit.point : snap(world);

    switch (tool) {
      case 'route': {
        if (draft) {
          takeStep(extendRoute(draft, hit ? world : at, { mode, posture, reach }, project));
          return;
        }
        const started = startRoute(project, world, copperLayer, { reach, width: widthPreset === 'netclass' ? undefined : widthPreset, pair: pairMode });
        if ('problem' in started) setProblem(started.problem);
        else {
          setProblem(null);
          setDraft(started.draft);
          if (started.draft.layer !== activeLayer) onSelectLayer(started.draft.layer);
        }
        return;
      }
      case 'via':
        placeVia();
        return;
      case 'zone': {
        const first = zonePoints[0];
        const last = zonePoints[zonePoints.length - 1];
        if (first && zonePoints.length > 2 && Math.hypot(first.x - at.x, first.y - at.y) * view.zoom < 8) closeZone(zonePoints);
        else if (!last || last.x !== at.x || last.y !== at.y) setZonePoints([...zonePoints, at]);
        return;
      }
      case 'measure':
        setRuler(!ruler || ruler.to ? { from: at } : { ...ruler, to: at });
        return;
      default:
        break;
    }

    e.currentTarget.setPointerCapture(e.pointerId);
    const found = hitTestBoard(pcb, world, 4 / view.zoom, { isVisible: layerVisible, activeLayer: copperLayer, filter });
    if (!found) {
      setGesture({ kind: 'box', from: world, add: e.shiftKey });
      if (!e.shiftKey) onSelect([]);
      setHighlightedNet(null);
      return;
    }
    const already = selection.some((i) => sameItem(i, found));
    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      onSelect(already ? selection.filter((i) => !sameItem(i, found)) : [...selection, found]);
      return;
    }
    const items = already ? selection : [found];
    if (!already) onSelect(items);
    const net = found.kind === 'track' ? pcb.tracks.find((t) => t.id === found.id)?.netName : found.kind === 'via' ? pcb.vias.find((v) => v.id === found.id)?.netName : null;
    setHighlightedNet(net ? normalizeNet(net) || null : null);
    const free = movable(pcb, items);
    if (free.length === 0) return;
    const origin = pcb.footprints.find((f) => f.id === found.id) ?? pcb.vias.find((v) => v.id === found.id) ?? { x: 0, y: 0 };
    setGesture({ kind: 'move', from: world, anchor: { x: origin.x, y: origin.y }, pcb, items: free, moved: false, dx: 0, dy: 0 });
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const world = toWorld(e);
    setCursor(world);
    if (gesture?.kind === 'pan') {
      canvas.setView((v) => ({ ...v, panX: gesture.panX + e.clientX - gesture.clientX, panY: gesture.panY + e.clientY - gesture.clientY }));
    } else if (gesture?.kind === 'move') {
      const { anchor, from } = gesture;
      // A click with an unsteady hand is not a move
      if (!gesture.moved && Math.hypot(world.x - from.x, world.y - from.y) * view.zoom < 4) return;
      const to = snap({ x: anchor.x + world.x - from.x, y: anchor.y + world.y - from.y });
      const [dx, dy] = [round(to.x - anchor.x), round(to.y - anchor.y)];
      if (dx === gesture.dx && dy === gesture.dy) return;
      // Always from the board as it was, so nothing adds up along the way
      onUpdateProject((prev) => ({ ...prev, pcb: moveBoardItems(gesture.pcb, gesture.items, dx, dy) }));
      setGesture({ ...gesture, dx, dy, moved: true });
    }
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!gesture) return;
    if (gesture.kind === 'move' && gesture.moved) {
      if (gesture.dx === 0 && gesture.dy === 0) onCancelUpdate();
      else edit((b) => ({ ...b }), gesture.items.length === 1 ? 'Move' : `Move ${gesture.items.length} items`);
    }
    if (gesture.kind === 'box') {
      const to = toWorld(e);
      const box = { minX: Math.min(gesture.from.x, to.x), minY: Math.min(gesture.from.y, to.y), maxX: Math.max(gesture.from.x, to.x), maxY: Math.max(gesture.from.y, to.y) };
      if ((box.maxX - box.minX) * view.zoom > 4 || (box.maxY - box.minY) * view.zoom > 4) {
        const found = boardItemsInBox(pcb, box, to.x < gesture.from.x, { isVisible: layerVisible, filter });
        onSelect(gesture.add ? [...selection, ...found.filter((f) => !selection.some((s) => sameItem(s, f)))] : found);
      }
    }
    if (gesture.kind === 'pan' && gesture.button === 2 && Math.hypot(e.clientX - gesture.clientX, e.clientY - gesture.clientY) < 4) {
      // A right click that did not move the board ends what is being drawn, or opens the menu
      if (draft) commitRoute(draft);
      else if (zonePoints.length > 0) closeZone(zonePoints);
      else {
        const found = hitTestBoard(pcb, toWorld(e), 4 / view.zoom, { isVisible: layerVisible, activeLayer: copperLayer, filter });
        if (found && !selection.some((i) => sameItem(i, found))) onSelect([found]);
        else if (!found) onSelect([]);
        setMenu({ x: Math.min(e.clientX, window.innerWidth - 210), y: Math.min(e.clientY, window.innerHeight - 190) });
      }
    }
    setGesture(null);
  };

  const cancelGesture = () => {
    if (gesture?.kind === 'move' && gesture.moved) onCancelUpdate();
    setGesture(null);
  };

  const onDoubleClick = () => {
    if (tool === 'route' && draft) commitRoute(draft);
    else if (tool === 'zone' && zonePoints.length > 2) closeZone(zonePoints);
  };

  // ----- Keyboard -----
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || isTyping(e.target) || isDialogOpen()) return;
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (routing) {
      if (key === 'Escape') cancelRouting.current = true;
      return;
    }
    if (e.ctrlKey || e.metaKey) {
      if (key !== 'a' || e.altKey || e.shiftKey) return;
      e.preventDefault();
      onSelect(allBoardItems(pcb));
      return;
    }
    if (e.altKey) return;
    const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (key === 'Escape') {
      if (menu) setMenu(null);
      else if (gesture) cancelGesture();
      // What has been clicked stays, as in other board editors; undo takes it away
      else if (draft) commitRoute(draft);
      else if (zonePoints.length > 0) setZonePoints([]);
      else if (ruler) setRuler(null);
      else if (tool !== 'select') setTool('select');
      else {
        onSelect([]);
        setHighlightedNet(null);
      }
      setProblem(null);
    } else if (key === 'Enter' && draft) commitRoute(draft);
    else if (key === 'Enter' && zonePoints.length > 0) closeZone(zonePoints);
    else if (key === 'Backspace' && draft) setDraft(draft.previous ?? null);
    else if (key === 'Backspace' && zonePoints.length > 0) setZonePoints(zonePoints.slice(0, -1));
    else if (key === '\\' || key === '/') setPosture((p) => (p === 0 ? 1 : 0));
    else if (key === 'Delete' || key === 'Backspace') remove();
    else if (key === 'v' && draft) changeLayer(LayerManagerUtils.getOppositeCopperLayer(draft.layer));
    else if (key === 'v') setTool('via');
    else if (key === 'x' || key === 'w') setTool('route');
    else if (key === 'h') setTool('pan');
    else if (key === 's') setTool('select');
    else if (key === 'z') setTool('zone');
    else if (key === 'm') setTool('measure');
    else if (key === 'r') rotate();
    else if (key === 'f') flip();
    else if (key === 'b') fillZones();
    else if (key === 'Home') fitAll();
    else if (key === '+' || key === '=') zoomBy(1.25);
    else if (key === '-') zoomBy(0.8);
    else if (key === 'PageUp') changeLayer('F.Cu');
    else if (key === 'PageDown') changeLayer('B.Cu');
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

  // ----- Toolbar -----
  const toolButton = (id: PCBTool, label: string, title: string, Icon: LucideIcon) => (
    <button
      key={id}
      onClick={() => {
        if (draft) commitRoute(draft);
        setTool(id);
      }}
      title={title}
      aria-label={title}
      aria-pressed={tool === id}
      className={`px-2 py-0.5 rounded-xs transition-colors duration-fast flex items-center gap-1.5 text-xs font-medium shrink-0 ${
        tool === id ? 'bg-blue-600 text-white shadow-xs font-semibold' : 'hover:bg-cad-surfaceHover text-cad-text'
      }`}
    >
      <Icon size={13} />
      {label && <span className="hidden md:inline">{label}</span>}
    </button>
  );
  const button = 'px-2 py-0.5 bg-cad-panel hover:bg-cad-surfaceHover text-cad-text rounded-xs text-xs flex items-center gap-1.5 border border-cad-border transition-colors duration-fast font-medium shrink-0 disabled:opacity-50';
  const iconButton = 'p-1 hover:bg-cad-surfaceHover rounded-xs text-cad-text transition-colors duration-fast shrink-0';
  const select = 'bg-cad-inputBg border border-cad-inputBorder rounded-xs px-1.5 py-0.5 text-cad-inputText text-[11px] font-mono focus:border-blue-500';
  const divider = <div className="h-3.5 w-px bg-cad-border mx-0.5 shrink-0" />;
  const viewButton = (label: string, title: string, on: boolean, color: string, onClick: () => void) => (
    <button
      onClick={onClick}
      title={title}
      aria-pressed={on}
      className={`px-2 py-0.5 rounded-xs text-[11px] font-mono font-semibold transition-colors duration-fast ${on ? `${color} shadow-xs` : 'text-cad-text hover:bg-cad-surfaceHover'}`}
    >
      {label}
    </button>
  );
  const netSelect = (value: string, onChange: (net: string) => void, label: string, first?: string) => (
    <label className="flex items-center gap-1 bg-cad-subpanel px-1.5 py-0.5 rounded-xs border border-cad-border text-[10px] text-cad-textMuted font-mono shrink-0">
      Net:
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} className={`${select} max-w-[130px]`}>
        {first !== undefined && <option value="">{first}</option>}
        {first === undefined && !nets.includes(value) && <option value={value}>{value}</option>}
        {nets.map((n) => (
          <option key={n} value={n}>
            {n}
          </option>
        ))}
      </select>
    </label>
  );

  const part = selection.length === 1 && selection[0].kind === 'footprint' ? pcb.footprints.find((f) => f.id === selection[0].id) : undefined;
  const padCount = useMemo(() => pcb.footprints.reduce((n, f) => n + f.pads.length, 0), [pcb.footprints]);
  const hasSymbols = project.schematic.sheets.some((s) => s.symbols.length > 0);
  const menuButton = 'w-full px-3 py-1.5 text-left hover:bg-cad-subpanel flex items-center gap-2';
  const at = snap(cursor);

  return (
    <div onContextMenu={(e) => e.preventDefault()} className="relative w-full h-full flex flex-col bg-cad-bg overflow-hidden select-none font-sans min-w-0 min-h-0">
      <div role="toolbar" aria-label="Board tools" className="min-h-9 bg-cad-panel border-b border-cad-border px-2 py-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 z-10 shrink-0 text-xs min-w-0">
        <div className="flex flex-wrap items-center gap-1 min-w-0">
          {toolButton('select', 'Select', 'Select and move (S)', Move)}
          {toolButton('pan', 'Pan (H)', 'Pan (H, or drag with the right or middle button)', Hand)}
          {toolButton('route', 'Route', 'Route track (X)', RouteIcon)}
          {toolButton('via', 'Via', 'Place via (V)', CircleDot)}
          {toolButton('zone', 'Zone', 'Draw copper zone (Z)', Square)}
          {toolButton('measure', '', 'Measure a distance (M)', Ruler)}
          {divider}

          <div className="flex items-center space-x-1 bg-cad-subpanel px-1.5 py-0.5 rounded-xs border border-cad-border shrink-0">
            <span className="text-[10px] text-cad-textMuted font-mono">View:</span>
            {viewButton('Top', 'Work on the top copper layer (Page Up)', dimInactive && activeLayer === 'F.Cu', 'bg-[#e05638] text-white', () => {
              changeLayer('F.Cu');
              setDimInactive(true);
              setLayersShown(['F.Cu', 'F.Silkscreen', 'Edge.Cuts'], true);
            })}
            {viewButton('Bottom', 'Work on the bottom copper layer (Page Down)', dimInactive && activeLayer === 'B.Cu', 'bg-blue-600 text-white', () => {
              changeLayer('B.Cu');
              setDimInactive(true);
              setLayersShown(['B.Cu', 'B.Silkscreen', 'Edge.Cuts'], true);
            })}
            {viewButton('Both', 'Show every copper layer at full strength', !dimInactive, 'bg-cad-border text-cad-textHeading font-bold', () => {
              setDimInactive(false);
              setLayersShown([...copperLayers, 'F.Silkscreen', 'B.Silkscreen', 'Edge.Cuts'], true);
            })}
            <button onClick={onSwitchTo3D} title="Inspect in 3D Board Viewer" className="px-2 py-0.5 rounded-xs text-[11px] font-mono font-semibold text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20 transition-colors duration-fast flex items-center gap-1">
              <Box size={11} />
              <span>3D</span>
            </button>
          </div>
          {divider}

          <button onClick={() => void autoRoute()} disabled={routing !== null} title="Route the missing connections" className={button}>
            <Wand2 size={13} className="text-blue-600 dark:text-blue-400" />
            <span>Auto Route</span>
          </button>
          <button onClick={fillZones} title="Fill copper zones (B)" className={button}>
            <Zap size={13} className="text-blue-600 dark:text-blue-400" />
            <span>Fill Zones (B)</span>
          </button>
          <button onClick={onRunDRC} title="Check the board against the design rules (F9)" className={button}>
            <ShieldCheck size={13} />
            <span>DRC</span>
          </button>
          <button onClick={() => setShowFilterBar(!showFilterBar)} aria-pressed={showFilterBar} title="Choose what can be selected" className={`${button} ${showFilterBar ? 'bg-cad-subpanel font-semibold' : ''}`}>
            <Sliders size={13} />
            <span>Filter</span>
          </button>
          <button onClick={() => setShowBoardSetup(true)} title="Board size, layers and design rules" className={button}>
            <Settings size={13} />
            <span>Board Setup</span>
          </button>
        </div>

        {/* The options of the tool have a row of their own, so that the board stays in place when the tool changes */}
        <div className="flex items-center gap-2 h-7 w-full text-xs text-cad-text font-mono min-w-0 overflow-x-auto no-scrollbar">
          <label className="flex items-center gap-1.5 text-[10px] text-cad-textMuted shrink-0">
            Grid:
            <select value={grid} onChange={(e) => changeSettings({ gridSpacingPCB: Number(e.target.value) }, 'Change grid')} className={select}>
              {[...new Set([...GRIDS, grid])].sort((a, b) => a - b).map((g) => (
                <option key={g} value={g}>
                  {g.toFixed(2)} mm
                </option>
              ))}
            </select>
          </label>
          <button
            onClick={() => changeSettings({ snapToGrid: !settings.snapToGrid }, 'Change snapping')}
            title={settings.snapToGrid ? 'Snapping to the grid is on' : 'Snapping to the grid is off'}
            aria-label="Snap to grid"
            aria-pressed={settings.snapToGrid}
            className={settings.snapToGrid ? 'p-1 rounded-xs bg-blue-600 text-white shadow-xs' : iconButton}
          >
            <Magnet size={13} />
          </button>
          {divider}
          <button onClick={() => zoomBy(1.25)} title="Zoom In (+)" aria-label="Zoom in" className={iconButton}>
            <ZoomIn size={13} />
          </button>
          <button onClick={() => zoomBy(0.8)} title="Zoom Out (-)" aria-label="Zoom out" className={iconButton}>
            <ZoomOut size={13} />
          </button>
          <button onClick={fitAll} title="Zoom to Fit Board (Home)" aria-label="Zoom to fit board" className={iconButton}>
            <Maximize2 size={13} />
          </button>
          <button
            onClick={() => setShowAppearance((v) => !v)}
            title="Layers, objects and nets"
            aria-label="Layers, objects and nets"
            aria-pressed={showAppearance}
            className={showAppearance ? 'p-1 rounded-xs bg-blue-600 text-white shadow-xs' : iconButton}
          >
            <Layers size={13} />
          </button>
          {(tool === 'route' || tool === 'via' || tool === 'zone') && divider}
          {tool === 'route' && (
            <>
              <div className="flex items-center space-x-1 bg-cad-subpanel px-1.5 py-0.5 rounded-xs border border-cad-border shrink-0">
                <span className="text-[10px] text-cad-textMuted font-mono">Mode:</span>
                {(['45', '90', 'free'] as RoutingMode[]).map((m) => (
                  <button
                    key={m}
                    onClick={() => setMode(m)}
                    aria-pressed={mode === m}
                    disabled={pairMode && m !== '45'}
                    className={`px-1.5 py-0.5 rounded-xs text-[11px] font-mono transition-colors duration-fast disabled:opacity-40 ${mode === m || (pairMode && m === '45') ? 'bg-cad-border text-cad-textHeading font-semibold' : 'text-cad-text hover:bg-cad-surfaceHover'}`}
                  >
                    {m === '45' ? '45°' : m === '90' ? '90°' : 'Free'}
                  </button>
                ))}
              </div>
              <label className="flex items-center gap-1 bg-cad-subpanel px-1.5 py-0.5 rounded-xs border border-cad-border text-[10px] text-cad-textMuted font-mono shrink-0">
                Width:
                <select
                  value={widthPreset}
                  onChange={(e) => {
                    const next = e.target.value === 'netclass' ? 'netclass' : Number(e.target.value);
                    setWidthPreset(next);
                    if (draft && typeof next === 'number') setDraft({ ...draft, width: next });
                  }}
                  className={select}
                >
                  <option value="netclass">NetClass (Auto)</option>
                  {WIDTHS.filter(([w]) => w >= rules.minTrackWidth).map(([w, name]) => (
                    <option key={w} value={w}>
                      {w.toFixed(2)} mm ({name})
                    </option>
                  ))}
                </select>
              </label>
              <button
                onClick={() => {
                  if (draft) commitRoute(draft);
                  setPairMode(!pairMode);
                }}
                title="Route both halves of a differential pair together"
                aria-pressed={pairMode}
                className={`px-2 py-0.5 rounded-xs text-xs flex items-center gap-1 font-mono border transition-colors duration-fast shrink-0 ${pairMode ? 'bg-purple-600 text-white border-purple-400 font-bold' : 'bg-cad-panel text-cad-text border-cad-border hover:bg-cad-surfaceHover'}`}
              >
                <Activity size={13} />
                <span>Diff Pair</span>
              </button>
            </>
          )}
          {tool === 'via' && netSelect(viaNet, setViaNet, 'Net of new vias', 'From the copper below')}
          {tool === 'zone' && netSelect(zoneNet, setZoneNet, 'Net of the new zone')}
        </div>
      </div>

      {showFilterBar && (
        <div className="h-7 bg-cad-panel border-b border-cad-border px-3 flex items-center gap-4 text-[11px] text-cad-textMuted z-10 shrink-0 overflow-x-auto no-scrollbar">
          <span className="font-semibold text-cad-text flex items-center gap-1 shrink-0">
            <Sliders size={11} /> Selection Filter:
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

      <div className="flex-1 flex overflow-hidden relative min-w-0 min-h-0">
        <div
          ref={canvas.containerRef}
          data-testid="pcb-canvas"
          data-view={`${view.zoom},${view.panX},${view.panY}`}
          tabIndex={-1}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={cancelGesture}
          onDoubleClick={onDoubleClick}
          className={`flex-1 h-full relative overflow-hidden min-w-0 min-h-0 touch-none outline-none ${
            gesture?.kind === 'pan' ? 'cursor-grabbing' : tool === 'pan' ? 'cursor-grab' : tool === 'select' ? 'cursor-default' : 'cursor-crosshair'
          }`}
        >
          <canvas ref={canvasRef} className="absolute inset-0 w-full h-full" />
          <canvas ref={overlayRef} className="absolute inset-0 w-full h-full pointer-events-none" />

          <div className="absolute top-3 left-4 right-4 z-20 space-y-2 pointer-events-none">
            {problem && (
              <div role="alert" className="bg-red-600 text-white px-3 py-1.5 rounded text-xs font-mono flex items-center justify-between gap-3 shadow-lg border border-red-500 pointer-events-auto">
                <span className="flex items-center gap-2">
                  <AlertTriangle size={14} className="shrink-0" />
                  {problem}
                </span>
                <button onPointerDown={(e) => e.stopPropagation()} onClick={() => setProblem(null)} className="px-2 py-0.5 bg-black/30 hover:bg-black/50 rounded font-semibold text-[11px] transition-colors">
                  Dismiss
                </button>
              </div>
            )}
            {draft && (
              <div className="w-fit max-w-full bg-cad-panel border border-blue-500/50 text-cad-text px-3 py-1.5 rounded text-xs font-mono flex flex-wrap items-center gap-x-3 shadow-md">
                <span className="flex items-center gap-1.5 text-blue-600 dark:text-blue-400 font-bold">
                  <RouteIcon size={14} /> {draft.netName}
                  {draft.pair && ` + ${draft.pair.netName}`} on {draft.layer}, {draft.width.toFixed(2)} mm
                </span>
                <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                  {draftLength([...draft.tracks, ...leg], draft.netName).toFixed(2)} mm
                  {draft.pair && `, skew ${Math.abs(draftLength([...draft.tracks, ...leg], draft.netName) - draftLength([...draft.tracks, ...leg], draft.pair.netName)).toFixed(2)} mm`}
                </span>
                {legProblem ? (
                  <span className="text-red-600 dark:text-red-400 text-[11px]">{legProblem}</span>
                ) : (
                  <span className="text-cad-textMuted text-[11px]">V: via and other side, \: other corner, Backspace: step back, Esc: end here</span>
                )}
              </div>
            )}
            {tool === 'zone' && (
              <div className="w-fit max-w-full bg-cad-panel border border-emerald-500/50 text-cad-text px-3 py-1.5 rounded text-xs font-mono flex flex-wrap items-center gap-x-3 shadow-md">
                <span className="text-emerald-600 dark:text-emerald-400 font-bold">
                  Zone for {zoneNet} on {copperLayer}: {zonePoints.length} corners
                </span>
                <span className="text-cad-textMuted text-[11px]">Click to add a corner, Enter or double click to finish, Esc to cancel</span>
              </div>
            )}
            {tool === 'measure' && ruler && (
              <div className="w-fit bg-cad-panel border border-amber-500/50 text-cad-text px-3 py-1.5 rounded text-xs font-mono shadow-md">
                {(() => {
                  const end = ruler.to ?? target;
                  const [dx, dy] = [end.x - ruler.from.x, end.y - ruler.from.y];
                  return `${Math.hypot(dx, dy).toFixed(3)} mm   X ${Math.abs(dx).toFixed(3)}   Y ${Math.abs(dy).toFixed(3)}`;
                })()}
              </div>
            )}
          </div>

          {pcb.footprints.length === 0 && (
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
              <div className="text-xs text-cad-textMuted bg-cad-panel/90 border border-cad-border rounded px-4 py-3 text-center space-y-2 pointer-events-auto max-w-xs" onPointerDown={(e) => e.stopPropagation()}>
                <p>{hasSymbols ? 'The parts of the schematic are not on this board yet.' : 'Place parts in the schematic first, then bring them onto the board.'}</p>
                {hasSymbols && (
                  <button onClick={onSyncBoard} className="px-3 py-1 bg-blue-600 hover:bg-blue-500 text-white rounded-xs font-semibold inline-flex items-center gap-1.5">
                    <RefreshCw size={12} /> Update PCB from Schematic (F8)
                  </button>
                )}
              </div>
            </div>
          )}

          {routing && (
            <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/30 cursor-wait" onPointerDown={(e) => e.stopPropagation()}>
              <div role="status" className="bg-cad-panel border border-cad-border rounded shadow-xl p-4 w-72 text-xs text-cad-text space-y-3">
                <div className="font-semibold text-cad-textHeading">Routing the board</div>
                <div className="h-1.5 bg-cad-subpanel rounded overflow-hidden">
                  <div className="h-full bg-blue-600 transition-all" style={{ width: `${Math.round((100 * routing.done) / Math.max(1, routing.total))}%` }} />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-cad-textMuted truncate">
                    Pass {routing.attempt}: {routing.netName}
                  </span>
                  <button onClick={() => (cancelRouting.current = true)} className={button}>
                    Cancel
                  </button>
                </div>
              </div>
            </div>
          )}

          {part && (
            <div className="absolute bottom-3 left-4 z-20 bg-cad-panel/95 border border-cad-border text-cad-text px-3 py-2 rounded shadow-lg text-xs font-mono max-w-sm pointer-events-none">
              <div className="flex items-center justify-between gap-3 border-b border-cad-border pb-1 mb-1.5">
                <span className="font-bold text-blue-600 dark:text-blue-400 flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-blue-500" />
                  {part.reference} ({part.value})
                </span>
                <span className="text-[10px] text-cad-textMuted">
                  {part.layer} • {part.rotation}°
                </span>
              </div>
              <div className="text-[11px] text-cad-textMuted mb-1 truncate">
                Package: <span className="text-cad-text font-semibold">{part.footprintDefId.split(':').pop()}</span>
              </div>
              <div className="text-[10px] text-cad-textMuted">
                Pos: ({part.x.toFixed(2)}, {part.y.toFixed(2)}) mm • {part.pads.length} Pads
              </div>
              {part.pads.length > 0 && (
                <div className="mt-1 pt-1 border-t border-cad-border/60 flex flex-wrap gap-1 max-h-16 overflow-hidden">
                  {part.pads.slice(0, 8).map((pad) => (
                    <span key={pad.id} className="px-1 bg-cad-subpanel border border-cad-border rounded text-[9px]">
                      {pad.number}: <span className={pad.netName ? 'text-emerald-600 dark:text-emerald-400 font-bold' : 'text-cad-textMuted'}>{pad.netName || 'NC'}</span>
                    </span>
                  ))}
                  {part.pads.length > 8 && <span className="text-[9px] text-cad-textMuted self-center">+{part.pads.length - 8} more</span>}
                </div>
              )}
            </div>
          )}
        </div>

        {showAppearance && (
          <aside className="w-60 h-full bg-cad-panel shrink-0 z-10 flex flex-col min-w-0 overflow-hidden">
            <AppearancePanel
              pcb={pcb}
              unrouted={ratsnest}
              activeLayer={activeLayer}
              onSelectActiveLayer={changeLayer}
              isLayerVisible={layerVisible}
              onSetLayersVisible={setLayersShown}
              objectVisibility={objects}
              onToggleObjectVisibility={(id) => setObjects((prev) => ({ ...prev, [id]: prev[id] === false }))}
              dimInactiveLayers={dimInactive}
              onToggleDimInactiveLayers={() => setDimInactive((v) => !v)}
              highlightedNet={highlightedNet}
              onSelectHighlightNet={setHighlightedNet}
            />
          </aside>
        )}
      </div>

      <footer className="h-6 bg-cad-subpanel border-t border-cad-border px-3 flex items-center justify-between gap-4 text-[11px] font-mono text-cad-textMuted shrink-0 min-w-0 overflow-x-auto no-scrollbar whitespace-nowrap">
        <div className="flex items-center space-x-4">
          <span>Pads: {padCount}</span>
          <span>Vias: {pcb.vias.length}</span>
          <span>Tracks: {pcb.tracks.length}</span>
          <span data-testid="unrouted" className={ratsnest.length > 0 ? 'text-amber-600 dark:text-amber-400 font-semibold' : ''}>
            Unrouted: {ratsnest.length}
          </span>
          {fillIsOld && (
            <button onClick={fillZones} className="text-amber-600 dark:text-amber-400 font-semibold underline">
              Copper zones are out of date. Fill them (B)
            </button>
          )}
          {highlightedNet && <span className="text-blue-600 dark:text-blue-400 font-semibold">Net: {highlightedNet}</span>}
          {has && <span className="text-blue-600 dark:text-blue-400 font-semibold">Selected: {selection.length}</span>}
        </div>
        <div className="flex items-center space-x-3">
          <span>
            X: {at.x.toFixed(2)} Y: {at.y.toFixed(2)} mm
          </span>
          <span>Zoom: {Math.round((view.zoom / 3.78) * 100)}%</span>
        </div>
      </footer>

      {menu && (
        <div role="menu" style={{ top: menu.y, left: menu.x }} onClick={() => setMenu(null)} className="fixed z-50 bg-cad-panel border border-cad-border rounded shadow-xl py-1 text-xs text-cad-text font-medium min-w-[190px]">
          {has ? (
            <>
              <button role="menuitem" onClick={rotate} className={menuButton}>
                <RotateCw size={13} /> Rotate 90° (R)
              </button>
              <button role="menuitem" onClick={flip} className={menuButton}>
                <FlipHorizontal size={13} /> Flip Side (F)
              </button>
              <div className="h-px bg-cad-border my-1" />
              <button role="menuitem" onClick={remove} className={`${menuButton} text-red-600 dark:text-red-400`}>
                <Trash2 size={13} /> Delete (Del)
              </button>
            </>
          ) : (
            <>
              <button role="menuitem" onClick={fillZones} className={menuButton}>
                <Zap size={13} /> Fill Zones (B)
              </button>
              <button role="menuitem" onClick={fitAll} className={menuButton}>
                <Maximize2 size={13} /> Zoom to Fit (Home)
              </button>
            </>
          )}
        </div>
      )}

      {/* Opened anew every time, so that it starts from the project as it is now */}
      {showBoardSetup && <BoardSetupModal project={project} onClose={() => setShowBoardSetup(false)} onSave={onUpdateProject} />}
    </div>
  );
};
