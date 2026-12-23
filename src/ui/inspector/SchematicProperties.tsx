/** FLOZ ECA - Inspector for what is selected in the schematic, and for the sheet itself */

import React, { useMemo } from 'react';
import { AlertTriangle, Cable, CheckCircle2, Cpu, ExternalLink, FileText, Layers, Shapes, Tag, Zap } from 'lucide-react';
import { ApexProject, SchematicNetLabel, SchematicSheet, SchematicSymbolInstance } from '../../core/types';
import { SchematicItemKind, SelectedItem } from '../../core/selection';
import { NetConnectivitySolver } from '../../core/schematic/connectivity';
import { padNumbersForPin } from '../../core/pcb/pinMapping';
import { referenceProblem, renamePart, setPartField, setPartValue } from '../../core/schematic/partEdit';
import { mirrorItems, moveItems, rotateItems } from '../../core/schematic/sheetEdit';
import { footprintLibrary } from '../../services/libraries/footprintLibrary';
import { common, Heading, NumberField, Row, SelectField, Table, TextField } from './fields';

interface Props {
  project: ApexProject;
  selection: SelectedItem[];
  onUpdateProject: (updater: (prev: ApexProject) => ApexProject, actionName?: string) => void;
  onOpenFootprintAssignment?: (symbolId?: string) => void;
}

const BLUE = 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/20';
const AMBER = 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20';
const NAMES: Record<SchematicItemKind, [string, string]> = {
  symbol: ['part', 'parts'],
  wire: ['wire', 'wires'],
  junction: ['junction', 'junctions'],
  label: ['net label', 'net labels'],
  power: ['power symbol', 'power symbols'],
  noConnect: ['no-connect flag', 'no-connect flags'],
  bus: ['bus', 'buses'],
  busEntry: ['bus entry', 'bus entries'],
  text: ['text', 'texts'],
  sheet: ['sheet symbol', 'sheet symbols'],
};
/** Fields that the bill of materials has a column for */
const BOM_FIELDS = ['Manufacturer', 'MPN', 'Supplier', 'SKU'];

