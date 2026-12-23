import { describe, expect, it } from 'vitest';
import { PCBData } from '../../src/core/types';
import { boardItemsInBox, deleteBoardItems, flipBoardItems, hitTestBoard, moveBoardItems, netAt, rotateBoardItems, viaForNet } from '../../src/core/pcb/boardEdit';
import { RatsnestGenerator } from '../../src/core/pcb/ratsnest';
import { createDemoProject } from '../../src/examples/demoProject';
import { board, footprint, pad, track, via } from './helpers';

const twoParts = (): PCBData =>
  board({
    boardOutline: [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 40 }, { x: 0, y: 40 }],
    footprints: [footprint('R1', 10, 10, [pad('1', -1, 0, 'A'), pad('2', 1, 0, 'N')]), footprint('R2', 30, 20, [pad('1', -1, 0, 'N'), pad('2', 1, 0, 'B')])],
    tracks: [track('N', 11, 10, 20, 10), track('N', 20, 10, 20, 20), track('N', 20, 20, 29, 20)],
  }).pcb;
const missing = (pcb: PCBData) => RatsnestGenerator.generate(pcb).length;

describe('Editing the board', () => {
  it('takes the tracks of a part along when it moves or turns', () => {
    const pcb = twoParts();
    expect(missing(pcb)).toBe(0);
    const item = [{ kind: 'footprint' as const, id: 'fp_R2' }];
    const moved = moveBoardItems(pcb, item, 5, 5);
    expect(moved.footprints[1]).toMatchObject({ x: 35, y: 25 });
    expect(missing(moved)).toBe(0);
    expect(missing(rotateBoardItems(moved, item))).toBe(0);
    expect(pcb.footprints[1].x).toBe(30);
  });

  it('keeps a dragged track attached to the pads at its ends', () => {
    const pcb = twoParts();
    const dragged = moveBoardItems(pcb, [{ kind: 'track', id: pcb.tracks[1].id }], 3, 0);
    expect(dragged.tracks[1]).toMatchObject({ x1: 23, y1: 10, x2: 23, y2: 20 });
    expect(missing(dragged)).toBe(0);
    expect(dragged.tracks[0].x1).toBe(11);
  });

  it('takes the tracks on both layers along with a via', () => {
    const base = twoParts();
    const v = via('N', 20, 10);
    const pcb = { ...base, vias: [v, via('N', 20, 20)], tracks: base.tracks.map((t, i) => (i === 1 ? { ...t, layer: 'B.Cu' as const } : t)) };
    expect(missing(pcb)).toBe(0);
    const moved = moveBoardItems(pcb, [{ kind: 'via', id: v.id }], 0, -4);
    expect(missing(moved)).toBe(0);
    expect(moved.vias[1]).toBe(pcb.vias[1]);
  });

  it('does not move locked parts', () => {
    const pcb = twoParts();
    pcb.footprints[0].locked = true;
    expect(moveBoardItems(pcb, [{ kind: 'footprint', id: 'fp_R1' }], 5, 5)).toBe(pcb);
  });

  it('flips a part to the other side with its pads mirrored', () => {
    const flipped = flipBoardItems(twoParts(), [{ kind: 'footprint', id: 'fp_R1' }]).footprints[0];
    expect(flipped.layer).toBe('B.Cu');
    expect(flipped).toMatchObject({ x: 10, y: 10 });
    expect(flipped.pads[0]).toMatchObject({ x: 1, layers: ['B.Cu', 'B.Mask', 'B.Paste'] });
  });

  it('turns several items about their middle', () => {
    const pcb = twoParts();
    const all = boardItemsInBox(pcb, { minX: 0, minY: 0, maxX: 60, maxY: 40 }, false);
    expect(all).toHaveLength(5);
    let turned = pcb;
    for (let i = 0; i < 4; i++) {
      turned = rotateBoardItems(turned, all);
      expect(missing(turned)).toBe(0);
    }
    expect(turned.footprints.map((f) => [f.x, f.y, f.rotation])).toEqual([[10, 10, 0], [30, 20, 0]]);
  });

  it('picks what is under the cursor', () => {
    const pcb = twoParts();
    expect(hitTestBoard(pcb, { x: 11, y: 10 }, 0.2)).toEqual({ kind: 'footprint', id: 'fp_R1' });
    expect(hitTestBoard(pcb, { x: 16, y: 10.1 }, 0.2)).toEqual({ kind: 'track', id: pcb.tracks[0].id });
    expect(hitTestBoard(pcb, { x: 45, y: 35 }, 0.2)).toBeNull();
    expect(hitTestBoard(pcb, { x: 16, y: 10 }, 0.2, { isVisible: (l) => l !== 'F.Cu' })).toBeNull();
    expect(netAt(pcb, { x: 16, y: 10 }, 'F.Cu')).toBe('N');
    expect(netAt(pcb, { x: 16, y: 10 }, 'B.Cu')).toBeNull();
  });

  it('deletes only what is selected', () => {
    const pcb = twoParts();
    const left = deleteBoardItems(pcb, [{ kind: 'track', id: pcb.tracks[1].id }]);
    expect(left.tracks).toHaveLength(2);
    expect(left.footprints).toBe(pcb.footprints);
    expect(missing(left)).toBe(1);
  });

  it('keeps every part of the demo connected when it is nudged', () => {
    const { pcb } = createDemoProject();
    const start = missing({ ...pcb, zones: [] });
    pcb.footprints.forEach((fp) => {
      expect(missing({ ...moveBoardItems(pcb, [{ kind: 'footprint', id: fp.id }], 0.5, 0.5), zones: [] }), fp.reference).toBeLessThanOrEqual(start);
    });
  });

  it('never makes a via smaller than the board allows', () => {
    const { designRules } = board();
    const size = viaForNet('X', { ...designRules, minDrillDiameter: 0.6, minAnnularRing: 0.2 });
    expect(size.drillDiameter).toBeGreaterThanOrEqual(0.6);
    expect(size.diameter).toBeGreaterThanOrEqual(1);
  });
});
