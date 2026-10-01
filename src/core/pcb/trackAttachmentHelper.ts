/**
 * FloZ EDA - PCB Track Attachment & Dynamic Movement Engine
 * Keeps copper tracks and vias rigidly attached to component pads when
 * footprints are moved or rotated (KiCad-class interactive track rubber-banding).
 */

import {
  PCBFootprintInstance,
  PCBTrackSegment,
  PCBVia,
  Point2D,
  PCBPad,
} from '@core/types';

export class PCBTrackAttachmentHelper {
  /**
   * Calculates the exact world coordinates of a pad within a footprint
   */
  public static getPadWorldPosition(
    fp: { x: number; y: number; rotation: number },
    pad: { x: number; y: number }
  ): Point2D {
    const rad = (fp.rotation * Math.PI) / 180;
    const cosR = Math.cos(rad);
    const sinR = Math.sin(rad);
    return {
      x: Math.round((fp.x + pad.x * cosR - pad.y * sinR) * 100) / 100,
      y: Math.round((fp.y + pad.x * sinR + pad.y * cosR) * 100) / 100,
    };
  }

  /**
   * Moves a footprint to a new position, dynamically stretching/moving all connected copper tracks and vias.
   */
  public static moveFootprintWithTracks(
    footprintId: string,
    newPos: Point2D,
    footprints: PCBFootprintInstance[],
    tracks: PCBTrackSegment[],
    vias: PCBVia[],
    tolerance = 0.5
  ): {
    footprints: PCBFootprintInstance[];
    tracks: PCBTrackSegment[];
    vias: PCBVia[];
  } {
    const targetFp = footprints.find((fp) => fp.id === footprintId);
    if (!targetFp) {
      return { footprints, tracks, vias };
    }

    // Build map of old pad world positions -> new pad world positions
    const padDisplacements: Array<{ oldPos: Point2D; newPos: Point2D; netName?: string }> = [];

    targetFp.pads.forEach((pad) => {
      const oldPos = this.getPadWorldPosition(targetFp, pad);
      const newPosForPad = this.getPadWorldPosition(
        { x: newPos.x, y: newPos.y, rotation: targetFp.rotation },
        pad
      );
      padDisplacements.push({
        oldPos,
        newPos: newPosForPad,
        netName: pad.netName,
      });
    });

    // Update tracks: if an endpoint matches oldPos, move it to newPos
    const updatedTracks = tracks.map((track) => {
      let x1 = track.x1;
      let y1 = track.y1;
      let x2 = track.x2;
      let y2 = track.y2;
      let modified = false;

      padDisplacements.forEach(({ oldPos, newPos: pNew, netName }) => {
        // If netName matches or track has no net, check distance
        const netMatches = !netName || !track.netName || track.netName === netName;
        if (!netMatches) return;

        if (Math.hypot(x1 - oldPos.x, y1 - oldPos.y) <= tolerance) {
          x1 = pNew.x;
          y1 = pNew.y;
          modified = true;
        }
        if (Math.hypot(x2 - oldPos.x, y2 - oldPos.y) <= tolerance) {
          x2 = pNew.x;
          y2 = pNew.y;
          modified = true;
        }
      });

      return modified ? { ...track, x1, y1, x2, y2 } : track;
    });

    // Update vias attached to pads
    const updatedVias = vias.map((via) => {
      let vx = via.x;
      let vy = via.y;
      let modified = false;

      padDisplacements.forEach(({ oldPos, newPos: pNew, netName }) => {
        const netMatches = !netName || !via.netName || via.netName === netName;
        if (netMatches && Math.hypot(vx - oldPos.x, vy - oldPos.y) <= tolerance) {
          vx = pNew.x;
          vy = pNew.y;
          modified = true;
        }
      });

      return modified ? { ...via, x: vx, y: vy } : via;
    });

    const updatedFootprints = footprints.map((fp) =>
      fp.id === footprintId ? { ...fp, x: newPos.x, y: newPos.y } : fp
    );

    return {
      footprints: updatedFootprints,
      tracks: updatedTracks,
      vias: updatedVias,
    };
  }

