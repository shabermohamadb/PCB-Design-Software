/**
 * FLOZ ECA - Rules & Diagnostics Auto-Fix Engine
 * Repairs what can be repaired without a decision of the user, as one step that can be undone.
 */

import { ApexProject } from '../core/types';
import { ERCEngine } from '../erc/ercEngine';
import { DRCEngine } from '../drc/drcEngine';
import { AutoRouter } from '../pcb/autoRouter';
import { AutoPlacer } from '../pcb/autoPlacer';
import { RatsnestGenerator } from '../pcb/ratsnest';
import { ZoneEngine } from '../pcb/zoneEngine';
import { AssetResolver } from '../library/assetResolver';

export interface AutoFixResult {
  fixedCount: number;
  unresolvedCount: number;
  appliedFixes: string[];
  updatedProject: ApexProject;
}

export class AutoFixEngine {
  /**
   * Automatically analyzes and fixes safe DRC and ERC violations
   */
  public static autoFixProject(project: ApexProject): AutoFixResult {
    let currentPrj = project;
    const appliedFixes: string[] = [];
    let fixedCount = 0;

    // 1. Give parts without a usable footprint one that fits, on every sheet
    const assigned = assignMissingFootprints(currentPrj);
    if (assigned.applied.length > 0) {
      appliedFixes.push(...assigned.applied);
      fixedCount += assigned.applied.length;
      // Parts that are on the board already keep their place
      currentPrj = AutoPlacer.placeComponents(assigned.project);
      appliedFixes.push('Added the parts to the board');
    }

    // 2. Route missing connections. Only connections that really disappeared count as fixed.
    const missing = RatsnestGenerator.generate(currentPrj.pcb).length;
    if (missing > 0) {
      const { project: routed, report } = AutoRouter.route(currentPrj);
      if (report.routed > 0) {
        currentPrj = routed;
        appliedFixes.push(`Auto-routed ${report.routed} of ${report.requested} missing connections`);
        fixedCount += report.routed;
      }
    }

    // 3. Refill zones, which clears clearance errors left by moved parts
    if (currentPrj.pcb.zones.length > 0) {
      const errorsBefore = countErrors(currentPrj);
      const refilled = { ...currentPrj, pcb: ZoneEngine.refillAllZones(currentPrj.pcb, currentPrj.designRules, currentPrj.netGraph) };
      const cleared = errorsBefore - countErrors(refilled);
      if (cleared > 0) {
        currentPrj = refilled;
        appliedFixes.push(`Refilled copper zones, clearing ${cleared} violations`);
        fixedCount += cleared;
      }
    }

    const remainingDrc = DRCEngine.run(currentPrj);
    const remainingErc = ERCEngine.run(currentPrj);

    return {
      fixedCount,
      unresolvedCount: remainingDrc.filter((v) => v.severity === 'error').length + remainingErc.filter((v) => v.severity === 'error').length,
      appliedFixes,
      updatedProject: currentPrj,
    };
  }
}

/** Assigns footprints that are certain to fit. `failed` tells why the other parts were left alone. */
export function assignMissingFootprints(project: ApexProject): { project: ApexProject; applied: string[]; failed: string[] } {
  const applied: string[] = [];
  const failed: string[] = [];
  const chosen = new Map<string, string>();
  AssetResolver.scanProject(project)
    .missingAssets.filter((a) => a.type === 'footprint')
    .forEach((asset) => {
      if (chosen.has(asset.reference)) return;
      const result = AssetResolver.resolveAssetAutomatically(asset, project);
      if (result.resolved && result.assetId) {
        chosen.set(asset.reference, result.assetId);
        applied.push(`${asset.reference}: ${result.assetId}`);
      } else if (!failed.includes(result.error!)) failed.push(result.error!);
    });
  if (applied.length === 0) return { project, applied, failed };
  const sheets = project.schematic.sheets.map((sheet) =>
    sheet.symbols.some((s) => chosen.has(s.reference)) ? { ...sheet, symbols: sheet.symbols.map((s) => (chosen.has(s.reference) ? { ...s, footprint: chosen.get(s.reference)! } : s)) } : sheet
  );
  return { project: { ...project, schematic: { ...project.schematic, sheets } }, applied, failed };
}

function countErrors(project: ApexProject): number {
  return DRCEngine.run(project).filter((v) => v.severity === 'error').length;
}
