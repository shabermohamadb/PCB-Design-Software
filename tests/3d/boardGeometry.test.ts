/**
 * The 3D view shows the board that will be made: real copper, real holes and models that sit on
 * their pads.
 */
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { PCBFootprintInstance, PCBLayerId } from '@core/types';
import { flipFootprint, localToWorld } from '@core/pcb/boardItems';
import { createDemoProject } from '../../src/examples/demoProject';
import { boardArea, buildBoardGeometry, copperHeight } from '../../src/features/3d-viewer/boardGeometry';
import { readModelFile } from '../../src/features/3d-viewer/modelFile';
import { bodyOutline, modelMatrix, partMatrix, resolveModel } from '../../src/features/3d-viewer/parts';
import { kicadLibraryManager } from '../../src/services/kicad/kicadLibraryManager';
import modelIndex from '../../src/services/kicad/generated/modelIndex.json';

const demo = createDemoProject().pcb;

const area = (g: THREE.BufferGeometry): number => {
  const p = g.attributes.position;
  const at = (i: number) => new THREE.Vector3().fromBufferAttribute(p, g.index ? g.index.getX(i) : i);
  let sum = 0;
  const count = g.index ? g.index.count : p.count;
  for (let i = 0; i < count; i += 3) sum += new THREE.Triangle(at(i), at(i + 1), at(i + 2)).getArea();
  return sum;
};
const bounds = (g: THREE.BufferGeometry) => new THREE.Box3().setFromBufferAttribute(g.attributes.position as THREE.BufferAttribute);
/** Whether a flat sheet covers a point given in board coordinates */
const covers = (g: THREE.BufferGeometry, x: number, y: number): boolean => {
  const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  const z = bounds(g).max.z;
  return new THREE.Raycaster(new THREE.Vector3(x, y, z + 1), new THREE.Vector3(0, 0, -1), 0, 1.001).intersectObject(mesh).length > 0;
};
const readModel = (file: string) => {
  const data = fs.readFileSync(path.join('public/models', file));
  return readModelFile(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer);
};

describe('board in 3D', () => {
  const board = buildBoardGeometry(demo)!;
  const to = (x: number, y: number): [number, number] => [x - board.center.x, board.center.y - y];

  it('has the size and thickness of the board, centred on the origin', () => {
    const b = bounds(board.body);
    expect(b.max.x - b.min.x).toBeCloseTo(75, 3);
    expect(b.max.y - b.min.y).toBeCloseTo(55, 3);
    expect(b.max.z).toBeCloseTo(0.8, 5);
    expect(b.min.z).toBeCloseTo(-0.8, 5);
  });

  it('has a real hole wherever the board is drilled for a part or a screw', () => {
    const j2 = demo.footprints.find((f) => f.reference === 'J2')!;
    const pin = localToWorld(j2, j2.pads[0]);
    expect(covers(board.body, ...to(pin.x, pin.y))).toBe(false);
    expect(covers(board.mask.top, ...to(pin.x, pin.y))).toBe(false);
    expect(covers(board.copper.get('F.Cu')!, ...to(pin.x, pin.y))).toBe(false);
    // The ring around the hole is copper
    expect(covers(board.copper.get('F.Cu')!, ...to(pin.x + 0.7, pin.y))).toBe(true);
    const screw = demo.graphics.find((g) => g.layer === 'Edge.Cuts' && g.type === 'circle')!;
    expect(covers(board.body, ...to(screw.x!, screw.y!))).toBe(false);
  });

  it('shows the filled copper with its clearances, not the outline of the zone', () => {
    const filled = board.copper.get('B.Cu')!;
    const outline = 73 * 53;
    expect(area(filled)).toBeLessThan(outline * 1.01);
    // The gap around a foreign track on the bottom has neither zone nor track copper
    const track = demo.tracks.find((t) => t.layer === 'B.Cu' && Math.hypot(t.x2 - t.x1, t.y2 - t.y1) > 5 && t.netName !== 'GND')!;
    const length = Math.hypot(track.x2 - track.x1, track.y2 - track.y1);
    const middle = { x: (track.x1 + track.x2) / 2, y: (track.y1 + track.y2) / 2 };
    expect(covers(filled, ...to(middle.x, middle.y))).toBe(true);
    const off = track.width / 2 + 0.08;
    const gaps = [off, -off].map((d) => covers(filled, ...to(middle.x - ((track.y2 - track.y1) / length) * d, middle.y + ((track.x2 - track.x1) / length) * d)));
    expect(gaps).toContain(false);
  });

  it('opens the solder mask over pads and leaves vias covered', () => {
    const r1 = demo.footprints.find((f) => f.reference === 'R1')!;
    const pad = localToWorld(r1, r1.pads[0]);
    expect(covers(board.mask.top, ...to(pad.x, pad.y))).toBe(false);
    expect(covers(board.mask.bottom, ...to(pad.x, pad.y))).toBe(true);
    const via = demo.vias[0];
    expect(covers(board.mask.top, ...to(via.x, via.y))).toBe(true);
  });

  it('puts every layer at its own height', () => {
    const z = (g: THREE.BufferGeometry) => bounds(g).max.z;
    expect(z(board.copper.get('F.Cu')!)).toBeGreaterThan(0.8);
    expect(z(board.mask.top)).toBeGreaterThan(z(board.copper.get('F.Cu')!));
    expect(z(board.silkscreen.top)).toBeGreaterThan(z(board.mask.top));
    expect(z(board.copper.get('B.Cu')!)).toBeLessThan(-0.8);
    const four = { ...demo, stackup: ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu'].flatMap((name, i) => [
      { id: `c${i}`, name, type: 'copper' as const, thicknessMm: 0.035 },
      ...(i < 3 ? [{ id: `d${i}`, name: 'Dielectric', type: 'core' as const, thicknessMm: i === 1 ? 1.06 : 0.2 }] : []),
    ]) };
    const heights = (['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu'] as PCBLayerId[]).map((l) => copperHeight(four, l));
    expect([...heights].sort((a, b) => b - a)).toEqual(heights);
    expect(heights[1]).toBeCloseTo(0.8 - 0.2525, 1);
    expect(buildBoardGeometry(four)!.copper.size).toBe(4);
  });

  it('works without an outline and with an empty board', () => {
    const loose = { ...demo, boardOutline: [] };
    expect(boardArea(loose)!.hasOutline).toBe(false);
    expect(buildBoardGeometry(loose)).not.toBeNull();
    expect(buildBoardGeometry({ ...demo, boardOutline: [], footprints: [], tracks: [], vias: [], zones: [], graphics: [], texts: [] })).toBeNull();
  });
});

