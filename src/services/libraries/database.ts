/**
 * FLOZ ECA - Built-in Comprehensive Component Symbol Database
 * Categorized symbols with electrical pin definitions, default footprints, and metadata.
 */

import { SchematicPin, SymbolDefinition } from '@core/types';
import { CONNECTOR_SYMBOLS } from './connectorSymbols';

/** Spacing on which every pin of a symbol connects, the same as in KiCad's libraries */
const PIN_GRID = 1.27;

/**
 * Puts the connection points of a symbol on the pin grid. Leads get a little longer or shorter and
 * move along the edge of the body; the body stays. Without this, parts placed on the grid have pins
 * beside it, and straight wires between them are impossible.
 */
function onPinGrid(def: SymbolDefinition): SymbolDefinition {
  const snap = (v: number) => Math.round(v / PIN_GRID) * PIN_GRID;
  const round = (v: number) => Math.round(v * 1000) / 1000 || 0;
  const place = (pin: SchematicPin): SchematicPin => {
    const length = pin.length ?? 2.54;
    const across = (pin.orientation || 0) % 180 === 0;
    const sign = pin.orientation === 180 || pin.orientation === 270 ? -1 : 1;
    const base = across ? pin.x : pin.y;
    return {
      ...pin,
      x: across ? pin.x : round(snap(pin.x)),
      y: across ? round(snap(pin.y)) : pin.y,
      length: round(Math.abs(snap(base + sign * length) - base)),
    };
  };
  return { ...def, pins: def.pins.map(place), units: def.units?.map((u) => ({ ...u, pins: u.pins.map(place) })) };
}

