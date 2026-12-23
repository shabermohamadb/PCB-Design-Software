/**
 * FLOZ ECA - Footprint selection for schematic symbols
 *
 * A symbol with a footprint gets exactly that footprint from the KiCad library. A symbol without
 * one gets the usual package for its type and pin count, also from the library, provided every pin
 * finds a pad on it. Only when no library package fits is a plain through-hole header drawn, so
 * that no pin of the schematic is ever lost on the board.
 */

import { FootprintDefinition, PCBPad, SchematicPin, SchematicSymbolInstance } from '@core/types';
import { footprintLibrary } from '@services/libraries/footprintLibrary';
import { padNumbersForPin } from './pinMapping';

type SymbolLike = Pick<SchematicSymbolInstance, 'reference' | 'value' | 'footprint' | 'pins' | 'fields'>;

const byNumber = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

/** Library packages to try, most usual first, for a part without an assigned footprint */
function usualPackages(symbol: SymbolLike, pinCount: number): string[] {
  const prefix = symbol.reference.replace(/[0-9?]/g, '').toUpperCase() || 'U';
  const value = symbol.value.toUpperCase();
  const pad2 = (n: number) => String(n).padStart(2, '0');

  if (prefix === 'J' || prefix === 'P' || /CONN|HEADER/.test(value)) {
    const usb = /USB/.test(value) ? ['Connector_USB:USB_C_Receptacle_HRO_TYPE-C-31-M-12'] : [];
    const dual = pinCount % 2 === 0 ? [`Connector_PinHeader_2.54mm:PinHeader_2x${pad2(pinCount / 2)}_P2.54mm_Vertical`] : [];
    return [...usb, `Connector_PinHeader_2.54mm:PinHeader_1x${pad2(pinCount)}_P2.54mm_Vertical`, ...dual];
  }
  if (pinCount === 2) {
    if (prefix === 'C') {
      const polarised = /POL|ELECTRO|TANT/.test(value) || symbol.fields?.Polarized === 'true' || symbol.pins.some((p) => p.number === '+' || p.name === '+');
      return [polarised ? 'Capacitor_SMD:CP_Elec_6.3x5.4' : 'Capacitor_SMD:C_0805_2012Metric'];
    }
    if (prefix === 'L') return ['Inductor_SMD:L_0805_2012Metric'];
    if (prefix === 'F') return ['Fuse:Fuse_1206_3216Metric'];
    if (prefix === 'LED' || /LED/.test(value)) return ['LED_SMD:LED_0805_2012Metric'];
    if (prefix === 'D' || /DIODE/.test(value)) return ['Diode_SMD:D_SOD-123'];
    if (prefix === 'SW') return ['Button_Switch_SMD:SW_Push_1TS009xxxx-xxxx-xxxx_6x6x5mm'];
    return ['Resistor_SMD:R_0805_2012Metric'];
  }
  if (pinCount <= 3) return ['Package_TO_SOT_SMD:SOT-23'];
  const highest = Math.max(pinCount, ...symbol.pins.map((p) => Number(p.number) || 0));
  const families: Array<[number, string]> = [
    [5, 'Package_TO_SOT_SMD:SOT-23-5'],
    [6, 'Package_TO_SOT_SMD:SOT-23-6'],
    [8, 'Package_SO:SOIC-8_3.9x4.9mm_P1.27mm'],
    [14, 'Package_SO:SOIC-14_3.9x8.7mm_P1.27mm'],
    [16, 'Package_SO:SOIC-16_3.9x9.9mm_P1.27mm'],
    [18, 'Package_SO:SOIC-18W_7.5x11.6mm_P1.27mm'],
    [20, 'Package_SO:SOIC-20W_7.5x12.8mm_P1.27mm'],
    [24, 'Package_SO:SOIC-24W_7.5x15.4mm_P1.27mm'],
    [28, 'Package_SO:SOIC-28W_7.5x17.9mm_P1.27mm'],
    [32, 'Package_QFP:LQFP-32_7x7mm_P0.8mm'],
    [44, 'Package_QFP:LQFP-44_10x10mm_P0.8mm'],
    [48, 'Package_QFP:LQFP-48_7x7mm_P0.5mm'],
    [64, 'Package_QFP:LQFP-64_10x10mm_P0.5mm'],
    [100, 'Package_QFP:LQFP-100_14x14mm_P0.5mm'],
    [144, 'Package_QFP:LQFP-144_20x20mm_P0.5mm'],
  ];
  return families.filter(([n]) => n >= highest).slice(0, 1).map(([, id]) => id);
}

