import { describe, expect, it } from 'vitest';
import { MNASimulationEngine } from '../../src/features/simulation/mnaSolver';
import { parseComponentValue, parseSource, voltageFromNetName } from '../../src/core/simulation/values';
import { createDemoProject } from '../../src/examples/demoProject';
import { ApexProject, SchematicSymbolInstance, SimulationConfig } from '../../src/core/types';
import { SchematicHelper } from '../../src/core/schematic/helper';
import { board, label, symbol } from './helpers';

/** Circuit from a list of parts: [symbol, reference, value, net of each pin by number] */
function circuit(...parts: Array<[string, string, string, Record<string, string>]>): ApexProject {
  const symbols: SchematicSymbolInstance[] = [];
  const labels: ReturnType<typeof label>[] = [];
  parts.forEach(([def, ref, value, nets], i) => {
    const s = symbol(def, ref, 60 * i, 0, { value });
    symbols.push(s);
    s.pins.forEach((pin) => {
      const at = SchematicHelper.getSymbolPinWorldPosition(s, pin);
      if (nets[pin.number]) labels.push(label(nets[pin.number], at.x, at.y));
    });
  });
  return { ...board(), schematic: { sheets: [{ id: 's', name: 's', fileName: 's', symbols, wires: [], labels, junctions: [], hierarchicalSheets: [] } as never], activeSheetId: 's' } };
}
const run = (p: ApexProject, c: Partial<SimulationConfig>) => {
  const r = MNASimulationEngine.run(p, { type: 'transient', stopTime: 1e-3, timeStep: 1e-6, probes: [], ...c });
  expect(r.error).toBeUndefined();
  return r;
};
const op = (p: ApexProject) => Object.fromEntries(Object.entries(run(p, { type: 'dc_operating_point' }).traces).map(([k, v]) => [k, v[0]]));
const at = (r: ReturnType<typeof run>, name: string, x: number) => r.traces[name][r.timeline.findIndex((t) => t >= x - 1e-12)];

const source = (value: string, plus: string): [string, string, string, Record<string, string>] => ['sim_vsource', 'V1', value, { '1': plus, '2': 'GND' }];
const R = (n: number, value: string, a: string, b: string): [string, string, string, Record<string, string>] => ['device_r', `R${n}`, value, { '1': a, '2': b }];

describe('Component values', () => {
  it.each([
    ['4.7k', 4700], ['4k7', 4700], ['100nF 50V', 1e-7], ['0.1uF', 1e-7], ['10 µH', 1e-5], ['1M', 1e6], ['2Meg', 2e6], ['0R1', 0.1], ['100R', 100], ['2.2', 2.2], ['22pF', 2.2e-11], ['10kΩ', 1e4], ['5.1k 1%', 5100], ['2n2', 2.2e-9],
  ])('%s', (text, value) => expect(parseComponentValue(text)! / value).toBeCloseTo(1, 9));
  it('refuses text that is not a value', () => ['DNP', '', 'USB_C', 'k47'].forEach((t) => expect(parseComponentValue(t)).toBeNull()));
  it('reads supply names and source descriptions', () => {
    expect([voltageFromNetName('+3V3'), voltageFromNetName('+3.3V'), voltageFromNetName('VBUS'), voltageFromNetName('-12V'), voltageFromNetName('VCC')]).toEqual([3.3, 3.3, 5, -12, null]);
    expect(parseSource('SIN(1 2 1k)')!.at(0.25e-3)).toBeCloseTo(3, 9);
    expect(parseSource('PULSE(0 5 0 1u 1u 0.5m 1m)')!.at(0.25e-3)).toBe(5);
    expect(parseSource('PULSE(0 5)')).toBeNull();
  });
});

