/** FLOZ ECA - Inspector for what is selected on the board, and for the board itself */

import React, { useMemo } from 'react';
import { Ban, CircleDot, Layers, Lock, Move3d, Route, RotateCw, Ruler, Shapes, Square, Type, Unlock } from 'lucide-react';
import { ApexProject, PCBData, PCBFootprintInstance, PCBLayerId, PCBTrackSegment, PCBVia, PCBZone } from '../../core/types';
import { BoardItemKind, SelectedItem } from '../../core/selection';
import { polygonArea } from '../../core/geometry/shapes';
import { boardCopperLayers, normalizeNet } from '../../core/pcb/boardItems';
import { boardBounds, flipBoardItems, moveBoardItems, rotateBoardItems } from '../../core/pcb/boardEdit';
import { LayerManagerUtils } from '../../core/pcb/layers';
import { ZoneEngine } from '../../core/pcb/zoneEngine';
import { referenceProblem, renamePart, setPartValue } from '../../core/schematic/partEdit';
import { CheckField, common, Heading, NumberField, Row, SelectField, Table, TextField } from './fields';

interface Props {
  project: ApexProject;
  selection: SelectedItem[];
  onUpdateProject: (updater: (prev: ApexProject) => ApexProject, actionName?: string) => void;
}

const COLORS = {
  part: 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20',
  copper: 'bg-orange-500/10 text-orange-600 dark:text-orange-400 border-orange-500/20',
  other: 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/20',
};
const NAMES: Record<BoardItemKind, [string, string]> = {
  footprint: ['part', 'parts'],
  track: ['track', 'tracks'],
  via: ['via', 'vias'],
  zone: ['zone', 'zones'],
  keepout: ['keepout', 'keepouts'],
  graphic: ['drawing', 'drawings'],
  boardText: ['text', 'texts'],
  dimension: ['dimension', 'dimensions'],
};
const button = 'px-2 py-1 bg-cad-subpanel hover:bg-cad-surfaceHover border border-cad-border rounded-xs text-cad-text flex items-center justify-center gap-1 text-[11px] font-medium transition-colors';

