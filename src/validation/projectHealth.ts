/**
 * FLOZ ECA - Project Health Dashboard Evaluator
 * Evaluates the 8 core health pillars of the electronic design.
 */

import { ApexProject } from '../core/types';
import { ERCEngine } from '../erc/ercEngine';
import { DRCEngine } from '../drc/drcEngine';
import { schematicParts, syncBoard } from '../core/pcb/boardSync';
import { RatsnestGenerator } from '../core/pcb/ratsnest';
import { AssetResolver } from '../library/assetResolver';

export interface HealthCheckItem {
  key: string;
  label: string;
  status: 'passed' | 'warning' | 'failed';
  details: string;
}

export interface ProjectHealthStatus {
  overallScore: number; // 0 to 100%
  readyForExport: boolean;
  checks: HealthCheckItem[];
  criticalIssuesCount: number;
  warningsCount: number;
}

export class ProjectHealthEvaluator {
  public static evaluate(project: ApexProject): ProjectHealthStatus {
    const checks: HealthCheckItem[] = [];
    const { sheets } = project.schematic;
    const parts = schematicParts(project);
    const pcb = project.pcb;

    // 1. Schematic
    const hasSymbols = parts.length > 0;
    const wires = sheets.reduce((n, s) => n + s.wires.length, 0);
    checks.push({
      key: 'schematic',
      label: 'Schematic',
      status: hasSymbols ? 'passed' : 'failed',
      details: hasSymbols ? `${parts.length} parts, ${wires} wires${sheets.length > 1 ? `, ${sheets.length} sheets` : ''}` : 'Schematic is empty',
    });

    // 2. Symbols Resolved
    const assetReport = AssetResolver.scanProject(project);
    const missingSymbols = assetReport.missingAssets.filter((a) => a.type === 'symbol');
    checks.push({
      key: 'symbols',
      label: 'Symbols Resolved',
      status: missingSymbols.length === 0 ? 'passed' : 'failed',
      details: missingSymbols.length === 0 ? 'All component symbols resolved' : `${missingSymbols.length} missing symbol definitions`,
    });

    // 3. Footprints Assigned
    const missingFootprints = assetReport.missingAssets.filter((a) => a.type === 'footprint');
    checks.push({
      key: 'footprints',
      label: 'Footprints Assigned',
      status: missingFootprints.length === 0 ? 'passed' : 'failed',
      details: missingFootprints.length === 0 ? 'All footprints valid and assigned' : `${missingFootprints.length} components missing footprints`,
    });

    // 4. Board against schematic
    const pending = syncBoard(project).changes;
    const pcbSynced = hasSymbols && pending.length === 0;
    checks.push({
      key: 'pcb_sync',
      label: 'Board Matches Schematic',
      status: pcbSynced ? 'passed' : hasSymbols ? 'warning' : 'failed',
      details: pcbSynced ? `${pcb.footprints.length} parts on the board` : hasSymbols ? `${pending.length} change${pending.length === 1 ? '' : 's'} not on the board yet (Sync PCB)` : 'Schematic is empty',
    });

    // 5. Connections that still have to be routed
    const unrouted = RatsnestGenerator.generate(pcb).length;
    const routed = pcb.footprints.length > 0 && unrouted === 0;
    checks.push({
      key: 'nets_routed',
      label: 'Nets Routed',
      status: routed ? 'passed' : 'warning',
      details: routed ? `${pcb.tracks.length} track segments, ${pcb.vias.length} vias` : pcb.footprints.length === 0 ? 'No parts on the board' : `${unrouted} connection${unrouted === 1 ? '' : 's'} not routed`,
    });

    // 6. ERC Passed
    const ercViolations = ERCEngine.run(project);
    const ercErrors = ercViolations.filter((v) => v.severity === 'error');
    checks.push({
      key: 'erc',
      label: 'ERC Passed',
      status: ercErrors.length === 0 ? (ercViolations.length === 0 ? 'passed' : 'warning') : 'failed',
      details: ercErrors.length === 0 ? (ercViolations.length === 0 ? 'Schematic clean' : `${ercViolations.length} warnings`) : `${ercErrors.length} electrical errors`,
    });

    // 7. DRC Passed
    const drcViolations = DRCEngine.run(project);
    const drcErrors = drcViolations.filter((v) => v.severity === 'error');
    checks.push({
      key: 'drc',
      label: 'DRC Passed',
      status: drcErrors.length === 0 ? (drcViolations.length === 0 ? 'passed' : 'warning') : 'failed',
      details: drcErrors.length === 0 ? (drcViolations.length === 0 ? 'Layout clean' : `${drcViolations.length} design warnings`) : `${drcErrors.length} errors`,
    });

    // 8. 3D Models Resolved
    const missing3D = assetReport.missingAssets.filter((a) => a.type === 'model3d');
    checks.push({
      key: 'models3d',
      label: '3D Models Resolved',
      status: missing3D.length === 0 ? 'passed' : 'warning',
      details: missing3D.length === 0 ? 'Every part can be shown in 3D' : `${missing3D.length} components missing 3D models`,
    });

    const criticalCount = checks.filter((c) => c.status === 'failed').length;
    const warningCount = checks.filter((c) => c.status === 'warning').length;
    const passedCount = checks.filter((c) => c.status === 'passed').length;

    const overallScore = Math.round((passedCount / checks.length) * 100);
    const readyForExport = criticalCount === 0 && hasSymbols && pcbSynced && routed;

    return {
      overallScore,
      readyForExport,
      checks,
      criticalIssuesCount: criticalCount,
      warningsCount: warningCount,
    };
  }
}
