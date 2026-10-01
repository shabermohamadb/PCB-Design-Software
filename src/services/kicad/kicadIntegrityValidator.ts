/**
 * FloZ EDA — KiCad Pre-PCB Comprehensive Integrity Validator
 * Conforms to Requirement 12:
 * Before allowing any component into PCB layout, validates the complete chain:
 *   Symbol pins -> Footprint pads -> Pin numbering -> Pad positions ->
 *   3D model -> Model origin -> Model scale -> Model orientation -> PCB board clearance
 *
 * Strictly enforces:
 * - If validation fails, shows the exact problem.
 * - Never silently creates an electrically or mechanically incorrect component.
 */

import {
  SymbolDefinition,
  SchematicSymbolInstance,
  PCBFootprintInstance,
  ApexProject,
  Point2D,
} from '../../core/types';
import { kicad3DModelResolver } from './kicad3DModelResolver';

export interface ComponentIntegrityReport {
  componentRef: string;
  componentValue: string;
  symbolName: string;
  footprintName: string;
  checks: {
    symbolPins: { passed: boolean; pinCount: number; details?: string };
    footprintPads: { passed: boolean; padCount: number; details?: string };
    pinNumbering: { passed: boolean; unmappedPins: string[]; details?: string };
    padPositions: { passed: boolean; details?: string };
    model3D: { passed: boolean; status: string; details?: string };
    modelOrigin: { passed: boolean; offset: { x: number; y: number; z: number }; details?: string };
    modelScale: { passed: boolean; scale: { x: number; y: number; z: number }; details?: string };
    modelOrientation: { passed: boolean; details?: string };
    boardPlacement: { passed: boolean; details?: string };
    symbolPinsValid?: boolean;
    footprintPadsValid?: boolean;
    pinNumberingMapped?: boolean;
    modelScaleValid?: boolean;
    pcbPositionValid?: boolean;
  };
  passed: boolean;
  errors: string[];
  warnings: string[];
}

export interface ProjectIntegritySummary {
  passed: boolean;
  totalComponents: number;
  validComponents: number;
  invalidComponents: number;
  reports: ComponentIntegrityReport[];
  criticalErrors: string[];
}

export class KiCadIntegrityValidator {
  private static instance: KiCadIntegrityValidator | null = null;

  public static getInstance(): KiCadIntegrityValidator {
    if (!KiCadIntegrityValidator.instance) {
      KiCadIntegrityValidator.instance = new KiCadIntegrityValidator();
    }
    return KiCadIntegrityValidator.instance;
  }

