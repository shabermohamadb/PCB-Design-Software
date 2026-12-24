/**
 * A realistic schematic for checking the netlist: supply input, regulator, timer, transistor stage,
 * filter and connectors, with T-junctions, a joined and several plain crossings, turned and mirrored
 * parts, a labelled net, and parts left open on purpose. Positions are in steps of the pin grid.
 */
import { Point2D, SchematicSheet } from '../../src/core/types';
import { emptySheet } from '../../src/core/models/projectDefaults';
import { SchematicHelper } from '../../src/core/schematic/helper';
import { addJunction, addWirePath, createLabel, createSymbol, tidyWires } from '../../src/core/schematic/sheetEdit';
import { libraryRegistry } from '../../src/services/libraries/libraryRegistry';

const mm = (v: number) => Math.round(v * 127) / 100;
type Step = [number, number];

export function validationSheet(): SchematicSheet {
  let s = emptySheet('sheet_main', 'Validation', 1);
  const part = (id: string, reference: string, value: string, [x, y]: Step, rotation: 0 | 90 | 180 | 270 = 0, mirrorX = false) => {
    const symbol = createSymbol(libraryRegistry.getSymbolById(id)!, { x: mm(x), y: mm(y) }, s.symbols, { rotation, mirrorX });
    s = tidyWires({ ...s, symbols: [...s.symbols, { ...symbol, reference, value }] });
  };
  const tip = (name: string): Point2D => {
    const [reference, number] = name.split('.');
    const symbol = s.symbols.find((p) => p.reference === reference)!;
    return SchematicHelper.getSymbolPinWorldPosition(symbol, symbol.pins.find((p) => p.number === number)!);
  };
  /** A wire through pins and places. Between two that are not in line it goes across first, then up or down. */
  const wire = (...path: Array<string | Step>) => {
    const points = path.map((p) => (typeof p === 'string' ? tip(p) : { x: mm(p[0]), y: mm(p[1]) }));
    s = addWirePath(s, points.flatMap((p, i) => (i === 0 || p.x === points[i - 1].x || p.y === points[i - 1].y ? [p] : [{ x: p.x, y: points[i - 1].y }, p])));
  };

  part('conn_header_1x4', 'J1', 'INPUT', [20, 40]);
  part('reg_ap2112k_3v3', 'U1', 'AP2112K-3.3', [60, 40]);
  part('device_c', 'C1', '10uF', [40, 50]);
  part('device_c', 'C2', '10uF', [80, 50]);
  part('ic_ne555', 'U2', 'NE555', [120, 60]);
  part('device_r', 'R1', '10k', [100, 40], 90);
  part('device_r', 'R2', '47k', [100, 75], 270);
  part('device_c', 'C3', '100nF', [100, 100], 180);
  part('trans_npn', 'Q1', 'BC847', [160, 60], 0, true);
  part('device_r', 'R3', '1k', [145, 80], 180);
  part('device_led', 'D1', 'LED', [175, 40], 90, true);
  part('conn_header_1x4', 'J2', 'OUTPUT', [200, 60], 0, true);
  part('device_r', 'R4', '100', [185, 90], 90);
  part('device_c', 'C4', '1uF', [165, 90]);

  // Supply input: one rail with two branches, and a ground rail along the bottom
  wire('J1.1', [32, tip('J1.1').y / 1.27], [32, 30], [44, 30], 'U1.1');
  wire([32, 30], [40, 30], 'C1.1');
  wire('U1.1', [48, tip('U1.1').y / 1.27], [48, tip('U1.3').y / 1.27], 'U1.3');
  wire('J1.4', [30, tip('J1.4').y / 1.27], [30, 120], [190, 120]);
  wire('C1.2', [40, 120]);
  wire('U1.2', [60, 120]);
  wire('C2.2', [80, 120]);
  wire('C3.1', [100, 120]);
  // 3.3 V: a T at the capacitor, the resistor and the LED
  wire('U1.5', [80, tip('U1.5').y / 1.27], 'C2.1');
  wire([80, tip('U1.5').y / 1.27], [80, 25], [175, 25], 'D1.K');
  wire([100, 25], 'R1.1');
  // Timing chain on the left of the timer
  wire('R1.2', 'R2.2');
  wire('R2.1', 'C3.2');
  // Output through a crossing that is joined, and one that is not
  wire('U2.3', [150, tip('U2.3').y / 1.27], [150, 110]);
  wire([140, 105], [165, 105], 'C4.2');
  s = addJunction(s, { x: mm(150), y: mm(105) });
  wire('R3.2', [137, 60]);
  // Timer and transistor. Their wires cross others in five places without touching them.
  wire('U2.8', [105, 57], [105, 25]);
  wire('U2.4', [105, 54]);
  wire('U2.6', [108, 60], [108, 63], 'U2.2');
  wire([108, 63], [108, 90], [100, 90]);
  wire('U2.7', [133, 57], [133, 50], [100, 50]);
  wire('U2.1', [111, 120]);
  wire('Q1.3', [158, 45], 'D1.A');
  wire('Q1.2', [158, 120]);
  wire('Q1.1', [170, 60], [170, 75], [185, 75], 'R4.1');
  wire('R3.1', [155, 80], [155, 70], [168, 70], [168, 60]);
  wire('J2.1', [193, 25], [175, 25]);
  wire('J2.4', [193, 120], [190, 120]);
  // Open on purpose: pins J1.2, J1.3, J2.3, U2.5 and C4.1, and a wire that reaches nothing
  wire([15, 100], [25, 100]);
  // Two pins joined by name only
  wire('J2.2', [186, tip('J2.2').y / 1.27]);
  wire('R4.2', [185, 105]);
  s = { ...s, labels: [createLabel('SENSE', { x: mm(186), y: tip('J2.2').y }, 'local'), createLabel('SENSE', { x: mm(185), y: mm(105) }, 'local'), createLabel('GND', { x: mm(190), y: mm(120) }, 'local'), createLabel('+3.3V', { x: mm(120), y: mm(25) }, 'local')] };
  return tidyWires(s);
}
