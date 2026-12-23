/**
 * FLOZ ECA - Automatic component placement
 *
 * Parts are placed one at a time, the most connected first, at the position with the shortest
 * connections that keeps every courtyard clear of the others, of mounting holes and of the board
 * edge. Connectors go to the left edge. Parts that are already placed never move unless a complete
 * new placement is requested.
 */

import { ApexProject, BoundingBox2D, FootprintGraphicShape, PCBFootprintInstance, PCBTextGraphic, Point2D } from '@core/types';
import { pointInPolygon, pointToSegmentDistance } from '../geometry/shapes';
import { footprintWorldBounds, normalizeNet, padWorldPosition } from './boardItems';
import { syncBoard } from './boardSync';

export interface PlacementOptions {
  boardMarginMm?: number;
  /** Discard the current placement, routing and outline and start again */
  forceRegenerate?: boolean;
}

/** Room left between courtyards so that tracks and vias fit between parts */
const PART_GAP_MM = 1.5;
const STEP_MM = 0.5;
const HOLE_INSET_MM = 4.0;
/** 3.2 mm drill for M3 screws */
const HOLE_RADIUS_MM = 1.6;
const HOLE_KEEPOUT_MM = HOLE_INSET_MM + HOLE_RADIUS_MM + 1.4;

/** Connectors with a cable side, which has to face outwards */
const EDGE_CONNECTOR = /USB|JST|BarrelJack|TerminalBlock/i;

const snap = (v: number) => Math.round(v / STEP_MM) * STEP_MM;
const grow = (b: BoundingBox2D, by: number): BoundingBox2D => ({ minX: b.minX - by, minY: b.minY - by, maxX: b.maxX + by, maxY: b.maxY + by });
const overlaps = (a: BoundingBox2D, b: BoundingBox2D) => a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY;
const isConnector = (fp: PCBFootprintInstance) => /^(J|P|CN|X)\d/i.test(fp.reference) || /^(Connector|TerminalBlock)/.test(fp.footprintDefId);

function unionBounds(boxes: BoundingBox2D[]): BoundingBox2D {
  return {
    minX: Math.min(...boxes.map((b) => b.minX)),
    minY: Math.min(...boxes.map((b) => b.minY)),
    maxX: Math.max(...boxes.map((b) => b.maxX)),
    maxY: Math.max(...boxes.map((b) => b.maxY)),
  };
}

class Placement {
  public readonly placed: PCBFootprintInstance[] = [];
  private boxes: BoundingBox2D[] = [];
  private anchors = new Map<string, Point2D[]>();

  constructor(private netWeight: Map<string, number>, private obstacles: BoundingBox2D[], private outline: Point2D[] | null, public readonly edge: number) {}

  public add(fp: PCBFootprintInstance): void {
    this.placed.push(fp);
    this.boxes.push(grow(footprintWorldBounds(fp), PART_GAP_MM));
    fp.pads.forEach((pad) => {
      const net = normalizeNet(pad.netName);
      if (!net) return;
      const list = this.anchors.get(net);
      if (list) list.push(padWorldPosition(fp, pad));
      else this.anchors.set(net, [padWorldPosition(fp, pad)]);
    });
  }

  public affinity(fp: PCBFootprintInstance): number {
    return fp.pads.reduce((sum, pad) => sum + (this.anchors.has(normalizeNet(pad.netName)) ? this.netWeight.get(normalizeNet(pad.netName)) || 0 : 0), 0);
  }