export const SchematicProperties: React.FC<Props> = ({ project, selection, onUpdateProject, onOpenFootprintAssignment }) => {
  const { sheets, activeSheetId } = project.schematic;
  const sheet = sheets.find((s) => s.id === activeSheetId) ?? sheets[0];
  const edit = (change: (s: SchematicSheet) => SchematicSheet, action: string) =>
    onUpdateProject((prev) => ({ ...prev, schematic: { ...prev.schematic, sheets: prev.schematic.sheets.map((s) => (s.id === sheet.id ? change(s) : s)) } }), action);

  const solved = useMemo(() => NetConnectivitySolver.solveProject(project.schematic), [project.schematic]);
  const kinds = [...new Set(selection.map((i) => i.kind as SchematicItemKind))];

  if (selection.length === 0) {
    return (
      <div className="space-y-2.5">
        <Heading icon={FileText} color={BLUE} title="Sheet" subtitle="Nothing is selected" />
        <TextField label="Name" value={sheet.title} check={(t) => (t.trim() ? null : 'A sheet needs a name.')} onCommit={(title) => edit((s) => ({ ...s, title }), 'Rename sheet')} />
        <div className="space-y-1">
          <Row label="Sheet">
            {sheets.indexOf(sheet) + 1} of {sheets.length}
          </Row>
          <Row label="Parts">{new Set(sheet.symbols.map((s) => s.reference)).size}</Row>
          <Row label="Wires">{sheet.wires.length}</Row>
          <Row label="Nets in the project">{Object.keys(solved.netGraph.nets).length}</Row>
        </div>
        <p className="text-[11px] text-cad-textMuted leading-relaxed">Select a part, wire or label to change it.</p>
      </div>
    );
  }

  if (kinds.length > 1) {
    return (
      <div className="space-y-2.5">
        <Heading icon={Shapes} color={BLUE} title={`${selection.length} items`} subtitle="Move, rotate, mirror or delete them together" />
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
      </div>
    );
  }

  const ids = new Set(selection.map((i) => i.id));
  const count = selection.length;
  switch (kinds[0]) {
    case 'symbol': {
      const symbols = sheet.symbols.filter((s) => ids.has(s.id));
      if (symbols.length === 1) return <SymbolProperties {...{ project, symbol: symbols[0], solved, selection, edit, onUpdateProject, onOpenFootprintAssignment }} />;
      if (symbols.length === 0) return null;
      const references = [...new Set(symbols.map((s) => s.reference))];
      return (
        <div className="space-y-2.5">
          <Heading icon={Cpu} color={BLUE} title={`${count} parts`} subtitle={references.join(', ')} />
          <TextField label="Value of all" value={common(symbols, (s) => s.value) ?? ''} placeholder="different" onCommit={(v) => onUpdateProject((prev) => references.reduce((p, r) => setPartValue(p, r, v), prev), 'Change values')} />
          <Row label="Footprint">{common(symbols, (s) => s.footprint) ?? 'different'}</Row>
        </div>
      );
    }

    case 'wire': {
      const nets = [...new Set([...ids].map((id) => solved.sheets.get(sheet.id)?.wireNets[id]).filter((n): n is string => !!n))];
      const net = nets.length === 1 ? solved.netGraph.nets[Object.keys(solved.netGraph.nets).find((k) => solved.netGraph.nets[k].name === nets[0]) ?? ''] : undefined;
      return (
        <div className="space-y-2.5">
          <Heading icon={Cable} color={BLUE} title={count === 1 ? 'Wire' : `${count} wires`} subtitle={nets.length === 0 ? 'no net' : nets.join(', ')} />
          {net && <Table title={`Pins on ${net.name}`} head={['Part', 'Pin', 'Name']} rows={net.pins.map((p) => ({ key: `${p.symbolId}_${p.pinNumber}`, cells: [p.symbolRef, p.pinNumber, p.pinName] }))} />}
        </div>
      );
    }

    case 'label': {
      const labels = sheet.labels.filter((l) => ids.has(l.id));
      if (labels.length === 0) return null;
      const change = (fn: Partial<SchematicNetLabel>) => edit((s) => ({ ...s, labels: s.labels.map((l) => (ids.has(l.id) ? { ...l, ...fn } : l)) }), 'Change label');
      return (
        <div className="space-y-2.5">
          <Heading icon={Tag} color={BLUE} title={count === 1 ? 'Net label' : `${count} net labels`} />
          <TextField label="Net name" value={common(labels, (l) => l.text) ?? ''} placeholder="different" check={(t) => (t.trim() ? null : 'A label needs a name.')} onCommit={(t) => change({ text: t.trim() })} />
          <SelectField
            label="Reach"
            value={common(labels, (l) => l.type)}
            options={[
              { value: 'local', label: 'Local: this sheet' },
              { value: 'global', label: 'Global: all sheets' },
              { value: 'hierarchical', label: 'Hierarchical: parent sheet' },
            ]}
            onCommit={(type) => change({ type: type as SchematicNetLabel['type'] })}
          />
        </div>
      );
    }

    case 'power': {
      const symbols = sheet.powerSymbols.filter((p) => ids.has(p.id));
      if (symbols.length === 0) return null;
      return (
        <div className="space-y-2.5">
          <Heading icon={Zap} color={AMBER} title={count === 1 ? 'Power symbol' : `${count} power symbols`} />
          <TextField
            label="Supply net"
            value={common(symbols, (p) => p.netName) ?? ''}
            placeholder="different"
            check={(t) => (t.trim() ? null : 'A power symbol needs a net.')}
            onCommit={(t) => edit((s) => ({ ...s, powerSymbols: s.powerSymbols.map((p) => (ids.has(p.id) ? { ...p, netName: t.trim() } : p)) }), 'Change supply')}
          />
        </div>
      );
    }

    case 'text': {
      const texts = sheet.texts.filter((t) => ids.has(t.id));
      if (texts.length === 0) return null;
      const change = (fn: Partial<SchematicSheet['texts'][number]>) => edit((s) => ({ ...s, texts: s.texts.map((t) => (ids.has(t.id) ? { ...t, ...fn } : t)) }), 'Change text');
      return (
        <div className="space-y-2.5">
          <Heading icon={FileText} color={BLUE} title={count === 1 ? 'Text' : `${count} texts`} />
          {count === 1 && <TextField label="Text" value={texts[0].text} check={(t) => (t.trim() ? null : 'Enter a text, or delete the item.')} onCommit={(text) => change({ text })} />}
          <NumberField label="Height (mm)" value={common(texts, (t) => t.fontSize)} min={0.5} max={50} onCommit={(fontSize) => change({ fontSize })} />
        </div>
      );
    }

    case 'bus': {
      const buses = (sheet.buses ?? []).filter((b) => ids.has(b.id));
      if (buses.length === 0) return null;
      return (
        <div className="space-y-2.5">
          <Heading icon={Layers} color={BLUE} title={count === 1 ? 'Bus' : `${count} bus lines`} />
          <TextField label="Name" value={common(buses, (b) => b.name ?? '') ?? ''} onCommit={(name) => edit((s) => ({ ...s, buses: (s.buses ?? []).map((b) => (ids.has(b.id) ? { ...b, name } : b)) }), 'Name bus')} />
        </div>
      );
    }

    default:
      return <Heading icon={Shapes} color={BLUE} title={`${count} ${NAMES[kinds[0]][count === 1 ? 0 : 1]}`} />;
  }
};

interface SymbolProps extends Omit<Props, 'selection'> {
  symbol: SchematicSymbolInstance;
  selection: SelectedItem[];
  solved: ReturnType<typeof NetConnectivitySolver.solveProject>;
  edit: (change: (s: SchematicSheet) => SchematicSheet, action: string) => void;
}

