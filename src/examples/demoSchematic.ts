/**
 * FLOZ ECA - Schematic of the built-in reference design
 *
 * USB-C powered sensor node: 3.3 V regulator, STM32F401, SHT31 sensor on I2C, status LED and a
 * debug header. Symbols are taken from the library, so pin numbers match the real parts.
 */

import { SchematicJunction, SchematicNetLabel, SchematicNoConnect, SchematicSheet, SchematicSymbolInstance, SchematicWireSegment } from '../core/types';
import { BUILTIN_SYMBOLS } from '../services/libraries/database';
import { tidyWires } from '../core/schematic/sheetEdit';
import { SchematicHelper } from '../core/schematic/helper';

type Xy = [number, number];

/** Positions below are written in round mm and put on the pin grid */
const snap = ([x, y]: Xy): Xy => [x, y].map((v) => Math.round((Math.round(v / 1.27) * 1.27) * 1000) / 1000) as Xy;

class SheetBuilder {
  public readonly symbols: SchematicSymbolInstance[] = [];
  public readonly wires: SchematicWireSegment[] = [];
  public readonly junctions: SchematicJunction[] = [];
  public readonly labels: SchematicNetLabel[] = [];
  public readonly noConnects: SchematicNoConnect[] = [];
  private grounds = 0;

  public part(defId: string, reference: string, value: string, at: Xy, options: Partial<SchematicSymbolInstance> = {}): void {
    const [x, y] = snap(at);
    const def = BUILTIN_SYMBOLS.find((s) => s.id === defId);
    if (!def) throw new Error(`Symbol '${defId}' is missing from the library`);
    this.symbols.push({
      id: `sym_${reference.replace('#', '').toLowerCase()}`,
      symbolDefId: def.id,
      reference,
      value,
      footprint: def.defaultFootprint,
      x,
      y,
      rotation: 0,
      mirrorX: false,
      unit: 1,
      fields: {},
      pins: def.pins.map((p) => ({ ...p, id: `${reference.replace('#', '').toLowerCase()}_${p.id}` })),
      ...options,
    });
  }

  /** Connection point of a pin */
  public pin(reference: string, number: string): Xy {
    const sym = this.symbols.find((s) => s.reference === reference);
    const pin = sym?.pins.find((p) => p.number === number);
    if (!sym || !pin) throw new Error(`No pin ${reference}.${number}`);
    const p = SchematicHelper.getSymbolPinWorldPosition(sym, pin);
    return [p.x, p.y];
  }

  public wire(...path: Xy[]): void {
    const points = path.map(snap);
    for (let i = 1; i < points.length; i++) {
      this.wires.push({ id: `w${this.wires.length + 1}`, x1: points[i - 1][0], y1: points[i - 1][1], x2: points[i][0], y2: points[i][1], netName: '' });
    }
  }

  public junction(at: Xy): void {
    const [x, y] = snap(at);
    this.junctions.push({ id: `junc_${this.junctions.length + 1}`, x, y, netName: '' });
  }

  public label(text: string, at: Xy, orientation: SchematicNetLabel['orientation'] = 0): void {
    const [x, y] = snap(at);
    this.labels.push({ id: `lbl_${this.labels.length + 1}`, text, type: /^(VBUS|\+)/.test(text) ? 'global' : 'local', x, y, orientation });
  }

  /** Ground symbol hanging from a point; its pin tip is 3 grid steps above its origin */
  public ground(at: Xy): void {
    const [x, y] = snap(at);
    this.part('pwr_gnd', `#PWR${String(++this.grounds).padStart(2, '0')}`, 'GND', [x, y + 3.81]);
  }

  public noConnect([x, y]: Xy): void {
    this.noConnects.push({ id: `nc_${this.noConnects.length + 1}`, x, y });
  }

  /** Short wire out of a pin that ends in a net label */
  public tap(reference: string, number: string, net: string, dx: number, dy = 0): void {
    const [x, y] = this.pin(reference, number);
    this.wire([x, y], [x + dx, y + dy]);
    this.label(net, [x + dx, y + dy], dx < 0 ? 180 : 0);
  }
}

export function createDemoSheet(): SchematicSheet {
  return tidyWires(drawDemoSheet());
}