  public bounds(): BoundingBox2D {
    return this.boxes.length ? grow(unionBounds(this.boxes), -PART_GAP_MM) : { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  }

  /** `own` is the extent of the part when placed at the origin, for callers that try many places */
  public isFree(fp: PCBFootprintInstance, own = footprintWorldBounds({ ...fp, x: 0, y: 0 })): boolean {
    const box = { minX: own.minX + fp.x, maxX: own.maxX + fp.x, minY: own.minY + fp.y, maxY: own.maxY + fp.y };
    if (this.boxes.some((b) => overlaps(box, b)) || this.obstacles.some((b) => overlaps(box, b))) return false;
    if (!this.outline) return true;
    const outline = this.outline;
    const corners = [
      { x: box.minX, y: box.minY },
      { x: box.maxX, y: box.minY },
      { x: box.maxX, y: box.maxY },
      { x: box.minX, y: box.maxY },
    ];
    return (
      corners.every((c) => pointInPolygon(c, outline) && outline.every((p, i) => pointToSegmentDistance(c, p, outline[(i + 1) % outline.length]) >= this.edge)) &&
      !outline.some((p) => p.x > box.minX && p.x < box.maxX && p.y > box.minY && p.y < box.maxY)
    );
  }

  private wireLength(fp: PCBFootprintInstance): number {
    let total = 0;
    fp.pads.forEach((pad) => {
      const net = normalizeNet(pad.netName);
      const targets = this.anchors.get(net);
      if (!targets) return;
      const p = padWorldPosition(fp, pad);
      let best = Infinity;
      for (const t of targets) best = Math.min(best, Math.hypot(t.x - p.x, t.y - p.y));
      total += best * (this.netWeight.get(net) || 0);
    });
    return total;
  }

  /** Best free position, searched in growing squares around the parts it connects to */
  public find(fp: PCBFootprintInstance, reach: number): PCBFootprintInstance | null {
    const area = this.bounds();
    let cx = (area.minX + area.maxX) / 2;
    let cy = (area.minY + area.maxY) / 2;
    let weight = 0;
    let sx = 0;
    let sy = 0;
    fp.pads.forEach((pad) => {
      const net = normalizeNet(pad.netName);
      const targets = this.anchors.get(net);
      if (!targets) return;
      const w = this.netWeight.get(net) || 0;
      targets.forEach((t) => {
        weight += w / targets.length;
        sx += (t.x * w) / targets.length;
        sy += (t.y * w) / targets.length;
      });
    });
    if (weight > 0) {
      cx = sx / weight;
      cy = sy / weight;
    }
    const rotations = fp.pads.length <= 3 ? [0, 90, 180, 270] : [fp.rotation || 0];
    const extents = rotations.map((rotation) => footprintWorldBounds({ ...fp, x: 0, y: 0, rotation }));
    let best: PCBFootprintInstance | null = null;
    let bestCost = Infinity;
    let ringsAfterHit = 0;
    for (let ring = 0; ring * STEP_MM <= reach && ringsAfterHit < 6; ring++) {
      if (best) ringsAfterHit++;
      for (let i = -ring; i <= ring; i++) {
        const cells = Math.abs(i) === ring ? Array.from({ length: 2 * ring + 1 }, (_, k) => k - ring) : ring === 0 ? [0] : [-ring, ring];
        for (const j of cells) {
          for (let r = 0; r < rotations.length; r++) {
            const candidate = { ...fp, x: snap(cx + i * STEP_MM), y: snap(cy + j * STEP_MM), rotation: rotations[r] };
            if (!this.isFree(candidate, extents[r])) continue;
            const cost = weight > 0 ? this.wireLength(candidate) : Math.hypot(i, j) * STEP_MM;
            if (cost < bestCost - 1e-9) {
              bestCost = cost;
              best = candidate;
            }
          }
        }
      }
    }
    return best;
  }
}

/** Short nets pull harder than nets that reach many pads, such as ground */
function netWeights(footprints: PCBFootprintInstance[]): Map<string, number> {
  const count = new Map<string, number>();
  footprints.forEach((fp) => fp.pads.forEach((p) => normalizeNet(p.netName) && count.set(p.netName!, (count.get(p.netName!) || 0) + 1)));
  return new Map([...count].map(([net, n]) => [net, 1 / Math.max(1, n - 1)]));
}

function moved(fp: PCBFootprintInstance, dx: number, dy: number): PCBFootprintInstance {
  return { ...fp, x: fp.x + dx, y: fp.y + dy };
}

export class AutoPlacer {
  /** Creates missing footprints from the schematic, places them, and draws a board outline when there is none. */
  public static placeComponents(project: ApexProject, options: PlacementOptions = {}): ApexProject {
    const synced = syncBoard(project);
    return this.place(synced.project, new Set(synced.addedIds), options);
  }

