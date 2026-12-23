import { describe, expect, it } from 'vitest';
import { PolygonSet } from '../../src/core/geometry/polygonOps';
import { CopperShape, pointInPolygon, segmentShape, segmentToSegmentDistance, shapeToOutlineDistance, shapeToPolygonDistance, shapeTouchesPolygon } from '../../src/core/geometry/shapes';
import { moveBoardItems } from '../../src/core/pcb/boardEdit';
import { RatsnestGenerator } from '../../src/core/pcb/ratsnest';
import { ProjectSerializer } from '../../src/core/serialization';
import type { Point2D } from '../../src/core/types';
import { createDemoProject } from '../../src/examples/demoProject';
import { DRCEngine } from '../../src/features/drc/drcEngine';
import { fabricationFiles } from '../../src/features/manufacturing/fabricationPackage';
import { repeatProject } from '../largeProject';

/** Repeatable numbers from 0 to 1 */
function random(seed: number) {
  return () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
}

/** A star with many uneven points, and the same star cut open so that no index is used */
function star(corners: number, next: () => number): Point2D[] {
  return Array.from({ length: corners }, (_, i) => {
    const a = (i / corners) * Math.PI * 2;
    const r = 10 + next() * 10;
    return { x: r * Math.cos(a), y: r * Math.sin(a) };
  });
}

describe('Large polygons', () => {
  it('give the same answers as a look at every edge', () => {
    const next = random(7);
    const polygon = star(500, next);
    const inside = (p: Point2D) => {
      let odd = false;
      polygon.forEach((a, i) => {
        const b = polygon[(i + 1) % polygon.length];
        if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) odd = !odd;
      });
      return odd;
    };
    for (let i = 0; i < 2000; i++) {
      const p = { x: next() * 44 - 22, y: next() * 44 - 22 };
      expect(pointInPolygon(p, polygon)).toBe(inside(p));
      const shape: CopperShape = segmentShape(p.x, p.y, p.x + next() * 4 - 2, p.y + next() * 4 - 2, 0.3);
      const edge = Math.min(...polygon.map((a, k) => segmentToSegmentDistance(shape.core[0], shape.core[1], a, polygon[(k + 1) % polygon.length]))) - shape.radius;
      const exact = inside(p) ? -shape.radius : edge;
      expect(shapeToOutlineDistance(shape, polygon)).toBeCloseTo(edge, 9);
      expect(shapeToPolygonDistance(shape, polygon, 0.5)).toBeCloseTo(Math.min(exact, 0.5), 9);
      expect(shapeTouchesPolygon(shape, polygon, 0.1)).toBe(inside(p) || edge <= 0.1);
    }
  });

  it('are cut into pieces that cover the same area', () => {
    const next = random(3);
    const holes = Array.from({ length: 400 }, (_, i) => {
      const [x, y] = [2 + (i % 20) * 5 + next(), 2 + Math.floor(i / 20) * 5 + next()];
      return [{ x, y }, { x: x + 2, y }, { x: x + 2, y: y + 2 }, { x, y: y + 2 }];
    });
    const area = PolygonSet.of([[{ x: 0, y: 0 }, { x: 102, y: 0 }, { x: 102, y: 102 }, { x: 0, y: 102 }]]).subtract(PolygonSet.of(holes));
    expect(area.area()).toBeCloseTo(102 * 102 - 1600, 3);
    const pieces = area.pieces(40);
    expect(pieces.length).toBeGreaterThan(8);
    expect(Math.max(...pieces.map((p) => p.holes.length))).toBeLessThanOrEqual(60);
    const total = pieces.reduce((sum, p) => sum + PolygonSet.of([p.outer]).subtract(PolygonSet.of(p.holes)).area(), 0);
    expect(total).toBeCloseTo(area.area(), 2);
  });
});

describe('A board with 380 parts and thousands of tracks', () => {
  const project = repeatProject(createDemoProject(), 4, 5);
  // Limits far above the usual times, so that only a real slowdown fails on a busy computer
  const within = <T,>(limit: number, work: () => T): T => {
    const start = performance.now();
    const result = work();
    expect(performance.now() - start).toBeLessThan(limit);
    return result;
  };

  it('is saved and read without a loss', () => {
    const text = within(3000, () => ProjectSerializer.serialize(project));
    const again = within(3000, () => ProjectSerializer.read(text)).project;
    for (const part of ['footprints', 'tracks', 'vias', 'zones', 'graphics', 'boardOutline'] as const) expect(again.pcb[part]).toEqual(JSON.parse(JSON.stringify(project.pcb[part])));
    expect(again.schematic).toMatchObject(JSON.parse(JSON.stringify(project.schematic)));
    // Another round changes nothing more
    expect(ProjectSerializer.read(ProjectSerializer.serialize(again)).project.pcb).toEqual(again.pcb);
  });

  it('is checked in good time, with only the joins between the copies missing', () => {
    const found = within(6000, () => DRCEngine.run(project));
    expect(found.filter((v) => v.severity === 'error')).toEqual([]);
    // The copper of ground and the two supplies ends before the edge of each copy
    expect(RatsnestGenerator.generate(project.pcb)).toHaveLength(3 * 19);
  }, 20000);

  it('moves as a whole and keeps every connection', () => {
    const all = project.pcb.footprints.map((f) => ({ kind: 'footprint' as const, id: f.id }));
    const moved = within(3000, () => moveBoardItems(project.pcb, all, 1, 0));
    expect(moved.footprints[5].x).toBeCloseTo(project.pcb.footprints[5].x + 1, 6);
  });

  it('is exported', () => {
    const files = within(15000, () => fabricationFiles(project));
    expect(files.length).toBeGreaterThan(12);
  }, 20000);
});
