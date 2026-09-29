/**
 * FloZ EDA - PCB Viewport Helper
 * Top-down 2D camera transform, board bounding box calculations,
 * and responsive centering engine for PCB Layout.
 */

import { PCBData, Point2D } from '../core/types';

export interface BoardBoundingBox {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  width: number;
  height: number;
  centerX: number;
  centerY: number;
}

export interface PCBViewportFitResult {
  zoom: number;
  pan: Point2D;
  boardBounds: BoardBoundingBox;
}

export class PCBViewportHelper {
  /**
   * Computes the bounding box of the PCB board outline and footprints in mm coordinates.
   */
  public static calculateBoardBoundingBox(pcb: PCBData): BoardBoundingBox {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;

    // 1. Board Outline (Edge.Cuts)
    if (pcb.boardOutline && pcb.boardOutline.length >= 3) {
      pcb.boardOutline.forEach((pt) => {
        if (Number.isFinite(pt.x)) {
          minX = Math.min(minX, pt.x);
          maxX = Math.max(maxX, pt.x);
        }
        if (Number.isFinite(pt.y)) {
          minY = Math.min(minY, pt.y);
          maxY = Math.max(maxY, pt.y);
        }
      });
    }

    // 2. Fallback to footprints if board outline is missing or degenerate
    if (!Number.isFinite(minX) || !Number.isFinite(maxX) || maxX <= minX || maxY <= minY) {
      if (pcb.footprints && pcb.footprints.length > 0) {
        pcb.footprints.forEach((fp) => {
          if (Number.isFinite(fp.x) && Number.isFinite(fp.y)) {
            minX = Math.min(minX, fp.x - 8);
            maxX = Math.max(maxX, fp.x + 8);
            minY = Math.min(minY, fp.y - 8);
            maxY = Math.max(maxY, fp.y + 8);
          }
        });
      }
    }

    // 3. Fallback to standard 100x80 mm Eurocard outline if completely empty
    if (!Number.isFinite(minX) || !Number.isFinite(maxX) || maxX <= minX || maxY <= minY) {
      minX = 0;
      maxX = 100;
      minY = 0;
      maxY = 80;
    }

    const width = Math.max(10, maxX - minX);
    const height = Math.max(10, maxY - minY);
    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;

    return {
      minX,
      maxX,
      minY,
      maxY,
      width,
      height,
      centerX,
      centerY,
    };
  }

  /**
   * Calculates the top-down 2D viewport transform (zoom and pan)
   * to center and fit the PCB board within the available viewport dimensions.
   */
  public static calculatePCBFitView(
    viewportWidth: number,
    viewportHeight: number,
    pcb: PCBData,
    paddingPx = 48
  ): PCBViewportFitResult {
    const bounds = this.calculateBoardBoundingBox(pcb);

    if (viewportWidth <= 0 || viewportHeight <= 0) {
      return {
        zoom: 6.0,
        pan: { x: 320, y: 260 },
        boardBounds: bounds,
      };
    }

    const availWidth = Math.max(80, viewportWidth - paddingPx * 2);
    const availHeight = Math.max(80, viewportHeight - paddingPx * 2);

    const fitZoom = Math.min(availWidth / bounds.width, availHeight / bounds.height);
    // Clamp to standard EDA viewing scale (1.5 px/mm to 25.0 px/mm)
    const clampedZoom = Math.max(1.5, Math.min(25.0, Math.round(fitZoom * 100) / 100));

    const panX = viewportWidth / 2 - bounds.centerX * clampedZoom;
    const panY = viewportHeight / 2 - bounds.centerY * clampedZoom;

    return {
      zoom: clampedZoom,
      pan: { x: panX, y: panY },
      boardBounds: bounds,
    };
  }

  /**
   * Converts world coordinates (mm) to screen coordinates (px).
   */
  public static worldToScreen(wx: number, wy: number, pan: Point2D, zoom: number): Point2D {
    return {
      x: wx * zoom + pan.x,
      y: wy * zoom + pan.y,
    };
  }

  /**
   * Converts screen coordinates (px) to world coordinates (mm).
   */
  public static screenToWorld(sx: number, sy: number, pan: Point2D, zoom: number): Point2D {
    return {
      x: (sx - pan.x) / zoom,
      y: (sy - pan.y) / zoom,
    };
  }
}
