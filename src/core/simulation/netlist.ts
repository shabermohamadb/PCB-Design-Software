/**
 * FLOZ ECA - Simulation netlist
 *
 * Turns the solved schematic into devices the simulator has equations for. Parts without a model
 * are left open and listed, together with every assumption made, so that a result can be judged.
 */

import { ApexProject } from '../types';
import { NetConnectivitySolver, isPowerNetName } from '../schematic/connectivity';
import { SourceWave, parseComponentValue, parseSource, voltageFromNetName } from './values';

export interface DiodeModel { is: number; n: number; rs: number; bv?: number }

export type SimDevice =
  | { kind: 'resistor'; ref: string; a: number; b: number; ohms: number }
  | { kind: 'capacitor'; ref: string; a: number; b: number; farads: number }
  | { kind: 'inductor'; ref: string; a: number; b: number; henries: number }
  | { kind: 'source'; ref: string; a: number; b: number; wave: SourceWave }
  | { kind: 'diode'; ref: string; a: number; b: number; model: DiodeModel }
  | { kind: 'bjt'; ref: string; c: number; b: number; e: number; pnp: boolean; is: number; bf: number; br: number }
  | { kind: 'mosfet'; ref: string; d: number; g: number; s: number; pmos: boolean; vto: number; kp: number }
  | { kind: 'regulator'; ref: string; input: number; output: number; ground: number; enable: number | null; volts: number; dropout: number }
  | { kind: 'opamp'; ref: string; plus: number; minus: number; output: number; high: number; low: number; internal: number };

export interface SimNetlist {
  devices: SimDevice[];
  /** Name of every node. Node 0 is ground. */
  nodes: string[];
  /** Nodes that are nets of the schematic, not helpers inside a model */
  nets: Array<{ name: string; node: number }>;
  notes: string[];
  /** References of parts that take no part in the simulation */
  unmodelled: string[];
  errors: string[];
}

interface PartPin { number: string; name: string; type: string; node: number; net: string }
interface Part { ref: string; prefix: string; value: string; defId: string; text: string; pins: PartPin[] }

const GROUND = /^(?:[ADP]?GND\w*|EARTH|0V|VSS\w*)$/i;
const THERMAL_V = 0.025852;

/** Saturation current that gives a forward voltage at a current */
const isFor = (volts: number, amps: number, n: number) => amps / (Math.exp(volts / (n * THERMAL_V)) - 1);

function diodeModel(part: Part, notes: string[]): DiodeModel {
  const v = part.text.toUpperCase();
  if (/LED/.test(v) || part.defId.includes('led')) {
    const colours: Array<[RegExp, number, string]> = [
      [/WHITE|BLUE/, 3.0, 'blue or white'], [/GREEN/, 2.1, 'green'], [/YELLOW|AMBER|ORANGE/, 2.0, 'yellow'], [/INFRARED|\bIR\b/, 1.2, 'infrared'], [/RED/, 1.9, 'red'],
    ];
    const [, forward, name] = colours.find(([re]) => re.test(v)) ?? [null, 2.0, 'generic'];
    notes.push(`${part.ref}: ${name} LED, ${forward} V at 10 mA.`);
    return { is: isFor(forward, 0.01, 2), n: 2, rs: 3 };
  }
  const zener = /(?:BZX\S*?|ZENER\D*)(\d+)V(\d*)/.exec(v);
  if (zener) {
    const bv = Number(`${zener[1]}.${zener[2] || 0}`);
    notes.push(`${part.ref}: Zener diode, ${bv} V.`);
    return { is: 1e-14, n: 1, rs: 1, bv };
  }
  if (/SCHOTTKY|1N58\d\d|SS\d\d|BAT\d\d|MBR/.test(v)) {
    notes.push(`${part.ref}: Schottky diode, 0.35 V at 100 mA.`);
    return { is: isFor(0.35, 0.1, 1.05), n: 1.05, rs: 0.05 };
  }
  if (/1N400\d|M7\b|S1[A-M]\b/.test(v)) {
    notes.push(`${part.ref}: 1N4007 rectifier model.`);
    return { is: 7.03e-9, n: 1.808, rs: 0.034 };
  }
  notes.push(`${part.ref}: 1N4148 silicon diode model.`);
  return { is: 2.52e-9, n: 1.752, rs: 0.568 };
}

