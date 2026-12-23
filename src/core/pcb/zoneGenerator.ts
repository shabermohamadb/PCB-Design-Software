/**
 * FLOZ ECA - Copper Zone & Ground Pour Generator
 * Generates continuous copper flood zones for GND nets on F.Cu / B.Cu layers with thermal reliefs.
 */

import { ApexProject, PCBZone, PCBLayerId } from '@core/types';
import { ZoneEngine } from './zoneEngine';

export class ZoneGenerator {
  /**
   * Adds filled pour zones covering the board outline, replacing earlier pours of that net on the
   * same layers
   */
  public static createGroundPlanes(
    project: ApexProject,
    layers: PCBLayerId[] = ['F.Cu', 'B.Cu'],
    netName = 'GND'
  ): ApexProject {
    const pcb = project.pcb;
    if (pcb.boardOutline.length < 3) return project;

    const newZones: PCBZone[] = [...pcb.zones.filter((z) => z.netName !== netName || !layers.includes(z.layer))];

    layers.forEach((layer, idx) => {
      newZones.push({
        id: `zone_gnd_${layer}_${Date.now()}_${idx}`,
        netId: `net_${netName.toLowerCase().replace(/[^a-z0-9_]/g, '_')}`,
        netName,
        layer,
        priority: 1,
        clearance: 0.3,
        minWidth: 0.25,
        thermalReliefWidth: 0.3,
        thermalReliefGap: 0.3,
        points: pcb.boardOutline.map((p) => ({ ...p })),
        isFilled: true,
        keepIslands: false,
      });
    });

    return {
      ...project,
      pcb: ZoneEngine.refillAllZones({ ...project.pcb, zones: newZones }, project.designRules, project.netGraph),
    };
  }
}