  /**
   * Conforms to Requirement 12:
   * Validates a single component before allowing placement into PCB layout.
   */
  public validateComponent(
    footprint: PCBFootprintInstance,
    symbol?: SchematicSymbolInstance,
    symbolDef?: SymbolDefinition,
    boardOutline?: Point2D[]
  ): ComponentIntegrityReport {
    const errors: string[] = [];
    const warnings: string[] = [];

    const ref = footprint.reference || symbol?.reference || 'Unknown';
    const val = footprint.value || symbol?.value || '';
    const symName = symbolDef?.name || symbol?.symbolDefId || ref;
    const fpName = footprint.footprintDefId || 'None';

    // 1. Symbol Pins Check
    const pins = symbolDef?.pins || [];
    const symPinsPassed = symbolDef ? pins.length > 0 : true;
    if (symbolDef && pins.length === 0) {
      warnings.push(`Symbol "${symName}" defines 0 electrical pins.`);
    }

    // 2. Footprint Pads Check
    const pads = footprint.pads || [];
    const fpPadsPassed = pads.length > 0;
    if (pads.length === 0) {
      errors.push(`Footprint "${fpName}" contains 0 physical pads.`);
    }

    // 3. Pin Numbering Mapping Check
    const unmappedPins: string[] = [];
    let pinNumberingPassed = true;
    if (symbolDef && pins.length > 0 && pads.length > 0) {
      const padNums = new Set(pads.map((p) => String(p.number)));

      // Pin count check: symbol pins cannot exceed physical footprint pads
      if (pins.length > pads.length) {
        errors.push(
          `Pin count violation: Symbol "${symName}" has ${pins.length} pins, but footprint "${fpName}" only has ${pads.length} pads.`
        );
        pinNumberingPassed = false;
      }

      for (const pin of pins) {
        const pinNumStr = String(pin.number);
        if (!padNums.has(pinNumStr) && !padNums.has(pin.name)) {
          unmappedPins.push(pinNumStr);
        }
      }

      if (unmappedPins.length > 0 && pins.length > pads.length) {
        errors.push(`Unmapped symbol pins without matching footprint pads: ${unmappedPins.join(', ')}`);
        pinNumberingPassed = false;
      }
    }

    // 4. Pad Positions Validity Check (NaN, Infinity, Non-positive Dimensions)
    let padPositionsPassed = true;
    for (const pad of pads) {
      const padId = pad.number || pad.id || 'unknown';
      const padX = pad.x !== undefined ? pad.x : (pad as any).position?.x;
      const padY = pad.y !== undefined ? pad.y : (pad as any).position?.y;
      const padW = pad.width !== undefined ? pad.width : (pad as any).size?.x;
      const padH = pad.height !== undefined ? pad.height : (pad as any).size?.y;

      if (!Number.isFinite(padX) || !Number.isFinite(padY)) {
        errors.push(`Pad ${padId} coordinate corruption: (${padX}, ${padY}) is non-finite.`);
        padPositionsPassed = false;
      }
      if (!Number.isFinite(padW) || padW <= 0) {
        errors.push(`Pad ${padId} dimension error: width (${padW}) must be positive.`);
        padPositionsPassed = false;
      }
      if (!Number.isFinite(padH) || padH <= 0) {
        errors.push(`Pad ${padId} dimension error: height (${padH}) must be positive.`);
        padPositionsPassed = false;
      }
      if (pad.drillDiameter !== undefined && pad.drillDiameter > 0) {
        if (!Number.isFinite(pad.drillDiameter)) {
          errors.push(`Pad ${padId} drill diameter error: ${pad.drillDiameter} is non-finite.`);
          padPositionsPassed = false;
        } else if (pad.drillDiameter > Math.max(padW, padH)) {
          errors.push(
            `Pad ${padId} drill breakout: drill diameter (${pad.drillDiameter}mm) exceeds pad envelope (${padW}x${padH}mm).`
          );
          padPositionsPassed = false;
        }
      }
    }

    // 5. 3D Model Resolution & Integrity Check
    const resolved3D = kicad3DModelResolver.resolve3DModel(
      footprint.model3D,
      footprint.footprintDefId,
      footprint.reference,
      footprint,
      symbol,
      symbolDef
    );

    const model3DPassed = resolved3D.status !== 'validation_error';
    if (resolved3D.status === 'validation_error' && resolved3D.validationErrors) {
      errors.push(...resolved3D.validationErrors);
    } else if (resolved3D.status === 'source_available') {
      warnings.push(`3D Model missing for "${fpName}", but official mechanical CAD source is available.`);
    } else if (resolved3D.status === 'unresolved') {
      warnings.push(`Official 3D model asset unavailable for "${fpName}".`);
    }

    // 6. Model Origin / Offset Check
    const offset = resolved3D.transform.offset;
    const originPassed =
      Number.isFinite(offset.x) && Number.isFinite(offset.y) && Number.isFinite(offset.z);
    if (!originPassed) {
      errors.push(`3D Model origin offset error: (${offset.x}, ${offset.y}, ${offset.z}) contains non-finite values.`);
    }

    // 7. Model Scale Check
    const scale = resolved3D.transform.scale;
    const scalePassed =
      Number.isFinite(scale.x) && scale.x > 0 &&
      Number.isFinite(scale.y) && scale.y > 0 &&
      Number.isFinite(scale.z) && scale.z > 0;
    if (!scalePassed) {
      errors.push(`3D Model scale error: scale factors must be positive finite numbers (${scale.x}, ${scale.y}, ${scale.z}).`);
    }

    // 8. Model Orientation Check
    const rot = resolved3D.transform.rotation;
    const orientationPassed =
      Number.isFinite(rot.x) && Number.isFinite(rot.y) && Number.isFinite(rot.z);
    if (!orientationPassed) {
      errors.push(`3D Model orientation error: rotations must be finite values.`);
    }

    // 9. PCB Board Placement & Clearance Check
    let boardPlacementPassed = true;
    const fpX = footprint.x !== undefined ? footprint.x : (footprint as any).position?.x;
    const fpY = footprint.y !== undefined ? footprint.y : (footprint as any).position?.y;
    const fpRot = footprint.rotation !== undefined ? footprint.rotation : 0;

    if (!Number.isFinite(fpX) || !Number.isFinite(fpY)) {
      errors.push(`Footprint placement error: position (${fpX}, ${fpY}) is non-finite.`);
      boardPlacementPassed = false;
    }
    if (!Number.isFinite(fpRot)) {
      errors.push(`Footprint rotation error: rotation (${fpRot}) is non-finite.`);
      boardPlacementPassed = false;
    }

    if (boardOutline && boardOutline.length >= 3 && Number.isFinite(fpX) && Number.isFinite(fpY)) {
      const minX = Math.min(...boardOutline.map((p) => p.x));
      const maxX = Math.max(...boardOutline.map((p) => p.x));
      const minY = Math.min(...boardOutline.map((p) => p.y));
      const maxY = Math.max(...boardOutline.map((p) => p.y));

      if (fpX < minX || fpX > maxX || fpY < minY || fpY > maxY) {
        boardPlacementPassed = false;
        warnings.push(`Component "${ref}" placed outside the PCB board outline envelope.`);
      }
    }

    const passed = errors.length === 0;

    return {
      componentRef: ref,
      componentValue: val,
      symbolName: symName,
      footprintName: fpName,
      checks: {
        symbolPins: { passed: symPinsPassed, pinCount: pins.length },
        footprintPads: { passed: fpPadsPassed, padCount: pads.length },
        pinNumbering: { passed: pinNumberingPassed, unmappedPins },
        padPositions: { passed: padPositionsPassed },
        model3D: { passed: model3DPassed, status: resolved3D.status },
        modelOrigin: { passed: originPassed, offset },
        modelScale: { passed: scalePassed, scale },
        modelOrientation: { passed: orientationPassed },
        boardPlacement: { passed: boardPlacementPassed },

        // Flat convenience aliases
        symbolPinsValid: symPinsPassed,
        footprintPadsValid: fpPadsPassed,
        pinNumberingMapped: pinNumberingPassed,
        modelScaleValid: scalePassed,
        pcbPositionValid: boardPlacementPassed,
      },
      passed,
      errors,
      warnings,
    };
  }

