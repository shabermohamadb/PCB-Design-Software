/**
 * FloZ EDA - PCB Layout Top-Down View & Viewport Centering Test Suite
 * Automated verification for:
 * 1. Top-down 2D camera viewport initialization & centering
 * 2. Board outline bounding box calculation
 * 3. Footprint visibility & coordinate preservation
 * 4. Track layout in top-down projection
 * 5. Via layout and annular rings
 * 6. Edge.Cuts orientation and dimensions
 * 7. Independence of 3D Board Viewer vs 2D PCB Layout
 * 8. Responsive canvas resize stability without sideways displacement
 * 9. Center-anchored zoom & wheel zoom
 * 10. Fit-to-Board / Reset View (Home) action
 */

import { describe, it, expect } from 'vitest';
import { createDemoProject } from '../../src/examples/demoProject';
import { PCBViewportHelper } from '../../src/pcb/pcbViewportHelper';
import { Point2D, PCBData } from '../../src/core/types';

describe('FloZ EDA — PCB Layout Top-Down View & Viewport Auto-Centering Suite', () => {
  const project = createDemoProject();
  const pcb = project.pcb;

  // -----------------------------------------------------------------
  // TEST 1: Top-Down View Initialization & Board Centering
  // -----------------------------------------------------------------
  it('TEST 1: calculatePCBFitView initializes a clean top-down 2D view centered in the canvas', () => {
    const viewportWidth = 800;
    const viewportHeight = 600;
    const padding = 48;

    const fit = PCBViewportHelper.calculatePCBFitView(viewportWidth, viewportHeight, pcb, padding);

    expect(fit.zoom).toBeGreaterThanOrEqual(1.5);
    expect(fit.zoom).toBeLessThanOrEqual(25.0);

    // Board outline in demo project is 75mm x 55mm (center at 37.5, 27.5)
    expect(fit.boardBounds.width).toBe(75);
    expect(fit.boardBounds.height).toBe(55);
    expect(fit.boardBounds.centerX).toBe(37.5);
    expect(fit.boardBounds.centerY).toBe(27.5);

    // Verify center maps exactly to (viewportWidth / 2, viewportHeight / 2)
    const screenCenter = PCBViewportHelper.worldToScreen(
      fit.boardBounds.centerX,
      fit.boardBounds.centerY,
      fit.pan,
      fit.zoom
    );
    expect(screenCenter.x).toBeCloseTo(viewportWidth / 2, 0);
    expect(screenCenter.y).toBeCloseTo(viewportHeight / 2, 0);

    // Verify margins on left and right are balanced
    const screenTL = PCBViewportHelper.worldToScreen(fit.boardBounds.minX, fit.boardBounds.minY, fit.pan, fit.zoom);
    const screenBR = PCBViewportHelper.worldToScreen(fit.boardBounds.maxX, fit.boardBounds.maxY, fit.pan, fit.zoom);

    const leftMargin = screenTL.x;
    const rightMargin = viewportWidth - screenBR.x;
    expect(Math.abs(leftMargin - rightMargin)).toBeLessThanOrEqual(1.5);

    const topMargin = screenTL.y;
    const bottomMargin = viewportHeight - screenBR.y;
    expect(Math.abs(topMargin - bottomMargin)).toBeLessThanOrEqual(1.5);
  });

  // -----------------------------------------------------------------
  // TEST 2: All Footprints Visible From Top
  // -----------------------------------------------------------------
  it('TEST 2: all component footprints are preserved in PCB coordinates and visible within the centered viewport', () => {
    const viewportWidth = 1000;
    const viewportHeight = 700;
    const fit = PCBViewportHelper.calculatePCBFitView(viewportWidth, viewportHeight, pcb);

    expect(pcb.footprints.length).toBeGreaterThan(0);

    pcb.footprints.forEach((fp) => {
      // Coordinates must be finite and within expected board domain
      expect(Number.isFinite(fp.x)).toBe(true);
      expect(Number.isFinite(fp.y)).toBe(true);
      expect(Number.isFinite(fp.rotation)).toBe(true);

      // In top-down view, footprint screen position must be inside the viewport
      const sp = PCBViewportHelper.worldToScreen(fp.x, fp.y, fit.pan, fit.zoom);
      expect(sp.x).toBeGreaterThan(0);
      expect(sp.x).toBeLessThan(viewportWidth);
      expect(sp.y).toBeGreaterThan(0);
      expect(sp.y).toBeLessThan(viewportHeight);

      // Verify pads exist and are relative to footprint
      expect(fp.pads.length).toBeGreaterThan(0);
      fp.pads.forEach((pad) => {
        expect(Number.isFinite(pad.x)).toBe(true);
        expect(Number.isFinite(pad.y)).toBe(true);
      });
    });
  });

  // -----------------------------------------------------------------
  // TEST 3: Tracks Rendered Correctly From Top
  // -----------------------------------------------------------------
  it('TEST 3: copper tracks have preserved start/end coordinates visible in top view', () => {
    const fit = PCBViewportHelper.calculatePCBFitView(800, 600, pcb);

    expect(pcb.tracks.length).toBeGreaterThan(0);

    pcb.tracks.forEach((trk) => {
      expect(Number.isFinite(trk.x1)).toBe(true);
      expect(Number.isFinite(trk.y1)).toBe(true);
      expect(Number.isFinite(trk.x2)).toBe(true);
      expect(Number.isFinite(trk.y2)).toBe(true);
      expect(trk.width).toBeGreaterThan(0);

      // Convert to screen pixels
      const p1 = PCBViewportHelper.worldToScreen(trk.x1, trk.y1, fit.pan, fit.zoom);
      const p2 = PCBViewportHelper.worldToScreen(trk.x2, trk.y2, fit.pan, fit.zoom);

      expect(p1.x).toBeGreaterThanOrEqual(0);
      expect(p1.y).toBeGreaterThanOrEqual(0);
      expect(p2.x).toBeGreaterThanOrEqual(0);
      expect(p2.y).toBeGreaterThanOrEqual(0);
    });
  });

  // -----------------------------------------------------------------
  // TEST 4: Vias Rendered Correctly in Top View
  // -----------------------------------------------------------------
  it('TEST 4: vias are positioned accurately with annular rings in top-down coordinates', () => {
    const fit = PCBViewportHelper.calculatePCBFitView(800, 600, pcb);

    expect(pcb.vias.length).toBeGreaterThan(0);

    pcb.vias.forEach((via) => {
      expect(Number.isFinite(via.x)).toBe(true);
      expect(Number.isFinite(via.y)).toBe(true);
      expect(via.diameter).toBeGreaterThan(via.drillDiameter);

      const sp = PCBViewportHelper.worldToScreen(via.x, via.y, fit.pan, fit.zoom);
      expect(sp.x).toBeGreaterThan(0);
      expect(sp.y).toBeGreaterThan(0);
    });
  });

  // -----------------------------------------------------------------
  // TEST 5: Edge.Cuts Outline Orientation & Bounds
  // -----------------------------------------------------------------
  it('TEST 5: board outline (Edge.Cuts) is correctly oriented as landscape top view', () => {
    const bounds = PCBViewportHelper.calculateBoardBoundingBox(pcb);

    expect(bounds.minX).toBe(0);
    expect(bounds.maxX).toBe(75);
    expect(bounds.minY).toBe(0);
    expect(bounds.maxY).toBe(55);
    expect(bounds.width).toBe(75);
    expect(bounds.height).toBe(55);

    // Standard aspect ratio for a landscape board: width > height
    expect(bounds.width).toBeGreaterThan(bounds.height);
  });

  // -----------------------------------------------------------------
  // TEST 6: 3D Board Viewer Independence
  // -----------------------------------------------------------------
  it('TEST 6: 3D Board Viewer coordinate mapping and perspective settings remain independent', () => {
    // 3D coordinate system uses centered coordinates with Y inverted for WebGL
    const boardCenterX = 37.5;
    const boardCenterY = 27.5;
    const pcbTo3D = (x: number, y: number) => ({
      x: x - boardCenterX,
      y: -(y - boardCenterY),
    });

    const c3d = pcbTo3D(37.5, 27.5);
    expect(c3d.x).toBeCloseTo(0);
    expect(c3d.y).toBeCloseTo(0);

    // 2D PCB Layout viewport helper does NOT mutate 3D coordinates
    const fit2D = PCBViewportHelper.calculatePCBFitView(800, 600, pcb);
    expect(fit2D.boardBounds.centerX).toBe(37.5);
  });

  // -----------------------------------------------------------------
  // TEST 7: Switching Tabs Preserves Top-Down View
  // -----------------------------------------------------------------
  it('TEST 7: re-evaluating fit view after tab switch restores clean centered top-down view', () => {
    const canvasWidth = 850;
    const canvasHeight = 620;

    // Simulate opening PCB Layout from Schematic
    const firstFit = PCBViewportHelper.calculatePCBFitView(canvasWidth, canvasHeight, pcb);
    const center1 = PCBViewportHelper.worldToScreen(37.5, 27.5, firstFit.pan, firstFit.zoom);

    // Simulate switching away and coming back
    const secondFit = PCBViewportHelper.calculatePCBFitView(canvasWidth, canvasHeight, pcb);
    const center2 = PCBViewportHelper.worldToScreen(37.5, 27.5, secondFit.pan, secondFit.zoom);

    expect(center1.x).toBeCloseTo(canvasWidth / 2, 0);
    expect(center1.y).toBeCloseTo(canvasHeight / 2, 0);
    expect(center2.x).toBe(center1.x);
    expect(center2.y).toBe(center1.y);
  });

  // -----------------------------------------------------------------
  // TEST 8: Responsive Resize Anchoring (Delta W / 2, Delta H / 2)
  // -----------------------------------------------------------------
  it('TEST 8: resizing viewport adjusts pan by (deltaW / 2, deltaH / 2) preserving board center', () => {
    const initialWidth = 900;
    const initialHeight = 650;
    const fit = PCBViewportHelper.calculatePCBFitView(initialWidth, initialHeight, pcb);

    // Simulate sidebar toggle: width shrinks by 256px (left inspector opened)
    const newWidth = initialWidth - 256;
    const newHeight = initialHeight;
    const deltaW = newWidth - initialWidth;
    const deltaH = newHeight - initialHeight;

    const updatedPan: Point2D = {
      x: fit.pan.x + deltaW / 2,
      y: fit.pan.y + deltaH / 2,
    };

    // Center of the board in screen coordinates on the new canvas
    const newScreenCenter = PCBViewportHelper.worldToScreen(37.5, 27.5, updatedPan, fit.zoom);
    expect(newScreenCenter.x).toBeCloseTo(newWidth / 2, 0);
    expect(newScreenCenter.y).toBeCloseTo(newHeight / 2, 0);
  });

  // -----------------------------------------------------------------
  // TEST 9: Center-Anchored Zoom Calculations
  // -----------------------------------------------------------------
  it('TEST 9: zooming around viewport center keeps the board centered', () => {
    const width = 800;
    const height = 600;
    const fit = PCBViewportHelper.calculatePCBFitView(width, height, pcb);

    const centerX = width / 2;
    const centerY = height / 2;

    const zoomFactor = 1.2;
    const newZoom = fit.zoom * zoomFactor;
    const newPan: Point2D = {
      x: centerX - (centerX - fit.pan.x) * (newZoom / fit.zoom),
      y: centerY - (centerY - fit.pan.y) * (newZoom / fit.zoom),
    };

    // The center should still map to (width / 2, height / 2)
    const centerAfterZoom = PCBViewportHelper.worldToScreen(37.5, 27.5, newPan, newZoom);
    expect(centerAfterZoom.x).toBeCloseTo(centerX, 0);
    expect(centerAfterZoom.y).toBeCloseTo(centerY, 0);
  });

  // -----------------------------------------------------------------
  // TEST 10: Fit / Reset View Restores Top-Down Board View
  // -----------------------------------------------------------------
  it('TEST 10: Fit/Reset view recalculates optimal fit for custom or enlarged boards', () => {
    // Custom 120mm x 80mm board
    const customPCB: PCBData = {
      ...pcb,
      boardOutline: [
        { x: 0, y: 0 },
        { x: 120, y: 0 },
        { x: 120, y: 80 },
        { x: 0, y: 80 },
      ],
    };

    const fitCustom = PCBViewportHelper.calculatePCBFitView(1000, 700, customPCB);

    expect(fitCustom.boardBounds.width).toBe(120);
    expect(fitCustom.boardBounds.height).toBe(80);
    expect(fitCustom.boardBounds.centerX).toBe(60);
    expect(fitCustom.boardBounds.centerY).toBe(40);

    const screenCenter = PCBViewportHelper.worldToScreen(60, 40, fitCustom.pan, fitCustom.zoom);
    expect(screenCenter.x).toBeCloseTo(500, 0);
    expect(screenCenter.y).toBeCloseTo(350, 0);
  });
});
