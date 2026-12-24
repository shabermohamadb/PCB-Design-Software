/**
 * FLOZ ECA - Electrical Rules Checker (ERC)
 *
 * Checks the solved netlist of the whole project, across all sheets.
 *
 * Codes: ERC001 duplicate reference, ERC002 unconnected pin, ERC003 pin type error, ERC004 pin
 * type warning, ERC005 missing power source, ERC006 no footprint, ERC007 supplies joined,
 * ERC008 dangling wire, ERC009 empty value, ERC010 no-connect flag on a wired pin,
 * ERC011 reference not numbered, ERC012 undriven input, ERC013 wire without any pin.
 */

import {
  ApexProject,
  DiagnosticSeverity,
  DiagnosticViolation,
  ERCConfiguration,
  PinElectricalType,
  Point2D,
} from '@core/types';
import { isBoardPart } from '@core/pcb/boardSync';
import { NetConnectivitySolver, ResolvedPin, isPowerNetName } from '@core/schematic/connectivity';

type PinCheck = 'OK' | 'WARNING' | 'ERROR';

const TYPES: PinElectricalType[] = [
  'input', 'output', 'bidirectional', 'tri_state', 'passive', 'unspecified',
  'power_in', 'power_out', 'open_collector', 'open_emitter', 'not_connected',
];

/**
 * Pin compatibility, following the default conflict map of KiCad. Rows and columns are in TYPES
 * order and the table is symmetric. '.' is fine, 'w' a warning, 'E' an error.
 */
const MATRIX: Record<PinElectricalType, string> = {
  //               I O B T P U pI pO OC OE NC
  input:          '..........w',
  output:         '.E.w...EEEw',
  bidirectional:  '.......w.ww',
  tri_state:      '.w....wEwww',
  passive:        '...........',
  unspecified:    '...........',
  power_in:       '...w......E',
  power_out:      '.EwE...EEEw',
  open_collector: '.E.w...E..w',
  open_emitter:   '.Eww...E..w',
  not_connected:  'wwww..Ewww.',
};

function checkPair(a: PinElectricalType, b: PinElectricalType): PinCheck {
  const c = MATRIX[a]?.[TYPES.indexOf(b)];
  return c === 'E' ? 'ERROR' : c === 'w' ? 'WARNING' : 'OK';
}

export const DEFAULT_ERC_CONFIG: ERCConfiguration = {
  checkUnconnectedPins: true,
  checkDanglingWires: true,
  checkPinTypeConflicts: true,
  checkMissingPowerDrivers: true,
  checkDuplicateReferences: true,
  checkEmptyValues: true,
};

const isGround = (net: string) => /^(?:[ADP]?GND|GND|VSS|EARTH|0V)/i.test(net);

