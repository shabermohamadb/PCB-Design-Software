/**
 * FLOZ ECA - Gerber X2 (RS-274X) generator
 *
 * Plots each layer with apertures that match the real pads, tracks and graphics. Gerber
 * coordinates point up, board coordinates point down, so Y is negated, as KiCad does.
 */

import { ApexProject, DesignRules, NetGraph, PCBData, PCBLayerId, Point2D } from '@core/types';
import { CopperShape } from '@core/geometry/shapes';
import { boardCopperLayers } from '@core/pcb/boardItems';
import { ZoneEngine } from '@core/pcb/zoneEngine';
import { plotLayer } from '@core/pcb/layerPlot';
import { APP_NAME, APP_VERSION } from '@core/appInfo';

const coordinate = (mm: number): string => String(Math.round(mm * 1e6));
const xy = (p: Point2D): string => `X${coordinate(p.x)}Y${coordinate(-p.y)}`;
const size = (mm: number): string => mm.toFixed(6);
/** Gerber comments and attributes must not contain the characters that end a command */
const clean = (text: string): string => text.replace(/[*%\r\n]/g, ' ').replace(/,/g, ' ').trim();

/** Collects the apertures of a file and gives each distinct one a number */
class Apertures {
  private readonly codes = new Map<string, number>();
  private readonly macros: string[] = [];

  public code(definition: string): string {
    if (!this.codes.has(definition)) this.codes.set(definition, 10 + this.codes.size);
    return `D${this.codes.get(definition)}*`;
  }

  public circle(diameter: number): string {
    return this.code(`C,${size(Math.max(diameter, 0.001))}`);
  }

  /** Aperture for a shape, relative to the returned centre */
  public forShape(shape: CopperShape): { code: string; at: Point2D } {
    const { core, radius } = shape;
    if (core.length === 1) return { code: this.circle(radius * 2), at: core[0] };
    const at = { x: core.reduce((s, p) => s + p.x, 0) / core.length, y: core.reduce((s, p) => s + p.y, 0) / core.length };
    // Offsets from the centre, already in Gerber direction
    const local = core.map((p) => ({ x: p.x - at.x, y: at.y - p.y }));
    if (radius < 1e-6 && core.length === 4) {
      const [w, h] = [Math.max(...local.map((p) => p.x)) * 2, Math.max(...local.map((p) => p.y)) * 2];
      if (local.every((p) => Math.abs(Math.abs(p.x) - w / 2) < 1e-6 && Math.abs(Math.abs(p.y) - h / 2) < 1e-6)) {
        return { code: this.code(`R,${size(w)}X${size(h)}`), at };
      }
    }
    return { code: this.code(this.macro(local, radius)), at };
  }

  /** Macro for a polygon with rounded corners: its core, a thick line along each edge, a disc on each corner */
  private macro(points: Point2D[], radius: number): string {
    const parts: string[] = [];
    if (points.length >= 3) {
      const outline = [...points, points[0]].map((p) => `${size(p.x)},${size(p.y)}`).join(',');
      parts.push(`4,1,${points.length},${outline},0*`);
    }
    if (radius > 1e-6) {
      points.forEach((p, i) => {
        parts.push(`1,1,${size(radius * 2)},${size(p.x)},${size(p.y)}*`);
        const q = points[(i + 1) % points.length];
        if (points.length > 2 || i === 0) parts.push(`20,1,${size(radius * 2)},${size(p.x)},${size(p.y)},${size(q.x)},${size(q.y)},0*`);
      });
    }
    const body = parts.join('\n');
    let index = this.macros.indexOf(body);
    if (index < 0) index = this.macros.push(body) - 1;
    return `Pad${index + 1}`;
  }

  public definitions(): string[] {
    return [...this.macros.map((body, i) => `%AMPad${i + 1}*\n${body}%`), ...[...this.codes].map(([definition, code]) => `%ADD${code}${definition}*%`)];
  }
}

function fileFunction(layer: PCBLayerId, copper: PCBLayerId[]): string {
  const side = layer.startsWith('F.') ? 'Top' : 'Bot';
  const index = copper.indexOf(layer);
  if (index >= 0) return `Copper,L${index + 1},${index === 0 ? 'Top' : index === copper.length - 1 ? 'Bot' : 'Inr'}`;
  if (layer.endsWith('.Mask')) return `Soldermask,${side}`;
  if (layer.endsWith('.Paste')) return `Paste,${side}`;
  if (layer.endsWith('.Silkscreen')) return `Legend,${side}`;
  if (layer === 'Edge.Cuts') return 'Profile,NP';
  return `Other,${layer}`;
}

