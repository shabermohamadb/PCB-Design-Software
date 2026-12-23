/**
 * FLOZ ECA - A track while it is being drawn
 * Every leg is checked against the design rules before it is accepted, so that a finished route never
 * shorts or crowds other copper.
 */

import { ApexProject, PCBData, PCBLayerId, PCBTrackSegment, PCBVia, Point2D } from '../types';
import { pointToSegmentDistance } from '../geometry/shapes';
import { boardCopperLayers, collectCopperItems, CopperItem, normalizeNet, padCopperLayers, padWorldPosition, resolveNetClass, viaCopperLayers } from '../pcb/boardItems';
import { trackWidthForNet, viaForNet } from '../pcb/boardEdit';
import { newId } from '../util/uuid';
import { CollisionViolation, InteractiveRouter, RouteSegment, RoutingMode } from './router';
import { DiffPairRouter, diffPairPartner } from './diffPair';

export interface RouteDraft {
  netName: string;
  netId: string;
  layer: PCBLayerId;
  width: number;
  at: Point2D;
  /** The other half of a differential pair, which runs along */
  pair?: { netName: string; netId: string; at: Point2D; gap: number };
  tracks: PCBTrackSegment[];
  vias: PCBVia[];
  /** The draft before the last leg */
  previous?: RouteDraft;
}

export interface RouteOptions {
  mode: RoutingMode;
  posture: 0 | 1;
}

export type RouteResult = { draft: RouteDraft; finished: boolean } | { problem: string };

export interface CopperHit {
  point: Point2D;
  netName: string;
  netId: string;
  layers: PCBLayerId[];
  kind: 'pad' | 'via' | 'track';
}

/** Copper a track can start from or end on. Gives the pad or via centre, or a point on the track. */
export function connectionAt(pcb: PCBData, p: Point2D, layer: PCBLayerId | undefined, reach: number): CopperHit | null {
  const pad = InteractiveRouter.findPadAtPosition(pcb, p, layer, reach * 2);
  const copper = boardCopperLayers(pcb);
  if (pad && pad.pad.type !== 'npth') {
    return { kind: 'pad', point: pad.worldPos, netName: normalizeNet(pad.pad.netName), netId: pad.pad.netId || '', layers: padCopperLayers(pad.pad, copper) };
  }
  let best: { hit: CopperHit; d: number } | null = null;
  const offer = (hit: CopperHit, d: number) => {
    if (d <= reach && (!best || d < best.d)) best = { hit, d };
  };
  pcb.vias.forEach((v) => {
    const layers = viaCopperLayers(v, copper);
    if (layer && !layers.includes(layer)) return;
    offer({ kind: 'via', point: { x: v.x, y: v.y }, netName: normalizeNet(v.netName), netId: v.netId, layers }, Math.max(0, Math.hypot(v.x - p.x, v.y - p.y) - v.diameter / 2));
  });
  if (best) return (best as { hit: CopperHit }).hit;
  pcb.tracks.forEach((t) => {
    if (layer && t.layer !== layer) return;
    const [a, b] = [{ x: t.x1, y: t.y1 }, { x: t.x2, y: t.y2 }];
    const d = Math.max(0, pointToSegmentDistance(p, a, b) - t.width / 2);
    if (d > reach) return;
    const end = [a, b].find((e) => Math.hypot(e.x - p.x, e.y - p.y) <= Math.max(reach, t.width));
    const l2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
    const k = l2 === 0 ? 0 : Math.min(1, Math.max(0, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / l2));
    offer({ kind: 'track', point: end ?? { x: a.x + k * (b.x - a.x), y: a.y + k * (b.y - a.y) }, netName: normalizeNet(t.netName), netId: t.netId, layers: [t.layer] }, d);
  });
  return (best as { hit: CopperHit } | null)?.hit ?? null;
}

function nearestPad(pcb: PCBData, netName: string, layer: PCBLayerId, p: Point2D): { point: Point2D; netId: string; distance: number } | null {
  const copper = boardCopperLayers(pcb);
  let best: { point: Point2D; netId: string; distance: number } | null = null;
  pcb.footprints.forEach((fp) =>
    fp.pads.forEach((pad) => {
      if (normalizeNet(pad.netName) !== netName || !padCopperLayers(pad, copper).includes(layer)) return;
      const point = padWorldPosition(fp, pad);
      const distance = Math.hypot(point.x - p.x, point.y - p.y);
      if (!best || distance < best.distance) best = { point, netId: pad.netId || '', distance };
    })
  );
  return best;
}