  /** Gives a position to the footprints whose ids are listed, leaving all others alone */
  public static place(project: ApexProject, unplaced: Set<string>, options: PlacementOptions = {}): ApexProject {
    const force = !!options.forceRegenerate;
    const all = project.pcb.footprints;
    const toPlace = all.filter((fp) => (force ? !fp.locked : unplaced.has(fp.id)));
    const fixed = all.filter((fp) => !toPlace.includes(fp));
    const outline = project.pcb.boardOutline || [];
    const hasOutline = outline.length >= 3;
    if (toPlace.length === 0 && (hasOutline || all.length === 0)) return project;

    const base = force ? { ...project, pcb: { ...project.pcb, tracks: [], vias: [], zones: project.pcb.zones.map((z) => ({ ...z, filledPolygons: [], isFilled: false })) } } : project;
    const weights = netWeights(all);

    if (hasOutline && !(force && fixed.length === 0)) {
      const board = fixed.length === 0 ? this.withCornerHoles(base) : base;
      const inside = this.placeInside(board, fixed, toPlace, weights, fixed.length === 0);
      if (inside) return this.withTitle(this.keepOrder(board, inside));
    }
    if (fixed.length > 0) {
      if (toPlace.length === 0) return this.withOutline(base, all, options.boardMarginMm);
    }
    return this.placeOnNewBoard(base, fixed, toPlace, weights, options.boardMarginMm);
  }

  private static keepOrder(project: ApexProject, placed: PCBFootprintInstance[]): ApexProject {
    const byId = new Map(placed.map((fp) => [fp.id, fp]));
    return { ...project, pcb: { ...project.pcb, footprints: project.pcb.footprints.map((fp) => byId.get(fp.id) || fp) } };
  }

  private static order(placement: Placement, waiting: PCBFootprintInstance[]): PCBFootprintInstance {
    let best = waiting[0];
    let bestScore = -Infinity;
    waiting.forEach((fp) => {
      const score = placement.affinity(fp) * 10 + fp.pads.length * 0.01;
      if (score > bestScore) {
        bestScore = score;
        best = fp;
      }
    });
    return best;
  }

