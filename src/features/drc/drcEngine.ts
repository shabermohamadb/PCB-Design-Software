/**
 * FLOZ ECA - Design Rules Checker (DRC)
 *
 * Every distance is measured between the exact copper shapes (rotated, rounded and oval pads
 * included), on the layers the copper is really on.
 *
 * Codes: DRC001 track width, DRC002 via diameter, DRC003 drill size, DRC004 clearance,
 * DRC005 courtyard, DRC006 board edge, DRC007 unconnected, DRC008 hole to hole, DRC009 short
 * circuit, DRC010 annular ring, DRC011 board outline, DRC012 keepout, DRC013 silkscreen on pad,
 * DRC014 via definition, DRC015 zone not filled, DRC016 copper on a missing layer.
 */

import { ApexProject, DiagnosticSeverity, DiagnosticViolation, DRCConfiguration, PCBLayerId, Point2D } from '@core/types';
import { RatsnestGenerator } from '@core/pcb/ratsnest';
import {
  CopperItem,
  boardCopperLayers,
  boardHoles,
  collectCopperItems,
  courtyardWorldPolygon,
  localToWorld,
  normalizeNet,
  padWorldShape,
  requiredClearance,
  resolveNetClass,
} from '@core/pcb/boardItems';
import {
  SpatialGrid,
  boundsOverlap,
  pointInPolygon,
  segmentShape,
  shapeBounds,
  shapeDistance,
  shapeToOutlineDistance,
  shapeToPolygonDistance,
} from '@core/geometry/shapes';
import { TOUCH_TOLERANCE, filledIslands } from '@core/pcb/copperConnectivity';
import { shapeStrokes, strokeSegments } from '@core/pcb/graphics';

export const DEFAULT_DRC_CONFIG: DRCConfiguration = {
  checkClearances: true,
  checkTrackWidths: true,
  checkViaHoles: true,
  checkBoardEdge: true,
  checkCourtyardCollisions: true,
  checkUnconnectedNets: true,
  checkSilkscreenOverPads: true,
  checkKeepouts: true,
};

/** How far from a narrow pad a track may stay below its class width */
const NECK_LENGTH_MM = 4;
const EPS = 1e-3;
const mm = (v: number) => `${v < 0.9995 ? v.toFixed(3).replace(/(\.\d\d)0$/, '$1') : v.toFixed(2)}mm`;
const netLabel = (n: string) => n || 'no net';