export function startRoute(project: ApexProject, p: Point2D, layer: PCBLayerId, options: { reach: number; width?: number; pair?: boolean }): { draft: RouteDraft } | { problem: string } {
  const { pcb, designRules: rules, netGraph } = project;
  const hit = connectionAt(pcb, p, layer, options.reach) ?? connectionAt(pcb, p, undefined, options.reach);
  if (!hit) return { problem: 'Start a track on a pad, a via or another track.' };
  if (!hit.netName) return { problem: 'This copper has no net. Connect the pin in the schematic and synchronize the board first.' };
  const on = hit.layers.includes(layer) ? layer : hit.layers[0];
  const cls = resolveNetClass(hit.netName, rules, netGraph);
  const width = options.width ?? (options.pair && cls.diffPairWidth ? Math.max(cls.diffPairWidth, rules.minTrackWidth) : trackWidthForNet(hit.netName, rules, netGraph));
  const draft: RouteDraft = { netName: hit.netName, netId: hit.netId, layer: on, width, at: hit.point, tracks: [], vias: [] };
  if (options.pair) {
    const partner = diffPairPartner(hit.netName);
    const pad = partner && nearestPad(pcb, partner, on, hit.point);
    if (!pad) return { problem: `"${hit.netName}" is not half of a differential pair on this layer. Pairs are named like USB_DP and USB_DM, or CLK+ and CLK-.` };
    draft.pair = { netName: partner!, netId: pad.netId, at: pad.point, gap: Math.max(cls.diffPairGap ?? 0.2, cls.clearance, rules.minClearance) };
  }
  return { draft };
}

const asTracks = (segments: RouteSegment[], netName: string, netId: string, layer: PCBLayerId, width: number): PCBTrackSegment[] =>
  segments
    .filter((s) => Math.hypot(s.x2 - s.x1, s.y2 - s.y1) > 1e-6)
    .map((s) => ({ id: newId('trk'), netId, netName, layer, width, x1: s.x1, y1: s.y1, x2: s.x2, y2: s.y2 }));

/** Cuts a length off the start of a path */
function shorten(path: RouteSegment[], length: number): RouteSegment[] {
  const out = [...path];
  while (out.length > 0 && length > 0) {
    const s = out[0];
    const l = Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
    if (l > length) {
      const k = length / l;
      out[0] = { ...s, x1: s.x1 + (s.x2 - s.x1) * k, y1: s.y1 + (s.y2 - s.y1) * k };
      break;
    }
    if (out.length === 1) break;
    out.shift();
    length -= l;
  }
  return out;
}

const reversed = (path: RouteSegment[]): RouteSegment[] => path.map((s) => ({ x1: s.x2, y1: s.y2, x2: s.x1, y2: s.y1 })).reverse();

/**
 * Runs a path from a start point into its parallel course and out of it to an end point, at about 45
 * degrees. Pads are wider apart than the pair, so a square step would pass too close to the other pad.
 */
function joinDiagonally(from: Point2D, parallel: RouteSegment[], to: Point2D | null, spacing: number): RouteSegment[] {
  if (parallel.length === 0) return to ? [{ x1: from.x, y1: from.y, x2: to.x, y2: to.y }] : [];
  let path = parallel;
  const enter = (p: Point2D) => {
    const gap = Math.hypot(path[0].x1 - p.x, path[0].y1 - p.y);
    if (gap < 1e-6) return;
    if (gap > spacing * 0.05) path = shorten(path, gap);
    path = [{ x1: p.x, y1: p.y, x2: path[0].x1, y2: path[0].y1 }, ...path];
  };
  enter(from);
  if (!to) return path;
  path = reversed(path);
  enter(to);
  return reversed(path);
}

/** Tracks of the next leg, from where the draft ends to a point */
export function planLeg(draft: RouteDraft, to: Point2D, { mode, posture }: RouteOptions, pcb?: PCBData): { tracks: PCBTrackSegment[]; pairAt?: Point2D } {
  if (!draft.pair) return { tracks: asTracks(InteractiveRouter.computePath(draft.at, to, mode, posture), draft.netName, draft.netId, draft.layer, draft.width) };
  const { pair } = draft;
  const spacing = draft.width + pair.gap;
  const plan = DiffPairRouter.computeDiffPair(draft.at, pair.at, to, pair.gap, draft.width, posture);
  // The first segment only leads to the parallel path; it is replaced by a diagonal one below
  const lead = plan.nSegments[0];
  const parallel = lead && lead.x1 === pair.at.x && lead.y1 === pair.at.y && plan.nSegments.length > plan.pSegments.length ? plan.nSegments.slice(1) : plan.nSegments;
  // Arriving at a pad, the other half goes to its own pad next to it
  const landed = pcb && nearestPad(pcb, draft.netName, draft.layer, to);
  const near = landed && landed.distance < 0.05 && Math.hypot(to.x - draft.at.x, to.y - draft.at.y) > 0.1 ? nearestPad(pcb, pair.netName, draft.layer, to) : null;
  const goal = near && near.distance < 5 ? near.point : null;
  const segments = joinDiagonally(pair.at, parallel, goal, spacing);
  const last = segments[segments.length - 1];
  const pairAt: Point2D = last ? { x: last.x2, y: last.y2 } : pair.at;
  return {
    tracks: [...asTracks(plan.pSegments, draft.netName, draft.netId, draft.layer, draft.width), ...asTracks(segments, pair.netName, pair.netId, draft.layer, draft.width)],
    pairAt,
  };
}