describe('parts in 3D', () => {
  it('puts every pad of every demo part where the board has it', () => {
    const center = { x: 37.5, y: 27.5 };
    [...demo.footprints, ...demo.footprints.map(flipFootprint)].forEach((fp) => {
      const matrix = partMatrix(fp, center, 1.6);
      fp.pads.forEach((pad) => {
        const world = localToWorld(fp, pad);
        // The part itself is always described as seen from the top
        const p = new THREE.Vector3(fp.layer === 'B.Cu' ? -pad.x : pad.x, -pad.y, 0).applyMatrix4(matrix);
        expect(p.x).toBeCloseTo(world.x - center.x, 6);
        expect(p.y).toBeCloseTo(center.y - world.y, 6);
        expect(p.z).toBeCloseTo(fp.layer === 'B.Cu' ? -0.8 : 0.8, 6);
      });
      // The body grows away from the board
      const above = new THREE.Vector3(0, 0, 1).applyMatrix4(matrix).z;
      expect(Math.abs(above)).toBeCloseTo(1.8, 6);
    });
  });

  it('turns and moves models the way KiCad does', () => {
    const m = modelMatrix({ offset: { x: 1, y: 2, z: 3 }, rotation: { x: 0, y: 0, z: Math.PI / 2 }, scale: { x: 2, y: 1, z: 1 } });
    const p = new THREE.Vector3(1, 0, 0).applyMatrix4(m);
    expect([p.x, p.y, p.z].map((v) => Number(v.toFixed(6)))).toEqual([1, 0, 3]);
  });

  it('gives a part without a model its drawn outline, on both sides of the board', () => {
    const j1 = demo.footprints.find((f) => f.reference === 'J1')!;
    expect(resolveModel(j1).status).toBe('simplified');
    const top = bodyOutline(j1)!;
    const xs = top.map((p) => p.x);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(8.94, 1);
    const sorted = (o: Array<{ x: number; y: number }>) => o.map((p) => `${p.x.toFixed(3)},${p.y.toFixed(3)}`).sort();
    expect(sorted(bodyOutline(flipFootprint(j1))!)).toEqual(sorted(top));
  });

  it('has a readable model for every listed footprint, standing on its own pads', () => {
    const wrong: string[] = [];
    const names = new Map(kicadLibraryManager.searchFootprints('', 'All').map((e) => [`${e.library}.3dshapes/${e.name}`.toLowerCase(), `${e.library}:${e.name}`]));
    for (const [key, file] of Object.entries(modelIndex.models)) {
      const footprint = kicadLibraryManager.getFootprint(names.get(key));
      if (!footprint) {
        wrong.push(`${key}: no footprint`);
        continue;
      }
      const matrix = modelMatrix(resolveModel({ ...footprint, reference: 'X1', value: '', x: 0, y: 0, rotation: 0, layer: 'F.Cu', footprintDefId: footprint.id } as unknown as PCBFootprintInstance).transform);
      const box = new THREE.Box3();
      readModel(file).forEach((p) => box.union(bounds(p.geometry).applyMatrix4(matrix)));
      const c = footprint.courtyard;
      const tolerance = 0.6;
      if (box.min.x < c.minX - tolerance || box.max.x > c.maxX + tolerance || -box.max.y < c.minY - tolerance || -box.min.y > c.maxY + tolerance || box.max.z <= 0.1) {
        wrong.push(`${key}: model ${[box.min.x, -box.max.y, box.max.x, -box.min.y, box.max.z].map((v) => v.toFixed(2))} courtyard ${[c.minX, c.minY, c.maxX, c.maxY]}`);
      }
    }
    expect(wrong).toEqual([]);
  });
});
