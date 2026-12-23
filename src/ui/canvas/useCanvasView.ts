/**
 * FLOZ ECA - Zoomable drawing area
 * Shared by the schematic and board editors: size and pixel density of the canvas, zoom and pan, and
 * the conversion between screen and drawing coordinates.
 */

import { RefObject, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { BoundingBox2D, Point2D } from '../../core/types';

export interface CanvasView {
  /** Pixels per mm */
  zoom: number;
  panX: number;
  panY: number;
}

export interface ViewLimits {
  minZoom: number;
  maxZoom: number;
}

export function zoomAt(view: CanvasView, factor: number, at: Point2D, limits: ViewLimits): CanvasView {
  const zoom = Math.min(limits.maxZoom, Math.max(limits.minZoom, view.zoom * factor));
  const k = zoom / view.zoom;
  return { zoom, panX: at.x - (at.x - view.panX) * k, panY: at.y - (at.y - view.panY) * k };
}

/** View that shows a box in the middle of the canvas */
export function fitView(bounds: BoundingBox2D, width: number, height: number, limits: ViewLimits, margin = 48): CanvasView {
  const w = Math.max(1, bounds.maxX - bounds.minX);
  const h = Math.max(1, bounds.maxY - bounds.minY);
  const wanted = Math.min(Math.max(50, width - 2 * margin) / w, Math.max(50, height - 2 * margin) / h);
  const zoom = Math.min(limits.maxZoom, Math.max(limits.minZoom, wanted));
  return { zoom, panX: width / 2 - ((bounds.minX + bounds.maxX) / 2) * zoom, panY: height / 2 - ((bounds.minY + bounds.maxY) / 2) * zoom };
}

export interface CanvasViewControls {
  containerRef: RefObject<HTMLDivElement | null>;
  view: CanvasView;
  /** The current view, also between two renders */
  viewRef: RefObject<CanvasView>;
  size: { width: number; height: number };
  setView: (next: CanvasView | ((prev: CanvasView) => CanvasView)) => void;
  zoomBy: (factor: number, at?: Point2D) => void;
  fit: (bounds: BoundingBox2D, maxZoom?: number) => void;
  /** Centres a place, zooming in when it is too small to see */
  show: (p: Point2D, minZoom: number) => void;
  toWorld: (e: { clientX: number; clientY: number }) => Point2D;
}

export function useCanvasView(limits: ViewLimits, initial: () => BoundingBox2D, maxInitialZoom: number): CanvasViewControls {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [view, setViewState] = useState<CanvasView>({ zoom: 1, panX: 0, panY: 0 });
  const viewRef = useRef(view);
  const sizeRef = useRef(size);
  const initialRef = useRef(initial);

  const setView = useCallback((next: CanvasView | ((prev: CanvasView) => CanvasView)) => {
    viewRef.current = typeof next === 'function' ? next(viewRef.current) : next;
    setViewState(viewRef.current);
  }, []);

  const fit = useCallback(
    (bounds: BoundingBox2D, maxZoom = limits.maxZoom) => {
      const { width, height } = sizeRef.current;
      if (width > 0) setView(fitView(bounds, width, height, { ...limits, maxZoom }));
    },
    [limits, setView]
  );

  useLayoutEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const measure = () => {
      const width = element.clientWidth;
      const height = element.clientHeight;
      const before = sizeRef.current;
      if (width === 0 || height === 0 || (width === before.width && height === before.height)) return;
      sizeRef.current = { width, height };
      setSize(sizeRef.current);
      if (before.width === 0) fit(initialRef.current(), maxInitialZoom);
      // The middle stays where it is when a side panel opens or the window changes
      else setView((v) => ({ ...v, panX: v.panX + (width - before.width) / 2, panY: v.panY + (height - before.height) / 2 }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [fit, setView, maxInitialZoom]);

  const zoomBy = useCallback(
    (factor: number, at?: Point2D) => {
      const { width, height } = sizeRef.current;
      setView((v) => zoomAt(v, factor, at ?? { x: width / 2, y: height / 2 }, limits));
    },
    [limits, setView]
  );

  // React attaches wheel listeners as passive, which cannot keep the page from scrolling
  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = element.getBoundingClientRect();
      const pixels = e.deltaMode === 1 ? e.deltaY * 30 : e.deltaMode === 2 ? e.deltaY * 300 : e.deltaY;
      if (e.shiftKey && !e.ctrlKey) setView((v) => ({ ...v, panX: v.panX - (pixels || e.deltaX) }));
      else zoomBy(Math.exp(-Math.max(-200, Math.min(200, pixels)) * 0.0015), { x: e.clientX - rect.left, y: e.clientY - rect.top });
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [setView, zoomBy]);

  const show = useCallback(
    (p: Point2D, minZoom: number) => {
      const { width, height } = sizeRef.current;
      setView((v) => {
        const zoom = Math.max(v.zoom, minZoom);
        return { zoom, panX: width / 2 - p.x * zoom, panY: height / 2 - p.y * zoom };
      });
    },
    [setView]
  );

  const toWorld = useCallback((e: { clientX: number; clientY: number }): Point2D => {
    const rect = containerRef.current!.getBoundingClientRect();
    const v = viewRef.current;
    return { x: (e.clientX - rect.left - v.panX) / v.zoom, y: (e.clientY - rect.top - v.panY) / v.zoom };
  }, []);

  return useMemo(
    () => ({ containerRef, view, viewRef, size, setView, zoomBy, fit, show, toWorld }),
    [view, size, setView, zoomBy, fit, show, toWorld]
  );
}

/** Sizes a canvas for the screen's pixel density and clears it. Drawing is then in CSS pixels. */
export function prepareCanvas(canvas: HTMLCanvasElement, width: number, height: number): CanvasRenderingContext2D | null {
  const ratio = window.devicePixelRatio || 1;
  const w = Math.round(width * ratio);
  const h = Math.round(height * ratio);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, width, height);
  return ctx;
}

/** Dots on the grid. Skips lines so that they never get closer than a few pixels. */
export function drawGrid(ctx: CanvasRenderingContext2D, view: CanvasView, width: number, height: number, spacing: number, color: string): void {
  let step = spacing;
  while (step * view.zoom < 9) step *= step * view.zoom < 1 ? 10 : 2;
  const x0 = Math.floor(-view.panX / view.zoom / step) * step;
  const y0 = Math.floor(-view.panY / view.zoom / step) * step;
  ctx.fillStyle = color;
  for (let x = x0; x * view.zoom + view.panX <= width; x += step) {
    const sx = x * view.zoom + view.panX - 0.75;
    for (let y = y0; y * view.zoom + view.panY <= height; y += step) ctx.fillRect(sx, y * view.zoom + view.panY - 0.75, 1.5, 1.5);
  }
}