/** Finished fills by the board they were made from. One export asks for the same fill many times. */
const fills = new WeakMap<PCBData, { rules: DesignRules; nets: NetGraph; pcb: PCBData }>();

/** The project with every zone filled for its present copper, so that no stale fill is exported */
export function withFreshZones(project: ApexProject): ApexProject {
  const { pcb, designRules: rules, netGraph: nets } = project;
  if (pcb.zones.length === 0) return project;
  let fill = fills.get(pcb);
  if (!fill || fill.rules !== rules || fill.nets !== nets) {
    fill = { rules, nets, pcb: ZoneEngine.refillAllZones(pcb, rules, nets) };
    fills.set(pcb, fill);
    // Filling the result again would change nothing
    fills.set(fill.pcb, fill);
  }
  return { ...project, pcb: fill.pcb };
}

export class GerberGenerator {
  /** Layers a board needs for fabrication, with the customary file extension of each */
  public static fabricationLayers(project: ApexProject): Array<{ id: PCBLayerId; ext: string }> {
    const copper = boardCopperLayers(project.pcb);
    return [
      ...copper.map((id, i) => ({ id, ext: i === 0 ? 'GTL' : i === copper.length - 1 ? 'GBL' : `G${i}` })),
      { id: 'F.Mask', ext: 'GTS' }, { id: 'B.Mask', ext: 'GBS' },
      { id: 'F.Silkscreen', ext: 'GTO' }, { id: 'B.Silkscreen', ext: 'GBO' },
      { id: 'F.Paste', ext: 'GTP' }, { id: 'B.Paste', ext: 'GBP' },
      { id: 'Edge.Cuts', ext: 'GKO' },
    ];
  }

  /** Gerber file of one layer */
  public static generateLayer(project: ApexProject, layer: PCBLayerId): string {
    const pcb = layer.endsWith('.Cu') ? withFreshZones(project).pcb : project.pcb;
    const plot = plotLayer(pcb, layer);
    const apertures = new Apertures();
    const body: string[] = [];
    let selected = '';
    const select = (code: string) => {
      if (code !== selected) body.push((selected = code));
    };

    plot.regions.forEach((points) => {
      body.push('G36*', `${xy(points[0])}D02*`, ...points.slice(1).map((p) => `${xy(p)}D01*`), `${xy(points[0])}D01*`, 'G37*');
    });
    plot.shapes.forEach((shape) => {
      if (shape.core.length === 2) {
        // A track, or an oval pad: a round pen moved along a line gives exactly this shape
        select(apertures.circle(shape.radius * 2));
        body.push(`${xy(shape.core[0])}D02*`, `${xy(shape.core[1])}D01*`);
        return;
      }
      const { code, at } = apertures.forShape(shape);
      select(code);
      body.push(`${xy(at)}D03*`);
    });
    plot.strokes.forEach(({ points, closed, width }) => {
      if (points.length === 0) return;
      select(apertures.circle(width));
      const path = closed ? [...points, points[0]] : points;
      body.push(`${xy(path[0])}D02*`, ...(path.length > 1 ? path.slice(1).map((p) => `${xy(p)}D01*`) : [`${xy(path[0])}D01*`]));
    });

    const mask = layer.endsWith('.Mask');
    return [
      `%TF.GenerationSoftware,FLOZ,${APP_NAME},${APP_VERSION}*%`,
      `%TF.CreationDate,${new Date().toISOString().replace(/\.\d+Z$/, 'Z')}*%`,
      '%TF.SameCoordinates,Original*%',
      `%TF.FileFunction,${fileFunction(layer, boardCopperLayers(pcb))}*%`,
      `%TF.FilePolarity,${mask ? 'Negative' : 'Positive'}*%`,
      `G04 ${APP_NAME} Gerber file*`,
      `G04 Project: ${clean(project.metadata.name)} Rev ${clean(project.metadata.version || '')}*`,
      `G04 Layer: ${layer}*`,
      '%FSLAX46Y46*%',
      '%MOMM*%',
      ...apertures.definitions(),
      '%LPD*%',
      'G01*',
      ...body,
      'M02*',
      '',
    ].join('\n');
  }
}
