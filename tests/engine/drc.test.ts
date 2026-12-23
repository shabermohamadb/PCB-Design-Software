import { describe, expect, it } from 'vitest';
import { DRCEngine } from '../../src/features/drc/drcEngine';
import { CopperConnectivity } from '../../src/core/pcb/copperConnectivity';
import { RatsnestGenerator } from '../../src/core/pcb/ratsnest';
import { ZoneEngine } from '../../src/core/pcb/zoneEngine';
import { ApexProject, PCBZone } from '../../src/core/types';
import { createDemoProject } from '../../src/examples/demoProject';
import { board, footprint, pad, track, via } from './helpers';

const codes = (p: ApexProject) => DRCEngine.run(p).filter((v) => v.severity === 'error').map((v) => v.code);
const pour = (extra: Partial<PCBZone> = {}): PCBZone => ({
  id: 'z', netId: 'GND', netName: 'GND', layer: 'F.Cu', priority: 1, clearance: 0.3, minWidth: 0.25, thermalReliefWidth: 0.3, thermalReliefGap: 0.3,
  points: [{ x: 1, y: 1 }, { x: 79, y: 1 }, { x: 79, y: 49 }, { x: 1, y: 49 }], isFilled: true, keepIslands: false, ...extra,
});

describe('Design rule check', () => {
  it('passes a correct board', () => {
    expect(codes(board({ tracks: [track('A', 10, 10, 20, 10), track('B', 10, 10.45, 20, 10.45)] }))).toEqual([]);
  });

  it('finds a clearance violation just below the rule and accepts it exactly at the rule', () => {
    // Two 0.25 mm tracks 0.45 mm apart have 0.20 mm of space, which is the rule
    expect(codes(board({ tracks: [track('A', 10, 10, 20, 10), track('B', 10, 10.44, 20, 10.44)] }))).toEqual(['DRC004']);
  });

  it('reports copper of different nets that touches as a short circuit, not as a clearance', () => {
    expect(codes(board({ tracks: [track('A', 10, 10, 20, 10), track('B', 15, 5, 15, 15)] }))).toEqual(['DRC009']);
  });

  it('accepts crossing tracks on different layers and finds a via through both', () => {
    const crossing = [track('A', 10, 10, 20, 10), track('B', 15, 5, 15, 15, { layer: 'B.Cu' })];
    expect(codes(board({ tracks: crossing }))).toEqual([]);
    expect(codes(board({ tracks: crossing, vias: [via('A', 15, 10)] }))).toContain('DRC009');
  });

  it('checks a track against the turned shape of a pad', () => {
    // 3 x 0.6 mm pad: a track 1 mm above it is fine, but not once the pad is turned upright
    const make = (rotation: number) => board({
      footprints: [footprint('U1', 30, 30, [pad('1', 0, 0, 'A', { width: 3, height: 0.6 })], { rotation })],
      tracks: [track('B', 25, 29, 35, 29)],
    });
    expect(codes(make(0))).toEqual([]);
    expect(codes(make(90))).toEqual(['DRC009']);
  });

  it('checks widths, drills, annular rings and via diameters', () => {
    expect(codes(board({ tracks: [track('A', 10, 10, 20, 10, { width: 0.1 })] }))).toEqual(['DRC001']);
    expect(codes(board({ vias: [via('A', 10, 10, { diameter: 0.5, drillDiameter: 0.2 })] })).sort()).toEqual(['DRC002', 'DRC003']);
    expect(codes(board({ vias: [via('A', 10, 10, { diameter: 0.6, drillDiameter: 0.4 })] }))).toEqual(['DRC010']);
  });

  it('keeps copper away from the board edge and mounting holes', () => {
    const edge = (p: ApexProject) => DRCEngine.run(p).filter((v) => v.code === 'DRC006').map((v) => v.severity);
    expect(edge(board({ tracks: [track('A', 0.3, 10, 0.3, 20)] }))).toEqual(['warning']);
    expect(edge(board({ tracks: [track('A', 0, 10, 0, 20)] }))).toEqual(['error']);
    expect(edge(board({ tracks: [track('A', 2, 10, 2, 20)] }))).toEqual([]);
    const hole = { type: 'circle' as const, layer: 'Edge.Cuts' as const, x: 15, y: 11, radius: 1.6, strokeWidth: 0.1 };
    expect(edge(board({ graphics: [hole], tracks: [track('A', 10, 10, 20, 10)] }))).toEqual(['error']);
  });

  it('refuses vias and tracks on layers the stackup does not have', () => {
    expect(codes(board({ tracks: [track('A', 10, 10, 20, 10, { layer: 'In1.Cu' })] }))).toContain('DRC016');
    expect(codes(board({ vias: [via('A', 10, 10, { type: 'blind', endLayer: 'In1.Cu' })] }))).toContain('DRC014');
  });

  it('finds holes that are too close, including slots', () => {
    const slot = pad('SH', 0, 0, 'A', { type: 'through_hole', shape: 'oval', width: 1, height: 2.6, drillDiameter: 0.6, drillSlot: { width: 0.6, height: 2.2 }, layers: ['F.Cu', 'B.Cu'] });
    const make = (y: number) => board({ footprints: [footprint('J1', 30, 30, [slot], { courtyard: { minX: -0.5, minY: -0.5, maxX: 0.5, maxY: 0.5 } })], vias: [via('A', 30, y)] });
    // The slot reaches 1.1 mm from its centre
    expect(codes(make(31.35))).toContain('DRC008');
    expect(codes(make(32))).toEqual([]);
  });

  it('has a clean reference design', () => {
    expect(DRCEngine.run(createDemoProject()).filter((v) => v.severity !== 'info')).toEqual([]);
  });
});