export const BoardProperties: React.FC<Props> = ({ project, selection, onUpdateProject }) => {
  const { pcb } = project;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- follows only these values on purpose
  const copper = useMemo(() => boardCopperLayers(pcb), [pcb.stackup]);
  const nets = useMemo(() => {
    const names = new Set<string>(Object.keys(project.netGraph?.nets ?? {}));
    pcb.footprints.forEach((fp) => fp.pads.forEach((p) => names.add(normalizeNet(p.netName))));
    names.delete('');
    return [...names].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }, [project.netGraph, pcb.footprints]);

  /** Changes the board and fills its copper areas again */
  const edit = (change: (b: PCBData) => PCBData, action: string) =>
    onUpdateProject((prev) => {
      const next = change(prev.pcb);
      if (next === prev.pcb) return prev;
      return { ...prev, pcb: next.zones.some((z) => z.isFilled) ? ZoneEngine.refillAllZones(next, prev.designRules, prev.netGraph) : next };
    }, action);
  const netIdOf = (name: string) => project.netGraph?.nets?.[name]?.id ?? '';
  const ids = new Set(selection.map((i) => i.id));
  const kinds = [...new Set(selection.map((i) => i.kind as BoardItemKind))];

  if (selection.length === 0) return <BoardSummary pcb={pcb} />;

  if (kinds.length > 1) {
    return (
      <div className="space-y-2.5">
        <Heading icon={Shapes} color={COLORS.other} title={`${selection.length} items`} subtitle="Move, rotate, flip or delete them together" />
        <div className="space-y-1">
          {kinds.map((k) => {
            const n = selection.filter((i) => i.kind === k).length;
            return (
              <Row key={k} label={NAMES[k][n === 1 ? 0 : 1]}>
                {n}
              </Row>
            );
          })}
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          <button className={button} onClick={() => edit((b) => rotateBoardItems(b, selection), 'Rotate')}>
            <RotateCw size={12} /> Rotate 90°
          </button>
          <button className={button} onClick={() => edit((b) => flipBoardItems(b, selection), 'Flip to the other side')}>
            Flip side
          </button>
        </div>
      </div>
    );
  }

  const count = selection.length;
  switch (kinds[0]) {
    case 'footprint': {
      const parts = pcb.footprints.filter((f) => ids.has(f.id));
      if (parts.length === 0) return null;
      const one = parts.length === 1 ? parts[0] : null;
      const locked = parts.every((f) => f.locked);
      const change = (fn: (f: PCBFootprintInstance) => PCBFootprintInstance, action: string) => edit((b) => ({ ...b, footprints: b.footprints.map((f) => (ids.has(f.id) ? fn(f) : f)) }), action);
      return (
        <div className="space-y-2.5">
          <Heading icon={Layers} color={COLORS.part} title={one ? one.reference : `${count} parts`} subtitle={one ? one.value : parts.map((f) => f.reference).join(', ')}>
            <button
              onClick={() => change((f) => ({ ...f, locked: !locked }), locked ? 'Unlock part' : 'Lock part')}
              title={locked ? 'Unlock' : 'Lock in place'}
              aria-label={locked ? 'Unlock' : 'Lock in place'}
              aria-pressed={locked}
              className={`p-1 rounded-xs ${locked ? 'text-amber-600 dark:text-amber-400 bg-amber-500/15' : 'text-cad-textMuted hover:text-cad-text hover:bg-cad-surfaceHover'}`}
            >
              {locked ? <Lock size={13} /> : <Unlock size={13} />}
            </button>
          </Heading>
          {one && (
            <>
              <TextField label="Reference" value={one.reference} check={(t) => referenceProblem(project, one.reference, t)} onCommit={(t) => onUpdateProject((prev) => renamePart(prev, one.reference, t), `Rename ${one.reference} to ${t}`)} />
              <TextField label="Value" value={one.value} onCommit={(t) => onUpdateProject((prev) => setPartValue(prev, one.reference, t), `Change value of ${one.reference}`)} />
              <Row label="Footprint">{one.footprintDefId}</Row>
            </>
          )}
          <SelectField
            label="Side"
            value={common(parts, (f) => f.layer)}
            disabled={locked}
            options={[
              { value: 'F.Cu', label: 'Top (F.Cu)' },
              { value: 'B.Cu', label: 'Bottom (B.Cu)' },
            ]}
            onCommit={(side) => edit((b) => parts.filter((f) => f.layer !== side).reduce((acc, f) => flipBoardItems(acc, [{ kind: 'footprint', id: f.id }]), b), 'Change side')}
          />
          {one && (
            <div className="grid grid-cols-3 gap-2">
              <NumberField label="X (mm)" value={one.x} disabled={locked} onCommit={(x) => edit((b) => moveBoardItems(b, selection, x - one.x, 0), 'Move')} />
              <NumberField label="Y (mm)" value={one.y} disabled={locked} onCommit={(y) => edit((b) => moveBoardItems(b, selection, 0, y - one.y), 'Move')} />
              <NumberField label="Angle (°)" value={one.rotation} disabled={locked} onCommit={(r) => edit((b) => rotateBoardItems(b, selection, r - one.rotation), 'Rotate')} />
            </div>
          )}
          <button disabled={locked} className={`${button} w-full disabled:opacity-50`} onClick={() => edit((b) => rotateBoardItems(b, selection), 'Rotate')}>
            <RotateCw size={12} /> Rotate 90° clockwise
          </button>
          {one && <Table title="Pads" head={['Pad', 'Type', 'Net']} rows={one.pads.map((p) => ({ key: p.id, cells: [p.number || '-', p.type.replace('_', ' '), normalizeNet(p.netName) || <span className="text-cad-textMuted">none</span>] }))} />}
        </div>
      );
    }

    case 'track': {
      const tracks = pcb.tracks.filter((t) => ids.has(t.id));
      if (tracks.length === 0) return null;
      const change = (fn: (t: PCBTrackSegment) => PCBTrackSegment, action: string) => edit((b) => ({ ...b, tracks: b.tracks.map((t) => (ids.has(t.id) ? fn(t) : t)) }), action);
      const net = common(tracks, (t) => normalizeNet(t.netName));
      const ofNet = net ? pcb.tracks.filter((t) => normalizeNet(t.netName) === net) : [];
      const length = (list: PCBTrackSegment[]) => list.reduce((n, t) => n + Math.hypot(t.x2 - t.x1, t.y2 - t.y1), 0);
      return (
        <div className="space-y-2.5">
          <Heading icon={Route} color={COLORS.copper} title={count === 1 ? 'Track' : `${count} tracks`} subtitle={net === null ? 'different nets' : net || 'no net'} />
          <NumberField label="Width (mm)" value={common(tracks, (t) => t.width)} min={project.designRules.minTrackWidth} max={25} onCommit={(width) => change((t) => ({ ...t, width }), 'Change track width')} />
          {ofNet.length > tracks.length && common(tracks, (t) => t.width) !== null && (
            <button
              className={`${button} w-full`}
              onClick={() => edit((b) => ({ ...b, tracks: b.tracks.map((t) => (normalizeNet(t.netName) === net ? { ...t, width: tracks[0].width } : t)) }), `Set width of ${net}`)}
            >
              Use this width for all {ofNet.length} tracks of {net}
            </button>
          )}
          <SelectField label="Layer" value={common(tracks, (t) => t.layer)} options={copper} onCommit={(layer) => change((t) => ({ ...t, layer: layer as PCBLayerId }), 'Change track layer')} />
          <SelectField label="Net" value={net} options={nets} onCommit={(n) => change((t) => ({ ...t, netName: n, netId: netIdOf(n) }), 'Change net of track')} />
          <CheckField label="Locked" checked={tracks.every((t) => t.locked)} onCommit={(on) => change((t) => ({ ...t, locked: on }), on ? 'Lock track' : 'Unlock track')} />
          <div className="space-y-1 pt-1 border-t border-cad-border">
            {count === 1 && (
              <>
                <Row label="Start">
                  {tracks[0].x1.toFixed(3)}, {tracks[0].y1.toFixed(3)}
                </Row>
                <Row label="End">
                  {tracks[0].x2.toFixed(3)}, {tracks[0].y2.toFixed(3)}
                </Row>
              </>
            )}
            <Row label="Length">{length(tracks).toFixed(3)} mm</Row>
            {net && <Row label={`All of ${net}`}>{length(ofNet).toFixed(2)} mm</Row>}
          </div>
        </div>
      );
    }

    case 'via': {
      const vias = pcb.vias.filter((v) => ids.has(v.id));
      if (vias.length === 0) return null;
      const one = vias.length === 1 ? vias[0] : null;
      const change = (fn: (v: PCBVia) => PCBVia, action: string) => edit((b) => ({ ...b, vias: b.vias.map((v) => (ids.has(v.id) ? fn(v) : v)) }), action);
      const net = common(vias, (v) => normalizeNet(v.netName));
      const ring = common(vias, (v) => Math.round((v.diameter - v.drillDiameter) * 5000) / 10000);
      const largestDrill = Math.max(...vias.map((v) => v.drillDiameter));
      const smallest = Math.min(...vias.map((v) => v.diameter));
      return (
        <div className="space-y-2.5">
          <Heading icon={CircleDot} color={COLORS.part} title={count === 1 ? 'Via' : `${count} vias`} subtitle={net === null ? 'different nets' : net || 'no net'} />
          <div className="grid grid-cols-2 gap-2">
            <NumberField label="Diameter (mm)" value={common(vias, (v) => v.diameter)} min={Math.max(project.designRules.minViaDiameter, Math.round((largestDrill + 2 * project.designRules.minAnnularRing) * 1000) / 1000)} max={10} onCommit={(diameter) => change((v) => ({ ...v, diameter }), 'Change via size')} />
            <NumberField label="Drill (mm)" value={common(vias, (v) => v.drillDiameter)} min={project.designRules.minDrillDiameter} max={Math.round((smallest - 2 * project.designRules.minAnnularRing) * 1000) / 1000} onCommit={(drillDiameter) => change((v) => ({ ...v, drillDiameter }), 'Change via drill')} />
          </div>
          {one && (
            <div className="grid grid-cols-2 gap-2">
              <NumberField label="X (mm)" value={one.x} disabled={one.locked} onCommit={(x) => edit((b) => moveBoardItems(b, selection, x - one.x, 0), 'Move')} />
              <NumberField label="Y (mm)" value={one.y} disabled={one.locked} onCommit={(y) => edit((b) => moveBoardItems(b, selection, 0, y - one.y), 'Move')} />
            </div>
          )}
          <SelectField label="Net" value={net} options={nets} onCommit={(n) => change((v) => ({ ...v, netName: n, netId: netIdOf(n) }), 'Change net of via')} />
          <CheckField label="Locked" checked={vias.every((v) => v.locked)} onCommit={(on) => change((v) => ({ ...v, locked: on }), on ? 'Lock via' : 'Unlock via')} />
          <div className="space-y-1 pt-1 border-t border-cad-border">
            {one && (
              <Row label="Layers">
                {one.type === 'through' ? `through (${copper[0]} to ${copper[copper.length - 1]})` : `${one.type} (${one.startLayer} to ${one.endLayer})`}
              </Row>
            )}
            {ring !== null && <Row label="Annular ring">{ring.toFixed(3)} mm</Row>}
          </div>
        </div>
      );
    }

    case 'zone': {
      const zones = pcb.zones.filter((z) => ids.has(z.id));
      if (zones.length === 0) return null;
      const change = (fn: Partial<PCBZone>, action = 'Change zone') => edit((b) => ({ ...b, zones: b.zones.map((z) => (ids.has(z.id) ? { ...z, ...fn } : z)) }), action);
      const net = common(zones, (z) => normalizeNet(z.netName));
      const filled = zones.reduce((n, z) => n + (z.isFilled ? (z.filledPolygons ?? []).reduce((a, p) => a + Math.abs(polygonArea(p)), 0) : 0), 0);
      const number = (label: string, key: 'clearance' | 'minWidth' | 'thermalReliefGap' | 'thermalReliefWidth', min = 0) => (
        <NumberField label={label} value={common(zones, (z) => z[key])} min={min} max={10} onCommit={(v) => change({ [key]: v })} />
      );
      return (
        <div className="space-y-2.5">
          <Heading icon={Square} color={COLORS.other} title={count === 1 ? 'Copper zone' : `${count} copper zones`} subtitle={net === null ? 'different nets' : net || 'no net'} />
          <SelectField label="Net" value={net} options={nets} onCommit={(n) => change({ netName: n, netId: netIdOf(n) }, 'Change net of zone')} />
          <SelectField label="Layer" value={common(zones, (z) => z.layer)} options={copper} onCommit={(layer) => change({ layer: layer as PCBLayerId }, 'Change zone layer')} />
          <div className="grid grid-cols-2 gap-2">
            {number('Clearance (mm)', 'clearance')}
            {number('Minimum width (mm)', 'minWidth', 0.05)}
            {number('Thermal gap (mm)', 'thermalReliefGap')}
            {number('Spoke width (mm)', 'thermalReliefWidth', 0.1)}
            <NumberField label="Priority" value={common(zones, (z) => z.priority)} min={0} max={999} onCommit={(p) => change({ priority: Math.round(p) })} />
          </div>
          <CheckField label="Keep copper that is not connected" checked={zones.every((z) => z.keepIslands)} onCommit={(keepIslands) => change({ keepIslands })} />
          <CheckField
            label="Filled"
            checked={zones.every((z) => z.isFilled)}
            onCommit={(on) =>
              onUpdateProject((prev) => {
                if (on) {
                  const all = { ...prev.pcb, zones: prev.pcb.zones.map((z) => (ids.has(z.id) ? { ...z, isFilled: true } : z)) };
                  return { ...prev, pcb: ZoneEngine.refillAllZones(all, prev.designRules, prev.netGraph) };
                }
                return { ...prev, pcb: { ...prev.pcb, zones: prev.pcb.zones.map((z) => (ids.has(z.id) ? { ...z, isFilled: false, filledPolygons: undefined } : z)) } };
              }, on ? 'Fill zone' : 'Remove zone fill')
            }
          />
          <Row label="Copper area">{filled.toFixed(1)} mm²</Row>
        </div>
      );
    }

    case 'keepout': {
      const areas = pcb.keepouts.filter((k) => ids.has(k.id));
      if (areas.length === 0) return null;
      const change = (fn: Partial<PCBData['keepouts'][number]>) => edit((b) => ({ ...b, keepouts: b.keepouts.map((k) => (ids.has(k.id) ? { ...k, ...fn } : k)) }), 'Change keepout');
      return (
        <div className="space-y-2.5">
          <Heading icon={Ban} color={COLORS.copper} title={count === 1 ? 'Keepout area' : `${count} keepout areas`} />
          <SelectField label="Layer" value={common(areas, (k) => k.layer)} options={['All', ...copper]} onCommit={(layer) => change({ layer: layer as PCBLayerId | 'All' })} />
          <CheckField label="No tracks" checked={areas.every((k) => k.noTracks)} onCommit={(noTracks) => change({ noTracks })} />
          <CheckField label="No vias" checked={areas.every((k) => k.noVias)} onCommit={(noVias) => change({ noVias })} />
          <CheckField label="No copper zones" checked={areas.every((k) => k.noCopperPour)} onCommit={(noCopperPour) => change({ noCopperPour })} />
          <CheckField label="No parts" checked={areas.every((k) => k.noComponents)} onCommit={(noComponents) => change({ noComponents })} />
        </div>
      );
    }

    case 'boardText': {
      const texts = pcb.texts.filter((t) => ids.has(t.id));
      if (texts.length === 0) return null;
      const one = texts.length === 1 ? texts[0] : null;
      const change = (fn: Partial<PCBData['texts'][number]>) => edit((b) => ({ ...b, texts: b.texts.map((t) => (ids.has(t.id) ? { ...t, ...fn } : t)) }), 'Change text');
      return (
        <div className="space-y-2.5">
          <Heading icon={Type} color={COLORS.other} title={one ? 'Text' : `${count} texts`} subtitle={one?.text} />
          {one && <TextField label="Text" value={one.text} check={(t) => (t.trim() ? null : 'Enter a text, or delete the item.')} onCommit={(text) => change({ text })} />}
          <SelectField label="Layer" value={common(texts, (t) => t.layer)} options={['F.Silkscreen', 'B.Silkscreen', 'F.Cu', 'B.Cu', 'F.Fab', 'B.Fab', 'Dwgs.User']} onCommit={(layer) => change({ layer: layer as PCBLayerId, mirror: layer.startsWith('B.') })} />
          <div className="grid grid-cols-2 gap-2">
            <NumberField label="Height (mm)" value={common(texts, (t) => t.fontSize)} min={0.3} max={50} onCommit={(fontSize) => change({ fontSize })} />
            <NumberField label="Line width (mm)" value={common(texts, (t) => t.strokeWidth)} min={0.05} max={5} onCommit={(strokeWidth) => change({ strokeWidth })} />
            <NumberField label="Angle (°)" value={common(texts, (t) => t.rotation)} onCommit={(r) => change({ rotation: ((r % 360) + 360) % 360 })} />
          </div>
        </div>
      );
    }

    case 'dimension': {
      const d = pcb.dimensions.find((i) => ids.has(i.id));
      if (!d) return null;
      return (
        <div className="space-y-2.5">
          <Heading icon={Ruler} color={COLORS.other} title={count === 1 ? 'Dimension' : `${count} dimensions`} />
          {count === 1 && (
            <>
              <Row label="Length">{Math.hypot(d.x2 - d.x1, d.y2 - d.y1).toFixed(3)} mm</Row>
              <NumberField label="Offset of the line (mm)" value={d.offset} onCommit={(offset) => edit((b) => ({ ...b, dimensions: b.dimensions.map((i) => (i.id === d.id ? { ...i, offset } : i)) }), 'Change dimension')} />
            </>
          )}
        </div>
      );
    }

    default: {
      const g = pcb.graphics[Number(selection[0].id)];
      return (
        <div className="space-y-2.5">
          <Heading icon={Shapes} color={COLORS.other} title={count === 1 ? 'Drawing' : `${count} drawings`} />
          {count === 1 && g && (
            <>
              <Row label="Kind">{g.type}</Row>
              <Row label="Layer">{g.layer}</Row>
            </>
          )}
        </div>
      );
    }
  }
};