  /**
   * Places parts within the existing outline. Parts that find no room are set down to the right of
   * the board, where the design rule check reports them, because the outline belongs to the user.
   * With `allOrNothing` the caller gets null instead, so that a new board can be made.
   */
  private static placeInside(
    project: ApexProject,
    fixed: PCBFootprintInstance[],
    toPlace: PCBFootprintInstance[],
    weights: Map<string, number>,
    allOrNothing: boolean
  ): PCBFootprintInstance[] | null {
    const { boardOutline, graphics, keepouts } = project.pcb;
    const obstacles: BoundingBox2D[] = [];
    (graphics || []).forEach((g) => {
      if (g.layer !== 'Edge.Cuts' || g.type !== 'circle' || !g.radius) return;
      const r = g.radius + 1;
      obstacles.push({ minX: (g.x || 0) - r, minY: (g.y || 0) - r, maxX: (g.x || 0) + r, maxY: (g.y || 0) + r });
    });
    (keepouts || []).forEach((k) => {
      if (!k.noComponents || k.points.length < 3) return;
      obstacles.push({ minX: Math.min(...k.points.map((p) => p.x)), minY: Math.min(...k.points.map((p) => p.y)), maxX: Math.max(...k.points.map((p) => p.x)), maxY: Math.max(...k.points.map((p) => p.y)) });
    });
    const box = { minX: Math.min(...boardOutline.map((p) => p.x)), minY: Math.min(...boardOutline.map((p) => p.y)), maxX: Math.max(...boardOutline.map((p) => p.x)), maxY: Math.max(...boardOutline.map((p) => p.y)) };
    const placement = new Placement(weights, obstacles, boardOutline, project.designRules?.boardEdgeClearance || 0.5);
    fixed.forEach((fp) => placement.add(fp));

    let waiting = [...toPlace];
    if (allOrNothing) {
      // An empty board gets its connectors first, spread along the left edge
      const connectors = waiting.filter(isConnector).map((fp) => ({ ...fp, x: 0, y: 0, rotation: EDGE_CONNECTOR.test(fp.footprintDefId) ? 90 : 0 }));
      connectors.forEach((fp, i) => {
        const b = footprintWorldBounds(fp);
        const y = box.minY + ((box.maxY - box.minY) * (i + 1)) / (connectors.length + 1);
        const spot = { ...fp, x: Math.ceil(2 * (box.minX + placement.edge + 0.01 - b.minX)) / 2, y: snap(y - (b.minY + b.maxY) / 2) };
        if (!placement.isFree(spot)) return;
        placement.add(spot);
        waiting = waiting.filter((w) => w.id !== fp.id);
      });
    }
    const centre = { x: snap((box.minX + box.maxX) / 2), y: snap((box.minY + box.maxY) / 2) };
    const reach = Math.max(box.maxX - box.minX, box.maxY - box.minY);
    let parkX = box.maxX + 3;
    while (waiting.length > 0) {
      const next = this.order(placement, waiting);
      waiting.splice(waiting.indexOf(next), 1);
      const first = placement.placed.every(isConnector) ? { ...next, ...centre } : null;
      const spot = first && placement.isFree(first) ? first : placement.find(next, reach);
      if (spot) {
        placement.add(spot);
        continue;
      }
      if (allOrNothing) return null;
      const b = footprintWorldBounds({ ...next, x: 0, y: 0 });
      placement.placed.push({ ...next, x: snap(parkX - b.minX), y: snap(box.minY - b.minY) });
      parkX += b.maxX - b.minX + PART_GAP_MM;
    }
    return placement.placed;
  }

  private static placeOnNewBoard(
    project: ApexProject,
    fixed: PCBFootprintInstance[],
    toPlace: PCBFootprintInstance[],
    weights: Map<string, number>,
    margin?: number
  ): ApexProject {
    const placement = new Placement(weights, [], null, 0);
    fixed.forEach((fp) => placement.add(fp));
    const waiting = toPlace.filter((fp) => !isConnector(fp));
    const connectors = toPlace.filter(isConnector);
    if (fixed.length === 0 && waiting.length === 0) waiting.push(...connectors.splice(0, 1));

    while (waiting.length > 0) {
      const next = this.order(placement, waiting);
      waiting.splice(waiting.indexOf(next), 1);
      placement.add(placement.placed.length === 0 ? { ...next, x: 0, y: 0 } : placement.find(next, 400) || next);
    }

    // Connectors stand in a column on the left, open side outwards
    if (connectors.length > 0) {
      const area = placement.bounds();
      const turned = connectors.map((fp) => ({ ...fp, x: 0, y: 0, rotation: EDGE_CONNECTOR.test(fp.footprintDefId) ? 90 : 0 }));
      const boxes = turned.map(footprintWorldBounds);
      const height = boxes.reduce((sum, b) => sum + b.maxY - b.minY + PART_GAP_MM, -PART_GAP_MM);
      let y = (area.minY + area.maxY) / 2 - height / 2;
      const width = Math.max(...boxes.map((b) => b.maxX - b.minX));
      const left = area.minX - 2 * PART_GAP_MM - width;
      turned.forEach((fp, i) => {
        placement.add(moved(fp, snap(left - boxes[i].minX), snap(y - boxes[i].minY)));
        y += boxes[i].maxY - boxes[i].minY + PART_GAP_MM;
      });
    }

    // Bring the result to the upper left of the sheet
    const area = placement.bounds();
    const room = Math.max(margin ?? 8, HOLE_KEEPOUT_MM);
    const dx = fixed.length > 0 ? 0 : Math.ceil(10 + room - area.minX);
    const dy = fixed.length > 0 ? 0 : Math.ceil(10 + room - area.minY);
    const placed = placement.placed.map((fp) => moved(fp, dx, dy));
    return this.withOutline(this.keepOrder(project, placed), placed, margin);
  }