const SYMBOLS: SymbolDefinition[] = [
  // --- PASSIVES ---
  {
    id: 'device_r',
    name: 'R',
    library: 'Device',
    description: 'Resistor',
    category: 'Passives',
    keywords: ['resistor', 'r', 'passive', 'ohm'],
    defaultPrefix: 'R',
    defaultFootprint: 'Resistor_SMD:R_0805_2012Metric',
    pins: [
      { id: 'p1', number: '1', name: '~', electricalType: 'passive', x: -5, y: 0, length: 5, orientation: 180, visible: true },
      { id: 'p2', number: '2', name: '~', electricalType: 'passive', x: 5, y: 0, length: 5, orientation: 0, visible: true },
    ],
    shapes: [
      { type: 'line', strokeWidth: 0.25, points: [{ x: -5, y: 0 }, { x: -3.5, y: 0 }, { x: -2.5, y: -2 }, { x: -1, y: 2 }, { x: 0.5, y: -2 }, { x: 2, y: 2 }, { x: 3.5, y: 0 }, { x: 5, y: 0 }] },
    ],
  },
  {
    id: 'device_c',
    name: 'C',
    library: 'Device',
    description: 'Unpolarized Capacitor',
    category: 'Passives',
    keywords: ['capacitor', 'cap', 'c', 'farad'],
    defaultPrefix: 'C',
    defaultFootprint: 'Capacitor_SMD:C_0805_2012Metric',
    pins: [
      { id: 'p1', number: '1', name: '~', electricalType: 'passive', x: 0, y: -3, length: 3, orientation: 270, visible: true },
      { id: 'p2', number: '2', name: '~', electricalType: 'passive', x: 0, y: 3, length: 3, orientation: 90, visible: true },
    ],
    shapes: [
      { type: 'line', strokeWidth: 0.35, points: [{ x: -3, y: -1 }, { x: 3, y: -1 }] },
      { type: 'line', strokeWidth: 0.35, points: [{ x: -3, y: 1 }, { x: 3, y: 1 }] },
      { type: 'line', strokeWidth: 0.25, points: [{ x: 0, y: -3 }, { x: 0, y: -1 }] },
      { type: 'line', strokeWidth: 0.25, points: [{ x: 0, y: 1 }, { x: 0, y: 3 }] },
    ],
  },
  {
    id: 'device_c_pol',
    name: 'C_Polarized',
    library: 'Device',
    description: 'Polarized Capacitor (Electrolytic / Tantalum)',
    category: 'Passives',
    keywords: ['capacitor', 'polarized', 'electrolytic'],
    defaultPrefix: 'C',
    defaultFootprint: 'Capacitor_SMD:CP_Elec_6.3x5.4',
    pins: [
      { id: 'p1', number: '1', name: '+', electricalType: 'passive', x: 0, y: -3, length: 3, orientation: 270, visible: true },
      { id: 'p2', number: '2', name: '-', electricalType: 'passive', x: 0, y: 3, length: 3, orientation: 90, visible: true },
    ],
    shapes: [
      { type: 'line', strokeWidth: 0.4, points: [{ x: -3.5, y: -1 }, { x: 3.5, y: -1 }] },
      { type: 'arc', strokeWidth: 0.35, x: 0, y: 1, radius: 3.5, startAngle: 0, endAngle: Math.PI },
      { type: 'line', strokeWidth: 0.25, points: [{ x: -3, y: -3 }, { x: -1, y: -3 }] },
      { type: 'line', strokeWidth: 0.25, points: [{ x: -2, y: -4 }, { x: -2, y: -2 }] },
      { type: 'line', strokeWidth: 0.25, points: [{ x: 0, y: -3 }, { x: 0, y: -1 }] },
      { type: 'line', strokeWidth: 0.25, points: [{ x: 0, y: 1 }, { x: 0, y: 3 }] },
    ],
  },
  {
    id: 'device_l',
    name: 'L',
    library: 'Device',
    description: 'Inductor / Ferrite Bead',
    category: 'Passives',
    keywords: ['inductor', 'coil', 'choke', 'henry'],
    defaultPrefix: 'L',
    defaultFootprint: 'Inductor_SMD:L_0805_2012Metric',
    pins: [
      { id: 'p1', number: '1', name: '~', electricalType: 'passive', x: -4.5, y: 0, length: 3.5, orientation: 180, visible: true },
      { id: 'p2', number: '2', name: '~', electricalType: 'passive', x: 4.5, y: 0, length: 3.5, orientation: 0, visible: true },
    ],
    shapes: [
      { type: 'arc', strokeWidth: 0.25, x: -3, y: 0, radius: 1.5, startAngle: Math.PI, endAngle: 0 },
      { type: 'arc', strokeWidth: 0.25, x: 0, y: 0, radius: 1.5, startAngle: Math.PI, endAngle: 0 },
      { type: 'arc', strokeWidth: 0.25, x: 3, y: 0, radius: 1.5, startAngle: Math.PI, endAngle: 0 },
    ],
  },
  {
    id: 'device_crystal',
    name: 'Crystal',
    library: 'Device',
    description: 'Two-pin Quartz Crystal Resonator',
    category: 'Passives',
    keywords: ['crystal', 'oscillator', 'clock', 'quartz'],
    defaultPrefix: 'Y',
    defaultFootprint: 'Crystal:Crystal_SMD_3225-4Pin_3.2x2.5mm',
    pins: [
      { id: 'p1', number: '1', name: '1', electricalType: 'passive', x: -3, y: 0, length: 3, orientation: 180, visible: true },
      { id: 'p2', number: '3', name: '2', electricalType: 'passive', x: 3, y: 0, length: 3, orientation: 0, visible: true },
    ],
    shapes: [
      { type: 'line', strokeWidth: 0.35, points: [{ x: -3, y: -3 }, { x: -3, y: 3 }] },
      { type: 'line', strokeWidth: 0.35, points: [{ x: 3, y: -3 }, { x: 3, y: 3 }] },
      { type: 'rectangle', strokeWidth: 0.25, x: 0, y: 0, width: 3, height: 4.5, filled: false },
    ],
  },

  // --- SEMICONDUCTORS (DIODES, LEDS, TRANSISTORS) ---
  {
    id: 'device_d',
    name: 'D_Schottky',
    library: 'Device',
    description: 'Schottky Diode',
    category: 'Semiconductors',
    keywords: ['diode', 'schottky', 'rectifier'],
    defaultPrefix: 'D',
    defaultFootprint: 'Diode_SMD:D_SOD-123',
    pins: [
      { id: 'p1', number: 'A', name: 'A', electricalType: 'passive', x: -2, y: 0, length: 4, orientation: 180, visible: true },
      { id: 'p2', number: 'K', name: 'K', electricalType: 'passive', x: 2, y: 0, length: 4, orientation: 0, visible: true },
    ],
    shapes: [
      { type: 'polygon', strokeWidth: 0.25, points: [{ x: -2, y: -2.5 }, { x: -2, y: 2.5 }, { x: 2, y: 0 }], filled: true },
      { type: 'line', strokeWidth: 0.35, points: [{ x: 2, y: -2.5 }, { x: 2, y: 2.5 }] },
      { type: 'line', strokeWidth: 0.25, points: [{ x: 2, y: -2.5 }, { x: 1, y: -2.5 }] },
      { type: 'line', strokeWidth: 0.25, points: [{ x: 2, y: 2.5 }, { x: 3, y: 2.5 }] },
    ],
  },
  {
    id: 'device_led',
    name: 'LED',
    library: 'Device',
    description: 'Light Emitting Diode',
    category: 'Semiconductors',
    keywords: ['led', 'light', 'indicator'],
    defaultPrefix: 'D',
    defaultFootprint: 'LED_SMD:LED_0805_2012Metric',
    pins: [
      { id: 'p1', number: 'A', name: 'A', electricalType: 'passive', x: -2, y: 0, length: 4, orientation: 180, visible: true },
      { id: 'p2', number: 'K', name: 'K', electricalType: 'passive', x: 2, y: 0, length: 4, orientation: 0, visible: true },
    ],
    shapes: [
      { type: 'polygon', strokeWidth: 0.25, points: [{ x: -2, y: -2.5 }, { x: -2, y: 2.5 }, { x: 2, y: 0 }], filled: true },
      { type: 'line', strokeWidth: 0.35, points: [{ x: 2, y: -2.5 }, { x: 2, y: 2.5 }] },
      { type: 'line', strokeWidth: 0.2, points: [{ x: 0, y: -3 }, { x: 2, y: -5 }] },
      { type: 'line', strokeWidth: 0.2, points: [{ x: 1.5, y: -2.5 }, { x: 3.5, y: -4.5 }] },
    ],
  },
  {
    id: 'trans_npn',
    name: 'Q_NPN_BJT',
    library: 'Device',
    description: 'NPN Bipolar Junction Transistor',
    category: 'Semiconductors',
    keywords: ['transistor', 'npn', 'bjt', '2n2222', 'bc547'],
    defaultPrefix: 'Q',
    defaultFootprint: 'Package_TO_SOT_SMD:SOT-23',
    pins: [
      { id: 'p1', number: '1', name: 'B', electricalType: 'input', x: -2.46, y: 0, length: 4, orientation: 180, visible: true },
      { id: 'p2', number: '3', name: 'C', electricalType: 'passive', x: 2.54, y: -4, length: 3, orientation: 270, visible: true },
      { id: 'p3', number: '2', name: 'E', electricalType: 'passive', x: 2.54, y: 4, length: 3, orientation: 90, visible: true },
    ],
    shapes: [
      { type: 'line', strokeWidth: 0.4, points: [{ x: -2.46, y: -3.5 }, { x: -2.46, y: 3.5 }] },
      { type: 'line', strokeWidth: 0.25, points: [{ x: -2.46, y: -1.5 }, { x: 2.54, y: -4 }] },
      { type: 'line', strokeWidth: 0.25, points: [{ x: -2.46, y: 1.5 }, { x: 2.54, y: 4 }] },
      { type: 'polygon', strokeWidth: 0.2, points: [{ x: 1.04, y: 2.5 }, { x: 2.34, y: 3.8 }, { x: 1.54, y: 2.0 }], filled: true },
    ],
  },
  {
    id: 'trans_nmos',
    name: 'Q_NMOS',
    library: 'Device',
    description: 'N-Channel Enhancement Mode MOSFET',
    category: 'Semiconductors',
    keywords: ['mosfet', 'nmos', 'n-channel', '2n7002', 'bss138'],
    defaultPrefix: 'Q',
    defaultFootprint: 'Package_TO_SOT_SMD:SOT-23',
    pins: [
      { id: 'p1', number: '1', name: 'G', electricalType: 'input', x: -1.5, y: 0, length: 4, orientation: 180, visible: true },
      { id: 'p2', number: '3', name: 'D', electricalType: 'passive', x: 0, y: -4, length: 3, orientation: 270, visible: true },
      { id: 'p3', number: '2', name: 'S', electricalType: 'passive', x: 0, y: 4, length: 3, orientation: 90, visible: true },
    ],
    shapes: [
      { type: 'line', strokeWidth: 0.35, points: [{ x: -1.5, y: -4 }, { x: -1.5, y: 4 }] },
      { type: 'line', strokeWidth: 0.35, points: [{ x: 0, y: -4 }, { x: 0, y: -1.5 }] },
      { type: 'line', strokeWidth: 0.35, points: [{ x: 0, y: -0.8 }, { x: 0, y: 0.8 }] },
      { type: 'line', strokeWidth: 0.35, points: [{ x: 0, y: 1.5 }, { x: 0, y: 4 }] },
    ],
  },

  // --- INTEGRATED CIRCUITS & MICROCONTROLLERS ---
  {
    id: 'mcu_stm32f401_lqfp48',
    name: 'STM32F401CCU6',
    library: 'MCU_ST',
    description: 'ARM Cortex-M4 MCU 84MHz 256KB Flash LQFP-48',
    category: 'Microcontrollers',
    keywords: ['stm32', 'arm', 'cortex', 'm4', 'mcu', 'lqfp48'],
    defaultPrefix: 'U',
    defaultFootprint: 'Package_QFP:LQFP-48_7x7mm_P0.5mm',
    pins: [
      { id: 'p1', number: '1', name: 'VBAT', electricalType: 'power_in', x: -15, y: -20, length: 5, orientation: 180, visible: true },
      { id: 'p2', number: '2', name: 'PC13', electricalType: 'output', x: -15, y: -15, length: 5, orientation: 180, visible: true },
      { id: 'p3', number: '5', name: 'OSC_IN', electricalType: 'input', x: -15, y: -10, length: 5, orientation: 180, visible: true },
      { id: 'p4', number: '6', name: 'OSC_OUT', electricalType: 'output', x: -15, y: -5, length: 5, orientation: 180, visible: true },
      { id: 'p5', number: '7', name: 'NRST', electricalType: 'input', x: -15, y: 0, length: 5, orientation: 180, visible: true },
      { id: 'p6', number: '8', name: 'VSSA', electricalType: 'power_in', x: -15, y: 5, length: 5, orientation: 180, visible: true },
      { id: 'p7', number: '9', name: 'VDDA', electricalType: 'power_in', x: -15, y: 10, length: 5, orientation: 180, visible: true },
      { id: 'p8', number: '32', name: 'PA11/DM', electricalType: 'bidirectional', x: 15, y: -20, length: 5, orientation: 0, visible: true },
      { id: 'p9', number: '33', name: 'PA12/DP', electricalType: 'bidirectional', x: 15, y: -15, length: 5, orientation: 0, visible: true },
      { id: 'p10', number: '34', name: 'PA13/SWDIO', electricalType: 'bidirectional', x: 15, y: -10, length: 5, orientation: 0, visible: true },
      { id: 'p11', number: '37', name: 'PA14/SWCLK', electricalType: 'input', x: 15, y: -5, length: 5, orientation: 0, visible: true },
      { id: 'p12', number: '42', name: 'PB6/SCL', electricalType: 'open_collector', x: 15, y: 0, length: 5, orientation: 0, visible: true },
      { id: 'p13', number: '43', name: 'PB7/SDA', electricalType: 'open_collector', x: 15, y: 5, length: 5, orientation: 0, visible: true },
      { id: 'p14', number: '47', name: 'VSS', electricalType: 'power_in', x: 0, y: 25, length: 5, orientation: 90, visible: true },
      { id: 'p15', number: '48', name: 'VDD', electricalType: 'power_in', x: 0, y: -25, length: 5, orientation: 270, visible: true },
      { id: 'p16', number: '35', name: 'VSS', electricalType: 'power_in', x: 5, y: 25, length: 5, orientation: 90, visible: true },
      { id: 'p17', number: '36', name: 'VDD', electricalType: 'power_in', x: 5, y: -25, length: 5, orientation: 270, visible: true },
      { id: 'p18', number: '23', name: 'VSS', electricalType: 'power_in', x: -5, y: 25, length: 5, orientation: 90, visible: true },
      { id: 'p19', number: '24', name: 'VDD', electricalType: 'power_in', x: -5, y: -25, length: 5, orientation: 270, visible: true },
      { id: 'p20', number: '22', name: 'VCAP1', electricalType: 'passive', x: -15, y: 15, length: 5, orientation: 180, visible: true },
      { id: 'p21', number: '44', name: 'BOOT0', electricalType: 'input', x: 15, y: 15, length: 5, orientation: 0, visible: true },
    ],
    shapes: [
      { type: 'rectangle', strokeWidth: 0.3, x: 0, y: 0, width: 30, height: 50, filled: false },
    ],
  },
  {
    id: 'mcu_esp32_wroom',
    name: 'ESP32-WROOM-32',
    library: 'MCU_Espressif',
    description: 'Wi-Fi & Bluetooth Dual-Core MCU Module',
    category: 'Microcontrollers',
    keywords: ['esp32', 'wifi', 'bluetooth', 'iot', 'espressif'],
    defaultPrefix: 'U',
    defaultFootprint: 'RF_Module:ESP32-WROOM-32',
    pins: [
      { id: 'p1', number: '1', name: 'GND', electricalType: 'power_in', x: -14, y: -20, length: 4, orientation: 180, visible: true },
      { id: 'p2', number: '2', name: '3V3', electricalType: 'power_in', x: -14, y: -15, length: 4, orientation: 180, visible: true },
      { id: 'p3', number: '3', name: 'EN', electricalType: 'input', x: -14, y: -10, length: 4, orientation: 180, visible: true },
      { id: 'p4', number: '6', name: 'IO34', electricalType: 'input', x: -14, y: -5, length: 4, orientation: 180, visible: true },
      { id: 'p5', number: '7', name: 'IO35', electricalType: 'input', x: -14, y: 0, length: 4, orientation: 180, visible: true },
      { id: 'p6', number: '13', name: 'IO14', electricalType: 'bidirectional', x: -14, y: 5, length: 4, orientation: 180, visible: true },
      { id: 'p7', number: '25', name: 'IO0', electricalType: 'bidirectional', x: 14, y: -15, length: 4, orientation: 0, visible: true },
      { id: 'p8', number: '34', name: 'RXD0', electricalType: 'input', x: 14, y: -5, length: 4, orientation: 0, visible: true },
      { id: 'p9', number: '35', name: 'TXD0', electricalType: 'output', x: 14, y: 0, length: 4, orientation: 0, visible: true },
      { id: 'p10', number: '38', name: 'GND', electricalType: 'power_in', x: 14, y: 20, length: 4, orientation: 0, visible: true },
    ],
    shapes: [
      { type: 'rectangle', strokeWidth: 0.3, x: 0, y: 0, width: 28, height: 44, filled: false },
    ],
  },
  {
    id: 'ic_ne555',
    name: 'NE555',
    library: 'Timer',
    description: 'Precision Timer Oscillator IC',
    category: 'Integrated Circuits',
    keywords: ['555', 'timer', 'astable', 'monostable', 'oscillator'],
    defaultPrefix: 'U',
    defaultFootprint: 'Package_DIP:DIP-8_W7.62mm',
    pins: [
      { id: 'p1', number: '1', name: 'GND', electricalType: 'power_in', x: -8, y: 8, length: 4, orientation: 180, visible: true },
      { id: 'p2', number: '2', name: 'TRIG', electricalType: 'input', x: -8, y: 4, length: 4, orientation: 180, visible: true },
      { id: 'p3', number: '3', name: 'OUT', electricalType: 'output', x: 8, y: 0, length: 4, orientation: 0, visible: true },
      { id: 'p4', number: '4', name: 'RESET', electricalType: 'input', x: -8, y: -8, length: 4, orientation: 180, visible: true },
      { id: 'p5', number: '5', name: 'CTRL', electricalType: 'passive', x: 8, y: 8, length: 4, orientation: 0, visible: true },
      { id: 'p6', number: '6', name: 'THRES', electricalType: 'input', x: -8, y: 0, length: 4, orientation: 180, visible: true },
      { id: 'p7', number: '7', name: 'DISCH', electricalType: 'open_collector', x: 8, y: -4, length: 4, orientation: 0, visible: true },
      { id: 'p8', number: '8', name: 'VCC', electricalType: 'power_in', x: -8, y: -4, length: 4, orientation: 180, visible: true },
    ],
    shapes: [
      { type: 'rectangle', strokeWidth: 0.3, x: 0, y: 0, width: 16, height: 22, filled: false },
    ],
  },
  {
    id: 'ic_opamp_lm358',
    name: 'LM358',
    library: 'Amplifier_Operational',
    description: 'Dual Low-Power Operational Amplifier',
    category: 'Integrated Circuits',
    keywords: ['opamp', 'amplifier', 'dual', 'analog'],
    defaultPrefix: 'U',
    defaultFootprint: 'Package_SO:SOIC-8_3.9x4.9mm_P1.27mm',
    pins: [
      { id: 'p1', number: '1', name: 'OUT_A', electricalType: 'output', x: 6, y: 0, length: 4, orientation: 0, visible: true },
      { id: 'p2', number: '2', name: '-IN_A', electricalType: 'input', x: -6, y: 4, length: 4, orientation: 180, visible: true },
      { id: 'p3', number: '3', name: '+IN_A', electricalType: 'input', x: -6, y: -4, length: 4, orientation: 180, visible: true },
      { id: 'p4', number: '4', name: 'V-', electricalType: 'power_in', x: 0, y: 3.5, length: 4, orientation: 90, visible: true },
      { id: 'p5', number: '8', name: 'V+', electricalType: 'power_in', x: 0, y: -3.5, length: 4, orientation: 270, visible: true },
    ],
    shapes: [
      { type: 'polygon', strokeWidth: 0.3, points: [{ x: -6, y: -7 }, { x: -6, y: 7 }, { x: 6, y: 0 }], filled: false },
    ],
  },
  {
    id: 'reg_ap2112k_3v3',
    name: 'AP2112K-3.3',
    library: 'Regulator_Linear',
    description: '600mA Low Dropout Linear Regulator 3.3V',
    category: 'Power Management',
    keywords: ['regulator', 'ldo', '3.3v', 'ap2112k', 'power'],
    defaultPrefix: 'U',
    defaultFootprint: 'Package_TO_SOT_SMD:SOT-23-5',
    pins: [
      { id: 'p1', number: '1', name: 'VIN', electricalType: 'power_in', x: -10, y: -5, length: 4, orientation: 180, visible: true },
      { id: 'p2', number: '2', name: 'GND', electricalType: 'power_in', x: 0, y: 8, length: 4, orientation: 90, visible: true },
      { id: 'p3', number: '3', name: 'EN', electricalType: 'input', x: -10, y: 5, length: 4, orientation: 180, visible: true },
      { id: 'p4', number: '5', name: 'VOUT', electricalType: 'power_out', x: 10, y: 0, length: 4, orientation: 0, visible: true },
    ],
    shapes: [
      { type: 'rectangle', strokeWidth: 0.3, x: 0, y: 0, width: 20, height: 16, filled: false },
    ],
  },
  {
    id: 'sensor_sht31',
    name: 'SHT31-DIS',
    library: 'Sensor_Humidity',
    description: 'Digital High Accuracy Temperature & Humidity Sensor I2C',
    category: 'Sensors',
    keywords: ['sensor', 'temperature', 'humidity', 'i2c', 'sht31'],
    defaultPrefix: 'U',
    defaultFootprint: 'Sensor_Humidity:Sensirion_DFN-8-1EP_2.5x2.5mm_P0.5mm_EP1.1x1.7mm',
    pins: [
      { id: 'p1', number: '1', name: 'SDA', electricalType: 'bidirectional', x: -10, y: -4, length: 4, orientation: 180, visible: true },
      { id: 'p2', number: '4', name: 'SCL', electricalType: 'input', x: -10, y: 4, length: 4, orientation: 180, visible: true },
      { id: 'p3', number: '5', name: 'VDD', electricalType: 'power_in', x: 0, y: -8, length: 4, orientation: 270, visible: true },
      { id: 'p4', number: '8', name: 'VSS', electricalType: 'power_in', x: 0, y: 8, length: 4, orientation: 90, visible: true },
      { id: 'p5', number: '2', name: 'ADDR', electricalType: 'input', x: 10, y: -4, length: 4, orientation: 0, visible: true },
      { id: 'p6', number: '3', name: 'ALERT', electricalType: 'output', x: 10, y: 0, length: 4, orientation: 0, visible: true },
      { id: 'p7', number: '6', name: '~RESET', electricalType: 'input', x: 10, y: 4, length: 4, orientation: 0, visible: true },
      { id: 'p8', number: '7_9', name: 'R/EP', electricalType: 'passive', x: 4, y: 8, length: 4, orientation: 90, visible: true },
    ],
    shapes: [
      { type: 'rectangle', strokeWidth: 0.3, x: 0, y: 0, width: 20, height: 16, filled: false },
    ],
  },

  // --- CONNECTORS ---
  {
    id: 'conn_usbc_16pin',
    name: 'USB_C_Receptacle_16P',
    library: 'Connector',
    description: 'USB 2.0 Type-C 16-Pin Mid-Mount Receptacle',
    category: 'Connectors',
    keywords: ['usb', 'usb-c', 'type-c', 'connector'],
    defaultPrefix: 'J',
    defaultFootprint: 'Connector_USB:USB_C_Receptacle_HRO_TYPE-C-31-M-12',
    pins: [
      { id: 'p1', number: 'A1_A12_B1_B12', name: 'GND', electricalType: 'power_in', x: 10, y: 12, length: 4, orientation: 0, visible: true },
      { id: 'p2', number: 'A4_A9_B4_B9', name: 'VBUS', electricalType: 'power_out', x: 10, y: -12, length: 4, orientation: 0, visible: true },
      { id: 'p3', number: 'A6_B6', name: 'DP', electricalType: 'bidirectional', x: 10, y: -4, length: 4, orientation: 0, visible: true },
      { id: 'p4', number: 'A7_B7', name: 'DM', electricalType: 'bidirectional', x: 10, y: 0, length: 4, orientation: 0, visible: true },
      { id: 'p5', number: 'A5', name: 'CC1', electricalType: 'passive', x: 10, y: 4, length: 4, orientation: 0, visible: true },
      { id: 'p7', number: 'SH', name: 'SHIELD', electricalType: 'passive', x: -4, y: 15, length: 4, orientation: 90, visible: true },
      { id: 'p6', number: 'B5', name: 'CC2', electricalType: 'passive', x: 10, y: 8, length: 4, orientation: 0, visible: true },
    ],
    shapes: [
      { type: 'rectangle', strokeWidth: 0.3, x: 0, y: 0, width: 20, height: 30, filled: false },
    ],
  },
  {
    id: 'conn_header_1x2',
    name: 'Conn_01x02_Pin_Header',
    library: 'Connector_Generic',
    description: 'Generic Connector, Single Row, 01x02, 2.54mm Pitch (5V/GND Input)',
    category: 'Connectors',
    keywords: ['header', 'pin', '2pin', 'connector', '01x02', 'terminal', '5v_in', 'power_in'],
    defaultPrefix: 'J',
    defaultFootprint: 'Connector_PinHeader_2.54mm:PinHeader_1x02_P2.54mm_Vertical',
    pins: [
      { id: 'p1', number: '1', name: 'Pin_1', electricalType: 'power_out', x: 5, y: -4, length: 4, orientation: 0, visible: true },
      { id: 'p2', number: '2', name: 'Pin_2', electricalType: 'power_out', x: 5, y: 4, length: 4, orientation: 0, visible: true },
    ],
    shapes: [
      { type: 'rectangle', strokeWidth: 0.3, x: 0, y: 0, width: 10, height: 14, filled: false },
    ],
  },
  {
    id: 'conn_header_1x4',
    name: 'Conn_01x04_Pin_Header',
    library: 'Connector_Generic',
    description: 'Generic Connector, Single Row, 01x04, Script Generated (SWD/I2C/UART)',
    category: 'Connectors',
    keywords: ['header', 'pin', 'swd', 'connector', '01x04'],
    defaultPrefix: 'J',
    defaultFootprint: 'Connector_PinHeader_2.54mm:PinHeader_1x04_P2.54mm_Vertical',
    pins: [
      { id: 'p1', number: '1', name: 'Pin_1', electricalType: 'passive', x: 5, y: -6, length: 4, orientation: 0, visible: true },
      { id: 'p2', number: '2', name: 'Pin_2', electricalType: 'passive', x: 5, y: -2, length: 4, orientation: 0, visible: true },
      { id: 'p3', number: '3', name: 'Pin_3', electricalType: 'passive', x: 5, y: 2, length: 4, orientation: 0, visible: true },
      { id: 'p4', number: '4', name: 'Pin_4', electricalType: 'passive', x: 5, y: 6, length: 4, orientation: 0, visible: true },
    ],
    shapes: [
      { type: 'rectangle', strokeWidth: 0.3, x: 0, y: 0, width: 10, height: 18, filled: false },
    ],
  },

  // --- POWER SYMBOLS ---
  {
    id: 'pwr_gnd',
    name: 'GND',
    library: 'Power',
    description: 'Power Ground Rail Symbol',
    category: 'Power Symbols',
    keywords: ['gnd', 'ground', '0v', 'power'],
    defaultPrefix: '#PWR',
    defaultFootprint: '',
    isPower: true,
    powerNetName: 'GND',
    pins: [
      { id: 'p1', number: '1', name: 'GND', electricalType: 'power_in', x: 0, y: 0, length: 4, orientation: 270, visible: false },
    ],
    shapes: [
      { type: 'line', strokeWidth: 0.35, points: [{ x: -3, y: 0 }, { x: 3, y: 0 }] },
      { type: 'line', strokeWidth: 0.3, points: [{ x: -2, y: 1.5 }, { x: 2, y: 1.5 }] },
      { type: 'line', strokeWidth: 0.25, points: [{ x: -1, y: 3 }, { x: 1, y: 3 }] },
    ],
  },
  {
    id: 'pwr_3v3',
    name: '+3.3V',
    library: 'Power',
    description: '+3.3V Positive Power Rail Symbol',
    category: 'Power Symbols',
    keywords: ['3.3v', '3v3', 'vcc', 'power'],
    defaultPrefix: '#PWR',
    defaultFootprint: '',
    isPower: true,
    powerNetName: '+3.3V',
    pins: [
      { id: 'p1', number: '1', name: '+3.3V', electricalType: 'power_in', x: 0, y: 0, length: 4, orientation: 90, visible: false },
    ],
    shapes: [
      { type: 'line', strokeWidth: 0.3, points: [{ x: 0, y: 0 }, { x: -2, y: 2 }] },
      { type: 'line', strokeWidth: 0.3, points: [{ x: 0, y: 0 }, { x: 2, y: 2 }] },
    ],
  },
  {
    id: 'pwr_5v',
    name: '+5V',
    library: 'Power',
    description: '+5V Positive Power Rail Symbol',
    category: 'Power Symbols',
    keywords: ['5v', 'vbus', 'power'],
    defaultPrefix: '#PWR',
    defaultFootprint: '',
    isPower: true,
    powerNetName: '+5V',
    pins: [
      { id: 'p1', number: '1', name: '+5V', electricalType: 'power_in', x: 0, y: 0, length: 4, orientation: 90, visible: false },
    ],
    shapes: [
      { type: 'line', strokeWidth: 0.3, points: [{ x: 0, y: 0 }, { x: -2, y: 2 }] },
      { type: 'line', strokeWidth: 0.3, points: [{ x: 0, y: 0 }, { x: 2, y: 2 }] },
    ],
  },
  {
    id: 'sim_vsource',
    name: 'VSOURCE',
    library: 'Simulation',
    description: "Voltage source for simulation. Value: '5V', 'SIN(0 1 1k)' or 'PULSE(0 5 0 1u 1u 0.5m 1m)'",
    category: 'Power Symbols',
    keywords: ['voltage', 'source', 'simulation', 'spice', 'sine', 'pulse', 'battery'],
    defaultPrefix: 'V',
    defaultFootprint: '',
    pins: [
      { id: 'p1', number: '1', name: '+', electricalType: 'power_out', x: 0, y: -4, length: 4, orientation: 270, visible: true },
      { id: 'p2', number: '2', name: '-', electricalType: 'passive', x: 0, y: 4, length: 4, orientation: 90, visible: true },
    ],
    shapes: [
      { type: 'circle', strokeWidth: 0.3, x: 0, y: 0, radius: 4 },
      { type: 'line', strokeWidth: 0.3, points: [{ x: -1, y: -2 }, { x: 1, y: -2 }] },
      { type: 'line', strokeWidth: 0.3, points: [{ x: 0, y: -3 }, { x: 0, y: -1 }] },
      { type: 'line', strokeWidth: 0.3, points: [{ x: -1, y: 2 }, { x: 1, y: 2 }] },
    ],
  },
  {
    id: 'pwr_flag',
    name: 'PWR_FLAG',
    library: 'Power',
    description: 'Power Output Driver Flag (Satisfies ERC power check)',
    category: 'Power Symbols',
    keywords: ['flag', 'pwr_flag', 'power', 'erc'],
    defaultPrefix: '#FLG',
    defaultFootprint: '',
    isPower: true,
    pins: [
      { id: 'p1', number: '1', name: 'pwr', electricalType: 'power_out', x: 0, y: 0, length: 4, orientation: 90, visible: false },
    ],
    shapes: [
      { type: 'polygon', strokeWidth: 0.3, points: [{ x: 0, y: 0 }, { x: -2, y: 2 }, { x: 0, y: 4 }, { x: 2, y: 2 }], filled: false },
    ],
  },
  {
    id: 'comp_fuse',
    name: 'Fuse',
    library: 'Device',
    description: 'Resettable PTC Fuse / Overcurrent Protection',
    category: 'Protection',
    keywords: ['fuse', 'polyfuse', 'ptc', 'protection'],
    defaultPrefix: 'F',
    defaultFootprint: 'Fuse:Fuse_1206_3216Metric',
    pins: [
      { id: 'p1', number: '1', name: '1', electricalType: 'passive', x: -4, y: 0, length: 4, orientation: 180, visible: true },
      { id: 'p2', number: '2', name: '2', electricalType: 'passive', x: 4, y: 0, length: 4, orientation: 0, visible: true },
    ],
    shapes: [
      { type: 'rectangle', strokeWidth: 0.25, x: 0, y: 0, width: 8, height: 3, filled: false },
      { type: 'line', strokeWidth: 0.25, points: [{ x: -4, y: 0 }, { x: 4, y: 0 }] },
    ],
  },
  {
    id: 'comp_cap_electrolytic',
    name: 'CP_Electrolytic',
    library: 'Device',
    description: 'Polarized Aluminum Electrolytic Capacitor',
    category: 'Passives',
    keywords: ['capacitor', 'electrolytic', 'bulk', 'filter'],
    defaultPrefix: 'C',
    defaultFootprint: 'Capacitor_SMD:CP_Elec_6.3x5.4',
    pins: [
      { id: 'p1', number: '1', name: '+', electricalType: 'passive', x: 0, y: -3, length: 3, orientation: 270, visible: true },
      { id: 'p2', number: '2', name: '-', electricalType: 'passive', x: 0, y: 3, length: 3, orientation: 90, visible: true },
    ],
    shapes: [
      { type: 'line', strokeWidth: 0.4, points: [{ x: -3.5, y: -1 }, { x: 3.5, y: -1 }] },
      { type: 'arc', strokeWidth: 0.35, x: 0, y: 1, radius: 3.5, startAngle: 0, endAngle: Math.PI },
      { type: 'line', strokeWidth: 0.25, points: [{ x: 0, y: -3 }, { x: 0, y: -1 }] },
      { type: 'line', strokeWidth: 0.25, points: [{ x: 0, y: 1 }, { x: 0, y: 3 }] },
    ],
  },
  {
    id: 'comp_diode_schottky',
    name: 'D_Schottky_1N5819',
    library: 'Device',
    description: '1N5819 Schottky Barrier Rectifier Diode',
    category: 'Semiconductors',
    keywords: ['diode', 'schottky', '1n5819', 'ss14', 'rectifier'],
    defaultPrefix: 'D',
    defaultFootprint: 'Diode_SMD:D_SOD-123',
    pins: [
      { id: 'p1', number: 'A', name: 'A', electricalType: 'passive', x: -2, y: 0, length: 4, orientation: 180, visible: true },
      { id: 'p2', number: 'K', name: 'K', electricalType: 'passive', x: 2, y: 0, length: 4, orientation: 0, visible: true },
    ],
    shapes: [
      { type: 'polygon', strokeWidth: 0.25, points: [{ x: -2, y: -2.5 }, { x: -2, y: 2.5 }, { x: 2, y: 0 }], filled: true },
      { type: 'line', strokeWidth: 0.35, points: [{ x: 2, y: -2.5 }, { x: 2, y: 2.5 }] },
    ],
  },
  {
    id: 'sw_push_button',
    name: 'SW_Push_Tactile',
    library: 'Switch',
    description: 'Push Button / Tactile Switch SPST-NO',
    category: 'Switches',
    keywords: ['switch', 'push', 'button', 'tactile', 'spst', 'reset'],
    defaultPrefix: 'SW',
    defaultFootprint: 'Button_Switch_SMD:SW_Push_1TS009xxxx-xxxx-xxxx_6x6x5mm',
    pins: [
      { id: 'p1', number: '1', name: '1', electricalType: 'passive', x: -3, y: 0, length: 4, orientation: 180, visible: true },
      { id: 'p2', number: '2', name: '2', electricalType: 'passive', x: 3, y: 0, length: 4, orientation: 0, visible: true },
    ],
    shapes: [
      { type: 'line', strokeWidth: 0.3, points: [{ x: -3, y: 0 }, { x: -1, y: 0 }] },
      { type: 'line', strokeWidth: 0.3, points: [{ x: 1, y: 0 }, { x: 3, y: 0 }] },
      { type: 'line', strokeWidth: 0.35, points: [{ x: -1, y: -2 }, { x: 1, y: -2 }] },
      { type: 'line', strokeWidth: 0.25, points: [{ x: 0, y: -2 }, { x: 0, y: -4 }] },
    ],
  },
  // --- MULTI-UNIT SYMBOLS ---
  {
    id: '4xxx_4010',
    name: '4010',
    library: '4xxx',
    description: 'Hex Non-Inverting Buffer / CMOS Converter',
    category: 'Logic',
    keywords: ['4010', 'cd4010', 'buffer', 'cmos', 'hex', 'non-inverting', 'multi-unit'],
    defaultPrefix: 'U',
    defaultFootprint: 'Package_DIP:DIP-16_W7.62mm',
    unitCount: 7,
    pins: [
      { id: 'p1', number: '1', name: 'VDD', electricalType: 'power_in', x: -2, y: -5, length: 5, orientation: 270, visible: true },
      { id: 'p2', number: '2', name: 'OUT_A', electricalType: 'output', x: 5, y: 0, length: 5, orientation: 0, visible: true },
      { id: 'p3', number: '3', name: 'IN_A', electricalType: 'input', x: -5, y: 0, length: 5, orientation: 180, visible: true },
      { id: 'p4', number: '4', name: 'OUT_B', electricalType: 'output', x: 5, y: 0, length: 5, orientation: 0, visible: true },
      { id: 'p5', number: '5', name: 'IN_B', electricalType: 'input', x: -5, y: 0, length: 5, orientation: 180, visible: true },
      { id: 'p6', number: '6', name: 'OUT_C', electricalType: 'output', x: 5, y: 0, length: 5, orientation: 0, visible: true },
      { id: 'p7', number: '7', name: 'IN_C', electricalType: 'input', x: -5, y: 0, length: 5, orientation: 180, visible: true },
      { id: 'p8', number: '8', name: 'VSS', electricalType: 'power_in', x: 0, y: 5, length: 5, orientation: 90, visible: true },
      { id: 'p9', number: '9', name: 'IN_D', electricalType: 'input', x: -5, y: 0, length: 5, orientation: 180, visible: true },
      { id: 'p10', number: '10', name: 'OUT_D', electricalType: 'output', x: 5, y: 0, length: 5, orientation: 0, visible: true },
      { id: 'p11', number: '11', name: 'IN_E', electricalType: 'input', x: -5, y: 0, length: 5, orientation: 180, visible: true },
      { id: 'p12', number: '12', name: 'OUT_E', electricalType: 'output', x: 5, y: 0, length: 5, orientation: 0, visible: true },
      { id: 'p13', number: '13', name: 'NC', electricalType: 'not_connected', x: 0, y: 0, length: 0, orientation: 0, visible: false },
      { id: 'p14', number: '14', name: 'IN_F', electricalType: 'input', x: -5, y: 0, length: 5, orientation: 180, visible: true },
      { id: 'p15', number: '15', name: 'OUT_F', electricalType: 'output', x: 5, y: 0, length: 5, orientation: 0, visible: true },
      { id: 'p16', number: '16', name: 'VCC', electricalType: 'power_in', x: 2, y: -5, length: 5, orientation: 270, visible: true },
    ],
    shapes: [
      { type: 'polygon', strokeWidth: 0.25, points: [{ x: -5, y: -4 }, { x: -5, y: 4 }, { x: 5, y: 0 }], filled: false },
    ],
    units: [
      {
        unit: 1,
        name: 'A',
        pins: [
          { id: 'u1_p3', number: '3', name: 'IN_A', electricalType: 'input', x: -5, y: 0, length: 5, orientation: 180, visible: true },
          { id: 'u1_p2', number: '2', name: 'OUT_A', electricalType: 'output', x: 5, y: 0, length: 5, orientation: 0, visible: true },
        ],
        shapes: [
          { type: 'polygon', strokeWidth: 0.25, points: [{ x: -5, y: -4 }, { x: -5, y: 4 }, { x: 5, y: 0 }], filled: false },
        ],
      },
      {
        unit: 2,
        name: 'B',
        pins: [
          { id: 'u2_p5', number: '5', name: 'IN_B', electricalType: 'input', x: -5, y: 0, length: 5, orientation: 180, visible: true },
          { id: 'u2_p4', number: '4', name: 'OUT_B', electricalType: 'output', x: 5, y: 0, length: 5, orientation: 0, visible: true },
        ],
        shapes: [
          { type: 'polygon', strokeWidth: 0.25, points: [{ x: -5, y: -4 }, { x: -5, y: 4 }, { x: 5, y: 0 }], filled: false },
        ],
      },
      {
        unit: 3,
        name: 'C',
        pins: [
          { id: 'u3_p7', number: '7', name: 'IN_C', electricalType: 'input', x: -5, y: 0, length: 5, orientation: 180, visible: true },
          { id: 'u3_p6', number: '6', name: 'OUT_C', electricalType: 'output', x: 5, y: 0, length: 5, orientation: 0, visible: true },
        ],
        shapes: [
          { type: 'polygon', strokeWidth: 0.25, points: [{ x: -5, y: -4 }, { x: -5, y: 4 }, { x: 5, y: 0 }], filled: false },
        ],
      },
      {
        unit: 4,
        name: 'D',
        pins: [
          { id: 'u4_p9', number: '9', name: 'IN_D', electricalType: 'input', x: -5, y: 0, length: 5, orientation: 180, visible: true },
          { id: 'u4_p10', number: '10', name: 'OUT_D', electricalType: 'output', x: 5, y: 0, length: 5, orientation: 0, visible: true },
        ],
        shapes: [
          { type: 'polygon', strokeWidth: 0.25, points: [{ x: -5, y: -4 }, { x: -5, y: 4 }, { x: 5, y: 0 }], filled: false },
        ],
      },
      {
        unit: 5,
        name: 'E',
        pins: [
          { id: 'u5_p11', number: '11', name: 'IN_E', electricalType: 'input', x: -5, y: 0, length: 5, orientation: 180, visible: true },
          { id: 'u5_p12', number: '12', name: 'OUT_E', electricalType: 'output', x: 5, y: 0, length: 5, orientation: 0, visible: true },
        ],
        shapes: [
          { type: 'polygon', strokeWidth: 0.25, points: [{ x: -5, y: -4 }, { x: -5, y: 4 }, { x: 5, y: 0 }], filled: false },
        ],
      },
      {
        unit: 6,
        name: 'F',
        pins: [
          { id: 'u6_p14', number: '14', name: 'IN_F', electricalType: 'input', x: -5, y: 0, length: 5, orientation: 180, visible: true },
          { id: 'u6_p15', number: '15', name: 'OUT_F', electricalType: 'output', x: 5, y: 0, length: 5, orientation: 0, visible: true },
        ],
        shapes: [
          { type: 'polygon', strokeWidth: 0.25, points: [{ x: -5, y: -4 }, { x: -5, y: 4 }, { x: 5, y: 0 }], filled: false },
        ],
      },
      {
        unit: 7,
        name: 'Power',
        isPower: true,
        pins: [
          { id: 'u7_p1', number: '1', name: 'VDD', electricalType: 'power_in', x: -2, y: -5, length: 5, orientation: 270, visible: true },
          { id: 'u7_p16', number: '16', name: 'VCC', electricalType: 'power_in', x: 2, y: -5, length: 5, orientation: 270, visible: true },
          { id: 'u7_p8', number: '8', name: 'VSS', electricalType: 'power_in', x: 0, y: 5, length: 5, orientation: 90, visible: true },
        ],
        shapes: [
          { type: 'rectangle', strokeWidth: 0.25, x: 0, y: 0, width: 8, height: 10 },
        ],
      },
    ],
  },
  {
    id: '74xx_7400',
    name: '7400',
    library: '74xx',
    description: 'Quad 2-input NAND gate',
    category: 'Logic',
    keywords: ['7400', '74ls00', '74hc00', 'nand', 'quad', 'multi-unit'],
    defaultPrefix: 'U',
    defaultFootprint: 'Package_DIP:DIP-14_W7.62mm',
    unitCount: 5,
    pins: [
      { id: 'p1', number: '1', name: '1A', electricalType: 'input', x: -6, y: -2, length: 4, orientation: 180, visible: true },
      { id: 'p2', number: '2', name: '1B', electricalType: 'input', x: -6, y: 2, length: 4, orientation: 180, visible: true },
      { id: 'p3', number: '3', name: '1Y', electricalType: 'output', x: 6, y: 0, length: 4, orientation: 0, visible: true },
      { id: 'p4', number: '4', name: '2A', electricalType: 'input', x: -6, y: -2, length: 4, orientation: 180, visible: true },
      { id: 'p5', number: '5', name: '2B', electricalType: 'input', x: -6, y: 2, length: 4, orientation: 180, visible: true },
      { id: 'p6', number: '6', name: '2Y', electricalType: 'output', x: 6, y: 0, length: 4, orientation: 0, visible: true },
      { id: 'p7', number: '7', name: 'GND', electricalType: 'power_in', x: 0, y: 5, length: 5, orientation: 90, visible: true },
      { id: 'p8', number: '8', name: '3Y', electricalType: 'output', x: 6, y: 0, length: 4, orientation: 0, visible: true },
      { id: 'p9', number: '9', name: '3A', electricalType: 'input', x: -6, y: -2, length: 4, orientation: 180, visible: true },
      { id: 'p10', number: '10', name: '3B', electricalType: 'input', x: -6, y: 2, length: 4, orientation: 180, visible: true },
      { id: 'p11', number: '11', name: '4Y', electricalType: 'output', x: 6, y: 0, length: 4, orientation: 0, visible: true },
      { id: 'p12', number: '12', name: '4A', electricalType: 'input', x: -6, y: -2, length: 4, orientation: 180, visible: true },
      { id: 'p13', number: '13', name: '4B', electricalType: 'input', x: -6, y: 2, length: 4, orientation: 180, visible: true },
      { id: 'p14', number: '14', name: 'VCC', electricalType: 'power_in', x: 0, y: -5, length: 5, orientation: 270, visible: true },
    ],
    shapes: [
      { type: 'line', strokeWidth: 0.25, points: [{ x: -2, y: -4 }, { x: 1, y: -4 }] },
      { type: 'line', strokeWidth: 0.25, points: [{ x: -2, y: 4 }, { x: 1, y: 4 }] },
      { type: 'line', strokeWidth: 0.25, points: [{ x: -2, y: -4 }, { x: -2, y: 4 }] },
      { type: 'arc', strokeWidth: 0.25, x: 1, y: 0, radius: 4, startAngle: -Math.PI / 2, endAngle: Math.PI / 2 },
      { type: 'circle', strokeWidth: 0.25, x: 5.5, y: 0, radius: 0.6 },
    ],
    units: [
      {
        unit: 1,
        name: 'A',
        pins: [
          { id: 'u1_p1', number: '1', name: '1A', electricalType: 'input', x: -6, y: -2, length: 4, orientation: 180, visible: true },
          { id: 'u1_p2', number: '2', name: '1B', electricalType: 'input', x: -6, y: 2, length: 4, orientation: 180, visible: true },
          { id: 'u1_p3', number: '3', name: '1Y', electricalType: 'output', x: 6, y: 0, length: 4, orientation: 0, visible: true },
        ],
        shapes: [
          { type: 'line', strokeWidth: 0.25, points: [{ x: -2, y: -4 }, { x: 1, y: -4 }] },
          { type: 'line', strokeWidth: 0.25, points: [{ x: -2, y: 4 }, { x: 1, y: 4 }] },
          { type: 'line', strokeWidth: 0.25, points: [{ x: -2, y: -4 }, { x: -2, y: 4 }] },
          { type: 'arc', strokeWidth: 0.25, x: 1, y: 0, radius: 4, startAngle: -Math.PI / 2, endAngle: Math.PI / 2 },
          { type: 'circle', strokeWidth: 0.25, x: 5.5, y: 0, radius: 0.6 },
        ],
      },
      {
        unit: 2,
        name: 'B',
        pins: [
          { id: 'u2_p4', number: '4', name: '2A', electricalType: 'input', x: -6, y: -2, length: 4, orientation: 180, visible: true },
          { id: 'u2_p5', number: '5', name: '2B', electricalType: 'input', x: -6, y: 2, length: 4, orientation: 180, visible: true },
          { id: 'u2_p6', number: '6', name: '2Y', electricalType: 'output', x: 6, y: 0, length: 4, orientation: 0, visible: true },
        ],
        shapes: [
          { type: 'line', strokeWidth: 0.25, points: [{ x: -2, y: -4 }, { x: 1, y: -4 }] },
          { type: 'line', strokeWidth: 0.25, points: [{ x: -2, y: 4 }, { x: 1, y: 4 }] },
          { type: 'line', strokeWidth: 0.25, points: [{ x: -2, y: -4 }, { x: -2, y: 4 }] },
          { type: 'arc', strokeWidth: 0.25, x: 1, y: 0, radius: 4, startAngle: -Math.PI / 2, endAngle: Math.PI / 2 },
          { type: 'circle', strokeWidth: 0.25, x: 5.5, y: 0, radius: 0.6 },
        ],
      },
      {
        unit: 3,
        name: 'C',
        pins: [
          { id: 'u3_p9', number: '9', name: '3A', electricalType: 'input', x: -6, y: -2, length: 4, orientation: 180, visible: true },
          { id: 'u3_p10', number: '10', name: '3B', electricalType: 'input', x: -6, y: 2, length: 4, orientation: 180, visible: true },
          { id: 'u3_p8', number: '8', name: '3Y', electricalType: 'output', x: 6, y: 0, length: 4, orientation: 0, visible: true },
        ],
        shapes: [
          { type: 'line', strokeWidth: 0.25, points: [{ x: -2, y: -4 }, { x: 1, y: -4 }] },
          { type: 'line', strokeWidth: 0.25, points: [{ x: -2, y: 4 }, { x: 1, y: 4 }] },
          { type: 'line', strokeWidth: 0.25, points: [{ x: -2, y: -4 }, { x: -2, y: 4 }] },
          { type: 'arc', strokeWidth: 0.25, x: 1, y: 0, radius: 4, startAngle: -Math.PI / 2, endAngle: Math.PI / 2 },
          { type: 'circle', strokeWidth: 0.25, x: 5.5, y: 0, radius: 0.6 },
        ],
      },
      {
        unit: 4,
        name: 'D',
        pins: [
          { id: 'u4_p12', number: '12', name: '4A', electricalType: 'input', x: -6, y: -2, length: 4, orientation: 180, visible: true },
          { id: 'u4_p13', number: '13', name: '4B', electricalType: 'input', x: -6, y: 2, length: 4, orientation: 180, visible: true },
          { id: 'u4_p11', number: '11', name: '4Y', electricalType: 'output', x: 6, y: 0, length: 4, orientation: 0, visible: true },
        ],
        shapes: [
          { type: 'line', strokeWidth: 0.25, points: [{ x: -2, y: -4 }, { x: 1, y: -4 }] },
          { type: 'line', strokeWidth: 0.25, points: [{ x: -2, y: 4 }, { x: 1, y: 4 }] },
          { type: 'line', strokeWidth: 0.25, points: [{ x: -2, y: -4 }, { x: -2, y: 4 }] },
          { type: 'arc', strokeWidth: 0.25, x: 1, y: 0, radius: 4, startAngle: -Math.PI / 2, endAngle: Math.PI / 2 },
          { type: 'circle', strokeWidth: 0.25, x: 5.5, y: 0, radius: 0.6 },
        ],
      },
      {
        unit: 5,
        name: 'Power',
        isPower: true,
        pins: [
          { id: 'u5_p14', number: '14', name: 'VCC', electricalType: 'power_in', x: 0, y: -5, length: 5, orientation: 270, visible: true },
          { id: 'u5_p7', number: '7', name: 'GND', electricalType: 'power_in', x: 0, y: 5, length: 5, orientation: 90, visible: true },
        ],
        shapes: [
          { type: 'rectangle', strokeWidth: 0.25, x: 0, y: 0, width: 8, height: 10 },
        ],
      },
    ],
  },
  {
    id: 'linear_lm358',
    name: 'LM358',
    library: 'Amplifier_Operational',
    description: 'Dual Operational Amplifier',
    category: 'Amplifiers',
    keywords: ['lm358', 'opamp', 'dual', 'amplifier', 'multi-unit'],
    defaultPrefix: 'U',
    defaultFootprint: 'Package_DIP:DIP-8_W7.62mm',
    unitCount: 3,
    pins: [
      { id: 'p1', number: '1', name: 'OUT_A', electricalType: 'output', x: 6, y: 0, length: 4, orientation: 0, visible: true },
      { id: 'p2', number: '2', name: 'IN-_A', electricalType: 'input', x: -6, y: -2, length: 4, orientation: 180, visible: true },
      { id: 'p3', number: '3', name: 'IN+_A', electricalType: 'input', x: -6, y: 2, length: 4, orientation: 180, visible: true },
      { id: 'p4', number: '4', name: 'V-', electricalType: 'power_in', x: 0, y: 5, length: 5, orientation: 90, visible: true },
      { id: 'p5', number: '5', name: 'IN+_B', electricalType: 'input', x: -6, y: 2, length: 4, orientation: 180, visible: true },
      { id: 'p6', number: '6', name: 'IN-_B', electricalType: 'input', x: -6, y: -2, length: 4, orientation: 180, visible: true },
      { id: 'p7', number: '7', name: 'OUT_B', electricalType: 'output', x: 6, y: 0, length: 4, orientation: 0, visible: true },
      { id: 'p8', number: '8', name: 'V+', electricalType: 'power_in', x: 0, y: -5, length: 5, orientation: 270, visible: true },
    ],
    shapes: [
      { type: 'polygon', strokeWidth: 0.25, points: [{ x: -4, y: -5 }, { x: -4, y: 5 }, { x: 5, y: 0 }], filled: false },
    ],
    units: [
      {
        unit: 1,
        name: 'A',
        pins: [
          { id: 'u1_p2', number: '2', name: 'IN-', electricalType: 'input', x: -6, y: -2, length: 4, orientation: 180, visible: true },
          { id: 'u1_p3', number: '3', name: 'IN+', electricalType: 'input', x: -6, y: 2, length: 4, orientation: 180, visible: true },
          { id: 'u1_p1', number: '1', name: 'OUT', electricalType: 'output', x: 6, y: 0, length: 4, orientation: 0, visible: true },
        ],
        shapes: [
          { type: 'polygon', strokeWidth: 0.25, points: [{ x: -4, y: -5 }, { x: -4, y: 5 }, { x: 5, y: 0 }], filled: false },
        ],
      },
      {
        unit: 2,
        name: 'B',
        pins: [
          { id: 'u2_p6', number: '6', name: 'IN-', electricalType: 'input', x: -6, y: -2, length: 4, orientation: 180, visible: true },
          { id: 'u2_p5', number: '5', name: 'IN+', electricalType: 'input', x: -6, y: 2, length: 4, orientation: 180, visible: true },
          { id: 'u2_p7', number: '7', name: 'OUT', electricalType: 'output', x: 6, y: 0, length: 4, orientation: 0, visible: true },
        ],
        shapes: [
          { type: 'polygon', strokeWidth: 0.25, points: [{ x: -4, y: -5 }, { x: -4, y: 5 }, { x: 5, y: 0 }], filled: false },
        ],
      },
      {
        unit: 3,
        name: 'Power',
        isPower: true,
        pins: [
          { id: 'u3_p8', number: '8', name: 'V+', electricalType: 'power_in', x: 0, y: -5, length: 5, orientation: 270, visible: true },
          { id: 'u3_p4', number: '4', name: 'V-', electricalType: 'power_in', x: 0, y: 5, length: 5, orientation: 90, visible: true },
        ],
        shapes: [
          { type: 'rectangle', strokeWidth: 0.25, x: 0, y: 0, width: 8, height: 10 },
        ],
      },
    ],
  },
  ...CONNECTOR_SYMBOLS,
];

export const BUILTIN_SYMBOLS: SymbolDefinition[] = SYMBOLS.map(onPinGrid);