export class DRCEngine {
  public static run(project: ApexProject, config?: DRCConfiguration): DiagnosticViolation[] {
    const cfg = { ...DEFAULT_DRC_CONFIG, ...(config || project.drcConfig || {}) };
    const { designRules: rules, pcb, netGraph } = project;
    const violations: DiagnosticViolation[] = [];
    const add = (
      code: string,
      severity: DiagnosticSeverity,
      id: string,
      title: string,
      description: string,
      at: Point2D,
      objectIds: string[]
    ) => violations.push({ id: `drc_${id}`, code, severity, source: 'DRC', title, description, x: at.x, y: at.y, objectIds });

    const copper = boardCopperLayers(pcb);
    const items = collectCopperItems(pcb);
    const holes = boardHoles(pcb);
    const maxClassClearance = Math.max(
      rules.minClearance || 0,
      rules.defaultNetClass.clearance || 0,
      ...Object.values(rules.customNetClasses || {}).map((c) => c.clearance || 0)
    );

    // 1. Track widths
    if (cfg.checkTrackWidths) {
      items.forEach((item) => {
        if (!item.track) return;
        const width = item.track.width;
        const net = normalizeNet(item.netName);
        if (!(width >= rules.minTrackWidth - EPS)) {
          add('DRC001', 'error', `width_${item.objectId}`, `Track Width Violation on '${netLabel(net)}'`,
            `Track width ${mm(width)} is smaller than the board minimum ${mm(rules.minTrackWidth)}.`, item.anchor, [item.objectId]);
          return;
        }
        const cls = resolveNetClass(net, rules, netGraph);
        if (width < cls.trackWidth - EPS) {
          // Narrowing down near a pad that is itself narrower than the class width is normal practice
          const neck = items.some(
            (o) =>
              o.pad &&
              o.netName === item.netName &&
              Math.min(o.pad.width, o.pad.height) < cls.trackWidth - EPS &&
              o.layers.includes(item.layers[0]) &&
              boundsOverlap(o.bounds, item.bounds, NECK_LENGTH_MM) &&
              shapeDistance(o.shape, item.shape) <= NECK_LENGTH_MM
          );
          if (!neck) {
            add('DRC001', 'warning', `width_class_${item.objectId}`, `Track Width Below Net Class on '${netLabel(net)}'`,
              `Track width ${mm(width)} is below the ${mm(cls.trackWidth)} set by net class '${cls.name}'.`, item.anchor, [item.objectId]);
          }
        }
      });
    }

    // 2. Vias, drills and annular rings
    if (cfg.checkViaHoles) {
      pcb.vias.forEach((via) => {
        const name = netLabel(normalizeNet(via.netName));
        if (!(via.diameter >= rules.minViaDiameter - EPS)) {
          add('DRC002', 'error', `via_dia_${via.id}`, `Via Diameter Violation on '${name}'`,
            `Via diameter ${mm(via.diameter)} is below minimum ${mm(rules.minViaDiameter)}.`, via, [via.id]);
        }
        if (via.type === 'through' ? !(copper.includes(via.startLayer) && copper.includes(via.endLayer)) : !(copper.includes(via.startLayer) && copper.includes(via.endLayer)) || via.startLayer === via.endLayer) {
          add('DRC014', 'error', `via_layers_${via.id}`, `Invalid Via Layers on '${name}'`,
            `The ${via.type} via runs from ${via.startLayer} to ${via.endLayer}, which this ${copper.length}-layer board cannot make.`, via, [via.id]);
        }
      });
      holes.forEach((h) => {
        if (h.kind === 'mounting') return;
        if (!(h.diameter >= rules.minDrillDiameter - EPS)) {
          add('DRC003', 'error', `drill_dia_${h.id}`, `Drill Diameter Violation at ${h.label}`,
            `Drill hole ${mm(h.diameter)} is below minimum ${mm(rules.minDrillDiameter)}.`, h, [h.ownerId!]);
        }
      });
      items.forEach((item) => {
        let ring = Infinity;
        if (item.via) ring = (item.via.diameter - item.via.drillDiameter) / 2;
        else if (item.pad?.type === 'through_hole' && item.pad.drillDiameter) {
          ring = (Math.min(item.pad.width, item.pad.height) - item.pad.drillDiameter) / 2;
        }
        if (ring < rules.minAnnularRing - EPS) {
          add('DRC010', 'error', `ring_${item.id}`, `Annular Ring Too Small at ${item.label}`,
            `Copper ring around the hole is ${mm(ring)}, minimum is ${mm(rules.minAnnularRing)}.`, item.anchor, [item.objectId]);
        }
      });

      const minHole = rules.minClearance || 0.25;
      const holeGrid = new SpatialGrid<number>(3);
      holes.forEach((h, i) => {
        const bounds = shapeBounds(h.shape);
        holeGrid.query(bounds, minHole).forEach((j) => {
          const o = holes[j];
          const gap = shapeDistance(h.shape, o.shape);
          if (gap < minHole - EPS) {
            add('DRC008', 'error', `hole_clr_${o.id}_${h.id}`, 'Hole-to-Hole Drill Clearance Violation',
              `Distance between ${o.label} and ${h.label} is ${mm(gap)}, minimum is ${mm(minHole)}.`,
              { x: (h.x + o.x) / 2, y: (h.y + o.y) / 2 }, [o.ownerId, h.ownerId].filter((v): v is string => !!v));
          }
        });
        holeGrid.insert(i, bounds);
      });
    }

    // Copper drawn on a layer the stackup does not have would silently disappear in production
    items.forEach((item) => {
      if (item.track && !copper.includes(item.track.layer)) {
        add('DRC016', 'error', `layer_${item.objectId}`, `Track on Missing Layer '${item.track.layer}'`,
          `This ${copper.length}-layer stackup has no ${item.track.layer} copper layer.`, item.anchor, [item.objectId]);
      }
    });

    // 3. Shorts and clearances
    if (cfg.checkClearances) {
      this.checkItemClearances(project, items, maxClassClearance, add);
      this.checkZoneClearances(project, items, maxClassClearance, add);

      holes.filter((h) => !h.plated && h.kind === 'pad').forEach((h) => {
        const shape = h.shape;
        items.forEach((item) => {
          const required = requiredClearance(item.netName, '', rules, netGraph);
          if (!boundsOverlap(shapeBounds(shape), item.bounds, required)) return;
          const gap = shapeDistance(shape, item.shape);
          if (gap < required - EPS) {
            add('DRC004', 'error', `clr_npth_${h.id}_${item.id}`, `Clearance Violation between ${h.label} hole and ${item.label}`,
              `Clearance is ${mm(gap)}, expected min ${mm(required)}.`, h, [h.ownerId!, item.objectId]);
          }
        });
      });
    }

    // 4. Courtyards
    if (cfg.checkCourtyardCollisions) {
      const grid = new SpatialGrid<number>(10);
      const yards = pcb.footprints.map((fp) => ({ core: courtyardWorldPolygon(fp), radius: 0 }));
      const gapRule = rules.courtyardClearance || 0;
      pcb.footprints.forEach((fp, i) => {
        const bounds = shapeBounds(yards[i]);
        grid.query(bounds, gapRule).forEach((j) => {
          const other = pcb.footprints[j];
          if (other.layer !== fp.layer) return;
          // Shrunk slightly so courtyards that only share an edge do not count as overlapping
          const overlap = shapeDistance(
            { core: courtyardWorldPolygon(fp, -EPS), radius: 0 },
            { core: courtyardWorldPolygon(other, -EPS), radius: 0 }
          ) <= 0;
          const at = { x: (fp.x + other.x) / 2, y: (fp.y + other.y) / 2 };
          if (overlap) {
            add('DRC005', 'error', `courtyard_${other.id}_${fp.id}`, `Courtyard Collision between ${other.reference} and ${fp.reference}`,
              `The space reserved for these components overlaps on ${fp.layer}.`, at, [other.id, fp.id]);
          } else {
            const gap = shapeDistance(yards[i], yards[j]);
            if (gap < gapRule - EPS) {
              add('DRC005', 'warning', `courtyard_gap_${other.id}_${fp.id}`, `Courtyard Clearance between ${other.reference} and ${fp.reference}`,
                `Components are ${mm(gap)} apart, minimum is ${mm(gapRule)}.`, at, [other.id, fp.id]);
            }
          }
        });
        grid.insert(i, bounds);
      });
    }

    // 5. Board edge
    if (cfg.checkBoardEdge) {
      const outline = pcb.boardOutline || [];
      const margin = rules.boardEdgeClearance || 0;
      if (outline.length < 3) {
        if (items.length > 0) {
          add('DRC011', 'error', 'no_outline', 'Missing Board Outline', 'The board has copper but no closed outline on Edge.Cuts.', items[0].anchor, []);
        }
      } else {
        const report = (item: CopperItem, gap: number, outside: boolean, what: string) =>
          add('DRC006', outside ? 'error' : 'warning', `edge_${what}_${item.id}`,
            outside ? `Copper Crosses the ${what} at ${item.label}` : `Copper too close to ${what} at ${item.label}`,
            outside ? `The copper reaches past the ${what.toLowerCase()}.` : `Distance is ${mm(gap)}, minimum is ${mm(margin)}.`,
            item.anchor, [item.objectId]);
        const mounts = holes.filter((h) => h.kind === 'mounting');
        items.forEach((item) => {
          const inside = item.shape.core.every((p) => pointInPolygon(p, outline));
          const gap = shapeToOutlineDistance(item.shape, outline);
          if (!inside || gap < -EPS) report(item, gap, true, 'Board Edge');
          else if (gap < margin - EPS) report(item, gap, false, 'Board Edge');
          mounts.forEach((h) => {
            const hole = h.shape;
            const d = shapeDistance(item.shape, hole);
            if (d < margin - EPS) report(item, d, d <= 0, 'Mounting Hole');
          });
        });
      }
    }

    // 6. Unrouted connections and unfilled zones
    if (cfg.checkUnconnectedNets) {
      RatsnestGenerator.generate(pcb).forEach((rat) =>
        add('DRC007', 'warning', `unconnected_${rat.id}`, `Unconnected Net Segment '${rat.netName}'`,
          `Copper on net '${rat.netName}' is still in separate pieces. ${mm(Math.hypot(rat.x2 - rat.x1, rat.y2 - rat.y1))} between them.`,
          { x: (rat.x1 + rat.x2) / 2, y: (rat.y1 + rat.y2) / 2 }, [])
      );
      pcb.zones.forEach((zone) => {
        if (!zone.isFilled || !zone.filledPolygons) {
          add('DRC015', 'warning', `zone_unfilled_${zone.id}`, `Zone Not Filled on '${netLabel(normalizeNet(zone.netName))}'`,
            `The ${zone.layer} zone has no copper yet. Refill zones before checking or exporting.`, zone.points[0] || { x: 0, y: 0 }, [zone.id]);
        }
      });
    }

    // 7. Keepouts
    if (cfg.checkKeepouts) {
      (pcb.keepouts || []).forEach((k) => {
        if (k.points.length < 3) return;
        const applies = (layers: PCBLayerId[]) => k.layer === 'All' || layers.includes(k.layer);
        items.forEach((item) => {
          const banned = (item.kind === 'track' && k.noTracks) || (item.kind === 'via' && k.noVias);
          if (!banned || !applies(item.layers) || shapeToPolygonDistance(item.shape, k.points) >= -EPS) return;
          add('DRC012', 'error', `keepout_${k.id}_${item.id}`, `Keepout Violation at ${item.label}`,
            `A ${item.kind} is inside a keepout area on ${k.layer}.`, item.anchor, [item.objectId]);
        });
        if (k.noComponents) {
          pcb.footprints.forEach((fp) => {
            if (!applies([fp.layer]) || shapeToPolygonDistance({ core: courtyardWorldPolygon(fp, -EPS), radius: 0 }, k.points) > 0) return;
            add('DRC012', 'error', `keepout_${k.id}_${fp.id}`, `Keepout Violation at ${fp.reference}`,
              `Component ${fp.reference} is inside a component keepout area.`, fp, [fp.id]);
          });
        }
      });
    }

    // 8. Silkscreen printed on solder pads
    if (cfg.checkSilkscreenOverPads) this.checkSilkscreen(project, add);

    return violations;
  }