const BoardSummary: React.FC<{ pcb: PCBData }> = ({ pcb }) => {
  const box = boardBounds(pcb);
  const area = pcb.boardOutline.length >= 3 ? Math.abs(polygonArea(pcb.boardOutline)) : 0;
  const copper = boardCopperLayers(pcb);
  const top = pcb.footprints.filter((f) => f.layer === 'F.Cu').length;
  return (
    <div className="space-y-2.5">
      <Heading icon={Move3d} color={COLORS.other} title="Board" subtitle="Nothing is selected" />
      <div className="space-y-1">
        <Row label="Size">{area > 0 ? `${(box.maxX - box.minX).toFixed(2)} x ${(box.maxY - box.minY).toFixed(2)} mm` : 'no outline'}</Row>
        {area > 0 && <Row label="Area">{(area / 100).toFixed(2)} cm²</Row>}
        <Row label="Copper layers">{copper.map((l) => LayerManagerUtils.getMetadata(l).id).join(', ')}</Row>
        <Row label="Parts">
          {top} top, {pcb.footprints.length - top} bottom
        </Row>
        <Row label="Tracks">{pcb.tracks.length}</Row>
        <Row label="Vias">{pcb.vias.length}</Row>
        <Row label="Copper zones">{pcb.zones.length}</Row>
      </div>
      <p className="text-[11px] text-cad-textMuted leading-relaxed">Select a part, track, via or zone to change it. Size, layers and rules are under Board Setup.</p>
    </div>
  );
};