describe('Circuit simulation against hand calculation', () => {
  it('divides a voltage and gives the source current', () => {
    const v = op(circuit(source('10V', 'IN'), R(1, '1k', 'IN', 'MID'), R(2, '3k', 'MID', 'GND')));
    expect(v.MID).toBeCloseTo(7.5, 6);
    expect(v['I(V1)']).toBeCloseTo(2.5e-3, 9);
  });

  it('charges a capacitor along the exponential of its time constant', () => {
    // 1 k and 100 nF: 100 us. The supply rises over the first 10 us, which acts like a 5 us delay.
    const r = run(circuit(source('5V', 'IN'), R(1, '1k', 'IN', 'OUT'), ['device_c', 'C1', '100nF', { '1': 'OUT', '2': 'GND' }]), {});
    const tau = 1e-4, rise = 1e-5;
    [1e-4, 2e-4, 5e-4].forEach((t) => {
      const exact = 5 * (1 - (tau / rise) * (Math.exp(rise / tau) - 1) * Math.exp(-t / tau));
      expect(at(r, 'OUT', t)).toBeCloseTo(exact, 4);
    });
  });

  it('rings an LC circuit at its resonant frequency without false damping', () => {
    // 1 mH and 1 uF from a step: period 2 pi sqrt(LC) = 198.7 us, swinging between 0 and 2 V
    const r = run(circuit(source('1V', 'IN'), ['device_l', 'L1', '1mH', { '1': 'IN', '2': 'OUT' }], ['device_c', 'C1', '1uF', { '1': 'OUT', '2': 'GND' }]), { stopTime: 2e-3, timeStep: 1e-6 });
    const out = r.traces.OUT;
    const rising = out.map((v, i) => (i > 0 && out[i - 1] < 1 && v >= 1 ? r.timeline[i] : 0)).filter(Boolean);
    expect((rising[rising.length - 1] - rising[0]) / (rising.length - 1)).toBeCloseTo(2 * Math.PI * Math.sqrt(1e-9), 6);
    expect(Math.max(...out.slice(-300))).toBeGreaterThan(1.98);
  });

  it('solves a diode, an LED and a Zener diode', () => {
    const d = op(circuit(source('5V', 'IN'), R(1, '1k', 'IN', 'A'), ['device_d', 'D1', '1N4148', { A: 'A', K: 'GND' }]));
    expect(d.A).toBeGreaterThan(0.6); expect(d.A).toBeLessThan(0.75);
    expect(d['I(D1)']).toBeCloseTo((5 - d.A) / 1000, 8);
    const led = op(circuit(source('5V', 'IN'), R(1, '310', 'IN', 'A'), ['device_led', 'D1', 'RED', { A: 'A', K: 'GND' }]));
    expect(led['I(D1)']).toBeCloseTo(0.01, 3);
    const z = op(circuit(source('12V', 'IN'), R(1, '1k', 'IN', 'K'), ['device_d', 'D1', 'BZX84C5V1', { K: 'K', A: 'GND' }]));
    expect(z.K).toBeCloseTo(5.1, 1);
  });

  it('switches transistors on and off', () => {
    const npn = (drive: string) => op(circuit(source('5V', 'VIN1'), R(1, '1k', 'VIN1', 'C'), R(2, '10k', drive, 'B'), ['trans_npn', 'Q1', '2N3904', { '1': 'B', '3': 'C', '2': 'GND' }]));
    expect(npn('VIN1').C).toBeLessThan(0.2);
    expect(npn('GND').C).toBeCloseTo(5, 3);
    const fet = (drive: string) => op(circuit(source('5V', 'VIN1'), R(1, '1k', 'VIN1', 'D'), R(2, '10k', drive, 'G'), ['trans_nmos', 'Q1', '2N7002', { '1': 'G', '3': 'D', '2': 'GND' }]));
    expect(fet('VIN1').D).toBeLessThan(0.02);
    expect(fet('GND').D).toBeCloseTo(5, 3);
  });

  it('biases an NPN stage in its active region with the right gain', () => {
    // Emitter follower with 1 k: Ve = Vb - Vbe, Ib = Ie / 201
    const v = op(circuit(source('5V', 'VIN1'), R(1, '10k', 'VIN1', 'B'), R(2, '10k', 'B', 'GND'), R(3, '1k', 'E', 'GND'), ['trans_npn', 'Q1', '2N3904', { '1': 'B', '3': 'VIN1', '2': 'E' }]));
    const ie = v.E / 1000;
    const ib = (5 - v.B) / 10000 - v.B / 10000;
    expect(ie / ib).toBeCloseTo(201, 0);
    expect(v.B - v.E).toBeCloseTo(0.025852 * Math.log(ie / 7e-15), 2);
  });

  it('closes the loop of an op-amp and clips at the supply', () => {
    const amp = (vin: string) => op(circuit(source(vin, 'IN'), R(1, '1k', 'FB', 'GND'), R(2, '9k', 'FB', 'OUT'), R(3, '10k', '+12V', 'GND'),
      ['ic_opamp_lm358', 'U1', 'LM358', { '1': 'OUT', '2': 'FB', '3': 'IN', '4': 'GND', '8': '+12V' }]));
    expect(amp('0.5V').OUT).toBeCloseTo(5, 2);
    expect(amp('2V').OUT).toBeGreaterThan(11);
    expect(amp('2V').OUT).toBeLessThan(12);
  });

  it('gives the corner frequency and phase of a low-pass filter', () => {
    const fc = 1 / (2 * Math.PI * 1e3 * 1e-7);
    const r = run(circuit(source('0V', 'IN'), R(1, '1k', 'IN', 'OUT'), ['device_c', 'C1', '100nF', { '1': 'OUT', '2': 'GND' }]), { type: 'ac_frequency', acStartFreq: fc, acStopFreq: fc * 100, acPointsPerDecade: 10 });
    expect(r.traces.OUT[0]).toBeCloseTo(-3.0103, 3);
    expect(r.phase!.OUT[0]).toBeCloseTo(-45, 3);
    expect(r.traces.OUT[20]).toBeCloseTo(-40, 1);
  });

  it('sweeps a source through a regulator: dropout first, then regulation', () => {
    const p = circuit(source('5V', 'IN'), ['reg_ap2112k_3v3', 'U1', 'AP2112K-3.3', { '1': 'IN', '2': 'GND', '3': 'IN', '5': 'OUT' }], R(1, '330', 'OUT', 'GND'));
    const r = run(p, { type: 'dc_sweep', dcStart: 0, dcStop: 6, dcStep: 0.1 });
    expect(at(r, 'OUT', 3)).toBeCloseTo(2.75, 1);
    expect(at(r, 'OUT', 6)).toBeCloseTo(3.3, 2);
    expect(at(r, 'I(U1)', 6)).toBeCloseTo(0.01, 4);
  });
});

