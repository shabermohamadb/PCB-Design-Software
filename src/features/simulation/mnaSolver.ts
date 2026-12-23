/**
 * FLOZ ECA - Circuit simulation
 *
 * Runs operating point, DC sweep, transient and AC analysis on the circuit drawn in the schematic.
 * See core/simulation for the netlist and the solver.
 */

import { ApexProject, SimulationConfig, SimulationResults } from '@core/types';
import { SimNetlist, buildSimNetlist } from '@core/simulation/netlist';
import { CircuitSolver, ConvergenceError } from '@core/simulation/solver';

const MAX_POINTS = 100_000;

const VARIABLE: Record<SimulationConfig['type'], SimulationResults['variableName']> = {
  dc_operating_point: 'Voltage (V)',
  dc_sweep: 'Voltage (V)',
  transient: 'Time (s)',
  ac_frequency: 'Frequency (Hz)',
};

export class MNASimulationEngine {
  /** Independent sources of the circuit, which can be swept or used as AC input */
  public static listSources(project: ApexProject): string[] {
    return buildSimNetlist(project).devices.filter((d) => d.kind === 'source').map((d) => d.ref);
  }

  public static run(project: ApexProject, configOverride?: SimulationConfig): SimulationResults {
    const config = configOverride || project.simConfig;
    const netlist = buildSimNetlist(project);
    const results: SimulationResults = {
      type: config.type, variableName: VARIABLE[config.type], timeline: [], traces: {}, notes: netlist.notes, unmodelled: netlist.unmodelled,
    };
    if (netlist.errors.length > 0) return { ...results, error: netlist.errors.join(' ') };

    const solver = new CircuitSolver(netlist);
    try {
      switch (config.type) {
        case 'dc_operating_point':
          this.record(results, netlist, solver, 0, solver.operatingPoint());
          break;
        case 'dc_sweep':
          this.sweep(results, netlist, solver, config);
          break;
        case 'ac_frequency':
          this.ac(results, netlist, solver, config);
          break;
        default:
          this.transient(results, netlist, solver, config);
      }
    } catch (error) {
      if (!(error instanceof ConvergenceError || error instanceof RangeError)) throw error;
      results.error = error.message;
    }
    return results;
  }

  private static record(results: SimulationResults, netlist: SimNetlist, solver: CircuitSolver, at: number, x: Float64Array): void {
    const put = (name: string, value: number) => (results.traces[name] ??= []).push(value);
    results.timeline.push(at);
    netlist.nets.forEach(({ name, node }) => put(name, solver.voltage(x, node)));
    netlist.devices.forEach((d) => {
      const current = solver.current(x, d);
      if (current !== null) put(`I(${d.ref})`, current);
    });
  }

  private static pointCount(span: number, step: number, what: string): number {
    if (!(span > 0) || !(step > 0)) throw new RangeError(`The ${what} and its step must be greater than zero.`);
    const count = Math.round(span / step);
    if (count < 1) throw new RangeError(`The step is larger than the ${what}.`);
    if (count > MAX_POINTS) throw new RangeError(`${count.toLocaleString('en')} points are too many. Use a larger step, for at most ${MAX_POINTS.toLocaleString('en')} points.`);
    return count;
  }

  private static transient(results: SimulationResults, netlist: SimNetlist, solver: CircuitSolver, config: SimulationConfig): void {
    const count = this.pointCount(config.stopTime, config.timeStep, 'stop time');
    const powerOn = config.powerOn !== false;
    // Real supplies take time to rise; ten steps keeps the edge visible at any time scale
    const rise = 10 * config.timeStep;
    const start = powerOn ? new Float64Array(solver.size) : solver.operatingPoint((d) => d.wave.at(0));
    if (powerOn) results.notes.push(`Supplies switch on at 0 s and rise within ${(rise * 1e6).toPrecision(3)} µs. All capacitors start empty.`);
    solver.transient(start, config.timeStep, count, (d, t) => d.wave.at(t) * (powerOn ? Math.min(1, t / rise) : 1), (t, x) => this.record(results, netlist, solver, t, x));
  }

  private static sweep(results: SimulationResults, netlist: SimNetlist, solver: CircuitSolver, config: SimulationConfig): void {
    const source = this.pickSource(netlist, config);
    const [from, to, step] = [config.dcStart ?? 0, config.dcStop ?? 5, Math.abs(config.dcStep ?? 0.05)];
    const count = this.pointCount(Math.abs(to - from), step, 'sweep range');
    results.notes.push(`Swept source: ${source}.`);
    let x: Float64Array | undefined;
    for (let k = 0; k <= count; k++) {
      const value = from + ((to - from) * k) / count;
      x = solver.operatingPoint((d) => (d.ref === source ? value : d.wave.dc), x);
      this.record(results, netlist, solver, value, x);
    }
  }

  private static ac(results: SimulationResults, netlist: SimNetlist, solver: CircuitSolver, config: SimulationConfig): void {
    const source = this.pickSource(netlist, config);
    const [from, to, density] = [config.acStartFreq ?? 10, config.acStopFreq ?? 1e6, config.acPointsPerDecade ?? 20];
    if (!(from > 0) || !(to > from) || !(density > 0)) throw new RangeError('The start frequency must be above zero and below the stop frequency.');
    const count = this.pointCount(Math.log10(to / from), 1 / density, 'frequency range');
    const op = solver.operatingPoint();
    results.phase = {};
    results.notes.push(`Gain relative to ${source}, with all other sources held constant.`);
    for (let k = 0; k <= count; k++) {
      const frequency = from * (to / from) ** (k / count);
      const { re, im } = solver.acResponse(op, frequency, (d) => (d.ref === source ? 1 : 0));
      results.timeline.push(frequency);
      netlist.nets.forEach(({ name, node }) => {
        const [a, b] = [solver.voltage(re, node), solver.voltage(im, node)];
        (results.traces[name] ??= []).push(20 * Math.log10(Math.max(Math.hypot(a, b), 1e-15)));
        (results.phase![name] ??= []).push((Math.atan2(b, a) * 180) / Math.PI);
      });
    }
  }

  private static pickSource(netlist: SimNetlist, config: SimulationConfig): string {
    const sources = netlist.devices.filter((d) => d.kind === 'source').map((d) => d.ref);
    if (config.dcSource && !sources.includes(config.dcSource)) throw new RangeError(`There is no source called ${config.dcSource}.`);
    return config.dcSource || sources.find((s) => /^V\d/.test(s)) || sources[0];
  }
}