  private static checkItemClearances(project: ApexProject, items: CopperItem[], reach: number, add: AddFn): void {
    const { designRules: rules, netGraph } = project;
    const grid = new SpatialGrid<number>(2);
    items.forEach((a, i) => {
      grid.query(a.bounds, reach).forEach((j) => {
        const b = items[j];
        if (a.netName === b.netName || !a.layers.some((l) => b.layers.includes(l))) return;
        const samePart = a.footprint && a.footprint === b.footprint;
        if (samePart && a.pad!.number && a.pad!.number === b.pad!.number) return;
        const gap = shapeDistance(a.shape, b.shape);
        const at = { x: (a.anchor.x + b.anchor.x) / 2, y: (a.anchor.y + b.anchor.y) / 2 };
        const where = a.kind === 'pad' ? a.anchor : b.kind === 'pad' ? b.anchor : a.kind === 'via' ? a.anchor : b.kind === 'via' ? b.anchor : at;
        const ids = [...new Set([b.objectId, a.objectId])];
        if (gap <= TOUCH_TOLERANCE) {
          add('DRC009', 'error', `short_${b.id}_${a.id}`, `Short Circuit between '${netLabel(b.netName)}' and '${netLabel(a.netName)}'`,
            `${cap(b.label)} touches ${a.label}.`, where, ids);
          return;
        }
        // Pad spacing inside one package is fixed by the part, so only the board minimum applies
        const required = samePart ? rules.minClearance || 0 : requiredClearance(a.netName, b.netName, rules, netGraph);
        if (gap < required - EPS) {
          add('DRC004', 'error', `clr_${b.id}_${a.id}`, `Clearance Violation between ${b.label} and ${a.label}`,
            `Clearance is ${mm(gap)}, expected min ${mm(required)}.`, where, ids);
        }
      });
      grid.insert(i, a.bounds);
    });
  }