describe('Simulation of incomplete circuits', () => {
  const raw = (p: ApexProject) => MNASimulationEngine.run(p, { type: 'dc_operating_point', stopTime: 1, timeStep: 1, probes: [] });
  it('says what is missing instead of inventing a result', () => {
    expect(raw(board()).error).toMatch(/no components/);
    expect(raw(circuit(R(1, '1k', 'A', 'B'))).error).toMatch(/no ground/);
    expect(raw(circuit(R(1, '1k', 'A', 'GND'))).error).toMatch(/no source/);
    expect(raw(circuit(source('5V', 'IN'), ['sim_vsource', 'V2', '3V', { '1': 'IN', '2': 'GND' }])).error).toBeTruthy();
  });
  it('lists parts it cannot model', () => {
    const r = raw(circuit(source('5V', 'IN'), R(1, 'DNP', 'IN', 'GND'), ['ic_ne555', 'U1', 'NE555', { '8': 'IN', '1': 'GND' }]));
    expect(r.unmodelled.sort()).toEqual(['R1', 'U1']);
  });
  it('simulates the reference design', () => {
    const r = run(createDemoProject(), { stopTime: 5e-3, timeStep: 1e-5 });
    expect(r.traces.VBUS.at(-1)).toBeCloseTo(5, 3);
    expect(r.traces['+3.3V'].at(-1)).toBeCloseTo(3.3, 2);
  });
});
