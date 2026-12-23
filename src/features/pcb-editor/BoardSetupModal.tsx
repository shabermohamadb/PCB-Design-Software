/**
 * FLOZ ECA - Board Setup & Physical Stackup Dialog
 * Multi-tab engineering setup for Physical Stackup, Board Finish, Solder Mask, Design Rules & Net Classes.
 */

import React, { useState } from 'react';
import {
  ApexProject,
  StackupLayer,
  BoardFinish,
  NetClass,
  DesignRules,
  PCBLayerId,
} from '@core/types';
import { MASK_COLORS, SILKSCREEN_COLORS } from '@core/pcb/boardColors';
import { boardCopperLayers } from '@core/pcb/boardItems';
import { NumberField } from '../../ui/inspector/fields';
import { ProjectMigrationAdapter } from '@core/migrationAdapter';
import {
  Settings,
  Layers,
  Palette,
  ShieldCheck,
  Plus,
  Trash2,
  Check,
  X,
  Sliders,
} from 'lucide-react';
import { Dialog } from '../../ui/Dialog';

interface Props {
  project: ApexProject;
  onClose: () => void;
  onSave: (updater: (prev: ApexProject) => ApexProject, actionName?: string) => void;
}

export const BoardSetupModal: React.FC<Props> = ({ project, onClose, onSave }) => {
  const [activeTab, setActiveTab] = useState<'stackup' | 'finish' | 'netclasses' | 'constraints'>('stackup');

  // Local draft state
  const [stackup, setStackup] = useState<StackupLayer[]>(
    project.pcb.stackup && project.pcb.stackup.length > 0
      ? project.pcb.stackup
      : ProjectMigrationAdapter.createDefaultStackup(2)
  );

  const [boardFinish, setBoardFinish] = useState<BoardFinish>(project.pcb.boardFinish || 'hasl_lead_free');
  const [solderMaskColor, setSolderMaskColor] = useState<string>(project.pcb.solderMaskColor || '#15803d');
  const [silkscreenColor, setSilkscreenColor] = useState<string>(project.pcb.silkscreenColor || '#ffffff');

  const [netClasses, setNetClasses] = useState<Record<string, NetClass>>(
    project.designRules.customNetClasses || {
      Power: {
        name: 'Power',
        description: 'Power and Ground Rails (VCC, GND)',
        clearance: 0.3,
        trackWidth: 0.6,
        viaDiameter: 1.0,
        viaDrill: 0.5,
      },
      HighSpeed: {
        name: 'HighSpeed',
        description: 'Controlled impedance & high speed data',
        clearance: 0.15,
        trackWidth: 0.15,
        viaDiameter: 0.7,
        viaDrill: 0.35,
        diffPairWidth: 0.15,
        diffPairGap: 0.2,
      },
    }
  );

  const [defaultNetClass, setDefaultNetClass] = useState<NetClass>(project.designRules.defaultNetClass);
  const [rules, setRules] = useState<DesignRules>(project.designRules);
  const [newClass, setNewClass] = useState('');
  const nets = Object.keys(project.netGraph?.nets ?? {}).sort();
  const [classOfNet, setClassOfNet] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(project.netGraph?.nets ?? {}).map(([name, net]) => [name, net.netClass || 'Default'])));

  const classField = (name: string, nc: NetClass, change: (next: NetClass) => void, remove?: () => void) => (
    <div key={name} className="p-3 bg-cad-subpanel rounded-lg border border-cad-border space-y-2">
      <div className="flex justify-between items-center gap-3">
        <span className="font-bold text-xs text-blue-600 dark:text-blue-400 font-mono">{name}</span>
        <span className="text-[11px] text-cad-textMuted flex-1 text-right truncate">{nc.description}</span>
        {remove && (
          <button type="button" onClick={remove} aria-label={`Remove class ${name}`} title="Remove this class. Its nets go back to Default." className="p-1 rounded-xs text-cad-textMuted hover:text-red-500">
            <Trash2 size={12} />
          </button>
        )}
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <NumberField label="Clearance (mm)" value={nc.clearance} min={0.01} max={20} onCommit={(clearance) => change({ ...nc, clearance })} />
        <NumberField label="Track width (mm)" value={nc.trackWidth} min={0.01} max={50} onCommit={(trackWidth) => change({ ...nc, trackWidth })} />
        <NumberField label="Via diameter (mm)" value={nc.viaDiameter} min={0.1} max={10} onCommit={(viaDiameter) => change({ ...nc, viaDiameter })} />
        <NumberField label="Via drill (mm)" value={nc.viaDrill} min={0.05} max={10} onCommit={(viaDrill) => change({ ...nc, viaDrill })} />
      </div>
    </div>
  );

  const totalThickness = stackup.reduce((acc, l) => acc + l.thicknessMm, 0);

  const handleApply = () => {
    onSave((prev) => ({
      ...prev,
      pcb: {
        ...prev.pcb,
        stackup,
        boardFinish,
        solderMaskColor,
        silkscreenColor,
        boardThickness: totalThickness,
      },
      designRules: {
        ...rules,
        defaultNetClass,
        customNetClasses: netClasses,
      },
      netGraph: { ...prev.netGraph, nets: Object.fromEntries(Object.entries(prev.netGraph.nets).map(([name, net]) => [name, { ...net, netClass: classOfNet[name] ?? net.netClass }])) },
    }), 'Update Board Setup');

    onClose();
  };

  const setLayerPreset = (layers: 1 | 2 | 4 | 6 | 8, isFlex = false) => setStackup(ProjectMigrationAdapter.createDefaultStackup(layers, isFlex));

  // Copper on layers that the new stackup no longer has would be left out of the exports
  const kept = boardCopperLayers({ stackup });
  const orphaned = (items: Array<{ layer: PCBLayerId }>) => items.filter((i) => i.layer.endsWith('.Cu') && !kept.includes(i.layer)).length;
  const lost = [
    [orphaned(project.pcb.tracks), 'track'],
    [orphaned(project.pcb.zones), 'copper zone'],
    [orphaned(project.pcb.footprints), 'part'],
  ].filter(([n]) => n) as Array<[number, string]>;
  const lostText = lost.map(([n, what]) => `${n} ${what}${n === 1 ? '' : 's'}`).join(' and ');
  const invalid =
    !(totalThickness > 0) || stackup.some((l) => !(l.thicknessMm >= 0)) || [defaultNetClass, ...Object.values(netClasses)].some((c) => c.viaDrill >= c.viaDiameter)
      ? 'A via needs a drill smaller than its diameter, and every layer a thickness.'
      : null;

  return (
    <Dialog labelledBy="board-setup-title" onClose={onClose} className="select-none">
      <div className="bg-cad-panel border border-cad-border rounded-sm shadow-xl w-full max-w-4xl max-h-[85vh] flex flex-col overflow-hidden text-cad-text animate-in fade-in zoom-in-95 duration-100">
        {/* Modal Header */}
        <div className="h-9 bg-cad-header border-b border-cad-border px-3.5 flex items-center justify-between shrink-0">
          <div className="flex items-center space-x-2">
            <Settings size={15} className="text-blue-600 dark:text-blue-400" />
            <h2 id="board-setup-title" className="font-semibold text-xs sm:text-sm text-cad-textHeading">
              Board Setup &amp; Fabrication Constraints
            </h2>
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="p-1 hover:bg-cad-surfaceHover rounded-xs text-cad-textMuted hover:text-cad-text transition-colors duration-fast focus-visible:outline-none"
          >
            <X size={15} />
          </button>
        </div>

        {/* Modal Navigation Tabs */}
        <div className="flex border-b border-cad-border bg-cad-subpanel px-3 text-xs font-medium shrink-0">
          <button
            onClick={() => setActiveTab('stackup')}
            className={`py-1.5 px-2.5 border-b-2 flex items-center gap-1.5 transition-colors duration-fast ${
              activeTab === 'stackup'
                ? 'border-blue-600 text-blue-600 dark:text-blue-400 font-semibold'
                : 'border-transparent text-cad-textMuted hover:text-cad-text'
            }`}
          >
            <Layers size={13} /> Physical Stackup
          </button>

          <button
            onClick={() => setActiveTab('finish')}
            className={`py-1.5 px-2.5 border-b-2 flex items-center gap-1.5 transition-colors duration-fast ${
              activeTab === 'finish'
                ? 'border-blue-600 text-blue-600 dark:text-blue-400 font-semibold'
                : 'border-transparent text-cad-textMuted hover:text-cad-text'
            }`}
          >
            <Palette size={13} /> Board Finish &amp; Mask
          </button>

          <button
            onClick={() => setActiveTab('netclasses')}
            className={`py-2 px-3 border-b-2 flex items-center gap-1.5 transition-colors ${
              activeTab === 'netclasses'
                ? 'border-blue-600 text-blue-600 dark:text-blue-400 font-semibold'
                : 'border-transparent text-cad-textMuted hover:text-cad-text'
            }`}
          >
            <Sliders size={13} /> Net Classes
          </button>

          <button
            onClick={() => setActiveTab('constraints')}
            className={`py-2 px-3 border-b-2 flex items-center gap-1.5 transition-colors ${
              activeTab === 'constraints'
                ? 'border-blue-600 text-blue-600 dark:text-blue-400 font-semibold'
                : 'border-transparent text-cad-textMuted hover:text-cad-text'
            }`}
          >
            <ShieldCheck size={13} /> Design Rules (DRC)
          </button>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto p-5 text-xs bg-cad-bg">
          {/* 1. PHYSICAL STACKUP TAB */}
          {activeTab === 'stackup' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="font-bold text-sm text-cad-text">Layer Stackup Architecture</h4>
                  <p className="text-cad-textMuted text-[11px]">
                    Configure dielectric materials, copper weights, and layer ordering.
                  </p>
                </div>

                {/* Preset Buttons */}
                <div className="flex items-center space-x-1.5 flex-wrap gap-y-1">
                  <span className="text-[11px] text-cad-textMuted mr-1">Presets:</span>
                  <button
                    onClick={() => setLayerPreset(1)}
                    className="px-2 py-1 bg-cad-subpanel hover:bg-cad-border border border-cad-border rounded font-mono text-[11px]"
                  >
                    1-Layer
                  </button>
                  <button
                    onClick={() => setLayerPreset(2)}
                    className="px-2 py-1 bg-cad-subpanel hover:bg-cad-border border border-cad-border rounded font-mono text-[11px]"
                  >
                    2-Layer
                  </button>
                  <button
                    onClick={() => setLayerPreset(4)}
                    className="px-2 py-1 bg-cad-subpanel hover:bg-cad-border border border-cad-border rounded font-mono text-[11px]"
                  >
                    4-Layer
                  </button>
                  <button
                    onClick={() => setLayerPreset(6)}
                    className="px-2 py-1 bg-cad-subpanel hover:bg-cad-border border border-cad-border rounded font-mono text-[11px]"
                  >
                    6-Layer
                  </button>
                  <button
                    onClick={() => setLayerPreset(8)}
                    className="px-2 py-1 bg-cad-subpanel hover:bg-cad-border border border-cad-border rounded font-mono text-[11px]"
                  >
                    8-Layer
                  </button>
                  <button
                    onClick={() => setLayerPreset(2, true)}
                    className="px-2 py-1 bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 rounded font-mono text-[11px]"
                  >
                    Flex 2L
                  </button>
                </div>
              </div>

              {/* Stackup Table */}
              <div className="border border-cad-border rounded-lg overflow-hidden font-mono">
                <table className="w-full text-left">
                  <thead className="bg-cad-subpanel text-cad-textMuted border-b border-cad-border text-[11px]">
                    <tr>
                      <th className="px-3 py-2">Layer Name</th>
                      <th className="px-3 py-2">Type</th>
                      <th className="px-3 py-2">Thickness (mm)</th>
                      <th className="px-3 py-2">Dielectric (Er)</th>
                      <th className="px-3 py-2">Color</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-cad-border/60 bg-cad-bg/40">
                    {stackup.map((layer, idx) => (
                      <tr key={layer.id} className="hover:bg-cad-subpanel/50">
                        <td className="px-3 py-1.5 font-bold text-cad-text flex items-center gap-2">
                          <div className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: layer.color || '#94a3b8' }} />
                          {layer.name}
                        </td>
                        <td className="px-3 py-1.5 capitalize text-cad-textMuted">{layer.type}</td>
                        <td className="px-3 py-1.5">
                          <NumberField label="" value={layer.thicknessMm} min={0} max={10} onCommit={(thicknessMm) => setStackup((all) => all.map((l, i) => (i === idx ? { ...l, thicknessMm } : l)))} />
                        </td>
                        <td className="px-3 py-1.5 text-cad-textMuted">
                          {layer.dielectricConstant ? layer.dielectricConstant.toFixed(1) : '—'}
                        </td>
                        <td className="px-3 py-1.5">
                          <span className="inline-block w-8 h-3 rounded-xs border border-cad-border" style={{ backgroundColor: layer.color }} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Total Thickness summary */}
              <div className="flex justify-between items-center bg-cad-subpanel p-3 rounded-lg border border-cad-border font-mono">
                <span className="text-cad-text font-bold">Total Board Thickness:</span>
                <span className="text-blue-500 dark:text-blue-400 font-bold text-sm">
                  {totalThickness.toFixed(3)} mm ({(totalThickness / 0.0254).toFixed(1)} mil)
                </span>
              </div>
            </div>
          )}

          {/* 2. BOARD FINISH & MASK TAB */}
          {activeTab === 'finish' && (
            <div className="space-y-4">
              <div>
                <h4 className="font-bold text-sm text-cad-text">Board Surface Finish & Colors</h4>
                <p className="text-cad-textMuted text-[11px]">
                  Select the PCB manufacturing surface plating and solder mask aesthetics.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-4">
                {/* Surface Plating Finish */}
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-cad-text block">Surface Finish (Plating)</label>
                  <select
                    value={boardFinish}
                    onChange={(e) => setBoardFinish(e.target.value as BoardFinish)}
                    className="w-full bg-cad-bg border border-cad-border rounded p-2 text-cad-text font-medium"
                  >
                    <option value="hasl_lead_free">HASL Lead-Free (RoHS Standard)</option>
                    <option value="enig">ENIG (Electroless Nickel Immersion Gold)</option>
                    <option value="osp">OSP (Organic Solderability Preservative)</option>
                    <option value="immersion_silver">Immersion Silver</option>
                    <option value="immersion_tin">Immersion Tin</option>
                    <option value="hard_gold">Hard Gold (Edge Connectors)</option>
                    <option value="hasl_leaded">HASL Leaded (Sn63/Pb37)</option>
                  </select>
                </div>

                {/* Solder Mask Color */}
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-cad-text block">Solder Mask Color</label>
                  <select
                    value={solderMaskColor}
                    onChange={(e) => setSolderMaskColor(e.target.value)}
                    className="w-full bg-cad-bg border border-cad-border rounded p-2 text-cad-text font-medium"
                  >
                    {[...MASK_COLORS, ...(MASK_COLORS.some((c) => c.color === solderMaskColor) ? [] : [{ name: 'Custom', color: solderMaskColor }])].map((c) => (
                      <option key={c.color} value={c.color}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Silkscreen Color */}
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-cad-text block">Silkscreen Legend Color</label>
                <select
                  value={silkscreenColor}
                  onChange={(e) => setSilkscreenColor(e.target.value)}
                  className="w-full bg-cad-bg border border-cad-border rounded p-2 text-cad-text font-medium"
                >
                  {[...SILKSCREEN_COLORS, ...(SILKSCREEN_COLORS.some((c) => c.color === silkscreenColor) ? [] : [{ name: 'Custom', color: silkscreenColor }])].map((c) => (
                    <option key={c.color} value={c.color}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {/* 3. NET CLASSES TAB */}
          {activeTab === 'netclasses' && (
            <div className="space-y-4">
              <div>
                <h4 className="font-bold text-sm text-cad-text">Net Classes & Routing Rules</h4>
                <p className="text-cad-textMuted text-[11px]">
                  Define default and custom track widths, via diameters, and clearance constraints.
                </p>
              </div>

              {classField('Default', defaultNetClass, setDefaultNetClass)}
              {Object.entries(netClasses).map(([name, nc]) =>
                classField(
                  name,
                  nc,
                  (next) => setNetClasses((all) => ({ ...all, [name]: next })),
                  () => {
                    setNetClasses(({ [name]: _removed, ...rest }) => rest);
                    setClassOfNet((all) => Object.fromEntries(Object.entries(all).map(([net, c]) => [net, c === name ? 'Default' : c])));
                  }
                )
              )}
              <form
                className="flex items-end gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  const name = newClass.trim();
                  if (!name || name === 'Default' || netClasses[name]) return;
                  setNetClasses((all) => ({ ...all, [name]: { ...defaultNetClass, name, description: '' } }));
                  setNewClass('');
                }}
              >
                <label className="text-[11px] text-cad-textMuted">
                  New class
                  <input value={newClass} onChange={(e) => setNewClass(e.target.value)} placeholder="Name" className="block mt-0.5 bg-cad-inputBg border border-cad-inputBorder rounded-xs px-2 py-1 text-xs text-cad-inputText font-mono" />
                </label>
                <button type="submit" disabled={!newClass.trim() || newClass.trim() === 'Default' || !!netClasses[newClass.trim()]} className="px-2.5 py-1 bg-cad-subpanel hover:bg-cad-surfaceHover border border-cad-border rounded-xs text-cad-text flex items-center gap-1 disabled:opacity-40">
                  <Plus size={12} /> Add class
                </button>
              </form>

              <div>
                <h4 className="font-bold text-sm text-cad-text mb-1.5">Class of each net</h4>
                {nets.length === 0 ? (
                  <p className="text-cad-textMuted text-[11px]">This project has no nets yet.</p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 max-h-56 overflow-y-auto pr-1">
                    {nets.map((net) => (
                      <label key={net} className="flex items-center justify-between gap-2 font-mono text-[11px]">
                        <span className="truncate" title={net}>{net}</span>
                        <select value={netClasses[classOfNet[net]] ? classOfNet[net] : 'Default'} onChange={(e) => setClassOfNet((all) => ({ ...all, [net]: e.target.value }))} className="bg-cad-inputBg border border-cad-inputBorder rounded-xs px-1.5 py-0.5 text-cad-inputText">
                          {['Default', ...Object.keys(netClasses)].map((c) => (
                            <option key={c}>{c}</option>
                          ))}
                        </select>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 4. CONSTRAINTS TAB */}
          {activeTab === 'constraints' && (
            <div className="space-y-4">
              <div>
                <h4 className="font-bold text-sm text-cad-text">Fabrication DRC Constraints</h4>
                <p className="text-cad-textMuted text-[11px]">
                  Specify minimum manufacturing tolerances for PCB vendor capability (e.g. JLCPCB / PCBWay).
                </p>
              </div>

              <div className="grid grid-cols-2 gap-4">
                {(
                  [
                    ['minClearance', 'Minimum copper clearance (mm)', 0.01],
                    ['minTrackWidth', 'Minimum track width (mm)', 0.01],
                    ['minViaDiameter', 'Minimum via diameter (mm)', 0.1],
                    ['minDrillDiameter', 'Minimum drill (mm)', 0.05],
                    ['minAnnularRing', 'Minimum annular ring (mm)', 0],
                    ['boardEdgeClearance', 'Copper to board edge (mm)', 0],
                    ['courtyardClearance', 'Between courtyards (mm)', 0],
                    ['silkscreenClearance', 'Silkscreen to pads (mm)', 0],
                  ] as const
                ).map(([key, label, min]) => (
                  <NumberField key={key} label={label} value={rules[key]} min={min} max={20} onCommit={(value) => setRules((r) => ({ ...r, [key]: value }))} />
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="min-h-9 py-1 gap-3 bg-cad-header border-t border-cad-border px-3.5 flex items-center justify-between shrink-0">
          <span className={`text-[11px] ${invalid ? 'text-red-600 dark:text-red-400' : lostText ? 'text-amber-600 dark:text-amber-400' : 'text-cad-textMuted'}`} role={invalid || lostText ? 'alert' : undefined}>
            {invalid ?? (lostText ? `${lostText} on layers this stackup does not have. They stay in the project but are not exported.` : 'Can be undone. Run the DRC after changing the rules.')}
          </span>
          <div className="flex items-center space-x-1.5">
            <button
              onClick={onClose}
              className="px-2.5 py-1 bg-cad-subpanel hover:bg-cad-surfaceHover rounded-xs text-xs font-medium text-cad-text border border-cad-border transition-colors duration-fast"
            >
              Cancel
            </button>
            <button
              onClick={handleApply}
              disabled={invalid !== null}
              className="px-3 py-1 bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white rounded-xs text-xs font-medium flex items-center gap-1.5 shadow-xs transition-colors duration-fast shrink-0"
            >
              <Check size={13} /> Apply Settings
            </button>
          </div>
        </div>
      </div>
    </Dialog>
  );
};