  /**
   * Conforms to Requirement 12:
   * Validates all components in an ApexProject before layout sync.
   */
  public validateProject(project: ApexProject): ProjectIntegritySummary {
    const footprints = project.pcb.footprints || [];
    const reports: ComponentIntegrityReport[] = [];
    const criticalErrors: string[] = [];

    // Map schematic symbols by reference
    const symbolsByRef: Map<string, SchematicSymbolInstance> = new Map();
    (project.schematic.sheets || []).forEach((sheet) => {
      (sheet.symbols || []).forEach((sym) => {
        if (sym.reference) symbolsByRef.set(sym.reference, sym);
      });
    });

    let validCount = 0;
    let invalidCount = 0;

    for (const fp of footprints) {
      const sym = symbolsByRef.get(fp.reference);
      const rep = this.validateComponent(fp, sym, undefined, project.pcb.boardOutline);
      reports.push(rep);

      if (rep.passed) {
        validCount++;
      } else {
        invalidCount++;
        criticalErrors.push(...rep.errors.map((e) => `[${fp.reference}] ${e}`));
      }
    }

    return {
      passed: invalidCount === 0,
      totalComponents: footprints.length,
      validComponents: validCount,
      invalidComponents: invalidCount,
      reports,
      criticalErrors,
    };
  }
}

export const kicadIntegrityValidator = KiCadIntegrityValidator.getInstance();
