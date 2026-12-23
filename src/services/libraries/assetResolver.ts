/**
 * FLOZ ECA - Asset Resolver & Missing Asset Management Engine
 * Finds parts whose symbol, footprint or 3D model is missing, and suggests footprints that fit.
 */

import { ApexProject, FootprintDefinition, SymbolDefinition } from '@core/types';
import { libraryRegistry } from './libraryRegistry';
import { padNumbersForPin } from '../../core/pcb/pinMapping';
import { kicad3DModelResolver } from '../kicad/kicad3DModelResolver';
import { footprintLibrary } from './footprintLibrary';

export type AssetType = 'symbol' | 'footprint' | 'model3d';

export interface MissingAsset {
  id: string;
  type: AssetType;
  reference: string;
  name: string;
  requiredPackage?: string;
  status: 'missing' | 'resolving' | 'resolved' | 'failed';
  errorDetails?: string;
  resolvedAssetId?: string;
}

export interface AssetResolutionReport {
  totalChecked: number;
  missingCount: number;
  missingAssets: MissingAsset[];
  allResolved: boolean;
}

export class AssetResolver {
  /**
   * Scans an entire project and produces a missing asset diagnostic report
   */
  public static scanProject(project: ApexProject): AssetResolutionReport {
    const missing: MissingAsset[] = [];
    let totalChecked = 0;

    // 1. Scan Schematic Symbols
    project.schematic.sheets.forEach((sheet) => {
      sheet.symbols.forEach((sym) => {
        if (sym.reference.startsWith('#')) return; // Power symbols
        totalChecked++;

        const symDef = libraryRegistry.getSymbolById(sym.symbolDefId);
        if (!symDef) {
          missing.push({
            id: `miss_sym_${sym.id}`,
            type: 'symbol',
            reference: sym.reference,
            name: sym.symbolDefId || sym.value,
            status: 'missing',
            errorDetails: `Symbol definition '${sym.symbolDefId}' not found in registry.`,
          });
        }

        // Check assigned footprint
        if (!sym.footprint) {
          missing.push({
            id: `miss_fp_${sym.id}`,
            type: 'footprint',
            reference: sym.reference,
            name: sym.value,
            status: 'missing',
            errorDetails: `No footprint assigned to symbol ${sym.reference} (${sym.value}).`,
          });
        } else {
          const fpDef = footprintLibrary.getFootprint(sym.footprint);
          if (!fpDef) {
            missing.push({
              id: `miss_fp_def_${sym.id}`,
              type: 'footprint',
              reference: sym.reference,
              name: sym.footprint,
              requiredPackage: sym.footprint,
              status: 'missing',
              errorDetails: `Footprint definition '${sym.footprint}' not found in library.`,
            });
          }
        }
      });
    });

    // 2. Scan PCB Footprints for 3D Models
    project.pcb.footprints.forEach((fp) => {
      totalChecked++;
      const bare = /^(TestPoint|MountingHole)/.test(fp.footprintDefId);
      const model = kicad3DModelResolver.resolve3DModel(fp.model3D, fp.footprintDefId, fp.reference, fp);
      if (!bare && model.status !== 'resolved' && model.status !== 'simplified') {
        missing.push({
          id: `miss_3d_${fp.id}`,
          type: 'model3d',
          reference: fp.reference,
          name: fp.value || fp.footprintDefId,
          requiredPackage: fp.footprintDefId,
          status: 'missing',
          errorDetails: `No 3D model for footprint '${fp.footprintDefId}'.`,
        });
      }
    });

    return {
      totalChecked,
      missingCount: missing.length,
      missingAssets: missing,
      allResolved: missing.length === 0,
    };
  }

  /**
   * Finds a footprint for a part that has none. Only a footprint with a pad for every pin is taken,
   * because a guess that does not fit would turn into a wrong board. Missing symbols and models
   * cannot be replaced by something similar, so they are never resolved here.
   */
  public static resolveAssetAutomatically(missing: MissingAsset, project: ApexProject): { resolved: boolean; assetId?: string; error?: string } {
    const failed = (error: string) => ({ resolved: false, error });
    if (missing.type === 'symbol') return failed(`The symbol '${missing.name}' is not in the library. Import it, or replace the part.`);
    if (missing.type === 'model3d') return failed(`There is no 3D model for '${missing.requiredPackage ?? missing.name}'.`);

    const units = project.schematic.sheets.flatMap((s) => s.symbols).filter((s) => s.reference === missing.reference);
    if (units.length === 0) return failed(`${missing.reference} is not in the schematic.`);
    const definition = libraryRegistry.getSymbolById(units[0].symbolDefId);
    const part = definition ?? ({ pins: units.flatMap((u) => u.pins) } as SymbolDefinition);

    const wanted = (missing.requiredPackage || units.find((u) => u.footprint)?.footprint || '').toLowerCase();
    const name = wanted.slice(wanted.indexOf(':') + 1);
    const prefix = missing.reference.replace(/[^A-Za-z].*$/, '').toUpperCase();
    const chipLibrary = { R: 'Resistor_SMD:R', C: 'Capacitor_SMD:C', L: 'Inductor_SMD:L' }[prefix];
    const size = /(0402|0603|0805|1206|1210)/.exec(`${name} ${missing.name}`)?.[1];
    const metric: Record<string, string> = { '0402': '1005', '0603': '1608', '0805': '2012', '1206': '3216', '1210': '3225' };

    const candidates = [
      // The same footprint, filed under another library or written differently
      ...(name ? footprintLibrary.getAllFootprints().filter((f) => f.name.toLowerCase() === name).map((f) => f.id) : []),
      definition?.defaultFootprint,
      chipLibrary && size ? `${chipLibrary}_${size}_${metric[size]}Metric` : undefined,
      chipLibrary && !name ? `${chipLibrary}_0805_2012Metric` : undefined,
    ];
    for (const id of candidates) {
      const footprint = id ? footprintLibrary.getFootprint(id) : undefined;
      if (footprint && PinMappingValidator.validate(part, footprint).compatible) return { resolved: true, assetId: footprint.id };
    }
    return failed(`No footprint in the library is certain to fit ${missing.reference}. Choose one by hand.`);
  }
}

export class PinMappingValidator {
  public static validate(
    symbol: SymbolDefinition,
    footprint: FootprintDefinition
  ): { compatible: boolean; missingPads: string[]; unmappedPins: string[] } {
    const missingPads: string[] = [];
    const used = new Set<string>();
    symbol.pins.forEach((pin) => {
      const pads = padNumbersForPin(pin, footprint.id, footprint.pads);
      if (pads.length === 0) missingPads.push(pin.number);
      pads.forEach((n) => used.add(n));
    });
    const unmappedPins = [...new Set(footprint.pads.map((p) => p.number))].filter((n) => n && !used.has(n));

    const compatible = missingPads.length === 0;

    return {
      compatible,
      missingPads,
      unmappedPins,
    };
  }
}
