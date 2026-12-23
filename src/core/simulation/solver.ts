/**
 * FLOZ ECA - Circuit solver
 *
 * Modified nodal analysis of C·x' + f(x) = b(t), where x holds node voltages and the currents of
 * sources, inductors and regulators. Nonlinear parts are solved by Newton iteration with junction
 * voltage limiting; time steps use TR-BDF2, which is second order and does not ring on stiff
 * circuits; AC analysis linearises around the operating point.
 */

import { SimDevice, SimNetlist } from './netlist';

const VT = 0.025852;
const GMIN = 1e-12;
const MAX_ITERATIONS = 150;

/** Stops a junction voltage from jumping so far in one iteration that its exponential overflows */
function limitJunction(vNew: number, vOld: number, nvt: number, critical: number): number {
  if (vNew <= critical || Math.abs(vNew - vOld) <= 2 * nvt) return vNew;
  if (vOld <= 0) return nvt * Math.log(vNew / nvt);
  const arg = 1 + (vNew - vOld) / nvt;
  return arg > 0 ? vOld + nvt * Math.log(arg) : critical;
}

const criticalVoltage = (is: number, nvt: number) => nvt * Math.log(nvt / (Math.SQRT2 * is));

function junction(v: number, is: number, nvt: number): { i: number; g: number } {
  if (v < -5 * nvt) return { i: -is + GMIN * v, g: GMIN };
  const e = Math.exp(Math.min(v / nvt, 80));
  return { i: is * (e - 1) + GMIN * v, g: (is * e) / nvt + GMIN };
}

const softplus = (x: number, s: number) => {
  const r = x / s;
  return r > 40 ? { v: x, d: 1 } : r < -40 ? { v: 0, d: 0 } : { v: s * Math.log1p(Math.exp(r)), d: 1 / (1 + Math.exp(-r)) };
};

/** Solves A·x = b in place with partial pivoting. Returns null when the matrix is singular. */
function solveDense(A: Float64Array, b: Float64Array, n: number): Float64Array | null {
  for (let c = 0; c < n; c++) {
    let pivot = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r * n + c]) > Math.abs(A[pivot * n + c])) pivot = r;
    if (!(Math.abs(A[pivot * n + c]) > 1e-18)) return null;
    if (pivot !== c) {
      for (let k = c; k < n; k++) [A[c * n + k], A[pivot * n + k]] = [A[pivot * n + k], A[c * n + k]];
      [b[c], b[pivot]] = [b[pivot], b[c]];
    }
    for (let r = c + 1; r < n; r++) {
      const f = A[r * n + c] / A[c * n + c];
      if (f === 0) continue;
      for (let k = c + 1; k < n; k++) A[r * n + k] -= f * A[c * n + k];
      b[r] -= f * b[c];
    }
  }
  for (let r = n - 1; r >= 0; r--) {
    let sum = b[r];
    for (let k = r + 1; k < n; k++) sum -= A[r * n + k] * b[k];
    b[r] = sum / A[r * n + r];
  }
  return b;
}

export class ConvergenceError extends Error {}

export class CircuitSolver {
  /** Number of unknowns */
  public readonly size: number;
  /** Row of the current of each source, inductor and regulator, by reference */
  public readonly currentRow = new Map<string, number>();
  private readonly nodeCount: number;
  private readonly C: Float64Array;
  /** Last junction voltages, per nonlinear device */
  private readonly junctions = new Map<SimDevice, number[]>();

  constructor(private readonly netlist: SimNetlist) {
    this.nodeCount = netlist.nodes.length - 1;
    let size = this.nodeCount;
    netlist.devices.forEach((d) => {
      if (d.kind === 'source' || d.kind === 'inductor' || d.kind === 'regulator') this.currentRow.set(d.ref, size++);
    });
    this.size = size;
    this.C = new Float64Array(size * size);
    const add = (r: number, c: number, v: number) => {
      if (r >= 0 && c >= 0) this.C[r * size + c] += v;
    };
    netlist.devices.forEach((d) => {
      if (d.kind === 'capacitor') {
        this.stampPair(add, d.a, d.b, d.farads);
      } else if (d.kind === 'inductor') {
        const row = this.currentRow.get(d.ref)!;
        add(row, row, -d.henries);
      } else if (d.kind === 'opamp') {
        // 100 000 gain and a 10 Hz pole give 1 MHz gain-bandwidth
        add(d.internal - 1, d.internal - 1, 1 / (2 * Math.PI * 10));
      }
    });
  }