  private static checkZoneClearances(project: ApexProject, items: CopperItem[], reach: number, add: AddFn): void {
    const { designRules: rules, netGraph, pcb } = project;
    const islands = filledIslands(pcb);
    const seen = new Set<string>();
    islands.forEach((island, k) => {
      const zoneRule = Math.max(island.zone.clearance || 0, 0);
      items.forEach((item) => {
        if (item.netName === island.netName || !item.layers.includes(island.zone.layer)) return;
        if (!boundsOverlap(item.bounds, island.bounds, Math.max(reach, zoneRule))) return;
        const required = Math.max(zoneRule, requiredClearance(item.netName, island.netName, rules, netGraph));
        const gap = shapeToPolygonDistance(item.shape, island.polygon, required);
        const key = `${island.zone.id}_${item.id}`;
        if (gap >= required - EPS || seen.has(key)) return;
        seen.add(key);
        const short = gap <= TOUCH_TOLERANCE;
        add(short ? 'DRC009' : 'DRC004', 'error', `${short ? 'short' : 'clr'}_zone_${key}`,
          short
            ? `Short Circuit between '${netLabel(island.netName)}' zone and '${netLabel(item.netName)}'`
            : `Clearance Violation between '${netLabel(island.netName)}' zone and ${item.label}`,
          `${short ? `${cap(item.label)} touches the zone copper on ${island.zone.layer}.` : `Clearance is ${mm(gap)}, expected min ${mm(required)}.`} Refill zones after moving parts or tracks.`,
          item.anchor, [island.zone.id, item.objectId]);
      });
      for (let m = 0; m < k; m++) {
        const other = islands[m];
        if (other.zone === island.zone || other.zone.layer !== island.zone.layer || other.netName === island.netName) continue;
        const required = Math.max(zoneRule, other.zone.clearance || 0, requiredClearance(island.netName, other.netName, rules, netGraph));
        if (!boundsOverlap(other.bounds, island.bounds, required)) continue;
        let gap = Infinity;
        for (let i = 0; i < island.polygon.length && gap > 0; i++) {
          const a = island.polygon[i];
          const b = island.polygon[(i + 1) % island.polygon.length];
          gap = Math.min(gap, shapeToPolygonDistance({ core: [a, b], radius: 0 }, other.polygon, required));
        }
        if (gap < required - EPS) {
          const short = gap <= TOUCH_TOLERANCE;
          add(short ? 'DRC009' : 'DRC004', 'error', `zones_${other.zone.id}_${m}_${island.zone.id}_${k}`,
            `${short ? 'Short Circuit' : 'Clearance Violation'} between zones '${netLabel(other.netName)}' and '${netLabel(island.netName)}'`,
            `Distance is ${mm(Math.max(gap, 0))}, expected min ${mm(required)} on ${island.zone.layer}.`, island.polygon[0], [other.zone.id, island.zone.id]);
        }
      }
    });
  }