const SymbolProperties: React.FC<SymbolProps> = ({ project, symbol, selection, solved, edit, onUpdateProject, onOpenFootprintAssignment }) => {
  const footprint = symbol.footprint ? footprintLibrary.getFootprint(symbol.footprint) : undefined;
  const padsOf = (pin: SchematicSymbolInstance['pins'][number]) => (footprint ? padNumbersForPin(pin, footprint.id, footprint.pads) : []);
  const unmatched = footprint ? symbol.pins.filter((p) => padsOf(p).length === 0) : [];
  const netOf = (number: string) => solved.pins.find((p) => p.symbolId === symbol.id && p.pinNumber === number)?.netName;
  const units = project.schematic.sheets.flatMap((s) => s.symbols).filter((s) => s.reference === symbol.reference).length;
  const { reference } = symbol;

  return (
    <div className="space-y-2.5">
      <Heading icon={Cpu} color={BLUE} title={`${reference}${symbol.unitSuffix ?? ''}`} subtitle={symbol.symbolDefId} />
      <TextField label="Reference" value={reference} check={(t) => referenceProblem(project, reference, t)} onCommit={(t) => onUpdateProject((prev) => renamePart(prev, reference, t), `Rename ${reference} to ${t}`)} />
      <TextField label="Value" value={symbol.value} onCommit={(t) => onUpdateProject((prev) => setPartValue(prev, reference, t), `Change value of ${reference}`)} />
      {units > 1 && <Row label="Units placed">{units}</Row>}

      <div className="space-y-1.5 pt-2 border-t border-cad-border">
        <div className="flex items-center justify-between text-[11px] text-cad-textMuted">
          <span className="flex items-center gap-1.5">
            <Layers size={13} className="text-amber-500" /> PCB footprint
          </span>
        </div>
        <div className="bg-cad-inputBg border border-cad-inputBorder rounded-xs p-2 text-[11px] font-mono space-y-1">
          <div className="text-cad-text break-all">{symbol.footprint || <span className="text-amber-600 dark:text-amber-400">None assigned. The usual package for this part is used.</span>}</div>
          {symbol.footprint && !footprint && (
            <div className="flex items-start gap-1 text-red-600 dark:text-red-400">
              <AlertTriangle size={11} className="mt-0.5 shrink-0" /> This footprint is not in the library.
            </div>
          )}
          {footprint && (
            <div className={`flex items-start gap-1 border-t border-cad-border pt-1 ${unmatched.length === 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}`}>
              {unmatched.length === 0 ? <CheckCircle2 size={11} className="mt-0.5 shrink-0" /> : <AlertTriangle size={11} className="mt-0.5 shrink-0" />}
              <span>{unmatched.length === 0 ? `Every pin has a pad (${symbol.pins.length} pins, ${footprint.pads.length} pads)` : `No pad for pin ${unmatched.map((p) => p.number).join(', ')}`}</span>
            </div>
          )}
        </div>
        {onOpenFootprintAssignment && (
          <button onClick={() => onOpenFootprintAssignment(symbol.id)} className="w-full py-1 bg-blue-600 hover:bg-blue-500 text-white rounded-xs text-xs font-medium flex items-center justify-center gap-1.5">
            Change footprint <ExternalLink size={11} />
          </button>
        )}
      </div>

      <Table
        title="Pins"
        head={['Pin', 'Name', 'Pad', 'Net']}
        rows={symbol.pins.map((pin) => ({ key: pin.id, cells: [pin.number, pin.name, footprint ? padsOf(pin).join(', ') || <span className="text-amber-600 dark:text-amber-400">none</span> : '-', netOf(pin.number) || <span className="text-cad-textMuted">none</span>] }))}
      />

      <div className="grid grid-cols-2 gap-2">
        {BOM_FIELDS.map((name) => (
          <TextField key={name} label={name} value={symbol.fields?.[name] ?? ''} onCommit={(v) => onUpdateProject((prev) => setPartField(prev, reference, name, v), `Change ${name} of ${reference}`)} />
        ))}
      </div>

      <div className="grid grid-cols-2 gap-2 pt-2 border-t border-cad-border">
        <NumberField label="X (mm)" value={symbol.x} onCommit={(x) => edit((s) => moveItems(s, selection, x - symbol.x, 0), 'Move')} />
        <NumberField label="Y (mm)" value={symbol.y} onCommit={(y) => edit((s) => moveItems(s, selection, 0, y - symbol.y), 'Move')} />
        <SelectField
          label="Angle"
          value={String(symbol.rotation)}
          options={['0', '90', '180', '270'].map((v) => ({ value: v, label: `${v}°` }))}
          onCommit={(v) => {
            const turns = (((Number(v) - symbol.rotation) / 90) % 4 + 4) % 4;
            edit((s) => Array.from({ length: turns }).reduce<SchematicSheet>((acc) => rotateItems(acc, selection), s), 'Rotate');
          }}
        />
        <SelectField label="Mirrored" value={symbol.mirrorX ? 'yes' : 'no'} options={['no', 'yes']} onCommit={() => edit((s) => mirrorItems(s, selection), 'Mirror')} />
      </div>
    </div>
  );
};