describe('Copper connectivity', () => {
  const pads = [footprint('R1', 10, 10, [pad('1', 0, 0, 'A')]), footprint('R2', 30, 10, [pad('1', 0, 0, 'A')])];

  it('counts a net as connected only when copper really joins it', () => {
    const open = (tracks: ReturnType<typeof track>[], vias: ReturnType<typeof via>[] = []) => RatsnestGenerator.generate(board({ footprints: pads, tracks, vias }).pcb).length;
    expect(open([])).toBe(1);
    expect(open([track('A', 10, 10, 30, 10)])).toBe(0);
    // Same path but broken by 1 mm in the middle
    expect(open([track('A', 10, 10, 19.5, 10), track('A', 20.5, 10, 30, 10)])).toBe(1);
    // On the other layer the track needs a via at each end
    expect(open([track('A', 10, 10, 30, 10, { layer: 'B.Cu' })])).toBe(1);
    expect(open([track('A', 10, 10, 30, 10, { layer: 'B.Cu' })], [via('A', 10, 10), via('A', 30, 10)])).toBe(0);
  });

  it('joins pads through a filled pour, and not when the pour is cut in two', () => {
    const gnd = [footprint('C1', 10, 25, [pad('1', 0, 0, 'GND')]), footprint('C2', 70, 25, [pad('1', 0, 0, 'GND')])];
    const run = (tracks: ReturnType<typeof track>[]) => {
      const p = board({ footprints: gnd, tracks, zones: [pour()] });
      const pcb = ZoneEngine.refillAllZones(p.pcb, p.designRules);
      expect(codes({ ...p, pcb })).toEqual([]);
      return CopperConnectivity.clustersByNet(pcb).get('GND')!.filter((c) => c.items.length > 0).length;
    };
    expect(run([])).toBe(1);
    expect(run([track('B', 40, 0.7, 40, 49.3)])).toBe(2);
  });

  it('connects pads to a pour with thermal spokes and keeps the gap to other nets', () => {
    const p = board({ footprints: [footprint('C1', 20, 20, [pad('1', -1, 0, 'GND'), pad('2', 1.5, 0, 'A')])], zones: [pour()] });
    const fill = ZoneEngine.fillZone(p.pcb.zones[0], p.pcb, p.designRules);
    expect(fill.thermalSpokes).toHaveLength(4);
    expect(fill.isolatedPadsCount).toBe(1); // pad 2, which is on another net
    expect(fill.areaMm2).toBeLessThan(78 * 48);
  });
});
