import { describe, expect, it } from 'vitest';
import { ApexProject } from '../../src/core/types';
import { extendRoute, RouteDraft, routeThroughVia, startRoute, withDraft } from '../../src/core/routing/routeDraft';
import { RatsnestGenerator } from '../../src/core/pcb/ratsnest';
import { DRCEngine } from '../../src/features/drc/drcEngine';
import { renamePart, referenceProblem, setPartValue } from '../../src/core/schematic/partEdit';
import { ECOEngine } from '../../src/sync/ecoEngine';
import { createDemoProject } from '../../src/examples/demoProject';
import { board, footprint, pad } from './helpers';

const options = { mode: '45' as const, posture: 0 as const, reach: 0.3 };
const setup = (): ApexProject =>
  board({
    boardOutline: [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 40 }, { x: 0, y: 40 }],
    footprints: [
      footprint('R1', 10, 10, [pad('1', -1, 0, 'A'), pad('2', 1, 0, 'N')]),
      footprint('R2', 30, 20, [pad('1', -1, 0, 'N'), pad('2', 1, 0, 'B')]),
      footprint('R3', 20, 10, [pad('1', -1, 0, 'X'), pad('2', 1, 0, 'Y')]),
    ],
  });
const start = (p: ApexProject, x: number, y: number, extra = {}): RouteDraft => {
  const r = startRoute(p, { x, y }, 'F.Cu', { reach: 0.3, ...extra });
  if ('problem' in r) throw new Error(r.problem);
  return r.draft;
};

describe('Drawing a track', () => {
  it('connects two pads of a net around an obstacle', () => {
    const p = setup();
    const draft = start(p, 11.1, 10.1);
    expect(draft).toMatchObject({ netName: 'N', at: { x: 11, y: 10 } });
    // Straight across would run through R3
    expect(extendRoute(draft, { x: 25, y: 10 }, options, p)).toHaveProperty('problem');
    const down = extendRoute(draft, { x: 11, y: 15 }, options, p);
    if ('problem' in down) throw new Error(down.problem);
    expect(down.finished).toBe(false);
    const done = extendRoute(down.draft, { x: 29.1, y: 20 }, options, p);
    if ('problem' in done) throw new Error(done.problem);
    expect(done.finished).toBe(true);
    const pcb = withDraft(p.pcb, done.draft);
    expect(RatsnestGenerator.generate(pcb)).toHaveLength(0);
    expect(DRCEngine.run({ ...p, pcb }).filter((v) => v.severity === 'error')).toEqual([]);
    expect(done.draft.previous).toBe(down.draft);
  });

  it('refuses to end on a pad of another net and to leave the board', () => {
    const p = setup();
    const draft = start(p, 11, 10);
    const short = extendRoute(draft, { x: 31, y: 20 }, options, p);
    expect('problem' in short && short.problem).toMatch(/short circuit/);
    const outside = extendRoute(draft, { x: 11, y: -3 }, options, p);
    expect('problem' in outside && outside.problem).toMatch(/leave the board/);
  });

  it('continues on the other side through a via', () => {
    const p = setup();
    const via = routeThroughVia(start(p, 11, 10), { x: 11, y: 14 }, 'B.Cu', options, p);
    if ('problem' in via) throw new Error(via.problem);
    expect(via.draft).toMatchObject({ layer: 'B.Cu', at: { x: 11, y: 14 } });
    expect(via.draft.vias[0]).toMatchObject({ netName: 'N', x: 11, y: 14, type: 'through' });
    const far = extendRoute(via.draft, { x: 29, y: 24 }, options, p);
    if ('problem' in far) throw new Error(far.problem);
    expect(far.draft.tracks[far.draft.tracks.length - 1].layer).toBe('B.Cu');
    // A via under the pad of another net is a short on the top layer
    expect(routeThroughVia(start(p, 11, 10), { x: 19, y: 10 }, 'B.Cu', options, p)).toHaveProperty('problem');
  });

  it('needs copper with a net to start on', () => {
    const p = setup();
    expect(startRoute(p, { x: 50, y: 30 }, 'F.Cu', { reach: 0.3 })).toHaveProperty('problem');
    p.pcb.footprints[0].pads[0].netName = '';
    expect(startRoute(p, { x: 9, y: 10 }, 'F.Cu', { reach: 0.3 })).toHaveProperty('problem');
  });

  it('routes both halves of a differential pair without breaking the clearance', () => {
    const p = board({
      boardOutline: [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 40 }, { x: 0, y: 40 }],
      footprints: [footprint('J1', 10, 10, [pad('1', 0, -0.6, 'USB_DP', { width: 0.6, height: 0.6 }), pad('2', 0, 0.6, 'USB_DM', { width: 0.6, height: 0.6 })]), footprint('U1', 30, 10, [pad('1', 0, -0.6, 'USB_DP', { width: 0.6, height: 0.6 }), pad('2', 0, 0.6, 'USB_DM', { width: 0.6, height: 0.6 })])],
    });
    const draft = start(p, 10, 9.4, { pair: true });
    expect(draft.pair).toMatchObject({ netName: 'USB_DM', at: { x: 10, y: 10.6 } });
    const done = extendRoute(draft, { x: 30, y: 9.4 }, options, p);
    if ('problem' in done) throw new Error(done.problem);
    const pcb = withDraft(p.pcb, done.draft);
    expect(RatsnestGenerator.generate(pcb)).toHaveLength(0);
    expect(DRCEngine.run({ ...p, pcb }).filter((v) => v.severity === 'error')).toEqual([]);
    expect(startRoute(p, { x: 0, y: 0 }, 'F.Cu', { reach: 0.3, pair: true })).toHaveProperty('problem');
  });
});

describe('Changing a part', () => {
  it('keeps the placed footprint when a part is renamed', () => {
    const p = createDemoProject();
    const before = p.pcb.footprints.find((f) => f.reference === 'R1')!;
    expect(referenceProblem(p, 'R1', 'R2')).toMatch(/in use/);
    expect(renamePart(p, 'R1', 'R2')).toBe(p);
    const renamed = setPartValue(renamePart(p, 'R1', 'R91'), 'R91', '4k7');
    const { project, report } = ECOEngine.synchronize(renamed);
    expect(report.newFootprintsCount + report.removedFootprintsCount).toBe(0);
    expect(project.pcb.footprints.find((f) => f.reference === 'R91')).toMatchObject({ x: before.x, y: before.y, value: '4k7' });
  });
});