  private stampPair(add: (r: number, c: number, v: number) => void, a: number, b: number, g: number): void {
    add(a - 1, a - 1, g);
    add(b - 1, b - 1, g);
    add(a - 1, b - 1, -g);
    add(b - 1, a - 1, -g);
  }

  public voltage(x: Float64Array, node: number): number {
    return node === 0 ? 0 : x[node - 1];
  }

  /** Current into the first terminal of a part, or null for parts where that is not one number */
  public current(x: Float64Array, d: SimDevice): number | null {
    const v = (node: number) => this.voltage(x, node);
    switch (d.kind) {
      case 'resistor':
        return (v(d.a) - v(d.b)) / d.ohms;
      case 'inductor':
        return x[this.currentRow.get(d.ref)!];
      case 'source':
        // Delivered by the source
        return -x[this.currentRow.get(d.ref)!];
      case 'regulator':
        return x[this.currentRow.get(d.ref)!];
      case 'diode':
        return this.diode(d, v(d.a) - v(d.b)).i;
      default:
        return null;
    }
  }

  /** Current and conductance of a diode including its series resistance */
  private diode(d: Extract<SimDevice, { kind: 'diode' }>, v: number): { i: number; g: number } {
    const { is, n, rs, bv } = d.model;
    if (bv === undefined || v > -bv / 2) return this.withSeries(v, is, n * VT, rs, 1);
    // Breakdown: an exponential that passes 5 mA at the rated voltage
    return this.withSeries(-v - bv + VT * Math.log(5e-3 / 1e-12), 1e-12, VT, rs, -1);
  }

  private withSeries(v: number, is: number, nvt: number, rs: number, sign: number): { i: number; g: number } {
    let vj = Math.min(v, criticalVoltage(is, nvt));
    let r = junction(vj, is, nvt);
    if (v > 0) {
      for (let k = 0; k < 60; k++) {
        const f = vj + rs * r.i - v;
        const step = f / (1 + rs * r.g);
        vj -= Math.max(-2 * nvt, Math.min(2 * nvt, step));
        r = junction(vj, is, nvt);
        if (Math.abs(step) < 1e-12) break;
      }
    }
    return { i: sign * r.i, g: r.g / (1 + rs * r.g) };
  }