export class ERCEngine {
  public static run(project: ApexProject, config?: ERCConfiguration): DiagnosticViolation[] {
    const cfg = { ...DEFAULT_ERC_CONFIG, ...(config || project.ercConfig || {}) };
    const violations: DiagnosticViolation[] = [];
    const add = (
      code: string,
      severity: DiagnosticSeverity,
      id: string,
      title: string,
      description: string,
      sheetId: string,
      at: Point2D,
      objectIds: string[]
    ) => violations.push({ id: `erc_${id}`, code, severity, source: 'ERC', title, description, sheetId, x: at.x, y: at.y, objectIds });

    const solved = NetConnectivitySolver.solveProject(project.schematic);
    const parts = project.schematic.sheets.flatMap((sheet) => sheet.symbols.map((sym) => ({ sheet, sym }))).filter(({ sym }) => isBoardPart(sym));

    // 1. References
    if (cfg.checkDuplicateReferences) {
      const byKey = new Map<string, typeof parts>();
      parts.forEach((p) => {
        if (!/\d$/.test(p.sym.reference)) {
          add('ERC011', 'error', `unnumbered_${p.sym.id}`, `Reference '${p.sym.reference}' Is Not Numbered`,
            'Run annotation so every component has its own reference.', p.sheet.id, p.sym, [p.sym.id]);
          return;
        }
        const key = `${p.sym.reference}#u${p.sym.unit || 1}`;
        byKey.set(key, [...(byKey.get(key) || []), p]);
      });
      byKey.forEach((group, key) => {
        if (group.length < 2) return;
        const { sym, sheet } = group[1];
        const unit = sym.unitSuffix ? ` (Unit ${sym.unitSuffix})` : sym.unit > 1 ? ` (Unit ${sym.unit})` : '';
        add('ERC001', 'error', `dup_${key}`, `Duplicate Reference '${sym.reference}'${unit}`,
          `${group.length} components share reference '${sym.reference}'${unit}. Run auto-annotation to renumber.`,
          sheet.id, sym, group.map((g) => g.sym.id));
      });
    }

    solved.sheets.forEach((analysis, sheetId) => {
      // 2. Pins with nothing on them
      if (cfg.checkUnconnectedPins) {
        analysis.unconnectedPins.forEach((p) =>
          add('ERC002', 'warning', `unconn_${p.symbolId}_${p.pinNumber}`, `Unconnected Pin ${p.symbolRef}.${p.pinNumber} (${p.pinName})`,
            `Pin ${p.pinNumber} on ${p.symbolRef} has no wire, label or net connection. Add a no-connect flag if that is intended.`,
            sheetId, p.point, [p.symbolId])
        );
        analysis.connectedNoConnects.forEach((p) =>
          add('ERC010', 'warning', `nc_${p.symbolId}_${p.pinNumber}`, `No-Connect Flag on Wired Pin ${p.symbolRef}.${p.pinNumber}`,
            'This pin is marked as not connected but is wired to a net.', sheetId, p.point, [p.symbolId])
        );
      }
      // 3. Loose wire ends
      if (cfg.checkDanglingWires) {
        analysis.danglingWires.forEach((d) =>
          add('ERC008', 'warning', `dangling_${d.wireId}_${d.point.x}_${d.point.y}`, 'Dangling Wire End',
            'This end of the wire does not reach a pin, label, junction or another wire.', sheetId, d.point, [d.wireId])
        );
        // Those with a loose end are reported above
        const ends = new Set(analysis.danglingWires.map((d) => d.wireId));
        analysis.floatingWires.filter((f) => !f.wireIds.some((id) => ends.has(id))).forEach((f) =>
          add('ERC013', 'warning', `floating_${f.wireId}`, 'Wire Without a Pin',
            'These wires are joined to each other but reach no pin.', sheetId, f.point, f.wireIds)
        );
      }
    });

    // 4. Pin types on each net
    const byNet = new Map<string, ResolvedPin[]>();
    solved.pins.forEach((p) => byNet.set(p.netName, [...(byNet.get(p.netName) || []), p]));
    const reportPins = cfg.checkPinTypeConflicts;
    byNet.forEach((netPins, net) => {
      if (reportPins) this.checkNetPins(net, netPins, add);
      if (cfg.checkMissingPowerDrivers) {
        const sink = netPins.find((p) => p.electricalType === 'power_in' && !p.symbolRef.startsWith('#'));
        const driven = netPins.some((p) => p.electricalType === 'power_out');
        // Ground is the reference every supply is measured against, so it needs no source
        if (sink && !driven && !isGround(net)) {
          const feeders = netPins.length > 1 || isPowerNetName(net);
          if (feeders) {
            add('ERC005', 'warning', `no_pwr_driver_${net}`, `Missing Power Driver on Net '${net}'`,
              `Net '${net}' feeds power input pins but nothing on it is a power output. Add the source, or a PWR_FLAG if power comes from a connector.`,
              sink.sheetId, sink.point, [sink.symbolId]);
          }
        }
        const inputs = netPins.filter((p) => p.electricalType === 'input');
        if (inputs.length > 0 && netPins.length > 1 && netPins.every((p) => p.electricalType === 'input')) {
          add('ERC012', 'warning', `undriven_${net}`, `Undriven Input on Net '${net}'`,
            `Only inputs are connected to net '${net}', so its level is undefined.`, inputs[0].sheetId, inputs[0].point, inputs.map((p) => p.symbolId));
        }
      }
    });

    // 5. Two supplies on one net
    solved.powerConflicts.forEach((c) =>
      add('ERC007', 'error', `supply_${c.netName}`, `Supplies Joined on Net '${c.netName}'`,
        `${c.names.map((n) => `'${n}'`).join(' and ')} are wired together.`, c.sheetId, c.point, [c.objectId])
    );

    // 6. Missing data on parts
    const seen = new Set<string>();
    parts.forEach(({ sheet, sym }) => {
      if (seen.has(sym.reference) && (sym.unit || 1) > 1) return;
      seen.add(sym.reference);
      if (!sym.footprint?.trim()) {
        add('ERC006', 'warning', `missing_fp_${sym.id}`, `Unassigned Footprint for '${sym.reference}'`,
          `Component ${sym.reference} (${sym.value}) has no PCB footprint assigned.`, sheet.id, sym, [sym.id]);
      }
      if (cfg.checkEmptyValues && !sym.value?.trim()) {
        add('ERC009', 'warning', `no_value_${sym.id}`, `Empty Value on '${sym.reference}'`,
          `Component ${sym.reference} has no value, so it cannot be ordered or simulated.`, sheet.id, sym, [sym.id]);
      }
    });

    return violations;
  }

  /** Reports each conflicting pin once, against the first pin it conflicts with */
  private static checkNetPins(net: string, pins: ResolvedPin[], add: (...args: AddArgs) => unknown): void {
    const firstOf = new Map<PinElectricalType, ResolvedPin>();
    pins.forEach((p, i) => {
      let worst: { with: ResolvedPin; result: PinCheck } | null = null;
      firstOf.forEach((q, type) => {
        // The same physical pin drawn on two units is not a conflict with itself
        if (q.symbolRef === p.symbolRef && q.pinNumber === p.pinNumber) return;
        const result = checkPair(p.electricalType, type);
        if (result === 'OK' || (worst && worst.result === 'ERROR')) return;
        if (!worst || result === 'ERROR') worst = { with: q, result };
      });
      if (worst) {
        const { with: q, result } = worst as { with: ResolvedPin; result: PinCheck };
        const error = result === 'ERROR';
        add(error ? 'ERC003' : 'ERC004', error ? 'error' : 'warning', `conflict_${q.symbolRef}_${p.symbolRef}_${net}_${i}`,
          `Pin Conflict on Net '${net}'`,
          `Pin ${q.symbolRef}.${q.pinNumber} (${q.electricalType}) connected to ${p.symbolRef}.${p.pinNumber} (${p.electricalType}).`,
          p.sheetId, p.point, [q.symbolId, p.symbolId]);
      }
      if (!firstOf.has(p.electricalType)) firstOf.set(p.electricalType, p);
    });
  }
}

type AddArgs = [string, DiagnosticSeverity, string, string, string, string, Point2D, string[]];