function drawDemoSheet(): SchematicSheet {
  const s = new SheetBuilder();
  const R0603 = 'Resistor_SMD:R_0603_1608Metric';
  const C0603 = 'Capacitor_SMD:C_0603_1608Metric';
  const resistor = (ref: string, value: string, at: Xy, rotation = 0, mpn = '') =>
    s.part('device_r', ref, value, at, { rotation: rotation as 0 | 90, footprint: R0603, fields: { Description: `${value} 1% 0603 resistor`, ...(mpn ? { Manufacturer: 'Yageo', MPN: mpn } : {}) } });
  const capacitor = (ref: string, value: string, at: Xy, footprint = C0603, mpn = '') =>
    s.part('device_c', ref, value, at, { footprint, fields: { Description: `${value} ceramic capacitor`, ...(mpn ? { Manufacturer: 'Samsung', MPN: mpn } : {}) } });

  // ----- USB-C input -----
  s.part('conn_usbc_16pin', 'J1', 'USB_C_Receptacle_16P', [30, 60], {
    fields: { Manufacturer: 'Korean Hroparts', MPN: 'TYPE-C-31-M-12', Description: 'USB Type-C 16-pin receptacle' },
  });
  resistor('R2', '5.1k', [62, 64], 0, 'RC0603FR-075K1L');
  resistor('R3', '5.1k', [62, 74], 0, 'RC0603FR-075K1L');
  s.wire(s.pin('J1', 'A5'), s.pin('R2', '1'));
  s.wire(s.pin('J1', 'B5'), [48, 67.3], [48, 74], s.pin('R3', '1'));
  s.wire(s.pin('R2', '2'), s.pin('R3', '2'), [72, 80]);
  s.junction([72, 74]);
  s.ground([72, 80]);
  s.tap('J1', 'A6_B6', 'USB_DP', 6);
  s.tap('J1', 'A7_B7', 'USB_DM', 6);
  s.wire(s.pin('J1', 'A1_A12_B1_B12'), [44, 84]);
  s.wire(s.pin('J1', 'SH'), [26.7, 84], [44, 84], [44, 87]);
  s.junction([44, 84]);
  s.ground([44, 87]);

  // ----- 3.3 V regulator -----
  s.part('reg_ap2112k_3v3', 'U2', 'AP2112K-3.3', [100, 45], {
    fields: { Manufacturer: 'Diodes Incorporated', MPN: 'AP2112K-3.3TRG1', Description: '600 mA low-dropout regulator, 3.3 V' },
  });
  capacitor('C1', '10uF', [74, 52], 'Capacitor_SMD:C_0805_2012Metric', 'CL21A106KOQNNNE');
  capacitor('C2', '10uF', [126, 51], 'Capacitor_SMD:C_0805_2012Metric', 'CL21A106KOQNNNE');
  capacitor('C3', '100nF', [138, 51], C0603, 'CL10B104KB8NNNC');
  capacitor('C4', '100nF', [150, 51], C0603, 'CL10B104KB8NNNC');
  s.wire(s.pin('J1', 'A4_A9_B4_B9'), [50, 48], [50, 40], [74, 40], [80, 40], s.pin('U2', '1'));
  s.wire(s.pin('C1', '1'), [74, 40]);
  s.wire([80, 40], [80, 50], s.pin('U2', '3'));
  s.junction([74, 40]);
  s.junction([80, 40]);
  s.label('VBUS', [60, 40]);
  s.wire(s.pin('U2', '5'), s.pin('C2', '1'), s.pin('C3', '1'), s.pin('C4', '1'), [162, 45]);
  s.junction(s.pin('C2', '1'));
  s.junction(s.pin('C3', '1'));
  s.junction(s.pin('C4', '1'));
  s.label('+3.3V', [162, 45]);
  s.ground(s.pin('U2', '2'));
  ['C1', 'C2', 'C3', 'C4'].forEach((c) => s.ground(s.pin(c, '2')));

  // ----- Microcontroller -----
  s.part('mcu_stm32f401_lqfp48', 'U1', 'STM32F401CCU6', [150, 110], {
    fields: { Manufacturer: 'STMicroelectronics', MPN: 'STM32F401CCU6', Description: 'Arm Cortex-M4 microcontroller, 84 MHz, 256 KB flash' },
  });
  s.wire(s.pin('U1', '24'), [145, 75], [150, 75], [155, 75], s.pin('U1', '36'));
  s.wire(s.pin('U1', '48'), [150, 75]);
  s.junction([150, 75]);
  s.label('+3.3V', [155, 75]);
  s.wire(s.pin('U1', '23'), [145, 145], [150, 145], [155, 145], s.pin('U1', '35'));
  s.wire(s.pin('U1', '47'), [150, 145], [150, 148]);
  s.junction([150, 145]);
  s.ground([150, 148]);
  s.tap('U1', '1', '+3.3V', -5);
  s.tap('U1', '9', '+3.3V', -5);
  s.wire(s.pin('U1', '8'), [122, 115]);
  s.ground([122, 115]);
  s.noConnect(s.pin('U1', '5'));
  s.noConnect(s.pin('U1', '6'));
  s.tap('U1', '32', 'USB_DM', 6);
  s.tap('U1', '33', 'USB_DP', 6);
  s.tap('U1', '34', 'SWDIO', 6);
  s.tap('U1', '37', 'SWCLK', 6);
  s.tap('U1', '42', 'I2C_SCL', 6);
  s.tap('U1', '43', 'I2C_SDA', 6);
  s.wire(s.pin('U1', '44'), [175, 125.7], [175, 130]);
  s.ground([175, 130]);

  capacitor('C6', '4.7uF', [126, 141], 'Capacitor_SMD:C_0805_2012Metric', 'CL21A475KAQNNNE');
  s.wire(s.pin('U1', '22'), [126, 125.7], s.pin('C6', '1'));
  s.label('VCAP1', [126, 130]);
  s.ground(s.pin('C6', '2'));

  // ----- Reset -----
  resistor('R6', '10k', [98, 110], 0, 'RC0603FR-0710KL');
  capacitor('C5', '100nF', [112, 117], C0603, 'CL10B104KB8NNNC');
  s.wire(s.pin('U1', '7'), s.pin('C5', '1'), s.pin('R6', '2'));
  s.junction(s.pin('C5', '1'));
  s.label('NRST', [116, 110]);
  s.label('+3.3V', s.pin('R6', '1'), 180);
  s.ground(s.pin('C5', '2'));

  // ----- Status LED -----
  resistor('R1', '1k', [100, 95], 0, 'RC0603FR-071KL');
  s.part('device_led', 'D1', 'LED_Green', [80, 95], { rotation: 180, fields: { Manufacturer: 'ams OSRAM', MPN: 'LG R971-KN-1', Description: 'Green LED 0805' } });
  s.wire(s.pin('U1', '2'), s.pin('R1', '2'));
  s.label('LED_STATUS', [114, 95]);
  s.wire(s.pin('R1', '1'), s.pin('D1', 'A'));
  s.label('NET_D1_ANODE', [88, 95]);
  s.wire(s.pin('D1', 'K'), [70, 95], [70, 98]);
  s.ground([70, 98]);

  // ----- Sensor -----
  s.part('sensor_sht31', 'U3', 'SHT31-DIS', [215, 135], {
    fields: { Manufacturer: 'Sensirion', MPN: 'SHT31-DIS-B', Description: 'Digital temperature and humidity sensor, I2C' },
  });
  resistor('R4', '2.2k', [195, 121], 90, 'RC0603FR-072K2L');
  resistor('R5', '2.2k', [186, 128], 90, 'RC0603FR-072K2L');
  capacitor('C7', '100nF', [245, 129], C0603, 'CL10B104KB8NNNC');
  s.wire(s.pin('U3', '1'), s.pin('R4', '2'));
  s.label('I2C_SDA', [196, 131]);
  s.wire(s.pin('U3', '4'), s.pin('R5', '2'), [180, 139]);
  s.junction(s.pin('R5', '2'));
  s.label('I2C_SCL', [180, 139], 180);
  s.label('+3.3V', s.pin('R4', '1'));
  s.label('+3.3V', s.pin('R5', '1'));
  s.wire(s.pin('U3', '5'), s.pin('C7', '1'));
  s.label('+3.3V', [225, 123]);
  s.ground(s.pin('C7', '2'));
  s.wire(s.pin('U3', '8'), [215, 150], [219, 150], s.pin('U3', '7_9'));
  s.wire([215, 150], [215, 153]);
  s.junction([215, 150]);
  s.ground([215, 153]);
  s.wire(s.pin('U3', '2'), [234, 131], [234, 145]);
  s.ground([234, 145]);
  s.noConnect(s.pin('U3', '3'));
  s.tap('U3', '6', '+3.3V', 3);

  // ----- Debug header -----
  s.part('conn_header_1x4', 'J2', 'SWD', [225, 98], { mirrorX: true, fields: { Description: 'Debug header: 3.3 V, SWDIO, SWCLK, GND' } });
  s.tap('J2', '1', '+3.3V', -6);
  s.tap('J2', '2', 'SWDIO', -6);
  s.tap('J2', '3', 'SWCLK', -6);
  s.wire(s.pin('J2', '4'), [210, 104], [210, 107]);
  s.ground([210, 107]);

  return {
    id: 'sheet_main',
    title: 'Main Controller & Power Sheet',
    sheetNumber: 1,
    symbols: s.symbols,
    wires: s.wires,
    junctions: s.junctions,
    labels: s.labels,
    noConnects: s.noConnects,
    powerSymbols: [],
    hierarchicalSheets: [],
    texts: [
      { id: 'txt_title', text: 'FLOZ IOT SENSOR NODE - MAIN CONTROLLER', x: 15, y: 15, fontSize: 4.5, color: '#3b82f6' },
      { id: 'txt_pwr', text: 'POWER (5 V USB TO 3.3 V)', x: 15, y: 28, fontSize: 3, color: '#94a3b8' },
      { id: 'txt_mcu', text: 'MICROCONTROLLER', x: 160, y: 72, fontSize: 3, color: '#94a3b8' },
      { id: 'txt_sensor', text: 'SENSOR', x: 205, y: 116, fontSize: 3, color: '#94a3b8' },
    ],
  };
}