  private static checkSilkscreen(project: ApexProject, add: AddFn): void {
    const { pcb, designRules: rules } = project;
    const gapRule = rules.silkscreenClearance || 0;
    for (const side of ['F', 'B'] as const) {
      const silk = `${side}.Silkscreen` as PCBLayerId;
      const grid = new SpatialGrid<{ shape: ReturnType<typeof padWorldShape>; label: string; id: string; at: Point2D }>(2);
      pcb.footprints.forEach((fp) =>
        fp.pads.forEach((pad) => {
          const open = pad.type !== 'smd' || (pad.layers as string[]).includes(`${side}.Mask`) || pad.layers.includes(`${side}.Cu` as PCBLayerId);
          if (!open) return;
          const shape = padWorldShape(fp, pad);
          grid.insert({ shape, label: `${fp.reference}.${pad.number || pad.name}`, id: fp.id, at: shape.core[0] }, shapeBounds(shape));
        })
      );
      pcb.footprints.forEach((fp) => {
        const hits = new Map<string, { at: Point2D; id: string }>();
        (fp.shapes || []).forEach((s) => {
          if (s.layer !== silk) return;
          shapeStrokes(s).forEach((stroke) =>
            strokeSegments(stroke).forEach(([p, q]) => {
              const a = localToWorld(fp, p);
              const b = localToWorld(fp, q);
              const seg = segmentShape(a.x, a.y, b.x, b.y, stroke.width);
              grid.query(shapeBounds(seg), gapRule).forEach((pad) => {
                if (!hits.has(pad.label) && shapeDistance(seg, pad.shape) < gapRule - EPS) hits.set(pad.label, pad);
              });
            })
          );
        });
        if (hits.size === 0) return;
        const pads = [...hits.keys()];
        const first = [...hits.values()][0];
        add('DRC013', 'warning', `silk_${side}_${fp.id}`, `Silkscreen of ${fp.reference} Overlaps Solder Pads`,
          `Printed lines are closer than ${mm(gapRule)} to ${pads.length === 1 ? 'pad' : 'pads'} ${pads.slice(0, 6).join(', ')}${pads.length > 6 ? ` and ${pads.length - 6} more` : ''}.`,
          first.at, [...new Set([fp.id, ...[...hits.values()].map((h) => h.id)])]);
      });
    }
  }
}

type AddFn = (
  code: string,
  severity: DiagnosticSeverity,
  id: string,
  title: string,
  description: string,
  at: Point2D,
  objectIds: string[]
) => void;

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
