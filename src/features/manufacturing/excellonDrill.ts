/**
 * FLOZ ECA - Excellon NC drill files
 *
 * Plated and unplated holes go to separate files, as fabricators require, and so do blind and
 * buried vias of each layer pair. Elongated holes are written as routed slots (G85).
 */

import { ApexProject, PCBLayerId } from '@core/types';
import { BoardHole, boardCopperLayers, boardHoles } from '@core/pcb/boardItems';
import { isDrilledCutout } from '@core/pcb/layerPlot';
import { APP_NAME, APP_VERSION } from '@core/appInfo';

export interface DrillFile {
  /** Added to the project name, such as '-PTH.drl' */
  suffix: string;
  content: string;
  holes: number;
}

const mm = (v: number): string => (Math.abs(v) < 5e-4 ? '0.000' : v.toFixed(3));

export class ExcellonDrillGenerator {
  /** All drill files of the board. Files without holes are left out, except the plated one. */
  public static generateFiles(project: ApexProject): DrillFile[] {
    const layers = boardCopperLayers(project.pcb);
    const holes = boardHoles(project.pcb).filter(isDrilledCutout);
    const span = new Map(project.pcb.vias.filter((v) => v.type !== 'through').map((v) => [v.id, [v.startLayer, v.endLayer] as [PCBLayerId, PCBLayerId]]));
    const spanOf = (h: BoardHole) => (h.kind === 'via' ? span.get(h.id) : undefined);

    const files = [this.file(project, holes.filter((h) => h.plated && !spanOf(h)), '-PTH.drl', `Plated,1,${layers.length},PTH`)];
    const unplated = holes.filter((h) => !h.plated);
    if (unplated.length > 0) files.push(this.file(project, unplated, '-NPTH.drl', `NonPlated,1,${layers.length},NPTH`));

    const pairs = new Map<string, BoardHole[]>();
    holes.forEach((h) => {
      const pair = spanOf(h);
      if (!pair) return;
      const [a, b] = pair.map((l) => layers.indexOf(l) + 1).sort((p, q) => p - q);
      const key = `${a},${b}`;
      pairs.set(key, [...(pairs.get(key) ?? []), h]);
    });
    pairs.forEach((list, key) => {
      const [a, b] = key.split(',').map(Number);
      const type = a === 1 || b === layers.length ? 'Blind' : 'Buried';
      files.push(this.file(project, list, `-L${a}-L${b}.drl`, `Plated,${key},${type}`));
    });
    return files;
  }

  /** The file with all plated through holes */
  public static generate(project: ApexProject): string {
    return this.generateFiles(project)[0].content;
  }

  private static file(project: ApexProject, holes: BoardHole[], suffix: string, fileFunction: string): DrillFile {
    const tools = new Map<string, BoardHole[]>();
    holes.forEach((h) => tools.set(h.diameter.toFixed(3), [...(tools.get(h.diameter.toFixed(3)) ?? []), h]));
    const sizes = [...tools.keys()].sort((a, b) => Number(a) - Number(b));
    const name = project.metadata.name.replace(/[\r\n]/g, ' ');
    const lines = [
      'M48',
      `; ${APP_NAME} ${APP_VERSION} drill file`,
      `; Project: ${name}`,
      '; FORMAT={-:-/ absolute / metric / decimal}',
      `; #@! TF.FileFunction,${fileFunction}`,
      'FMAT,2',
      'METRIC',
      ...sizes.map((s, i) => `T${i + 1}C${s}`),
      '%',
      'G90',
      'G05',
    ];
    sizes.forEach((s, i) => {
      lines.push(`T${i + 1}`);
      tools.get(s)!.forEach((h) => {
        const [a, b] = h.shape.core;
        lines.push(b ? `X${mm(a.x)}Y${mm(-a.y)}G85X${mm(b.x)}Y${mm(-b.y)}` : `X${mm(h.x)}Y${mm(-h.y)}`);
      });
    });
    lines.push('T0', 'M30', '');
    return { suffix, content: lines.join('\n'), holes: holes.length };
  }
}
