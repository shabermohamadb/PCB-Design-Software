import { describe, expect, it } from 'vitest';
import type { ApexProject } from '@core/types';
import { createSymbol } from '@core/schematic/sheetEdit';
import { createBlankProject, createDemoProject } from '../../src/examples/demoProject';
import { libraryRegistry } from '../../src/library/libraryRegistry';
import { AssetResolver } from '../../src/services/libraries/assetResolver';
import { assignMissingFootprints } from '../../src/validation/autoFixEngine';
import { ProjectHealthEvaluator } from '../../src/validation/projectHealth';

const status = (p: ApexProject, key: string) => ProjectHealthEvaluator.evaluate(p).checks.find((c) => c.key === key)!;
const editSymbols = (p: ApexProject, change: (s: ApexProject['schematic']['sheets'][0]['symbols'][0]) => Partial<typeof s>): ApexProject => ({
  ...p,
  schematic: { ...p.schematic, sheets: p.schematic.sheets.map((s) => ({ ...s, symbols: s.symbols.map((x) => ({ ...x, ...change(x) })) })) },
});

describe('project health', () => {
  it('passes the finished reference design', () => {
    const health = ProjectHealthEvaluator.evaluate(createDemoProject());
    expect(health.checks.filter((c) => c.status !== 'passed')).toEqual([]);
    expect(health.readyForExport).toBe(true);
  });

  it('is not ready when a single connection is missing', () => {
    const demo = createDemoProject();
    const longest = [...demo.pcb.tracks].filter((t) => t.netName === 'I2C_SCL')[0];
    const open = { ...demo, pcb: { ...demo.pcb, tracks: demo.pcb.tracks.filter((t) => t !== longest) } };
    expect(status(open, 'nets_routed').status).toBe('warning');
    expect(ProjectHealthEvaluator.evaluate(open).readyForExport).toBe(false);
  });

  it('notices a changed value and parts on another sheet that are not on the board', () => {
    const demo = createDemoProject();
    const changed = editSymbols(demo, (s) => (s.reference === 'R1' ? { value: '47k' } : {}));
    expect(status(changed, 'pcb_sync').status).toBe('warning');
    const sheet = demo.schematic.sheets[0];
    const added = createSymbol(libraryRegistry.getAllSymbols().find((s) => s.defaultPrefix === 'R' && s.pins.length === 2)!, { x: 10, y: 10 }, demo.schematic.sheets.flatMap((s) => s.symbols));
    const two = { ...demo, schematic: { ...demo.schematic, sheets: [...demo.schematic.sheets, { ...sheet, id: 'sheet_2', name: 'Second', symbols: [added], wires: [], labels: [], junctions: [], powerSymbols: [], noConnects: [], texts: [] }] } };
    expect(status(two, 'pcb_sync').status).toBe('warning');
    expect(status(two, 'schematic').details).toContain('2 sheets');
  });

  it('gives an empty project no credit for work that was not done', () => {
    const health = ProjectHealthEvaluator.evaluate(createBlankProject('Empty'));
    expect(health.readyForExport).toBe(false);
    expect(health.checks.find((c) => c.key === 'nets_routed')!.status).not.toBe('passed');
  });
});

describe('missing footprints', () => {
  it('assigns a footprint that fits and says which', () => {
    const demo = editSymbols(createDemoProject(), (s) => (s.reference === 'R1' ? { footprint: '' } : {}));
    const { project, applied, failed } = assignMissingFootprints(demo);
    expect(applied).toEqual([expect.stringMatching(/^R1: Resistor_SMD:R_/)]);
    expect(failed).toEqual([]);
    expect(AssetResolver.scanProject(project).missingAssets.filter((a) => a.type === 'footprint')).toEqual([]);
  });

  it('never guesses a package whose pads do not match the pins', () => {
    const demo = createDemoProject();
    const custom = editSymbols(demo, (s) => (s.reference === 'U1' ? { footprint: 'Nowhere:SOIC-8_custom', symbolDefId: 'unknown_chip' } : {}));
    const result = assignMissingFootprints(custom);
    expect(result.applied).toEqual([]);
    expect(result.failed.join()).toMatch(/U1.*by hand/);
    expect(result.project).toBe(custom);
  });
});
