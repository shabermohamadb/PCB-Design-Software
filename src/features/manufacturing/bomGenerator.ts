/**
 * FLOZ ECA - Bill of materials and pick-and-place files
 */

import { ApexProject, BOMEntry, PCBFootprintInstance } from '@core/types';
import { isBoardPart } from '@core/pcb/boardSync';

const natural = (a: string, b: string): number => a.localeCompare(b, 'en', { numeric: true });
const quoted = (value: string | number): string => `"${String(value).replace(/"/g, '""').replace(/[\r\n]+/g, ' ')}"`;

export class BOMGenerator {
  /** Parts of all sheets, grouped by value, footprint and part number */
  public static generateBOM(project: ApexProject): BOMEntry[] {
    const groups = new Map<string, BOMEntry>();
    project.schematic.sheets.forEach((sheet) => {
      sheet.symbols.forEach((sym) => {
        if (!isBoardPart(sym)) return;
        const fields = sym.fields || {};
        const key = JSON.stringify([sym.value, sym.footprint, fields.MPN || '']);
        let entry = groups.get(key);
        if (!entry) {
          entry = {
            reference: '',
            value: sym.value,
            footprint: sym.footprint || '',
            quantity: 0,
            description: fields.Description || '',
            manufacturer: fields.Manufacturer || '',
            mpn: fields.MPN || '',
            supplier: fields.Supplier || '',
            sku: fields.SKU || '',
            designators: [],
          };
          groups.set(key, entry);
        }
        // The units of a multi-unit part share one reference and are one part
        if (!entry.designators.includes(sym.reference)) entry.designators.push(sym.reference);
      });
    });
    const entries = [...groups.values()];
    entries.forEach((e) => {
      e.designators.sort(natural);
      e.quantity = e.designators.length;
      e.reference = e.designators.join(', ');
    });
    return entries.sort((a, b) => natural(a.designators[0], b.designators[0]));
  }

  public static exportCSV(project: ApexProject): string {
    const rows = this.generateBOM(project).map((b) => [b.reference, b.quantity, b.value, b.footprint, b.description, b.manufacturer, b.mpn, b.supplier, b.sku]);
    const header = ['Reference', 'Quantity', 'Value', 'Footprint', 'Description', 'Manufacturer', 'MPN', 'Supplier', 'SKU'];
    return [header, ...rows].map((r) => r.map(quoted).join(',')).join('\n') + '\n';
  }
}

/**
 * Placement angle in the convention of pick-and-place machines and KiCad: counter-clockwise, and
 * for the bottom side as seen through the board. The app stores bottom parts mirrored left to
 * right, KiCad mirrors them top to bottom, which differs by half a turn.
 */
export function placementAngle(fp: Pick<PCBFootprintInstance, 'layer' | 'rotation'>): number {
  const angle = -(fp.rotation || 0) + (fp.layer === 'B.Cu' ? 180 : 0);
  return Math.round((((angle % 360) + 360) % 360) * 100) / 100;
}

export class PickAndPlaceGenerator {
  public static generate(project: ApexProject): string {
    const rows = [...project.pcb.footprints]
      .sort((a, b) => natural(a.reference, b.reference))
      .map((fp) => {
        const pkg = fp.footprintDefId.split(':').pop() || fp.footprintDefId;
        // Y points up in placement files, as in the Gerber files
        return [quoted(fp.reference), quoted(fp.value), quoted(pkg), fp.x.toFixed(3), (-fp.y || 0).toFixed(3), placementAngle(fp), quoted(fp.layer === 'F.Cu' ? 'Top' : 'Bottom')].join(',');
      });
    return ['"Designator","Val","Package","Mid X","Mid Y","Rotation","Layer"', ...rows].join('\n') + '\n';
  }
}