  /** Adds the linearised circuit around x to A·x = b. Returns true when a junction was limited. */
  private stamp(A: Float64Array, b: Float64Array, x: Float64Array, sources: (d: Extract<SimDevice, { kind: 'source' }>) => number, gmin: number): boolean {
    const n = this.size;
    let limited = false;
    const add = (r: number, c: number, v: number) => {
      if (r >= 0 && c >= 0) A[r * n + c] += v;
    };
    const rhs = (r: number, v: number) => {
      if (r >= 0) b[r] += v;
    };
    const v = (node: number) => this.voltage(x, node);
    const limit = (d: SimDevice, slot: number, value: number, is: number, nvt: number): number => {
      let state = this.junctions.get(d);
      if (!state) this.junctions.set(d, (state = [0, 0]));
      const out = limitJunction(value, state[slot], nvt, criticalVoltage(is, nvt));
      if (Math.abs(out - value) > 1e-6) limited = true;
      state[slot] = out;
      return out;
    };
    for (let k = 0; k < this.nodeCount; k++) add(k, k, gmin);

    this.netlist.devices.forEach((d) => {
      switch (d.kind) {
        case 'resistor':
          this.stampPair(add, d.a, d.b, 1 / d.ohms);
          break;
        case 'source': {
          const row = this.currentRow.get(d.ref)!;
          add(d.a - 1, row, 1); add(d.b - 1, row, -1);
          add(row, d.a - 1, 1); add(row, d.b - 1, -1);
          rhs(row, sources(d));
          break;
        }
        case 'inductor': {
          const row = this.currentRow.get(d.ref)!;
          add(d.a - 1, row, 1); add(d.b - 1, row, -1);
          add(row, d.a - 1, 1); add(row, d.b - 1, -1);
          // A trace of resistance keeps two parallel inductors solvable at DC
          add(row, row, -1e-6);
          break;
        }
        case 'diode': {
          const vd = v(d.a) - v(d.b);
          const { i, g } = this.diode(d, vd);
          this.stampPair(add, d.a, d.b, g);
          rhs(d.a - 1, -(i - g * vd));
          rhs(d.b - 1, i - g * vd);
          break;
        }
        case 'bjt': {
          const s = d.pnp ? -1 : 1;
          const vbe = limit(d, 0, s * (v(d.b) - v(d.e)), d.is, VT);
          const vbc = limit(d, 1, s * (v(d.b) - v(d.c)), d.is, VT);
          const f = junction(vbe, d.is, VT);
          const r = junction(vbc, d.is, VT);
          // Ebers-Moll in transport form
          const ic = f.i - r.i - r.i / d.br;
          const ib = f.i / d.bf + r.i / d.br;
          const icBe = f.g, icBc = -r.g * (1 + 1 / d.br);
          const ibBe = f.g / d.bf, ibBc = r.g / d.br;
          const ic0 = s * (ic - icBe * vbe - icBc * vbc);
          const ib0 = s * (ib - ibBe * vbe - ibBc * vbc);
          const row = (node: number, be: number, bc: number, i0: number) => {
            add(node - 1, d.b - 1, be + bc); add(node - 1, d.e - 1, -be); add(node - 1, d.c - 1, -bc);
            rhs(node - 1, -i0);
          };
          row(d.c, icBe, icBc, ic0);
          row(d.b, ibBe, ibBc, ib0);
          row(d.e, -icBe - ibBe, -icBc - ibBc, -ic0 - ib0);
          break;
        }
        case 'mosfet': {
          const s = d.pmos ? -1 : 1;
          let [dr, sr] = [d.d, d.s];
          // The channel conducts both ways; the terminal at the lower voltage acts as the source
          if (s * (v(dr) - v(sr)) < 0) [dr, sr] = [sr, dr];
          const vgs = s * (v(d.g) - v(sr));
          const vds = s * (v(dr) - v(sr));
          const vov = softplus(vgs - d.vto, 0.03);
          let id: number, gm: number, gds: number;
          const lambda = 0.01;
          if (vds < vov.v) {
            id = d.kp * (vov.v - vds / 2) * vds * (1 + lambda * vds);
            gm = d.kp * vds * (1 + lambda * vds);
            gds = d.kp * (vov.v - vds) * (1 + lambda * vds) + d.kp * (vov.v - vds / 2) * vds * lambda;
          } else {
            id = (d.kp / 2) * vov.v ** 2 * (1 + lambda * vds);
            gm = d.kp * vov.v * (1 + lambda * vds);
            gds = (d.kp / 2) * vov.v ** 2 * lambda;
          }
          gm *= vov.d;
          gds += GMIN;
          const i0 = s * (id - gm * vgs - gds * vds);
          const put = (node: number, sign: number) => {
            add(node - 1, d.g - 1, sign * gm); add(node - 1, dr - 1, sign * gds); add(node - 1, sr - 1, -sign * (gm + gds));
            rhs(node - 1, -sign * i0);
          };
          put(dr, 1);
          put(sr, -1);
          // Body diode, from source to drain in an N-channel part
          const [an, ca] = d.pmos ? [d.d, d.s] : [d.s, d.d];
          const vb = limit(d, 0, v(an) - v(ca), 1e-14, VT);
          const body = junction(vb, 1e-14, VT);
          this.stampPair(add, an, ca, body.g);
          rhs(an - 1, -(body.i - body.g * vb));
          rhs(ca - 1, body.i - body.g * vb);
          break;
        }
        case 'regulator': {
          // The pass element: output follows the input less the dropout, up to the set voltage
          const row = this.currentRow.get(d.ref)!;
          const vin = v(d.input) - v(d.ground);
          const over = softplus(d.volts + d.dropout - vin, 0.02);
          const out = softplus(d.volts - over.v, 0.02);
          const dIn = out.d * over.d;
          let on = 1, dOn = 0;
          if (d.enable !== null) {
            const e = 1 / (1 + Math.exp(-(v(d.enable) - v(d.ground) - 1) / 0.05));
            on = e;
            dOn = (e * (1 - e)) / 0.05;
          }
          add(d.input - 1, row, 1);
          add(d.output - 1, row, -1);
          // vout - vgnd - f(vin, ven) + 0.1 ohm * i = 0
          const gIn = on * dIn, gEn = out.v * dOn;
          add(row, d.output - 1, 1); add(row, d.ground - 1, -1 + gIn + gEn); add(row, d.input - 1, -gIn);
          if (d.enable !== null) add(row, d.enable - 1, -gEn);
          add(row, row, 0.1);
          rhs(row, out.v * on - gIn * vin - (d.enable !== null ? gEn * (v(d.enable) - v(d.ground)) : 0));
          break;
        }
        case 'opamp': {
          // The internal node swings between the rails; a 75 ohm resistor drives the output
          const inner = d.internal - 1;
          const mid = (v(d.high) + v(d.low)) / 2;
          const half = Math.max((v(d.high) - v(d.low)) / 2 - 0.05, 1e-3);
          const drive = Math.tanh((1e5 * (v(d.plus) - v(d.minus))) / half);
          const gain = 1e5 * (1 - drive * drive);
          const target = mid + half * drive;
          add(inner, inner, 1);
          add(inner, d.plus - 1, -gain); add(inner, d.minus - 1, gain);
          rhs(inner, target - gain * (v(d.plus) - v(d.minus)));
          // The internal node is ideal, so the output resistor loads only the output side
          add(d.output - 1, d.output - 1, 1 / 75); add(d.output - 1, inner, -1 / 75);
          // Load current is drawn from the supplies
          const io = (v(d.internal) - v(d.output)) / 75;
          rhs((io > 0 ? d.high : d.low) - 1, -io);
          break;
        }
        default:
      }
    });
    return limited;
  }