function describe(v: CollisionViolation, netName: string): string {
  const other = v.obstacleNet && v.obstacleNet !== 'None' ? `"${v.obstacleNet}"` : 'copper without a net';
  if (v.obstacleType === 'edge') return v.distance < 0 ? 'The track would leave the board.' : `Only ${v.distance.toFixed(2)} mm to the board edge; ${v.requiredClearance.toFixed(2)} mm is required.`;
  if (v.obstacleType === 'keepout') return 'A keepout area does not allow copper here.';
  if (v.obstacleType === 'hole') return `Too close to a hole: ${Math.max(0, v.distance).toFixed(2)} mm, ${v.requiredClearance.toFixed(2)} mm is required.`;
  if (v.distance <= 0) return `"${netName}" would touch the ${v.obstacleType} of ${other}.`;
  return `Only ${v.distance.toFixed(2)} mm to the ${v.obstacleType} of ${other}; ${v.requiredClearance.toFixed(2)} mm is required.`;
}

/** Copper of the board and of the draft itself, for checking */
export function withDraft(pcb: PCBData, draft: Pick<RouteDraft, 'tracks' | 'vias'>): PCBData {
  return draft.tracks.length + draft.vias.length === 0 ? pcb : { ...pcb, tracks: [...pcb.tracks, ...draft.tracks], vias: [...pcb.vias, ...draft.vias] };
}

/** What is wrong with new tracks, or null when they keep every clearance */
export function trackProblem(tracks: PCBTrackSegment[], project: ApexProject, pcb = project.pcb, items?: CopperItem[]): string | null {
  const board = tracks.some((t) => t.netName !== tracks[0].netName) ? withDraft(pcb, { tracks, vias: [] }) : pcb;
  const copper = board === pcb && items ? items : collectCopperItems(board);
  for (const t of tracks) {
    const found = InteractiveRouter.checkCollisions([t], t.netName, t.layer, t.width, board, project.designRules, project.netGraph, copper);
    if (found.length > 0) return describe(found.reduce((a, b) => (b.distance < a.distance ? b : a)), t.netName);
  }
  return null;
}

export function viaProblem(via: PCBVia, project: ApexProject, pcb = project.pcb): string | null {
  const found = InteractiveRouter.checkViaCollisions(via, via.netName, pcb, project.designRules, project.netGraph);
  return found.length > 0 ? describe(found.reduce((a, b) => (b.distance < a.distance ? b : a)), via.netName) : null;
}

/** Adds a leg. Landing on copper of the same net ends the route. */
export function extendRoute(draft: RouteDraft, to: Point2D, options: RouteOptions & { reach: number }, project: ApexProject): RouteResult {
  const hit = connectionAt(project.pcb, to, draft.layer, options.reach);
  const landing = hit && hit.netName === draft.netName && Math.hypot(hit.point.x - draft.at.x, hit.point.y - draft.at.y) > 1e-6 ? hit : null;
  if (hit?.kind === 'pad' && hit.netName !== draft.netName) {
    return { problem: `"${draft.netName}" cannot end on a pad of ${hit.netName ? `"${hit.netName}"` : 'no net'}. That would be a short circuit.` };
  }
  const end = landing?.point ?? to;
  const { tracks, pairAt } = planLeg(draft, end, options, project.pcb);
  if (tracks.length === 0) return { draft, finished: false };
  const problem = trackProblem(tracks, project, withDraft(project.pcb, draft));
  if (problem) return { problem };
  return {
    draft: { ...draft, at: end, pair: draft.pair && pairAt ? { ...draft.pair, at: pairAt } : draft.pair, tracks: [...draft.tracks, ...tracks], previous: draft },
    finished: landing !== null,
  };
}

/** Goes to a point, places a via there and continues on another layer */
export function routeThroughVia(draft: RouteDraft, to: Point2D, layer: PCBLayerId, options: RouteOptions, project: ApexProject): RouteResult {
  if (draft.pair) return { problem: 'A differential pair stays on one layer. Finish it here and continue on the other side.' };
  const pcb = withDraft(project.pcb, draft);
  const { tracks } = planLeg(draft, to, options);
  const problem = tracks.length > 0 ? trackProblem(tracks, project, pcb) : null;
  if (problem) return { problem };
  const via: PCBVia = { ...createVia(project, to, draft.netName, draft.netId) };
  const blocked = viaProblem(via, project, pcb);
  if (blocked) return { problem: blocked };
  return { draft: { ...draft, layer, at: to, tracks: [...draft.tracks, ...tracks], vias: [...draft.vias, via], previous: draft }, finished: false };
}

export function createVia(project: ApexProject, at: Point2D, netName: string, netId: string): PCBVia {
  const copper = boardCopperLayers(project.pcb);
  return { id: newId('via'), netId, netName, x: at.x, y: at.y, ...viaForNet(netName, project.designRules, project.netGraph), startLayer: copper[0], endLayer: copper[copper.length - 1], type: 'through' };
}

/** Total length of the drafted tracks of one net */
export const draftLength = (tracks: PCBTrackSegment[], netName: string): number =>
  tracks.reduce((sum, t) => (t.netName === netName ? sum + Math.hypot(t.x2 - t.x1, t.y2 - t.y1) : sum), 0);