  /** Rectangular outline around the given parts with a mounting hole in each corner */
  private static withOutline(project: ApexProject, footprints: PCBFootprintInstance[], margin = 8): ApexProject {
    const area = unionBounds(footprints.map(footprintWorldBounds));
    const room = Math.max(margin, HOLE_KEEPOUT_MM);
    // An edge connector sits at the edge itself, clear of the corner holes above and below it
    const leftmost = footprints.filter((fp) => footprintWorldBounds(fp).minX <= area.minX + 1);
    const left = Math.floor(leftmost.length > 0 && leftmost.every(isConnector) ? area.minX - 0.5 : area.minX - room);
    const top = Math.floor(area.minY - room);
    const right = Math.ceil(area.maxX + room);
    const bottom = Math.ceil(area.maxY + room);
    const boardOutline: Point2D[] = [
      { x: left, y: top },
      { x: right, y: top },
      { x: right, y: bottom },
      { x: left, y: bottom },
    ];

    const graphics = (project.pcb.graphics || []).filter((g) => !(g.layer === 'Edge.Cuts' && g.type === 'circle' && g.radius === HOLE_RADIUS_MM));
    return this.withTitle(this.withCornerHoles({ ...project, pcb: { ...project.pcb, boardOutline, graphics } }));
  }

  /** Adds a mounting hole in each corner of a rectangular board that has no holes or cut-outs yet */
  private static withCornerHoles(project: ApexProject): ApexProject {
    const { boardOutline, graphics } = project.pcb;
    const xs = boardOutline.map((p) => p.x);
    const ys = boardOutline.map((p) => p.y);
    const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const rectangular = boardOutline.length === 4 && boardOutline.every((p) => (p.x === left || p.x === right) && (p.y === top || p.y === bottom));
    const roomy = Math.min(right - left, bottom - top) >= 4 * HOLE_KEEPOUT_MM;
    if (!rectangular || !roomy || (graphics || []).some((g) => g.layer === 'Edge.Cuts')) return project;
    const holes = [left + HOLE_INSET_MM, right - HOLE_INSET_MM].flatMap((x) =>
      [top + HOLE_INSET_MM, bottom - HOLE_INSET_MM].map((y): FootprintGraphicShape => ({ type: 'circle', layer: 'Edge.Cuts', x, y, radius: HOLE_RADIUS_MM, strokeWidth: 0.1 }))
    );
    return { ...project, pcb: { ...project.pcb, graphics: [...(graphics || []), ...holes] } };
  }

  /** Prints the project name on a board without any text, where no part is in the way */
  private static withTitle(project: ApexProject): ApexProject {
    const { boardOutline, footprints, texts } = project.pcb;
    const name = (project.metadata.name || '').replace(/_/g, ' ').trim().toUpperCase();
    if ((texts || []).length > 0 || !name) return project;
    const xs = boardOutline.map((p) => p.x);
    const ys = boardOutline.map((p) => p.y);
    const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const size = Math.min(1.5, Math.max(0.8, (right - left - 2 * HOLE_KEEPOUT_MM) / name.length));
    const width = name.length * size;
    const middle = (left + right) / 2;
    const busy = (y: number) =>
      footprints.some((fp) => overlaps(footprintWorldBounds(fp), { minX: middle - width / 2, maxX: middle + width / 2, minY: y - 1, maxY: y + 3.5 }));
    const y = [top + 3, bottom - 5.5].find((v) => !busy(v));
    if (y === undefined) return project;
    const label = (id: string, text: string, at: number, fontSize: number): PCBTextGraphic => ({
      id, text, layer: 'F.Silkscreen', x: middle, y: at, fontSize, strokeWidth: 0.15, rotation: 0, mirror: false,
    });
    return { ...project, pcb: { ...project.pcb, texts: [label('txt_title', name, y, size), label('txt_rev', 'REV 1.0', y + 2.5, 1)] } };
  }
}