  /** Newton iteration for alpha·C·x + f(x) = b(t) + history */
  private newton(x0: Float64Array, alpha: number, history: Float64Array | null, sources: (d: Extract<SimDevice, { kind: 'source' }>) => number, gmin: number): Float64Array | null {
    const n = this.size;
    const x = x0.slice();
    const hasNonlinear = this.netlist.devices.some((d) => !['resistor', 'capacitor', 'inductor', 'source'].includes(d.kind));
    for (let iteration = 0; iteration < MAX_ITERATIONS; iteration++) {
      const A = new Float64Array(n * n);
      const b = history ? history.slice() : new Float64Array(n);
      if (alpha !== 0) for (let k = 0; k < A.length; k++) A[k] = alpha * this.C[k];
      const limited = this.stamp(A, b, x, sources, gmin);
      const next = solveDense(A, b, n);
      if (!next || next.some((v) => !Number.isFinite(v))) return null;
      if (!hasNonlinear) return next;
      let converged = !limited;
      let largest = 0;
      for (let k = 0; k < n; k++) {
        const change = Math.abs(next[k] - x[k]);
        if (change > 1e-6 * Math.max(Math.abs(next[k]), Math.abs(x[k])) + (k < this.nodeCount ? 1e-7 : 1e-10)) converged = false;
        if (k < this.nodeCount) largest = Math.max(largest, change);
      }
      if (converged) return next;
      // Damp large swings once the iteration has had a chance to settle by itself
      const damping = iteration > 20 && largest > 0.5 ? 0.5 / largest : iteration > 80 ? 0.5 : 1;
      for (let k = 0; k < n; k++) x[k] += damping * (next[k] - x[k]);
    }
    return null;
  }

