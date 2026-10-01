/**
 * FloZ EDA - Ultimate Professional Interactive PCB Layout Editor
 * KiCad-class high-performance 2D multi-layer canvas layout engine with 45°/90° interactive routing,
 * automatic via placement with layer switching, copper zones with obstacle avoidance,
 * appearance management, real-time status bar, and CAD ergonomics.
 */

import React, { useRef, useEffect, useState, useCallback } from 'react';
import {
  ApexProject,
  Point2D,
  PCBLayerId,
  PCBTrackSegment,
  PCBVia,
  PCBZone,
  PCBFootprintInstance,
  DesignRules,
} from '@core/types';
import { RatsnestGenerator, RatsnestLine } from '@core/pcb/ratsnest';
import { InteractiveRouter, RouteSegment, RoutingMode } from '@core/routing/router';
import { ZoneEngine } from '@core/pcb/zoneEngine';
import { PCBViewportHelper } from '@core/pcb/pcbViewportHelper';
import { STANDARD_PCB_LAYERS, LayerManagerUtils } from '@core/pcb/layers';
import { AppearancePanel } from './AppearancePanel';
import { BoardSetupModal } from './BoardSetupModal';
import { PropertiesPanel } from '../../ui/PropertiesPanel';
import { eventBus } from '@core/models/eventBus';
import { ZoneToolFSM } from '@core/pcb/zoneToolFSM';
import { CADDrawingEngine } from '@core/pcb/cadDrawingTools';
import { PCBTrackAttachmentHelper } from '@core/pcb/trackAttachmentHelper';
import { AutoPlacer } from '@core/pcb/autoPlacer';
import {
  Move,
  Hand,
  RotateCw,
  Trash2,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Route as RouteIcon,
  CircleDot,
  Layers,
  Box,
  Ruler,
  Eye,
  EyeOff,
  Square,
  Settings,
  Zap,
  Sliders,
  Lock,
  Unlock,
  FlipHorizontal,
  Copy,
  Activity,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import { AppThemeId, getCanvasColors } from '../../theme/themeManager';

interface Props {
  project: ApexProject;
  onUpdateProject: (updater: (prev: ApexProject) => ApexProject, actionName?: string) => void;
  onRunDRC: () => void;
  onSwitchTo3D?: () => void;
  theme?: AppThemeId;
}

type PCBTool = 'select' | 'pan' | 'route' | 'via' | 'zone' | 'measure';

export const PCBEditor: React.FC<Props> = ({ project, onUpdateProject, onRunDRC, onSwitchTo3D, theme = 'high-contrast' }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [canvasDimensions, setCanvasDimensions] = useState<{ width: number; height: number }>({ width: 0, height: 0 });

  // Viewport Transform & Top-Down 2D Camera Initialization
  const initialFit = PCBViewportHelper.calculatePCBFitView(
    typeof window !== 'undefined' ? Math.max(600, window.innerWidth - 650) : 800,
    typeof window !== 'undefined' ? Math.max(400, window.innerHeight - 150) : 600,
    project.pcb
  );
  const [zoom, setZoom] = useState<number>(initialFit.zoom);
  const [pan, setPan] = useState<Point2D>(initialFit.pan);
  const [activeTool, setActiveTool] = useState<PCBTool>('select');
  const [activeLayer, setActiveLayer] = useState<PCBLayerId>('F.Cu');

  // Auto-generate board outline and sensible placement if none exists yet
  useEffect(() => {
    if (!project.pcb.boardOutline || project.pcb.boardOutline.length < 3) {
      const activeSheet = project.schematic.sheets.find((s) => s.id === project.schematic.activeSheetId) || project.schematic.sheets[0];
      const hasPhysicalSymbols = activeSheet?.symbols.some((s) => !s.reference.startsWith('#'));
      if (hasPhysicalSymbols) {
        const placed = AutoPlacer.placeComponents(project);
        onUpdateProject(() => placed, 'Auto Generate Board');
      }
    }
  }, [project.metadata.id]);

  const hasAutoFittedRef = useRef<boolean>(false);
  const prevProjectIdRef = useRef<string>(project.metadata.id);

  // Re-fit view handler (top-down view centered on board)
  const handleFitToBoard = useCallback(() => {
    const canvas = canvasRef.current;
    const w = canvas?.parentElement?.clientWidth || canvasDimensions.width || 800;
    const h = canvas?.parentElement?.clientHeight || canvasDimensions.height || 600;
    if (w > 0 && h > 0) {
      const fit = PCBViewportHelper.calculatePCBFitView(w, h, project.pcb);
      setPan(fit.pan);
      setZoom(fit.zoom);
    }
  }, [project.pcb, canvasDimensions.width, canvasDimensions.height]);

  // Center-based Zoom In/Out handler for toolbar buttons
  const handleZoomByFactor = useCallback((factor: number) => {
    const canvas = canvasRef.current;
    const w = canvas?.parentElement?.clientWidth || canvasDimensions.width || 800;
    const h = canvas?.parentElement?.clientHeight || canvasDimensions.height || 600;
    const centerX = w / 2;
    const centerY = h / 2;
    setZoom((prevZoom) => {
      const newZoom = Math.max(1.5, Math.min(35.0, prevZoom * factor));
      setPan((prevPan) => ({
        x: centerX - (centerX - prevPan.x) * (newZoom / prevZoom),
        y: centerY - (centerY - prevPan.y) * (newZoom / prevZoom),
      }));
      return newZoom;
    });
  }, [canvasDimensions.width, canvasDimensions.height]);

  // Responsive Canvas Resize Observer (detects sidebar toggle, right dock resize, window changes)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !canvas.parentElement) return;
    const parent = canvas.parentElement;

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          const w = Math.round(width);
          const h = Math.round(height);

          setCanvasDimensions((prev) => {
            if (!hasAutoFittedRef.current) {
              const fit = PCBViewportHelper.calculatePCBFitView(w, h, project.pcb);
              setPan(fit.pan);
              setZoom(fit.zoom);
              hasAutoFittedRef.current = true;
            } else if (prev.width > 0 && prev.height > 0) {
              const deltaW = w - prev.width;
              const deltaH = h - prev.height;
              setPan((p) => ({ x: p.x + deltaW / 2, y: p.y + deltaH / 2 }));
            }
            return { width: w, height: h };
          });
        }
      }
    });
    observer.observe(parent);
    return () => observer.disconnect();
  }, [project.pcb]);

  // Re-fit view if project changes (e.g. project load, ECO forward sync)
  useEffect(() => {
    if (prevProjectIdRef.current !== project.metadata.id) {
      prevProjectIdRef.current = project.metadata.id;
      const canvas = canvasRef.current;
      const w = canvas?.parentElement?.clientWidth || canvasDimensions.width || 800;
      const h = canvas?.parentElement?.clientHeight || canvasDimensions.height || 600;
      if (w > 0 && h > 0) {
        const fit = PCBViewportHelper.calculatePCBFitView(w, h, project.pcb);
        setPan(fit.pan);
        setZoom(fit.zoom);
      }
    }
  }, [project.metadata.id, project.pcb, canvasDimensions.width, canvasDimensions.height]);

  // Routing Configuration
  const [routingMode, setRoutingMode] = useState<RoutingMode>('45');
  const [routingPosture, setRoutingPosture] = useState<0 | 1>(0);
  const [trackWidthPreset, setTrackWidthPreset] = useState<number | 'netclass'>('netclass');
  const [customTrackWidth, setCustomTrackWidth] = useState<number>(0.25);
  const [isDiffPairMode, setIsDiffPairMode] = useState<boolean>(false);
  const [diffPairGap, setDiffPairGap] = useState<number>(0.2);

  // Selection Filters
  const [showFilterBar, setShowFilterBar] = useState<boolean>(false);
  const [selectionFilter, setSelectionFilter] = useState({
    footprints: true,
    tracks: true,
    vias: true,
    zones: true,
    dimensions: true,
    texts: true,
  });

  // Grid Configuration
  const [gridSpacing, setGridSpacing] = useState<number>(0.5);
  const [snapEnabled, setSnapEnabled] = useState<boolean>(true);

  // Layer & Object Visibility
  const [layerVisibility, setLayerVisibility] = useState<Record<string, boolean>>({
    'F.Cu': true,
    'B.Cu': true,
    'In1.Cu': true,
    'In2.Cu': true,
    'F.Silkscreen': true,
    'B.Silkscreen': true,
    'F.Mask': true,
    'B.Mask': true,
    'Edge.Cuts': true,
    'F.Courtyard': true,
    'B.Courtyard': true,
    'F.Fab': true,
    'B.Fab': true,
  });

  const [objectVisibility, setObjectVisibility] = useState<Record<string, boolean>>({
    footprints: true,
    pads: true,
    tracks: true,
    vias: true,
    zones: true,
    ratsnest: true,
    silkscreen: true,
    courtyard: true,
    dimensions: true,
    texts: true,
    outline: true,
  });

  const [dimInactiveLayers, setDimInactiveLayers] = useState<boolean>(false);
  const [highlightedNet, setHighlightedNet] = useState<string | null>(null);

  // Selection state
  const pcb = project.pcb;
  const [selectedFootprintId, setSelectedFootprintId] = useState<string | null>(null);
  const selectedFootprint = pcb.footprints.find((f) => f.id === selectedFootprintId);
  const [selectedTrackId, setSelectedTrackId] = useState<string | null>(null);
  const [selectedViaId, setSelectedViaId] = useState<string | null>(null);
  const [selectedZoneId, setSelectedZoneId] = useState<string | null>(null);
  const [multiSelectedFootprintIds, setMultiSelectedFootprintIds] = useState<string[]>([]);

  // Drag & Box Select
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [dragOffset, setDragOffset] = useState<Point2D>({ x: 0, y: 0 });
  const [boxSelectStart, setBoxSelectStart] = useState<Point2D | null>(null);
  const [boxSelectCurrent, setBoxSelectCurrent] = useState<Point2D | null>(null);

  // In-progress Route State
  const [routeStart, setRouteStart] = useState<Point2D | null>(null);
  const [routeStartPad, setRouteStartPad] = useState<{ footprint: PCBFootprintInstance; pad: any; worldPos: Point2D; netName: string } | null>(null);
  const [hoverPad, setHoverPad] = useState<{ footprint: PCBFootprintInstance; pad: any; worldPos: Point2D; netName: string } | null>(null);
  const [routeNetName, setRouteNetName] = useState<string>('Default');
  const [routeError, setRouteError] = useState<{ message: string; x: number; y: number } | null>(null);
  const [hoverPos, setHoverPos] = useState<Point2D>({ x: 0, y: 0 });

  // In-progress Zone State
  const [zonePoints, setZonePoints] = useState<Point2D[]>([]);

  // Measurement State
  const [measureStart, setMeasureStart] = useState<Point2D | null>(null);

  // Modal Dialogs & Side Panels
  const [showBoardSetup, setShowBoardSetup] = useState<boolean>(false);
  const [showLeftInspector, setShowLeftInspector] = useState<boolean>(false);
  const [showRightAppearance, setShowRightAppearance] = useState<boolean>(true);

  // Context Menu
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; footprintId?: string } | null>(null);

  // Active Effective Track Width
  const getActiveTrackWidth = useCallback((): number => {
    if (trackWidthPreset === 'netclass') {
      const netClass = project.designRules.customNetClasses[routeNetName] || project.designRules.defaultNetClass;
      return netClass.trackWidth || 0.25;
    }
    return typeof trackWidthPreset === 'number' ? trackWidthPreset : customTrackWidth;
  }, [trackWidthPreset, customTrackWidth, project.designRules, routeNetName]);

  // Snapping function
  const snapToGrid = useCallback(
    (val: number, step = gridSpacing): number => {
      if (!snapEnabled) return val;
      return Math.round(val / step) * step;
    },
    [gridSpacing, snapEnabled]
  );

  const screenToWorld = useCallback(
    (sx: number, sy: number): Point2D => ({
      x: (sx - pan.x) / zoom,
      y: (sy - pan.y) / zoom,
    }),
    [pan, zoom]
  );

  const worldToScreen = useCallback(
    (wx: number, wy: number): Point2D => ({
      x: wx * zoom + pan.x,
      y: wy * zoom + pan.y,
    }),
    [pan, zoom]
  );

  // Generate real-time Ratsnest Airwires
  const ratsnestLines = RatsnestGenerator.generate(pcb);

  // -----------------------------------------------------------------
  // MAIN MULTI-LAYER 2D CANVAS RENDER ENGINE
  // -----------------------------------------------------------------
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const width = canvas.parentElement?.clientWidth || 800;
    const height = canvas.parentElement?.clientHeight || 600;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }

    const colors = getCanvasColors(theme);
    const isLight = colors.isLight;

    // 1. Dark CAD Background
    ctx.fillStyle = colors.canvasBg;
    ctx.fillRect(0, 0, width, height);

    // 2. High-Performance Adaptive Dot Grid
    const startWorld = screenToWorld(0, 0);
    const endWorld = screenToWorld(width, height);
    const gridPx = gridSpacing * zoom;
    const step = gridPx < 6 ? gridSpacing * 5 : gridPx < 12 ? gridSpacing * 2 : gridSpacing;
    const minGridX = Math.floor(startWorld.x / step) * step;
    const maxGridX = Math.ceil(endWorld.x / step) * step;
    const minGridY = Math.floor(startWorld.y / step) * step;
    const maxGridY = Math.ceil(endWorld.y / step) * step;

    ctx.fillStyle = colors.gridColor;
    for (let gx = minGridX; gx <= maxGridX; gx += step) {
      for (let gy = minGridY; gy <= maxGridY; gy += step) {
        const sp = worldToScreen(gx, gy);
        ctx.fillRect(sp.x - 0.5, sp.y - 0.5, 1, 1);
      }
    }

    // 3. Render Board Outline (Edge.Cuts) & Physical PCB Substrate
    if (layerVisibility['Edge.Cuts'] !== false && objectVisibility.outline !== false && pcb.boardOutline.length >= 3) {
      // 3a. PCB Physical Substrate (FR4 / Solder Mask dark green tint)
      ctx.fillStyle = isLight ? 'rgba(22, 101, 52, 0.12)' : 'rgba(13, 36, 22, 0.7)';
      ctx.beginPath();
      const first = worldToScreen(pcb.boardOutline[0].x, pcb.boardOutline[0].y);
      ctx.moveTo(first.x, first.y);
      for (let i = 1; i < pcb.boardOutline.length; i++) {
        const pt = worldToScreen(pcb.boardOutline[i].x, pcb.boardOutline[i].y);
        ctx.lineTo(pt.x, pt.y);
      }
      ctx.closePath();
      ctx.fill();

      // 3b. Crisp Edge.Cuts Outline
      ctx.strokeStyle = '#eab308'; // Edge.Cuts Yellow
      ctx.lineWidth = Math.max(1.8, 0.28 * zoom);
      ctx.stroke();

      // 3c. Mounting Holes & Cutouts (with Copper Annular Ring)
      pcb.graphics.forEach((g) => {
        if (g.layer === 'Edge.Cuts' && g.type === 'circle' && g.x !== undefined && g.y !== undefined && g.radius) {
          const sp = worldToScreen(g.x, g.y);
          const r = g.radius * zoom;
          const padWidth = Math.max(2.5, 0.8 * zoom);

          // Outer Gold Copper Annular Pad
          ctx.fillStyle = '#f59e0b';
          ctx.beginPath();
          ctx.arc(sp.x, sp.y, r + padWidth, 0, Math.PI * 2);
          ctx.fill();

          // Inner Drill Hole cutout (showing dark canvas background)
          ctx.fillStyle = colors.canvasBg;
          ctx.beginPath();
          ctx.arc(sp.x, sp.y, r, 0, Math.PI * 2);
          ctx.fill();

          // Technical border
          ctx.strokeStyle = '#eab308';
          ctx.lineWidth = 1.2;
          ctx.stroke();

          // Drill center crosshairs at higher zoom
          if (zoom > 4.0) {
            ctx.strokeStyle = '#64748b';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(sp.x - r * 0.6, sp.y);
            ctx.lineTo(sp.x + r * 0.6, sp.y);
            ctx.moveTo(sp.x, sp.y - r * 0.6);
            ctx.lineTo(sp.x, sp.y + r * 0.6);
            ctx.stroke();
          }
        }
      });
    }

    // 4. Render Copper Pour Zones (F.Cu / B.Cu / Inner)
    if (objectVisibility.zones !== false) {
      pcb.zones.forEach((zone) => {
        if (layerVisibility[zone.layer] === false) return;

        const isLayerActive = activeLayer === zone.layer;
        const opacity = dimInactiveLayers && !isLayerActive ? 0.15 : 0.35;
        const color = zone.layer === 'F.Cu' ? `rgba(224, 86, 56, ${opacity})` : `rgba(59, 130, 246, ${opacity})`;

        if (zone.isFilled && zone.points.length >= 3) {
          ctx.fillStyle = color;
          ctx.beginPath();
          const p0 = worldToScreen(zone.points[0].x, zone.points[0].y);
          ctx.moveTo(p0.x, p0.y);
          for (let i = 1; i < zone.points.length; i++) {
            const pt = worldToScreen(zone.points[i].x, zone.points[i].y);
            ctx.lineTo(pt.x, pt.y);
          }
          ctx.closePath();
          ctx.fill();

          ctx.strokeStyle = zone.layer === 'F.Cu' ? '#e05638' : '#3b82f6';
          ctx.lineWidth = 1;
          ctx.setLineDash([4, 4]);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      });
    }

    // 5. In-progress Zone Drawing Outline
    if (activeTool === 'zone' && zonePoints.length > 0) {
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      const p0 = worldToScreen(zonePoints[0].x, zonePoints[0].y);
      ctx.moveTo(p0.x, p0.y);
      for (let i = 1; i < zonePoints.length; i++) {
        const pt = worldToScreen(zonePoints[i].x, zonePoints[i].y);
        ctx.lineTo(pt.x, pt.y);
      }
      const cur = worldToScreen(hoverPos.x, hoverPos.y);
      ctx.lineTo(cur.x, cur.y);
      ctx.stroke();
      ctx.setLineDash([]);

      zonePoints.forEach((p) => {
        const sp = worldToScreen(p.x, p.y);
        ctx.fillStyle = '#38bdf8';
        ctx.fillRect(sp.x - 3, sp.y - 3, 6, 6);
      });
    }

    // 6. Render Ratsnest Airwires
    if (layerVisibility['Ratsnest'] !== false && objectVisibility.ratsnest !== false) {
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 2]);

      ratsnestLines.forEach((rat) => {
        if (highlightedNet && rat.netName !== highlightedNet) return;

        const p1 = worldToScreen(rat.x1, rat.y1);
        const p2 = worldToScreen(rat.x2, rat.y2);
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.stroke();
      });
      ctx.setLineDash([]);
    }

    // 7. Render Bottom Copper Tracks (B.Cu)
    if (layerVisibility['B.Cu'] !== false && objectVisibility.tracks !== false) {
      const isLayerActive = activeLayer === 'B.Cu';
      const isDimmed = dimInactiveLayers && !isLayerActive;

      ctx.lineCap = 'round';
      pcb.tracks.forEach((track) => {
        if (track.layer === 'B.Cu') {
          const isNetHighlighted = highlightedNet && track.netName === highlightedNet;
          ctx.strokeStyle = isNetHighlighted ? '#60a5fa' : isDimmed ? 'rgba(59, 130, 246, 0.25)' : '#3b82f6';
          ctx.lineWidth = Math.max(2, track.width * zoom);
          const p1 = worldToScreen(track.x1, track.y1);
          const p2 = worldToScreen(track.x2, track.y2);
          ctx.beginPath();
          ctx.moveTo(p1.x, p1.y);
          ctx.lineTo(p2.x, p2.y);
          ctx.stroke();
        }
      });
    }

    // 8. Render Top Copper Tracks (F.Cu)
    if (layerVisibility['F.Cu'] !== false && objectVisibility.tracks !== false) {
      const isLayerActive = activeLayer === 'F.Cu';
      const isDimmed = dimInactiveLayers && !isLayerActive;

      ctx.lineCap = 'round';
      pcb.tracks.forEach((track) => {
        if (track.layer === 'F.Cu') {
          const isNetHighlighted = highlightedNet && track.netName === highlightedNet;
          ctx.strokeStyle = isNetHighlighted ? '#fb923c' : isDimmed ? 'rgba(224, 86, 56, 0.25)' : '#e05638';
          ctx.lineWidth = Math.max(2, track.width * zoom);
          const p1 = worldToScreen(track.x1, track.y1);
          const p2 = worldToScreen(track.x2, track.y2);
          ctx.beginPath();
          ctx.moveTo(p1.x, p1.y);
          ctx.lineTo(p2.x, p2.y);
          ctx.stroke();
        }
      });
    }

    // 9. Render Through-Hole Vias
    if (objectVisibility.vias !== false) {
      pcb.vias.forEach((via) => {
        const isNetHighlighted = highlightedNet && via.netName === highlightedNet;
        const sp = worldToScreen(via.x, via.y);
        const outerR = (via.diameter / 2) * zoom;
        const drillR = (via.drillDiameter / 2) * zoom;

        // Copper Annular Ring
        ctx.fillStyle = isNetHighlighted ? '#fbbf24' : '#eab308';
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, outerR, 0, Math.PI * 2);
        ctx.fill();

        // Drill Hole
        ctx.fillStyle = isLight ? '#f8fafc' : '#111418';
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, drillR, 0, Math.PI * 2);
        ctx.fill();
      });
    }

    // 10. Render Component Footprints, Pads, Silkscreen & Courtyards
    if (objectVisibility.footprints !== false) {
      pcb.footprints.forEach((fp) => {
        const isSelected = selectedFootprintId === fp.id || multiSelectedFootprintIds.includes(fp.id);
        const rad = (fp.rotation * Math.PI) / 180;
        const cosR = Math.cos(rad);
        const sinR = Math.sin(rad);

        // Render Pads
        if (objectVisibility.pads !== false) {
          fp.pads.forEach((pad) => {
            const rx = pad.x * cosR - pad.y * sinR;
            const ry = pad.x * sinR + pad.y * cosR;
            const padCenter = worldToScreen(fp.x + rx, fp.y + ry);

            const padW = pad.width * zoom;
            const padH = pad.height * zoom;

            ctx.save();
            ctx.translate(padCenter.x, padCenter.y);
            ctx.rotate(rad);

            const isPadNetHighlighted = highlightedNet && pad.netName === highlightedNet;

            // Copper Pad Fill
            ctx.fillStyle = isPadNetHighlighted
              ? '#fbbf24'
              : pad.type === 'through_hole'
              ? '#22c55e'
              : fp.layer === 'F.Cu'
              ? '#e05638'
              : '#3b82f6';

            if (pad.shape === 'roundrect' || pad.shape === 'rect') {
              ctx.fillRect(-padW / 2, -padH / 2, padW, padH);
            } else {
              ctx.beginPath();
              ctx.arc(0, 0, padW / 2, 0, Math.PI * 2);
              ctx.fill();
            }

            // Selection highlight on all pads of selected footprint
            if (isSelected) {
              ctx.strokeStyle = '#38bdf8';
              ctx.lineWidth = Math.max(1.5, 0.25 * zoom);
              if (pad.shape === 'circle') {
                ctx.beginPath();
                ctx.arc(0, 0, padW / 2 + 1, 0, Math.PI * 2);
                ctx.stroke();
              } else {
                ctx.strokeRect(-padW / 2 - 1, -padH / 2 - 1, padW + 2, padH + 2);
              }
            }

            // Drill hole for through-hole pads
            if (pad.type === 'through_hole' && pad.drillDiameter) {
              ctx.fillStyle = isLight ? '#f8fafc' : '#111418';
              ctx.beginPath();
              ctx.arc(0, 0, (pad.drillDiameter / 2) * zoom, 0, Math.PI * 2);
              ctx.fill();
            }

            // Pad Number Text
            if (zoom > 3.5) {
              ctx.fillStyle = '#ffffff';
              ctx.font = `600 ${Math.max(8, 1.8 * zoom)}px 'JetBrains Mono', monospace`;
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText(pad.number, 0, 0);
            }

            ctx.restore();
          });
        }

        // Full Silkscreen Graphic Outlines (rects, lines, circles, arcs, texts)
        if (layerVisibility['F.Silkscreen'] !== false && objectVisibility.silkscreen !== false) {
          ctx.strokeStyle = isLight ? '#0f172a' : '#f8fafc';
          ctx.lineWidth = Math.max(1, 0.15 * zoom);
          const sp = worldToScreen(fp.x, fp.y);

          ctx.save();
          ctx.translate(sp.x, sp.y);
          ctx.rotate(rad);

          fp.shapes.forEach((shape) => {
            if (shape.layer === 'F.Silkscreen' || shape.layer === 'B.Silkscreen') {
              if (shape.type === 'rect' && shape.width && shape.height) {
                const sx = (shape.x || 0) * zoom;
                const sy = (shape.y || 0) * zoom;
                ctx.strokeRect(sx - (shape.width / 2) * zoom, sy - (shape.height / 2) * zoom, shape.width * zoom, shape.height * zoom);
              } else if (shape.type === 'circle' && shape.radius) {
                ctx.beginPath();
                ctx.arc((shape.x || 0) * zoom, (shape.y || 0) * zoom, shape.radius * zoom, 0, Math.PI * 2);
                ctx.stroke();
              } else if (shape.type === 'arc' && shape.radius && shape.startAngle !== undefined && shape.endAngle !== undefined) {
                ctx.beginPath();
                ctx.arc((shape.x || 0) * zoom, (shape.y || 0) * zoom, shape.radius * zoom, shape.startAngle, shape.endAngle);
                ctx.stroke();
              } else if (shape.type === 'line' && shape.points && shape.points.length >= 2) {
                ctx.beginPath();
                ctx.moveTo(shape.points[0].x * zoom, shape.points[0].y * zoom);
                for (let i = 1; i < shape.points.length; i++) {
                  ctx.lineTo(shape.points[i].x * zoom, shape.points[i].y * zoom);
                }
                ctx.stroke();
              } else if (shape.type === 'text' && shape.text) {
                ctx.fillStyle = isLight ? '#0f172a' : '#f8fafc';
                ctx.font = `600 ${Math.max(8, (shape.fontSize || 1.2) * zoom)}px 'JetBrains Mono', monospace`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(shape.text, (shape.x || 0) * zoom, (shape.y || 0) * zoom);
              }
            }
          });

          ctx.restore();
        }

        // Selection Highlight Frame
        if (isSelected) {
          const sp = worldToScreen(fp.x, fp.y);
          ctx.save();
          ctx.translate(sp.x, sp.y);
          ctx.rotate(rad);

          // Calculate tight bounding box covering courtyard and pads
          let minX = fp.courtyard?.minX ?? -2;
          let maxX = fp.courtyard?.maxX ?? 2;
          let minY = fp.courtyard?.minY ?? -2;
          let maxY = fp.courtyard?.maxY ?? 2;

          if (fp.pads && fp.pads.length > 0) {
            fp.pads.forEach((p) => {
              const halfW = (p.width || 1) / 2;
              const halfH = (p.height || 1) / 2;
              minX = Math.min(minX, p.x - halfW);
              maxX = Math.max(maxX, p.x + halfW);
              minY = Math.min(minY, p.y - halfH);
              maxY = Math.max(maxY, p.y + halfH);
            });
          }

          // Subtle clearance padding (0.4mm in world units)
          const padWorld = 0.4;
          const boxX = (minX - padWorld) * zoom;
          const boxY = (minY - padWorld) * zoom;
          const boxW = (maxX - minX + padWorld * 2) * zoom;
          const boxH = (maxY - minY + padWorld * 2) * zoom;

          // 1. Subtle selection glow / background fill (translucent, never obscuring pads/traces)
          ctx.fillStyle = isLight ? 'rgba(15, 108, 189, 0.08)' : 'rgba(56, 189, 248, 0.09)';
          ctx.fillRect(boxX, boxY, boxW, boxH);

          // 2. Clean selection outline (crisp thin border)
          ctx.strokeStyle = isLight ? '#0284c7' : '#38bdf8';
          ctx.lineWidth = 1.5;
          ctx.setLineDash([4, 3]);
          ctx.strokeRect(boxX, boxY, boxW, boxH);
          ctx.setLineDash([]);

          // 3. Small corner selection handles (classic professional EDA style)
          const handleSize = Math.max(3.5, Math.min(6, 1.2 * zoom));
          ctx.fillStyle = isLight ? '#0284c7' : '#38bdf8';
          const halfHandle = handleSize / 2;
          ctx.fillRect(boxX - halfHandle, boxY - halfHandle, handleSize, handleSize);
          ctx.fillRect(boxX + boxW - halfHandle, boxY - halfHandle, handleSize, handleSize);
          ctx.fillRect(boxX - halfHandle, boxY + boxH - halfHandle, handleSize, handleSize);
          ctx.fillRect(boxX + boxW - halfHandle, boxY + boxH - halfHandle, handleSize, handleSize);

          ctx.restore();
        }

        // Reference & Value Labels
        const sp = worldToScreen(fp.x, fp.y);
        const ch = (fp.courtyard?.maxY - fp.courtyard?.minY || 4) * zoom;
        ctx.fillStyle = isLight ? '#0284c7' : '#38bdf8';
        ctx.font = `600 ${Math.max(9, 2.2 * zoom)}px Inter, sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillText(fp.reference, sp.x, sp.y - Math.max(12, ch / 2 + 10));

        if (fp.value) {
          ctx.fillStyle = isLight ? '#475569' : '#94a3b8';
          ctx.font = `500 ${Math.max(8, 1.8 * zoom)}px Inter, sans-serif`;
          ctx.textAlign = 'center';
          ctx.fillText(fp.value, sp.x, sp.y + Math.max(14, ch / 2 + 12));
        }
      });
    }

    // 11. Interactive In-Progress Route Preview (45° / 90° / Free)
    if (routeStart && activeTool === 'route') {
      // Source Pad Indicator Halo
      const spStart = worldToScreen(routeStart.x, routeStart.y);
      ctx.save();
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(spStart.x, spStart.y, Math.max(5, 1.2 * zoom), 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = 'rgba(56, 189, 248, 0.25)';
      ctx.fill();
      ctx.restore();

      const targetPos = hoverPad ? hoverPad.worldPos : { x: snapToGrid(hoverPos.x), y: snapToGrid(hoverPos.y) };
      const segments = InteractiveRouter.computePath(routeStart, targetPos, routingMode, routingPosture);

      const isShortCircuit = hoverPad && hoverPad.netName !== routeNetName && routeNetName !== 'Default' && hoverPad.netName !== 'Default';
      const isValidTarget = hoverPad && hoverPad.netName === routeNetName;

      ctx.strokeStyle = isShortCircuit
        ? '#ef4444' // Red for Short Circuit
        : isValidTarget
        ? '#22c55e' // Green for Same Net Pad
        : (STANDARD_PCB_LAYERS.find((l) => l.id === activeLayer)?.color || '#f97316');

      const effectiveWidth = getActiveTrackWidth();
      ctx.lineWidth = Math.max(2.5, effectiveWidth * zoom);
      ctx.setLineDash(isShortCircuit ? [4, 4] : [3, 3]);

      segments.forEach((seg) => {
        const p1 = worldToScreen(seg.x1, seg.y1);
        const p2 = worldToScreen(seg.x2, seg.y2);
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.stroke();
      });
      ctx.setLineDash([]);

      // Target Pad Lock & Tooltip
      if (hoverPad) {
        const hp = worldToScreen(hoverPad.worldPos.x, hoverPad.worldPos.y);
        ctx.beginPath();
        ctx.arc(hp.x, hp.y, 8 * (zoom / 6), 0, Math.PI * 2);
        ctx.strokeStyle = isShortCircuit ? '#ef4444' : '#22c55e';
        ctx.lineWidth = 2;
        ctx.stroke();

        const tooltip = isShortCircuit
          ? `❌ Short: Cannot connect "${routeNetName}" to "${hoverPad.netName}"`
          : `✓ Connect Net "${routeNetName}"`;

        ctx.fillStyle = isShortCircuit ? 'rgba(239, 68, 68, 0.9)' : 'rgba(34, 197, 94, 0.9)';
        ctx.font = `bold ${Math.max(10, 1.8 * zoom)}px 'JetBrains Mono', monospace`;
        const textW = ctx.measureText(tooltip).width;
        ctx.fillRect(hp.x - textW / 2 - 6, hp.y - 24, textW + 12, 18);
        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'center';
        ctx.fillText(tooltip, hp.x, hp.y - 11);
      }
    }

    // 12. Rubber-band Box Multi-Selection
    if (boxSelectStart && boxSelectCurrent) {
      const p1 = worldToScreen(boxSelectStart.x, boxSelectStart.y);
      const p2 = worldToScreen(boxSelectCurrent.x, boxSelectCurrent.y);
      const minX = Math.min(p1.x, p2.x);
      const minY = Math.min(p1.y, p2.y);
      const boxW = Math.abs(p2.x - p1.x);
      const boxH = Math.abs(p2.y - p1.y);

      ctx.fillStyle = 'rgba(56, 189, 248, 0.15)';
      ctx.fillRect(minX, minY, boxW, boxH);
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 4]);
      ctx.strokeRect(minX, minY, boxW, boxH);
      ctx.setLineDash([]);
    }

    // 13. Measurement Ruler Tool
    if (measureStart && activeTool === 'measure') {
      const p1 = worldToScreen(measureStart.x, measureStart.y);
      const p2 = worldToScreen(hoverPos.x, hoverPos.y);
      const dist = Math.hypot(hoverPos.x - measureStart.x, hoverPos.y - measureStart.y);

      ctx.strokeStyle = '#ec4899';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.stroke();

      ctx.fillStyle = '#ec4899';
      ctx.font = `bold 12px 'JetBrains Mono', monospace`;
      ctx.fillText(
        `${dist.toFixed(2)} mm (${(dist / 0.0254).toFixed(1)} mil)`,
        (p1.x + p2.x) / 2 + 10,
        (p1.y + p2.y) / 2 - 10
      );
    }
  }, [
    pcb,
    zoom,
    pan,
    activeTool,
    activeLayer,
    layerVisibility,
    objectVisibility,
    dimInactiveLayers,
    highlightedNet,
    selectedFootprintId,
    multiSelectedFootprintIds,
    routeStart,
    hoverPos,
    hoverPad,
    zonePoints,
    measureStart,
    boxSelectStart,
    boxSelectCurrent,
    routingMode,
    routingPosture,
    gridSpacing,
    snapEnabled,
    screenToWorld,
    worldToScreen,
    ratsnestLines,
    theme,
    getActiveTrackWidth,
    canvasDimensions,
  ]);

  // -----------------------------------------------------------------
  // ROUTING & COMPONENT INTERACTION HELPERS
  // -----------------------------------------------------------------
  const startRoutingFootprint = useCallback((selectedFp: PCBFootprintInstance) => {
    if (!selectedFp || !selectedFp.pads || selectedFp.pads.length === 0) return;

    const rad = (selectedFp.rotation * Math.PI) / 180;
    const cosR = Math.cos(rad);
    const sinR = Math.sin(rad);

    const padDetails = selectedFp.pads.map((pad) => {
      const rx = pad.x * cosR - pad.y * sinR;
      const ry = pad.x * sinR + pad.y * cosR;
      const worldPos = { x: selectedFp.x + rx, y: selectedFp.y + ry };
      const distToMouse = Math.hypot(worldPos.x - hoverPos.x, worldPos.y - hoverPos.y);

      // Check if this pad has unrouted connections in ratsnestLines
      const hasUnrouted = ratsnestLines.some(
        (rl) =>
          rl.netName === pad.netName &&
          (Math.hypot(rl.x1 - worldPos.x, rl.y1 - worldPos.y) < 1.0 ||
            Math.hypot(rl.x2 - worldPos.x, rl.y2 - worldPos.y) < 1.0)
      );

      return { pad, worldPos, distToMouse, hasUnrouted };
    });

    let chosenPad = padDetails.find(
      (p) => hoverPad && hoverPad.footprint.id === selectedFp.id && hoverPad.pad.id === p.pad.id
    );

    if (!chosenPad) {
      const closePad = padDetails
        .filter((p) => p.distToMouse < 3.5)
        .sort((a, b) => a.distToMouse - b.distToMouse)[0];
      if (closePad) {
        chosenPad = closePad;
      }
    }

    if (!chosenPad) {
      const unroutedPads = padDetails.filter((p) => p.hasUnrouted);
      if (unroutedPads.length > 0) {
        unroutedPads.sort((a, b) => a.distToMouse - b.distToMouse);
        chosenPad = unroutedPads[0];
      }
    }

    if (!chosenPad) {
      const sorted = [...padDetails].sort((a, b) => a.distToMouse - b.distToMouse);
      chosenPad = sorted[0];
    }

    if (chosenPad) {
      setActiveTool('route');
      setRouteStart(chosenPad.worldPos);
      setRouteStartPad({
        footprint: selectedFp,
        pad: chosenPad.pad,
        worldPos: chosenPad.worldPos,
        netName: chosenPad.pad.netName || 'Default',
      });
      setRouteNetName(chosenPad.pad.netName || 'Default');
      setRouteError(null);
    }
  }, [hoverPos, hoverPad, ratsnestLines]);

  // -----------------------------------------------------------------
  // MOUSE & INTERACTION EVENT HANDLERS
  // -----------------------------------------------------------------
  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const wp = screenToWorld(sx, sy);
    const snapped = { x: snapToGrid(wp.x), y: snapToGrid(wp.y) };

    // 1. Pan with Middle click, Right drag, Alt-drag, Spacebar, or active Pan tool
    if (e.button === 1 || activeTool === 'pan' || e.altKey) {
      setIsDragging(true);
      setDragOffset({ x: sx - pan.x, y: sy - pan.y });
      return;
    }

    // Right click = Context Menu
    if (e.button === 2) {
      const hitFp = pcb.footprints.find((fp) => Math.hypot(fp.x - wp.x, fp.y - wp.y) < 8);
      setContextMenu({ x: e.clientX, y: e.clientY, footprintId: hitFp?.id });
      return;
    } else {
      setContextMenu(null);
    }

    if (activeTool === 'select') {
      const hitFp = pcb.footprints.find((fp) => {
        if (Math.hypot(fp.x - wp.x, fp.y - wp.y) < 8) return true;
        const rad = (fp.rotation * Math.PI) / 180;
        const cosR = Math.cos(-rad);
        const sinR = Math.sin(-rad);
        const dx = wp.x - fp.x;
        const dy = wp.y - fp.y;
        const localX = dx * cosR - dy * sinR;
        const localY = dx * sinR + dy * cosR;
        if (
          fp.courtyard &&
          localX >= fp.courtyard.minX - 0.5 &&
          localX <= fp.courtyard.maxX + 0.5 &&
          localY >= fp.courtyard.minY - 0.5 &&
          localY <= fp.courtyard.maxY + 0.5
        ) {
          return true;
        }
        return fp.pads?.some((p) => {
          const pdx = localX - p.x;
          const pdy = localY - p.y;
          return Math.abs(pdx) <= (p.width / 2 + 0.5) && Math.abs(pdy) <= (p.height / 2 + 0.5);
        });
      });

      if (hitFp) {
        setSelectedFootprintId(hitFp.id);
        setSelectedTrackId(null);
        setSelectedViaId(null);
        setSelectedZoneId(null);
        setMultiSelectedFootprintIds([]);
        setIsDragging(true);
        setDragOffset({ x: wp.x - hitFp.x, y: wp.y - hitFp.y });
        eventBus.emit('SELECT_FOOTPRINT', { footprintId: hitFp.id, reference: hitFp.reference });
      } else {
        // Start rubberband box multi-select
        setSelectedFootprintId(null);
        setMultiSelectedFootprintIds([]);
        setBoxSelectStart(wp);
        setBoxSelectCurrent(wp);
      }
    } else if (activeTool === 'route') {
      const hitPad = InteractiveRouter.findPadAtPosition(pcb, wp, activeLayer);

      if (!routeStart) {
        // Start route from clicked pad or grid
        if (hitPad) {
          setRouteStart(hitPad.worldPos);
          setRouteStartPad(hitPad);
          setRouteNetName(hitPad.netName);
        } else {
          setRouteStart(snapped);
          setRouteStartPad(null);
          setRouteNetName('Default');
        }
        setRouteError(null);
      } else {
        // Target endpoint
        const targetPos = hitPad ? hitPad.worldPos : snapped;

        // If clicking another pad on the SAME starting component, allow re-anchoring start pad
        if (
          hitPad &&
          routeStartPad &&
          hitPad.footprint.id === routeStartPad.footprint.id &&
          hitPad.pad.id !== routeStartPad.pad.id
        ) {
          setRouteStart(hitPad.worldPos);
          setRouteStartPad(hitPad);
          setRouteNetName(hitPad.netName);
          setRouteError(null);
          return;
        }

        // SHORT CIRCUIT DETECTION
        if (hitPad) {
          const validation = InteractiveRouter.validateConnection(routeNetName, hitPad.netName);
          if (!validation.valid) {
            setRouteError({
              message: `Short Circuit Blocked: Cannot connect "${routeNetName}" to "${hitPad.netName}". Route cancelled.`,
              x: hitPad.worldPos.x,
              y: hitPad.worldPos.y,
            });
            return;
          }
        }

        // Commit track segments
        const segments = InteractiveRouter.computePath(routeStart, targetPos, routingMode, routingPosture);
        const effectiveWidth = getActiveTrackWidth();

        const newTracks: PCBTrackSegment[] = segments.map((seg, i) => ({
          id: `trk_${Date.now()}_${i}`,
          netId: `net_${routeNetName.toLowerCase()}`,
          netName: routeNetName,
          layer: activeLayer,
          x1: seg.x1,
          y1: seg.y1,
          x2: seg.x2,
          y2: seg.y2,
          width: effectiveWidth,
        }));

        onUpdateProject((prev) => ({
          ...prev,
          pcb: {
            ...prev.pcb,
            tracks: [...prev.pcb.tracks, ...newTracks],
          },
        }), 'Route Track');

        setRouteError(null);

        if (hitPad) {
          setRouteStart(null);
          setRouteStartPad(null);
          setActiveTool('select');
        } else {
          setRouteStart(snapped);
        }
      }
    } else if (activeTool === 'via') {
      const newVia: PCBVia = {
        id: `via_${Date.now()}`,
        netId: 'net_gnd',
        netName: 'GND',
        x: snapped.x,
        y: snapped.y,
        diameter: project.designRules.defaultNetClass.viaDiameter,
        drillDiameter: project.designRules.defaultNetClass.viaDrill,
        startLayer: 'F.Cu',
        endLayer: 'B.Cu',
        type: 'through',
      };

      onUpdateProject((prev) => ({
        ...prev,
        pcb: {
          ...prev.pcb,
          vias: [...prev.pcb.vias, newVia],
        },
      }), 'Place Via');
    } else if (activeTool === 'zone') {
      setZonePoints((prev) => [...prev, snapped]);
    } else if (activeTool === 'measure') {
      if (!measureStart) {
        setMeasureStart(wp);
      } else {
        setMeasureStart(null);
      }
    }
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const wp = screenToWorld(sx, sy);
    setHoverPos(wp);

    if (activeTool === 'route') {
      const hit = InteractiveRouter.findPadAtPosition(pcb, wp, activeLayer);
      setHoverPad(hit);

      if (routeStart && hit) {
        const validation = InteractiveRouter.validateConnection(routeNetName, hit.netName);
        if (!validation.valid) {
          setRouteError({
            message: `❌ Cannot connect ${routeNetName} to ${hit.netName}`,
            x: hit.worldPos.x,
            y: hit.worldPos.y,
          });
        } else {
          setRouteError(null);
        }
      } else {
        setRouteError(null);
      }
    } else {
      setHoverPad(null);
    }

    if (boxSelectStart) {
      setBoxSelectCurrent(wp);
    }

    if (isDragging) {
      if (e.buttons === 4 || activeTool === 'pan' || e.altKey || (!selectedFootprintId && activeTool !== 'route' && activeTool !== 'via' && activeTool !== 'zone' && activeTool !== 'measure')) {
        setPan({ x: sx - dragOffset.x, y: sy - dragOffset.y });
      } else if (selectedFootprintId) {
        const snappedX = snapToGrid(wp.x - dragOffset.x);
        const snappedY = snapToGrid(wp.y - dragOffset.y);

        onUpdateProject((prev) => {
          const res = PCBTrackAttachmentHelper.moveFootprintWithTracks(
            selectedFootprintId,
            { x: snappedX, y: snappedY },
            prev.pcb.footprints,
            prev.pcb.tracks,
            prev.pcb.vias
          );
          return {
            ...prev,
            pcb: {
              ...prev.pcb,
              footprints: res.footprints,
              tracks: res.tracks,
              vias: res.vias,
            },
          };
        });
      }
    }
  };

  const handleMouseUp = () => {
    setIsDragging(false);

    if (boxSelectStart && boxSelectCurrent) {
      const minX = Math.min(boxSelectStart.x, boxSelectCurrent.x);
      const maxX = Math.max(boxSelectStart.x, boxSelectCurrent.x);
      const minY = Math.min(boxSelectStart.y, boxSelectCurrent.y);
      const maxY = Math.max(boxSelectStart.y, boxSelectCurrent.y);

      const insideFps = pcb.footprints
        .filter((fp) => fp.x >= minX && fp.x <= maxX && fp.y >= minY && fp.y <= maxY)
        .map((fp) => fp.id);

      setMultiSelectedFootprintIds(insideFps);
      if (insideFps.length === 1) {
        setSelectedFootprintId(insideFps[0]);
      }
      setBoxSelectStart(null);
      setBoxSelectCurrent(null);
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.15 : 0.85;
    const newZoom = Math.max(1.5, Math.min(35.0, zoom * factor));

    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const mouseX = e.clientX - rect.left;
    const mouseY = e.clientY - rect.top;

    setPan({
      x: mouseX - (mouseX - pan.x) * (newZoom / zoom),
      y: mouseY - (mouseY - pan.y) * (newZoom / zoom),
    });
    setZoom(newZoom);
  };

  // Keyboard Shortcuts (R = Rotate Footprint, X = Route Tool, V = Via / Layer Switch, F = Flip, B = Refill Zones, \ = Posture)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable ||
          target.closest('input, textarea, select, [contenteditable="true"]'))
      ) {
        return;
      }

      if (e.key === 'Home') {
        e.preventDefault();
        handleFitToBoard();
        return;
      }

      if (e.key === 'r' || e.key === 'R') {
        const targetId = selectedFootprintId || multiSelectedFootprintIds[0];
        if (targetId) {
          onUpdateProject((prev) => {
            const fp = prev.pcb.footprints.find((f) => f.id === targetId);
            if (!fp) return prev;
            const newRot = (fp.rotation + 90) % 360;
            const res = PCBTrackAttachmentHelper.rotateFootprintWithTracks(
              targetId,
              newRot,
              prev.pcb.footprints,
              prev.pcb.tracks,
              prev.pcb.vias
            );
            return {
              ...prev,
              pcb: {
                ...prev.pcb,
                footprints: res.footprints,
                tracks: res.tracks,
                vias: res.vias,
              },
            };
          }, 'Rotate Footprint');
        }
        return;
      } else if (e.key === 'f' || e.key === 'F') {
        if (selectedFootprintId) {
          onUpdateProject((prev) => ({
            ...prev,
            pcb: {
              ...prev.pcb,
              footprints: prev.pcb.footprints.map((fp) =>
                fp.id === selectedFootprintId
                  ? { ...fp, layer: fp.layer === 'F.Cu' ? 'B.Cu' : 'F.Cu' }
                  : fp
              ),
            },
          }), 'Flip Footprint Side');
        }
      } else if (e.key === 'x' || e.key === 'X') {
        setActiveTool('route');
      } else if (e.key === 'v' || e.key === 'V') {
        // Automatic Via Insertion & Layer Switch during routing
        if (routeStart && activeTool === 'route') {
          const snapped = { x: snapToGrid(hoverPos.x), y: snapToGrid(hoverPos.y) };
          const targetLayer: PCBLayerId = activeLayer === 'F.Cu' ? 'B.Cu' : 'F.Cu';

          // Insert via at cursor
          const newVia: PCBVia = {
            id: `via_${Date.now()}`,
            netId: `net_${routeNetName.toLowerCase()}`,
            netName: routeNetName,
            x: snapped.x,
            y: snapped.y,
            diameter: project.designRules.defaultNetClass.viaDiameter,
            drillDiameter: project.designRules.defaultNetClass.viaDrill,
            startLayer: 'F.Cu',
            endLayer: 'B.Cu',
            type: 'through',
          };

          // Complete previous segment
          const segments = InteractiveRouter.computePath(routeStart, snapped, routingMode, routingPosture);
          const effectiveWidth = getActiveTrackWidth();
          const newTracks: PCBTrackSegment[] = segments.map((seg, i) => ({
            id: `trk_${Date.now()}_${i}`,
            netId: `net_${routeNetName.toLowerCase()}`,
            netName: routeNetName,
            layer: activeLayer,
            x1: seg.x1,
            y1: seg.y1,
            x2: seg.x2,
            y2: seg.y2,
            width: effectiveWidth,
          }));

          onUpdateProject((prev) => ({
            ...prev,
            pcb: {
              ...prev.pcb,
              vias: [...prev.pcb.vias, newVia],
              tracks: [...prev.pcb.tracks, ...newTracks],
            },
          }), 'Insert Via and Switch Layer');

          // Switch active layer and continue routing from via location
          setActiveLayer(targetLayer);
          setRouteStart(snapped);
        } else {
          setActiveLayer((l) => (l === 'F.Cu' ? 'B.Cu' : 'F.Cu'));
        }
      } else if (e.key === '\\') {
        // Flip routing corner posture
        setRoutingPosture((p) => (p === 0 ? 1 : 0));
      } else if (e.key === 'b' || e.key === 'B') {
        // Refill all copper zones
        const refilled = ZoneEngine.refillAllZones(pcb, project.designRules);
        onUpdateProject((prev) => ({
          ...prev,
          pcb: refilled,
        }), 'Refill Copper Zones');
      } else if (e.key === 'Enter') {
        // Finish zone polygon
        if (activeTool === 'zone' && zonePoints.length >= 3) {
          const newZone: PCBZone = {
            id: `zone_${Date.now()}`,
            netId: 'net_gnd',
            netName: 'GND',
            layer: activeLayer,
            priority: 1,
            clearance: 0.3,
            minWidth: 0.25,
            thermalReliefWidth: 0.3,
            thermalReliefGap: 0.3,
            points: zonePoints,
            isFilled: true,
            keepIslands: false,
          };

          onUpdateProject((prev) => ({
            ...prev,
            pcb: {
              ...prev.pcb,
              zones: [...prev.pcb.zones, newZone],
            },
          }), 'Create Copper Zone');

          setZonePoints([]);
          setActiveTool('select');
        }
      } else if (e.key === 'Backspace' || e.key === 'Delete') {
        if (activeTool === 'zone' && zonePoints.length > 0) {
          e.preventDefault();
          setZonePoints((prev) => prev.slice(0, -1));
        } else if (selectedFootprintId) {
          onUpdateProject((prev) => ({
            ...prev,
            pcb: {
              ...prev.pcb,
              footprints: prev.pcb.footprints.filter((fp) => fp.id !== selectedFootprintId),
            },
          }), 'Delete Footprint');
          setSelectedFootprintId(null);
        }
      } else if (e.key.toLowerCase() === 'h') {
        e.preventDefault();
        setActiveTool((prev) => (prev === 'pan' ? 'select' : 'pan'));
        setRouteStart(null);
      } else if (e.key === 'Escape') {
        if (activeTool === 'zone' && zonePoints.length > 0) {
          // Cancel only the current unconfirmed polygon segment
          setZonePoints([]);
          setActiveTool('select');
        } else {
          setActiveTool('select');
          setRouteStart(null);
          setRouteStartPad(null);
          setRouteError(null);
          setMeasureStart(null);
          setContextMenu(null);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    selectedFootprintId,
    routeStart,
    activeTool,
    activeLayer,
    hoverPos,
    routeNetName,
    routingMode,
    routingPosture,
    pcb,
    project.designRules,
    zonePoints,
    onUpdateProject,
    getActiveTrackWidth,
    snapToGrid,
    multiSelectedFootprintIds,
  ]);

  // EventBus cross-probing selection
  useEffect(() => {
    const unsub1 = eventBus.on('SELECT_FOOTPRINT', (data) => {
      if (data?.footprintId) {
        setSelectedFootprintId(data.footprintId);
      }
    });

    return () => {
      unsub1();
    };
  }, []);

  return (
    <div
      onContextMenu={(e) => e.preventDefault()}
      className="relative w-full h-full flex flex-col bg-cad-bg overflow-hidden select-none font-sans min-w-0 min-h-0"
    >
      {/* 1. TOP PROFESSIONAL PCB TOOLBAR */}
      <div className="h-9 bg-cad-panel border-b border-cad-border px-3 flex items-center justify-between z-10 shrink-0 select-none text-xs min-w-0 overflow-x-auto no-scrollbar">
        <div className="flex items-center space-x-1 shrink-0">
          {/* Tool Selectors */}
          <button
            onClick={() => {
              setActiveTool('select');
              setRouteStart(null);
            }}
            title="Select & Move Footprint (Esc)"
            className={`px-2 py-0.5 rounded-xs transition-colors duration-fast flex items-center gap-1.5 text-xs font-medium ${
              activeTool === 'select' ? 'bg-blue-600 text-white shadow-xs font-semibold' : 'hover:bg-cad-surfaceHover text-cad-text'
            }`}
          >
            <Move size={13} />
            <span className="hidden sm:inline">Select</span>
          </button>

          <button
            onClick={() => {
              setActiveTool('pan');
              setRouteStart(null);
            }}
            title="Pan Canvas Tool (H / Middle Drag / Right Drag)"
            className={`px-2 py-0.5 rounded-xs transition-colors duration-fast flex items-center gap-1.5 text-xs font-medium ${
              activeTool === 'pan' ? 'bg-blue-600 text-white shadow-xs font-semibold' : 'hover:bg-cad-surfaceHover text-cad-text'
            }`}
          >
            <Hand size={13} />
            <span className="hidden sm:inline">Pan (H)</span>
          </button>

          <button
            onClick={() => setActiveTool('route')}
            title="Interactive Route Track (X)"
            className={`px-2 py-0.5 rounded-xs transition-colors duration-fast flex items-center gap-1.5 text-xs font-medium ${
              activeTool === 'route' ? 'bg-blue-600 text-white shadow-xs font-semibold' : 'hover:bg-cad-surfaceHover text-cad-text'
            }`}
          >
            <RouteIcon size={13} />
            <span className="hidden md:inline">Route</span>
          </button>

          <button
            onClick={() => setActiveTool('via')}
            title="Place Via (V)"
            className={`px-2 py-0.5 rounded-xs transition-colors duration-fast flex items-center gap-1.5 text-xs font-medium ${
              activeTool === 'via' ? 'bg-blue-600 text-white shadow-xs font-semibold' : 'hover:bg-cad-surfaceHover text-cad-text'
            }`}
          >
            <CircleDot size={13} />
            <span className="hidden md:inline">Via</span>
          </button>

          <button
            onClick={() => {
              setActiveTool('zone');
              setZonePoints([]);
            }}
            title="Draw Copper Zone Polygon"
            className={`px-2 py-0.5 rounded-xs transition-colors duration-fast flex items-center gap-1.5 text-xs font-medium ${
              activeTool === 'zone' ? 'bg-blue-600 text-white shadow-xs font-semibold' : 'hover:bg-cad-surfaceHover text-cad-text'
            }`}
          >
            <Square size={13} />
            <span className="hidden md:inline">Zone</span>
          </button>

          <button
            onClick={() => setActiveTool('measure')}
            title="Measurement Ruler"
            className={`p-1 rounded-xs transition-colors duration-fast ${
              activeTool === 'measure' ? 'bg-blue-600 text-white shadow-xs' : 'hover:bg-cad-surfaceHover text-cad-text'
            }`}
          >
            <Ruler size={13} />
          </button>

          <div className="h-3.5 w-px bg-cad-border mx-0.5" />

          {/* Professional PCB Layer & View Mode Selector */}
          <div className="flex items-center space-x-1 bg-cad-subpanel px-1.5 py-0.5 rounded-xs border border-cad-border">
            <span className="text-[10px] text-cad-textMuted font-mono">View:</span>
            <button
              onClick={() => {
                setActiveLayer('F.Cu');
                setDimInactiveLayers(true);
                setLayerVisibility((prev) => ({ ...prev, 'F.Cu': true, 'F.Silkscreen': true, 'Edge.Cuts': true }));
              }}
              title="Top Layer View (F.Cu)"
              className={`px-2 py-0.5 rounded-xs text-[11px] font-mono font-semibold transition-colors duration-fast ${
                activeLayer === 'F.Cu' && dimInactiveLayers
                  ? 'bg-[#e05638] text-white shadow-xs'
                  : 'text-cad-text hover:bg-cad-surfaceHover'
              }`}
            >
              Top
            </button>
            <button
              onClick={() => {
                setActiveLayer('B.Cu');
                setDimInactiveLayers(true);
                setLayerVisibility((prev) => ({ ...prev, 'B.Cu': true, 'B.Silkscreen': true, 'Edge.Cuts': true }));
              }}
              title="Bottom Layer View (B.Cu)"
              className={`px-2 py-0.5 rounded-xs text-[11px] font-mono font-semibold transition-colors duration-fast ${
                activeLayer === 'B.Cu' && dimInactiveLayers
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-cad-text hover:bg-cad-surfaceHover'
              }`}
            >
              Bottom
            </button>
            <button
              onClick={() => {
                setDimInactiveLayers(false);
                setLayerVisibility((prev) => ({ ...prev, 'F.Cu': true, 'B.Cu': true, 'F.Silkscreen': true, 'B.Silkscreen': true, 'Edge.Cuts': true }));
              }}
              title="Both Copper Layers"
              className={`px-2 py-0.5 rounded-xs text-[11px] font-mono font-semibold transition-colors duration-fast ${
                !dimInactiveLayers
                  ? 'bg-cad-border text-cad-textHeading font-bold shadow-xs'
                  : 'text-cad-text hover:bg-cad-surfaceHover'
              }`}
            >
              Both
            </button>
            <button
              onClick={() => {
                onSwitchTo3D?.();
              }}
              title="Inspect in 3D Board Viewer"
              className="px-2 py-0.5 rounded-xs text-[11px] font-mono font-semibold text-emerald-400 hover:bg-emerald-500/20 transition-colors duration-fast flex items-center gap-1"
            >
              <Box size={11} />
              <span>3D</span>
            </button>
          </div>

          <div className="h-3.5 w-px bg-cad-border mx-0.5" />

          {/* Routing Mode Selector */}
          {activeTool === 'route' && (
            <div className="flex items-center space-x-1 bg-cad-subpanel px-1.5 py-0.5 rounded-xs border border-cad-border">
              <span className="text-[10px] text-cad-textMuted font-mono">Mode:</span>
              {(['45', '90', 'free'] as RoutingMode[]).map((mode) => (
                <button
                  key={mode}
                  onClick={() => setRoutingMode(mode)}
                  className={`px-1.5 py-0.5 rounded-xs text-[11px] font-mono transition-colors duration-fast ${
                    routingMode === mode ? 'bg-cad-border text-cad-textHeading font-semibold' : 'text-cad-text hover:bg-cad-surfaceHover'
                  }`}
                >
                  {mode === '45' ? '45°' : mode === '90' ? '90°' : 'Free'}
                </button>
              ))}
            </div>
          )}

          {/* Track Width Preset */}
          {activeTool === 'route' && (
            <div className="flex items-center space-x-1 bg-cad-subpanel px-1.5 py-0.5 rounded-xs border border-cad-border text-[11px]">
              <span className="text-[10px] text-cad-textMuted font-mono">Width:</span>
              <select
                value={trackWidthPreset}
                onChange={(e) => {
                  const val = e.target.value;
                  setTrackWidthPreset(val === 'netclass' ? 'netclass' : parseFloat(val));
                }}
                className="bg-cad-inputBg border border-cad-inputBorder rounded-xs px-1.5 py-0.5 text-cad-inputText text-[11px] font-mono focus:border-blue-500"
              >
                <option value="netclass">NetClass (Auto)</option>
                <option value="0.15">0.15 mm (Fine)</option>
                <option value="0.25">0.25 mm (Std)</option>
                <option value="0.40">0.40 mm (Med)</option>
                <option value="0.60">0.60 mm (Power)</option>
                <option value="1.00">1.00 mm (Heavy)</option>
              </select>
            </div>
          )}

          {/* Differential Pair Routing Toggle */}
          {activeTool === 'route' && (
            <button
              onClick={() => setIsDiffPairMode(!isDiffPairMode)}
              title="Toggle Differential Pair Routing"
              className={`px-2 py-0.5 rounded-xs text-xs flex items-center gap-1 font-mono border transition-colors duration-fast ${
                isDiffPairMode
                  ? 'bg-purple-600 text-white border-purple-400 font-bold'
                  : 'bg-cad-panel text-cad-text border-cad-border hover:bg-cad-surfaceHover'
              }`}
            >
              <Activity size={13} />
              <span>Diff Pair</span>
            </button>
          )}

          {/* Refill Copper Zones Button */}
          <button
            onClick={() => {
              const refilled = ZoneEngine.refillAllZones(pcb, project.designRules);
              onUpdateProject((prev) => ({
                ...prev,
                pcb: refilled,
              }), 'Refill Copper Zones');
            }}
            title="Refill Copper Zones (B)"
            className="px-2 py-0.5 bg-cad-panel hover:bg-cad-surfaceHover text-cad-text rounded-xs text-xs flex items-center gap-1.5 border border-cad-border transition-colors duration-fast font-medium"
          >
            <Zap size={13} className="text-blue-600 dark:text-blue-400" />
            <span>Fill Zones (B)</span>
          </button>

          {/* Selection Filter Toggle */}
          <button
            onClick={() => setShowFilterBar(!showFilterBar)}
            title="Toggle PCB Selection Filters"
            className={`px-2 py-0.5 rounded-xs text-xs flex items-center gap-1 font-medium border transition-colors duration-fast ${
              showFilterBar ? 'bg-cad-subpanel text-cad-textHeading border-cad-border font-semibold' : 'bg-cad-panel text-cad-text border-cad-border hover:bg-cad-surfaceHover'
            }`}
          >
            <Sliders size={13} />
            <span>Filter</span>
          </button>

          {/* Board Setup Button */}
          <button
            onClick={() => setShowBoardSetup(true)}
            title="Board Setup & Stackup Dialog"
            className="px-2 py-0.5 bg-cad-panel hover:bg-cad-surfaceHover text-cad-text rounded-xs text-xs flex items-center gap-1.5 border border-cad-border transition-colors duration-fast font-medium"
          >
            <Settings size={13} />
            <span>Board Setup</span>
          </button>
        </div>

        {/* Status & Viewport Controls */}
        <div className="flex items-center space-x-3 text-xs text-cad-text font-mono">
          {/* Grid Selection */}
          <div className="flex items-center space-x-1.5">
            <span className="text-[10px] text-cad-textMuted">Grid:</span>
            <select
              value={gridSpacing}
              onChange={(e) => setGridSpacing(parseFloat(e.target.value))}
              className="bg-cad-inputBg border border-cad-inputBorder rounded-xs px-1.5 py-0.5 text-xs text-cad-inputText font-mono focus:border-blue-500"
            >
              <option value="0.05">0.05 mm</option>
              <option value="0.1">0.10 mm</option>
              <option value="0.25">0.25 mm</option>
              <option value="0.5">0.50 mm</option>
              <option value="1.0">1.00 mm</option>
              <option value="2.5">2.50 mm</option>
            </select>
          </div>

          <div className="h-3.5 w-px bg-cad-border" />

          <span>X: {hoverPos.x.toFixed(2)} mm</span>
          <span>Y: {hoverPos.y.toFixed(2)} mm</span>

          <div className="h-3.5 w-px bg-cad-border" />

          <button
            onClick={() => handleZoomByFactor(1.2)}
            title="Zoom In (+)"
            className="p-1 hover:bg-cad-surfaceHover rounded-xs text-cad-text transition-colors duration-fast"
          >
            <ZoomIn size={13} />
          </button>
          <button
            onClick={() => handleZoomByFactor(0.8)}
            title="Zoom Out (-)"
            className="p-1 hover:bg-cad-surfaceHover rounded-xs text-cad-text transition-colors duration-fast"
          >
            <ZoomOut size={13} />
          </button>
          <button
            onClick={handleFitToBoard}
            title="Zoom to Fit Board (Home)"
            className="p-1 hover:bg-cad-surfaceHover rounded-xs text-cad-text transition-colors duration-fast"
          >
            <Maximize2 size={13} />
          </button>

          {/* Toggle Panels Buttons */}
          <button
            onClick={() => setShowLeftInspector((v) => !v)}
            title="Toggle Left Inspector"
            className={`p-1 rounded-xs transition-colors duration-fast ${showLeftInspector ? 'bg-blue-600 text-white shadow-xs' : 'text-cad-text hover:bg-cad-surfaceHover'}`}
          >
            <Sliders size={13} />
          </button>

          <button
            onClick={() => setShowRightAppearance((v) => !v)}
            title="Toggle Right Appearance Panel"
            className={`p-1 rounded-xs transition-colors duration-fast ${showRightAppearance ? 'bg-blue-600 text-white shadow-xs' : 'text-cad-text hover:bg-cad-surfaceHover'}`}
          >
            <Layers size={13} />
          </button>
        </div>
      </div>

      {/* Selection Filter Bar */}
      {showFilterBar && (
        <div className="h-7 bg-cad-panel border-b border-cad-border px-3 flex items-center gap-4 text-[11px] text-cad-textMuted z-10 shrink-0">
          <span className="font-semibold text-cad-text flex items-center gap-1">
            <Sliders size={11} /> Selection Filter:
          </span>
          <label className="flex items-center gap-1 cursor-pointer">
            <input
              type="checkbox"
              checked={selectionFilter.footprints}
              onChange={(e) => setSelectionFilter((f) => ({ ...f, footprints: e.target.checked }))}
              className="rounded text-blue-600 focus:ring-0 cursor-pointer"
            />
            <span>Footprints</span>
          </label>
          <label className="flex items-center gap-1 cursor-pointer">
            <input
              type="checkbox"
              checked={selectionFilter.tracks}
              onChange={(e) => setSelectionFilter((f) => ({ ...f, tracks: e.target.checked }))}
              className="rounded text-blue-600 focus:ring-0 cursor-pointer"
            />
            <span>Tracks</span>
          </label>
          <label className="flex items-center gap-1 cursor-pointer">
            <input
              type="checkbox"
              checked={selectionFilter.vias}
              onChange={(e) => setSelectionFilter((f) => ({ ...f, vias: e.target.checked }))}
              className="rounded text-blue-600 focus:ring-0 cursor-pointer"
            />
            <span>Vias</span>
          </label>
          <label className="flex items-center gap-1 cursor-pointer">
            <input
              type="checkbox"
              checked={selectionFilter.zones}
              onChange={(e) => setSelectionFilter((f) => ({ ...f, zones: e.target.checked }))}
              className="rounded text-blue-600 focus:ring-0 cursor-pointer"
            />
            <span>Zones</span>
          </label>
          <label className="flex items-center gap-1 cursor-pointer">
            <input
              type="checkbox"
              checked={selectionFilter.dimensions}
              onChange={(e) => setSelectionFilter((f) => ({ ...f, dimensions: e.target.checked }))}
              className="rounded text-blue-600 focus:ring-0 cursor-pointer"
            />
            <span>Dimensions</span>
          </label>
        </div>
      )}

      {/* 2. CENTRAL LAYOUT & CANVAS AREA */}
      <div className="flex-1 flex overflow-hidden relative min-w-0 min-h-0">
        {/* Left Properties Inspector Dock */}
        {showLeftInspector && (
          <aside className="w-64 h-full border-r border-cad-border bg-cad-panel shrink-0 z-10 flex flex-col min-w-0 overflow-hidden">
            <PropertiesPanel
              project={project}
              selectedFootprintId={selectedFootprintId || undefined}
              selectedTrackId={selectedTrackId || undefined}
              selectedViaId={selectedViaId || undefined}
              selectedZoneId={selectedZoneId || undefined}
              onUpdateProject={onUpdateProject}
            />
          </aside>
        )}

        {/* Central 2D Canvas Container */}
        <div className="flex-1 h-full relative overflow-hidden min-w-0 min-h-0">
          {/* Interactive Routing Status / Short Circuit Error Banners */}
          {routeError && (
            <div className="absolute top-3 left-4 right-4 z-20 bg-red-600 text-white px-3 py-1.5 rounded text-xs font-mono flex items-center justify-between shadow-lg border border-red-500 animate-in fade-in duration-100">
              <div className="flex items-center gap-2">
                <AlertTriangle size={14} />
                <span className="font-bold">SHORT CIRCUIT PREVENTED:</span>
                <span>{routeError.message}</span>
              </div>
              <button
                onClick={() => setRouteError(null)}
                className="px-2 py-0.5 bg-black/30 hover:bg-black/50 rounded font-semibold text-[11px] transition-colors"
              >
                Dismiss
              </button>
            </div>
          )}

          {routeStart && !routeError && (
            <div className="absolute top-3 left-4 z-20 bg-cad-panel border border-blue-500/50 text-cad-text px-3 py-1.5 rounded text-xs font-mono flex items-center gap-3 shadow-md">
              <span className="flex items-center gap-1.5 text-blue-600 dark:text-blue-400 font-bold">
                <RouteIcon size={14} /> Routing Net: {routeNetName} {isDiffPairMode && '(Diff Pair Mode)'}
              </span>
              <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                [Net Length: {pcb.tracks.filter(t => t.netName === routeNetName).reduce((acc, t) => acc + Math.hypot(t.x2 - t.x1, t.y2 - t.y1), 0).toFixed(1)} mm]
              </span>
              <span className="text-cad-textMuted text-[11px]">
                (Press 'V' to place via &amp; switch layer, '\' to flip posture, Esc to cancel)
              </span>
            </div>
          )}

          {activeTool === 'zone' && (
            <div className="absolute top-3 left-4 z-20 bg-cad-panel border border-emerald-500/50 text-cad-text px-3 py-1.5 rounded text-xs font-mono flex items-center gap-3 shadow-md">
              <span className="text-emerald-600 dark:text-emerald-400 font-bold">
                Drawing Copper Zone ({zonePoints.length} vertices)
              </span>
              <span className="text-cad-textMuted text-[11px]">
                (Click to add point, press Enter to finish, Esc to cancel)
              </span>
            </div>
          )}

          {/* Selected Component Compact EDA Inspector HUD */}
          {selectedFootprint && (
            <div className="absolute bottom-3 left-4 z-20 bg-cad-panel/95 backdrop-blur-xs border border-cad-border text-cad-text px-3 py-2 rounded shadow-lg text-xs font-mono max-w-sm pointer-events-none">
              <div className="flex items-center justify-between border-b border-cad-border pb-1 mb-1.5">
                <span className="font-bold text-blue-400 flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-blue-500" />
                  {selectedFootprint.reference} ({selectedFootprint.value})
                </span>
                <span className="text-[10px] text-cad-textMuted">{selectedFootprint.layer} • {selectedFootprint.rotation}°</span>
              </div>
              <div className="text-[11px] text-cad-textMuted mb-1 truncate">
                Package: <span className="text-cad-text font-semibold">{selectedFootprint.footprintDefId.split(':').pop()}</span>
              </div>
              <div className="text-[10px] text-cad-textMuted">
                Pos: ({selectedFootprint.x.toFixed(1)}, {selectedFootprint.y.toFixed(1)}) mm • {selectedFootprint.pads.length} Pads
              </div>
              {selectedFootprint.pads.length > 0 && (
                <div className="mt-1 pt-1 border-t border-cad-border/60 flex flex-wrap gap-1 max-h-16 overflow-hidden">
                  {selectedFootprint.pads.slice(0, 8).map((pad) => (
                    <span key={pad.id} className="px-1 py-0.2 bg-cad-subpanel border border-cad-border rounded text-[9px]">
                      {pad.number}: <span className={pad.netName ? 'text-emerald-400 font-bold' : 'text-slate-500'}>{pad.netName || 'NC'}</span>
                    </span>
                  ))}
                  {selectedFootprint.pads.length > 8 && (
                    <span className="text-[9px] text-slate-500 self-center">+{selectedFootprint.pads.length - 8} more</span>
                  )}
                </div>
              )}
            </div>
          )}

          {/* HTML5 Vector Canvas */}
          <canvas
            ref={canvasRef}
            onMouseDown={handleMouseDown}
            onMouseMove={handleMouseMove}
            onMouseUp={handleMouseUp}
            onWheel={handleWheel}
            style={{
              cursor:
                activeTool === 'pan'
                  ? isDragging
                    ? 'grabbing'
                    : 'grab'
                  : activeTool === 'route'
                  ? 'crosshair'
                  : activeTool === 'measure'
                  ? 'crosshair'
                  : 'default',
            }}
            className="w-full h-full min-w-0 min-h-0 block"
          />
        </div>

        {/* Right Appearance Panel Dock */}
        {showRightAppearance && (
          <aside className="w-72 h-full border-l border-cad-border bg-cad-panel shrink-0 z-10 flex flex-col min-w-0 overflow-hidden">
            <AppearancePanel
              project={project}
              activeLayer={activeLayer}
              onSelectActiveLayer={setActiveLayer}
              layerVisibility={layerVisibility}
              onToggleLayerVisibility={(layerId) =>
                setLayerVisibility((prev) => ({ ...prev, [layerId]: prev[layerId] === false ? true : false }))
              }
              onSetAllLayersVisibility={(visible) => {
                const updated: Record<string, boolean> = {};
                STANDARD_PCB_LAYERS.forEach((l) => (updated[l.id] = visible));
                setLayerVisibility(updated);
              }}
              objectVisibility={objectVisibility}
              onToggleObjectVisibility={(objType) =>
                setObjectVisibility((prev) => ({ ...prev, [objType]: prev[objType] === false ? true : false }))
              }
              dimInactiveLayers={dimInactiveLayers}
              onToggleDimInactiveLayers={() => setDimInactiveLayers((v) => !v)}
              highlightedNet={highlightedNet}
              onSelectHighlightNet={setHighlightedNet}
            />
          </aside>
        )}
      </div>

      {/* 3. BOTTOM REAL-TIME STATUS BAR */}
      <footer className="h-7 bg-cad-subpanel border-t border-cad-border px-3 flex items-center justify-between text-[11px] font-mono text-cad-textMuted shrink-0 min-w-0 overflow-x-auto no-scrollbar">
        <div className="flex items-center space-x-4">
          <span className="flex items-center gap-1.5 text-cad-text font-semibold">
            <div className="w-2 h-2 rounded-full bg-emerald-500" />
            PCB Engine Ready
          </span>
          <span>Pads: {pcb.footprints.reduce((acc, f) => acc + f.pads.length, 0)}</span>
          <span>Vias: {pcb.vias.length}</span>
          <span>Tracks: {pcb.tracks.length}</span>
          <span>Unrouted: {ratsnestLines.length}</span>
          {routeStart && (
            <span className="text-blue-600 dark:text-blue-400 font-semibold">
              Tuned Length: {pcb.tracks.filter(t => t.netName === routeNetName).reduce((acc, t) => acc + Math.hypot(t.x2 - t.x1, t.y2 - t.y1), 0).toFixed(1)} mm
            </span>
          )}
        </div>

        <div className="flex items-center space-x-3">
          <span>Active: {activeLayer}</span>
          <span>Zoom: {(zoom * 16.6).toFixed(0)}%</span>
          <span>Snap: {snapEnabled ? 'ON' : 'OFF'}</span>
        </div>
      </footer>

      {/* 4. CONTEXT MENU */}
      {contextMenu && (
        <div
          style={{ top: contextMenu.y, left: contextMenu.x }}
          className="fixed z-50 bg-cad-panel border border-cad-border rounded shadow-xl py-1 text-xs text-cad-text font-medium min-w-[160px] animate-in fade-in duration-75"
        >
          {contextMenu.footprintId && (
            <>
              <button
                onClick={() => {
                  onUpdateProject((prev) => ({
                    ...prev,
                    pcb: {
                      ...prev.pcb,
                      footprints: prev.pcb.footprints.map((fp) =>
                        fp.id === contextMenu.footprintId
                          ? { ...fp, rotation: (fp.rotation + 90) % 360 }
                          : fp
                      ),
                    },
                  }), 'Rotate Footprint');
                  setContextMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-cad-subpanel flex items-center gap-2"
              >
                <RotateCw size={13} /> Rotate 90° (R)
              </button>

              <button
                onClick={() => {
                  onUpdateProject((prev) => ({
                    ...prev,
                    pcb: {
                      ...prev.pcb,
                      footprints: prev.pcb.footprints.map((fp) =>
                        fp.id === contextMenu.footprintId
                          ? { ...fp, layer: fp.layer === 'F.Cu' ? 'B.Cu' : 'F.Cu' }
                          : fp
                      ),
                    },
                  }), 'Flip Footprint Side');
                  setContextMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-cad-subpanel flex items-center gap-2"
              >
                <FlipHorizontal size={13} /> Flip Side (F)
              </button>

              <div className="h-px bg-cad-border my-1" />

              <button
                onClick={() => {
                  onUpdateProject((prev) => ({
                    ...prev,
                    pcb: {
                      ...prev.pcb,
                      footprints: prev.pcb.footprints.filter((fp) => fp.id !== contextMenu.footprintId),
                    },
                  }), 'Delete Footprint');
                  setContextMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-red-600/20 text-red-400 flex items-center gap-2"
              >
                <Trash2 size={13} /> Delete Footprint
              </button>
            </>
          )}

          {!contextMenu.footprintId && (
            <button
              onClick={() => {
                const refilled = ZoneEngine.refillAllZones(pcb, project.designRules);
                onUpdateProject((prev) => ({
                  ...prev,
                  pcb: refilled,
                }), 'Refill Copper Zones');
                setContextMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left hover:bg-cad-subpanel flex items-center gap-2"
            >
              <Zap size={13} /> Refill Zones (B)
            </button>
          )}
        </div>
      )}

      {/* 5. BOARD SETUP MODAL */}
      <BoardSetupModal
        project={project}
        isOpen={showBoardSetup}
        onClose={() => setShowBoardSetup(false)}
        onSave={onUpdateProject}
      />
    </div>
  );
};
