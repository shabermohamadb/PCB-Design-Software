/**
 * FLOZ ECA - Schematic to PCB synchronization (engineering change order)
 */

import { ApexProject } from '../core/types';
import { AutoPlacer } from '../core/pcb/autoPlacer';
import { BoardChange, BoardSyncResult, syncBoard } from '../core/pcb/boardSync';

export type ECOChange = BoardChange;

export interface ECOReport {
  changes: ECOChange[];
  warnings: string[];
  newFootprintsCount: number;
  removedFootprintsCount: number;
  updatedFootprintsCount: number;
  netChangesCount: number;
}

export class ECOEngine {
  private static summarize({ changes, warnings }: BoardSyncResult): ECOReport {
    const count = (...types: ECOChange['type'][]) => changes.filter((c) => types.includes(c.type)).length;
    return {
      changes,
      warnings,
      newFootprintsCount: count('ADD_FOOTPRINT'),
      removedFootprintsCount: count('REMOVE_FOOTPRINT'),
      updatedFootprintsCount: count('CHANGE_FOOTPRINT', 'CHANGE_VALUE'),
      netChangesCount: count('UPDATE_NETS'),
    };
  }

  /** What a synchronization would change, without changing anything */
  public static generateReport(project: ApexProject): ECOReport {
    return this.summarize(syncBoard(project));
  }

  /** Updates the board from the schematic and places new parts */
  public static synchronize(project: ApexProject): { project: ApexProject; report: ECOReport } {
    const result = syncBoard(project);
    return { project: AutoPlacer.place(result.project, new Set(result.addedIds)), report: this.summarize(result) };
  }

  public static applySync(project: ApexProject): ApexProject {
    return this.synchronize(project).project;
  }
}