  /**
   * Rotates a footprint by a given angle (e.g. 90°), updating pad coordinates and re-anchoring all connected tracks.
   */
  public static rotateFootprintWithTracks(
    footprintId: string,
    newRotation: number,
    footprints: PCBFootprintInstance[],
    tracks: PCBTrackSegment[],
    vias: PCBVia[],
    tolerance = 0.5
  ): {
    footprints: PCBFootprintInstance[];
    tracks: PCBTrackSegment[];
    vias: PCBVia[];
  } {
    const targetFp = footprints.find((fp) => fp.id === footprintId);
    if (!targetFp) {
      return { footprints, tracks, vias };
    }

    const padDisplacements: Array<{ oldPos: Point2D; newPos: Point2D; netName?: string }> = [];

    targetFp.pads.forEach((pad) => {
      const oldPos = this.getPadWorldPosition(targetFp, pad);
      const newPosForPad = this.getPadWorldPosition(
        { x: targetFp.x, y: targetFp.y, rotation: newRotation },
        pad
      );
      padDisplacements.push({
        oldPos,
        newPos: newPosForPad,
        netName: pad.netName,
      });
    });

    const updatedTracks = tracks.map((track) => {
      let x1 = track.x1;
      let y1 = track.y1;
      let x2 = track.x2;
      let y2 = track.y2;
      let modified = false;

      padDisplacements.forEach(({ oldPos, newPos: pNew, netName }) => {
        const netMatches = !netName || !track.netName || track.netName === netName;
        if (!netMatches) return;

        if (Math.hypot(x1 - oldPos.x, y1 - oldPos.y) <= tolerance) {
          x1 = pNew.x;
          y1 = pNew.y;
          modified = true;
        }
        if (Math.hypot(x2 - oldPos.x, y2 - oldPos.y) <= tolerance) {
          x2 = pNew.x;
          y2 = pNew.y;
          modified = true;
        }
      });

      return modified ? { ...track, x1, y1, x2, y2 } : track;
    });

    const updatedVias = vias.map((via) => {
      let vx = via.x;
      let vy = via.y;
      let modified = false;

      padDisplacements.forEach(({ oldPos, newPos: pNew, netName }) => {
        const netMatches = !netName || !via.netName || via.netName === netName;
        if (netMatches && Math.hypot(vx - oldPos.x, vy - oldPos.y) <= tolerance) {
          vx = pNew.x;
          vy = pNew.y;
          modified = true;
        }
      });

      return modified ? { ...via, x: vx, y: vy } : via;
    });

    const updatedFootprints = footprints.map((fp) =>
      fp.id === footprintId ? { ...fp, rotation: newRotation } : fp
    );

    return {
      footprints: updatedFootprints,
      tracks: updatedTracks,
      vias: updatedVias,
    };
  }

  /**
   * Moves multiple selected footprints together, translating their connected tracks rigidly or stretching endpoints.
   */
  public static moveMultipleFootprintsWithTracks(
    footprintIds: string[],
    delta: Point2D,
    footprints: PCBFootprintInstance[],
    tracks: PCBTrackSegment[],
    vias: PCBVia[],
    tolerance = 0.5
  ): {
    footprints: PCBFootprintInstance[];
    tracks: PCBTrackSegment[];
    vias: PCBVia[];
  } {
    if (footprintIds.length === 0 || (delta.x === 0 && delta.y === 0)) {
      return { footprints, tracks, vias };
    }

    const padDisplacements: Array<{ oldPos: Point2D; newPos: Point2D; netName?: string }> = [];
    const movingFpSet = new Set(footprintIds);

    footprints.forEach((fp) => {
      if (!movingFpSet.has(fp.id)) return;
      fp.pads.forEach((pad) => {
        const oldPos = this.getPadWorldPosition(fp, pad);
        const newPos = {
          x: Math.round((oldPos.x + delta.x) * 100) / 100,
          y: Math.round((oldPos.y + delta.y) * 100) / 100,
        };
        padDisplacements.push({ oldPos, newPos, netName: pad.netName });
      });
    });

    const updatedTracks = tracks.map((track) => {
      let x1 = track.x1;
      let y1 = track.y1;
      let x2 = track.x2;
      let y2 = track.y2;
      let modified = false;

      padDisplacements.forEach(({ oldPos, newPos: pNew, netName }) => {
        const netMatches = !netName || !track.netName || track.netName === netName;
        if (!netMatches) return;

        if (Math.hypot(x1 - oldPos.x, y1 - oldPos.y) <= tolerance) {
          x1 = pNew.x;
          y1 = pNew.y;
          modified = true;
        }
        if (Math.hypot(x2 - oldPos.x, y2 - oldPos.y) <= tolerance) {
          x2 = pNew.x;
          y2 = pNew.y;
          modified = true;
        }
      });

      return modified ? { ...track, x1, y1, x2, y2 } : track;
    });

    const updatedVias = vias.map((via) => {
      let vx = via.x;
      let vy = via.y;
      let modified = false;

      padDisplacements.forEach(({ oldPos, newPos: pNew, netName }) => {
        const netMatches = !netName || !via.netName || via.netName === netName;
        if (netMatches && Math.hypot(vx - oldPos.x, vy - oldPos.y) <= tolerance) {
          vx = pNew.x;
          vy = pNew.y;
          modified = true;
        }
      });

      return modified ? { ...via, x: vx, y: vy } : via;
    });

    const updatedFootprints = footprints.map((fp) =>
      movingFpSet.has(fp.id)
        ? {
            ...fp,
            x: Math.round((fp.x + delta.x) * 100) / 100,
            y: Math.round((fp.y + delta.y) * 100) / 100,
          }
        : fp
    );

    return {
      footprints: updatedFootprints,
      tracks: updatedTracks,
      vias: updatedVias,
    };
  }
}