  /** Operating point, with every source at the value given by the callback */
  public operatingPoint(values: (d: Extract<SimDevice, { kind: 'source' }>) => number = (d) => d.wave.dc, guess?: Float64Array): Float64Array {
    const start = guess ?? new Float64Array(this.size);
    const direct = this.newton(start, 0, null, values, GMIN);
    if (direct) return direct;
    // Help hard circuits along by first bridging every node to ground, then removing the bridges
    this.junctions.clear();
    let x: Float64Array | null = new Float64Array(this.size);
    for (let g = 1e-2; x && g >= GMIN; g /= 10) x = this.newton(x, 0, null, values, g);
    if (x) return x;
    this.junctions.clear();
    x = new Float64Array(this.size);
    for (let k = 1; x && k <= 50; k++) x = this.newton(x, 0, null, (d) => (values(d) * k) / 50, GMIN);
    if (x) return x;
    throw new ConvergenceError('No stable operating point was found. Check for sources that are shorted or connected in parallel.');
  }

  private times(M: Float64Array, x: Float64Array): Float64Array {
    const n = this.size;
    const out = new Float64Array(n);
    for (let r = 0; r < n; r++) {
      let sum = 0;
      for (let c = 0; c < n; c++) if (M[r * n + c] !== 0) sum += M[r * n + c] * x[c];
      out[r] = sum;
    }
    return out;
  }

  /**
   * Steps the circuit through time and reports every point. `flow` is C·x', the currents of the
   * reactive parts, which the method carries from step to step.
   */
  public transient(
    x0: Float64Array,
    step: number,
    count: number,
    values: (d: Extract<SimDevice, { kind: 'source' }>, t: number) => number,
    onPoint: (t: number, x: Float64Array) => void
  ): void {
    let x = x0;
    let flow = new Float64Array(this.size);
    onPoint(0, x);
    const gamma = 2 - Math.SQRT2;

    const advance = (t: number, h: number, depth: number): void => {
      const mid = t + gamma * h;
      const alpha1 = 2 / (gamma * h);
      const cx = this.times(this.C, x);
      const x1 = this.newton(x, alpha1, cx.map((v, k) => alpha1 * v + flow[k]), (d) => values(d, mid), GMIN);
      if (x1) {
        const [a, b, c] = [(2 - gamma) / (1 - gamma), 1 / (gamma * (1 - gamma)), (1 - gamma) / gamma].map((v) => v / h);
        const cx1 = this.times(this.C, x1);
        const history = cx1.map((v, k) => b * v - c * cx[k]);
        const x2 = this.newton(x1, a, history, (d) => values(d, t + h), GMIN);
        if (x2) {
          flow = this.times(this.C, x2).map((v, k) => a * v - history[k]);
          x = x2;
          return;
        }
      }
      if (depth >= 12) throw new ConvergenceError(`The solution did not converge at ${(t * 1000).toPrecision(4)} ms. Try a smaller time step.`);
      advance(t, h / 2, depth + 1);
      advance(t + h / 2, h / 2, depth + 1);
    };

    for (let k = 0; k < count; k++) {
      advance(k * step, step, 0);
      onPoint((k + 1) * step, x);
    }
  }

  /** Response of every unknown to the sources' AC amplitudes, linearised around an operating point */
  public acResponse(op: Float64Array, frequency: number, amplitude: (d: Extract<SimDevice, { kind: 'source' }>) => number): { re: Float64Array; im: Float64Array } {
    const n = this.size;
    // Restart the limiting at the operating point, so that the linearisation is exact
    let G = new Float64Array(n * n);
    for (let k = 0; k < 40 && this.stamp(G, new Float64Array(n), op, () => 0, GMIN); k++) G = new Float64Array(n * n);
    const w = 2 * Math.PI * frequency;
    // (G + jwC)(re + j im) = b, as a real system of twice the size
    const A = new Float64Array(4 * n * n);
    const b = new Float64Array(2 * n);
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        const g = G[r * n + c];
        const s = w * this.C[r * n + c];
        A[r * 2 * n + c] = g;
        A[r * 2 * n + n + c] = -s;
        A[(r + n) * 2 * n + c] = s;
        A[(r + n) * 2 * n + n + c] = g;
      }
    }
    this.netlist.devices.forEach((d) => {
      if (d.kind === 'source') b[this.currentRow.get(d.ref)!] = amplitude(d);
    });
    const x = solveDense(A, b, 2 * n);
    if (!x) throw new ConvergenceError(`The circuit has no solution at ${frequency.toPrecision(4)} Hz.`);
    return { re: x.slice(0, n), im: x.slice(n) };
  }
}