export class FootprintSynthesizer {
  /** Pins that have no pad on the footprint */
  public static unmatchedPins(pins: SchematicPin[], footprint: FootprintDefinition): SchematicPin[] {
    return pins.filter((p) => padNumbersForPin(p, footprint.id, footprint.pads).length === 0);
  }

  /** The footprint to use for a symbol. Never returns fewer pads than the symbol has pins unless the user chose such a footprint. */
  public static resolveOrSynthesizeFootprint(symbol: SymbolLike): FootprintDefinition {
    const assigned = symbol.footprint ? footprintLibrary.getFootprint(symbol.footprint) : undefined;
    if (assigned) return assigned;

    const numbers = [...new Set(symbol.pins.map((p) => p.number))];
    for (const id of usualPackages(symbol, Math.max(numbers.length, 1))) {
      const candidate = footprintLibrary.getFootprint(id);
      if (!candidate) continue;
      if (this.unmatchedPins(symbol.pins, candidate).length === 0) return candidate;
      const named = this.withPinNames(candidate, symbol.pins, numbers);
      if (named) return named;
    }
    return this.genericHeader(numbers.length > 0 ? numbers : ['1']);
  }

  /** The same package with pads named after pins such as '+' and '-', which carry no pad number */
  private static withPinNames(candidate: FootprintDefinition, pins: SchematicPin[], numbers: string[]): FootprintDefinition | null {
    const padNumbers = [...new Set(candidate.pads.map((p) => p.number).filter(Boolean))].sort(byNumber);
    if (padNumbers.length !== numbers.length || numbers.some((n) => /^\d+$/.test(n))) return null;
    const minusFirst = numbers.length === 2 && /^(-|K|C)$/i.test(numbers[0]);
    const ordered = minusFirst && /^Capacitor/.test(candidate.id) ? [...numbers].reverse() : numbers;
    const nameOf = new Map(padNumbers.map((n, i) => [n, ordered[i]]));
    return {
      ...candidate,
      pads: candidate.pads
        .map((p) => ({ ...p, number: nameOf.get(p.number) ?? p.number, name: pins.find((x) => x.number === nameOf.get(p.number))?.name || p.name }))
        .sort((a, b) => numbers.indexOf(a.number) - numbers.indexOf(b.number)),
    };
  }

  /** Two-row 2.54 mm through-hole pattern carrying the symbol's own pin numbers */
  private static genericHeader(numbers: string[]): FootprintDefinition {
    const pitch = 2.54;
    const rows = Math.ceil(numbers.length / 2);
    const pads: PCBPad[] = [...numbers].sort(byNumber).map((number, i) => ({
      id: `pad_${i + 1}`,
      number,
      name: number,
      type: 'through_hole',
      shape: i === 0 ? 'rect' : 'circle',
      x: (i % 2) * pitch,
      y: Math.floor(i / 2) * pitch,
      width: 1.7,
      height: 1.7,
      drillDiameter: 1.0,
      layers: ['F.Cu', 'B.Cu', 'F.Mask', 'B.Mask'],
    }));
    const box = { minX: -1.8, minY: -1.8, maxX: pitch + 1.8, maxY: (rows - 1) * pitch + 1.8 };
    const outline = { x: pitch / 2, y: ((rows - 1) * pitch) / 2, width: pitch + 2.66, height: (rows - 1) * pitch + 2.66 };
    return {
      id: `FLOZ_Generic:Header_2x${String(rows).padStart(2, '0')}_P2.54mm`,
      name: `Header_2x${String(rows).padStart(2, '0')}_P2.54mm`,
      library: 'FLOZ_Generic',
      description: `Generic ${numbers.length}-pin through-hole pattern. Assign the real package before manufacturing.`,
      keywords: ['generic', 'header'],
      category: 'FLOZ_Generic',
      isSMD: false,
      pads,
      shapes: [
        { type: 'rect', layer: 'F.Silkscreen', ...outline, strokeWidth: 0.12 },
        { type: 'rect', layer: 'F.Fab', ...outline, strokeWidth: 0.1 },
        { type: 'text', layer: 'F.Silkscreen', x: pitch / 2, y: -2.6, text: '${REFERENCE}', fontSize: 1, strokeWidth: 0.15 },
      ],
      courtyard: box,
      model3D: {
        modelPath: '', packageType: 'PinHeader', offsetX: 0, offsetY: 0, offsetZ: 0,
        rotationX: 0, rotationY: 0, rotationZ: 0, scaleX: 1, scaleY: 1, scaleZ: 1,
      },
    };
  }
}