/** Output voltage from a regulator's part number, such as AMS1117-3.3, AP2112K-3.3, LM7805 or 78L12 */
function regulatorVolts(value: string): number | null {
  const v = value.toUpperCase();
  const series = /\b(?:\w{0,3})78[LM]?(05|06|08|09|10|12|15|18|24)/.exec(v);
  if (series) return Number(series[1]);
  const dash = /-\s*(\d{1,2}\.\d{1,2})/.exec(v) ?? /(?:^|[-_ ])(\d{1,2})V(\d)?/.exec(v);
  if (dash) return dash[1].includes('.') ? Number(dash[1]) : Number(`${dash[1]}.${dash[2] ?? 0}`);
  const code = /-(\d)(\d)0?\d?E?\b/.exec(v);
  return code ? Number(`${code[1]}.${code[2]}`) : null;
}

export function buildSimNetlist(project: ApexProject): SimNetlist {
  const { pins } = NetConnectivitySolver.solveProject(project.schematic);
  const nodes = ['0'];
  const nodeOf = new Map<string, number>();
  const notes: string[] = [];
  const errors: string[] = [];
  const devices: SimDevice[] = [];
  const unmodelled: string[] = [];

  const netNode = (net: string): number => {
    if (GROUND.test(net)) return 0;
    let node = nodeOf.get(net);
    if (node === undefined) {
      node = nodes.push(net) - 1;
      nodeOf.set(net, node);
    }
    return node;
  };

  // One part per reference; the units of a multi-unit part are spread over several symbols
  const symbols = new Map(project.schematic.sheets.flatMap((s) => s.symbols).map((s) => [s.id, s]));
  const parts = new Map<string, Part>();
  pins.forEach((pin) => {
    const sym = symbols.get(pin.symbolId);
    if (!sym || pin.symbolRef.startsWith('#')) return;
    let part = parts.get(pin.symbolRef);
    if (!part) {
      part = {
        ref: pin.symbolRef,
        prefix: /^[A-Za-z]+/.exec(pin.symbolRef)?.[0].toUpperCase() ?? '',
        value: sym.value ?? '',
        defId: sym.symbolDefId.toLowerCase(),
        text: `${sym.value ?? ''} ${sym.symbolDefId} ${Object.values(sym.fields ?? {}).join(' ')}`,
        pins: [],
      };
      parts.set(pin.symbolRef, part);
    }
    if (part.pins.some((p) => p.number === pin.pinNumber)) return;
    const net = pin.netName || `${pin.symbolRef}.${pin.pinNumber}`;
    part.pins.push({ number: pin.pinNumber, name: pin.pinName, type: pin.electricalType, node: netNode(net), net });
  });
  if (parts.size === 0) errors.push('The schematic has no components to simulate.');
  else if (!pins.some((p) => GROUND.test(p.netName))) errors.push('The circuit has no ground. Add a GND symbol, because all voltages are measured against it.');

  const driven = new Set<number>([0]);
  const named = (part: Part, re: RegExp) => part.pins.find((p) => re.test(p.name) || re.test(p.number));
  const skip = (part: Part, reason: string) => {
    unmodelled.push(part.ref);
    notes.push(`${part.ref} (${part.value || 'no value'}): ${reason}`);
  };

  const passive = (part: Part, unit: string): number | null => {
    const value = parseComponentValue(part.value);
    if (part.pins.length !== 2 || value === null || value < 0 || (value === 0 && unit !== 'ohms')) {
      skip(part, part.pins.length !== 2 ? 'left out, because only two-pin parts of this kind have a model.' : 'left out, because its value cannot be read.');
      return null;
    }
    return value;
  };

  parts.forEach((part) => {
    const [a, b] = part.pins.map((p) => p.node);
    switch (part.prefix) {
      case 'R': {
        const ohms = passive(part, 'ohms');
        if (ohms !== null) devices.push({ kind: 'resistor', ref: part.ref, a, b, ohms: Math.max(ohms, 1e-3) });
        return;
      }
      case 'C': {
        const farads = passive(part, 'farads');
        // '100' alone means 100 pF on many schematics, but a bare number of farads is never real
        if (farads !== null && farads >= 1) skip(part, 'left out, because its value has no unit (write 100nF, not 100).');
        else if (farads !== null) devices.push({ kind: 'capacitor', ref: part.ref, a, b, farads });
        return;
      }
      case 'L': {
        const henries = passive(part, 'henries');
        if (henries !== null && henries >= 100) skip(part, 'left out, because its value has no unit (write 10uH, not 10).');
        else if (henries !== null) devices.push({ kind: 'inductor', ref: part.ref, a, b, henries });
        return;
      }
      case 'FB':
        notes.push(`${part.ref}: ferrite bead treated as a 0.1 ohm resistor.`);
        if (part.pins.length === 2) devices.push({ kind: 'resistor', ref: part.ref, a, b, ohms: 0.1 });
        return;
      case 'F':
        notes.push(`${part.ref}: fuse treated as a 0.05 ohm resistor that never blows.`);
        if (part.pins.length === 2) devices.push({ kind: 'resistor', ref: part.ref, a, b, ohms: 0.05 });
        return;
      case 'SW':
      case 'S':
        notes.push(`${part.ref}: switch treated as open.`);
        return;
      case 'V':
      case 'BT': {
        const wave = parseSource(part.value);
        const plus = named(part, /^\+$/) ?? part.pins[0];
        const minus = named(part, /^-$/) ?? part.pins[1];
        if (!wave || !plus || !minus) return skip(part, "left out, because its value cannot be read. Write for example '5V', 'SIN(0 1 1k)' or 'PULSE(0 5 0 1u 1u 0.5m 1m)'.");
        devices.push({ kind: 'source', ref: part.ref, a: plus.node, b: minus.node, wave });
        driven.add(plus.node);
        return;
      }
      case 'D':
      case 'LED': {
        const anode = named(part, /^(A|ANODE)$/i);
        const cathode = named(part, /^(K|C|CATHODE)$/i);
        if (!anode || !cathode) return skip(part, 'left out, because its anode and cathode are not named A and K.');
        devices.push({ kind: 'diode', ref: part.ref, a: anode.node, b: cathode.node, model: diodeModel(part, notes) });
        return;
      }
      case 'Q': {
        const [c, base, e] = [/^C$/i, /^B$/i, /^E$/i].map((re) => part.pins.find((p) => re.test(p.name)));
        const [d, g, s] = [/^D$/i, /^G$/i, /^S$/i].map((re) => part.pins.find((p) => re.test(p.name)));
        const text = part.text.toUpperCase();
        if (c && base && e) {
          const pnp = /PNP|2N3906|2N2907|BC55\d|BC85\d|MMBT3906|S8550/.test(text);
          notes.push(`${part.ref}: generic ${pnp ? 'PNP' : 'NPN'} transistor, current gain 200.`);
          devices.push({ kind: 'bjt', ref: part.ref, c: c.node, b: base.node, e: e.node, pnp, is: 7e-15, bf: 200, br: 4 });
        } else if (d && g && s) {
          const pmos = /PMOS|P-CH|P_CH|AO3401|BSS84|SI2301|IRLML6402/.test(text);
          notes.push(`${part.ref}: generic ${pmos ? 'P' : 'N'}-channel MOSFET, threshold 1.6 V, 0.5 A/V².`);
          devices.push({ kind: 'mosfet', ref: part.ref, d: d.node, g: g.node, s: s.node, pmos, vto: 1.6, kp: 0.5 });
        } else skip(part, 'left out, because its pins are not named B, C, E or G, D, S.');
        return;
      }
      default:
    }
    if (part.prefix === 'U' || part.prefix === 'IC' || part.prefix === 'VR') {
      if (addRegulator(part) || addOpamps(part)) return;
      return skip(part, 'has no simulation model. Its pins are treated as open and its supply current is ignored.');
    }
    if (part.prefix === 'J' || part.prefix === 'P' || part.prefix === 'CN') {
      const vbus = part.pins.find((p) => /^VBUS$/i.test(p.name));
      if (vbus && vbus.node !== 0 && !driven.has(vbus.node)) {
        devices.push({ kind: 'source', ref: part.ref, a: vbus.node, b: 0, wave: parseSource('5V')! });
        driven.add(vbus.node);
        notes.push(`${part.ref}: USB supply, 5 V.`);
      }
      return;
    }
    if (!/^(TP|H|MH|FID)$/.test(part.prefix)) skip(part, 'has no simulation model and is treated as open.');
  });

  function addRegulator(part: Part): boolean {
    const input = part.pins.find((p) => /^(VIN|VI|IN)$/i.test(p.name));
    const output = part.pins.find((p) => /^(VOUT|VO|OUT)$/i.test(p.name) && p.type === 'power_out');
    const ground = part.pins.find((p) => /^(GND|VSS)$/i.test(p.name));
    if (!input || !output || !ground) return false;
    const volts = regulatorVolts(part.value) ?? voltageFromNetName(output.net);
    if (volts === null || volts <= 0) {
      skip(part, 'left out, because its output voltage is in neither its value nor the name of its output net.');
      return true;
    }
    const enable = part.pins.find((p) => /^(EN|ENABLE|CE)$/i.test(p.name));
    devices.push({ kind: 'regulator', ref: part.ref, input: input.node, output: output.node, ground: ground.node, enable: enable?.node ?? null, volts, dropout: 0.25 });
    driven.add(output.node);
    notes.push(`${part.ref}: linear regulator, ${volts} V, 0.25 V dropout${enable ? ', enabled above 1 V on EN' : ''}.`);
    return true;
  }

  function addOpamps(part: Part): boolean {
    const unitOf = (name: string) => /_([A-D])$/i.exec(name)?.[1].toUpperCase() ?? '';
    const plus = part.pins.filter((p) => /^(IN\+|\+IN|\+)(_[A-D])?$/i.test(p.name));
    const find = (re: RegExp, unit: string) => part.pins.find((p) => re.test(p.name) && unitOf(p.name) === unit);
    const high = part.pins.find((p) => /^(V\+|VCC|VDD|VS\+)$/i.test(p.name));
    const low = part.pins.find((p) => /^(V-|VEE|VSS|GND|VS-)$/i.test(p.name));
    if (plus.length === 0) return false;
    if (!high || !low) {
      skip(part, 'left out, because the supply pins of the op-amp are not on the schematic.');
      return true;
    }
    let count = 0;
    plus.forEach((p) => {
      const unit = unitOf(p.name);
      const minus = find(/^(IN-|-IN|-)(_[A-D])?$/i, unit);
      const output = find(/^OUT(_[A-D])?$/i, unit);
      if (!minus || !output) return;
      const internal = nodes.push(`${part.ref}${unit}.internal`) - 1;
      devices.push({ kind: 'opamp', ref: `${part.ref}${unit}`, plus: p.node, minus: minus.node, output: output.node, high: high.node, low: low.node, internal });
      count++;
    });
    if (count > 0) notes.push(`${part.ref}: op-amp model, gain 100 000, 1 MHz bandwidth, output within 50 mV of both supplies.`);
    return count > 0;
  }

  // Supply rails that nothing on the schematic produces are fed by an ideal source
  nodeOf.forEach((node, net) => {
    if (driven.has(node) || !isPowerNetName(net)) return;
    const volts = voltageFromNetName(net);
    if (volts === null) {
      notes.push(`${net}: no voltage is known for this supply, so 5 V is assumed. Name the net after its voltage, such as +3.3V, to change this.`);
    } else notes.push(`${net}: supplied by an ideal ${volts} V source.`);
    const value = volts ?? 5;
    devices.push({ kind: 'source', ref: net, a: node, b: 0, wave: { dc: value, ac: 0, at: () => value } });
  });

  if (errors.length === 0 && !devices.some((d) => d.kind === 'source')) {
    errors.push("The circuit has no source. Add a voltage source, or name a supply net after its voltage, such as +5V.");
  }
  return { devices, nodes, nets: [...nodeOf].map(([name, node]) => ({ name, node })), notes, unmodelled, errors };
}
