/**
 * FLOZ ECA — Application Settings & Preferences Dialog
 * Theme, account, grid and saving, AI assistant and design rule presets.
 */

import { readLocal, writeLocal } from '../core/localStore';
import React, { useState, useEffect } from 'react';
import { APP_NAME, APP_VERSION } from '../core/appInfo';
import { ApexProject } from '../core/types';
import { DEFAULT_AI_SETTINGS, getFloZAIKey } from '../ai/types';
import { AppThemeId, AVAILABLE_THEMES } from '../theme/themeManager';
import { AuthService, User } from '../core/auth';
import { Row, SelectField } from './inspector/fields';
import {
  Settings,
  X,
  Sliders,
  Sparkles,
  Layers,
  Check,
  Sun,
  User as UserIcon,
  LogOut,
  Cpu,
  Zap,
} from 'lucide-react';
import { Dialog } from './Dialog';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  project?: ApexProject;
  onUpdateProject?: (updater: (prev: ApexProject) => ApexProject, actionName?: string) => void;
  theme: AppThemeId;
  onSetTheme: (theme: AppThemeId) => void;
  onOpenAuthModal?: () => void;
}

type SettingsTab = 'appearance' | 'account' | 'editor' | 'ai' | 'application';

export interface FlozPreset {
  id: string;
  name: string;
  badge: string;
  tagline: string;
  description: string;
  layers: number;
  minClearance: number; // mm
  minTrackWidth: number; // mm
  minViaDiameter: number; // mm
  minDrillDiameter: number; // mm
  boardEdgeClearance: number; // mm
  copperWeight: string;
}

export const FLOZ_PRESETS: FlozPreset[] = [
  {
    id: 'floz-proto-2l',
    name: 'FLOZ Standard Prototype',
    badge: 'Standard',
    tagline: 'Rapid prototyping',
    description: 'Ordinary FR-4 boards. Most board houses make these sizes at their lowest price.',
    layers: 2,
    minClearance: 0.15,
    minTrackWidth: 0.15,
    minViaDiameter: 0.6,
    minDrillDiameter: 0.3,
    boardEdgeClearance: 0.5,
    copperWeight: '1 oz (35 µm)',
  },
  {
    id: 'floz-hdi-4l',
    name: 'FLOZ High-Density SMT',
    badge: 'Pro HDI',
    tagline: 'High-density SMT',
    description: 'Fine-pitch parts and dense microcontrollers. Check with your board house that it can make 0.1 mm tracks.',
    layers: 4,
    minClearance: 0.10,
    minTrackWidth: 0.10,
    minViaDiameter: 0.45,
    minDrillDiameter: 0.2,
    boardEdgeClearance: 0.3,
    copperWeight: '1 oz outer / 0.5 oz inner',
  },
  {
    id: 'floz-power-heavy',
    name: 'FLOZ Power Electronics',
    badge: 'High Current',
    tagline: 'Heavy Copper Power & Thermal',
    description: 'Motor drivers and power converters with heavy copper. Work out track widths for your current with the calculator.',
    layers: 2,
    minClearance: 0.35,
    minTrackWidth: 0.35,
    minViaDiameter: 0.8,
    minDrillDiameter: 0.4,
    boardEdgeClearance: 0.8,
    copperWeight: '2 oz (70 µm)',
  },
  {
    id: 'floz-rf-controlled',
    name: 'FLOZ RF & High-Speed',
    badge: 'RF Grade',
    tagline: 'Controlled Impedance & RF',
    description: 'Radio and fast digital boards. Work out track widths for your stackup with the impedance calculator.',
    layers: 4,
    minClearance: 0.12,
    minTrackWidth: 0.12,
    minViaDiameter: 0.5,
    minDrillDiameter: 0.25,
    boardEdgeClearance: 0.4,
    copperWeight: '1 oz (35 µm)',
  },
];

const gridOptions = (sizes: number[], current: number) =>
  [...new Set([...sizes, current])].sort((a, b) => a - b).map((n) => ({ value: String(n), label: `${n} mm${n >= 0.635 && Math.abs((n / 0.0254) % 5) < 0.01 ? ` (${Math.round(n / 0.0254)} mil)` : ''}` }));

/** Licences of the fonts, libraries and code of others that come with the program */
const Notices: React.FC = () => {
  const [text, setText] = useState('');
  const load = async () => {
    if (text) return;
    try {
      const response = await fetch(`${import.meta.env.BASE_URL}THIRD_PARTY_NOTICES.txt`);
      if (!response.ok) throw new Error(`status ${response.status}`);
      setText(await response.text());
    } catch (err) {
      setText(`The licences could not be loaded (${err instanceof Error ? err.message : String(err)}). They are in the file THIRD_PARTY_NOTICES.txt.`);
    }
  };
  return (
    <details onToggle={() => void load()} className="text-xs pt-1">
      <summary className="cursor-pointer text-cad-textMuted hover:text-cad-text">Licences of third-party parts</summary>
      <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap select-text bg-cad-subpanel border border-cad-border rounded-xs p-2 text-[10px] font-mono">{text || 'Loading…'}</pre>
    </details>
  );
};

export const SettingsModal: React.FC<Props> = ({
  isOpen,
  onClose,
  project,
  onUpdateProject,
  theme,
  onSetTheme,
  onOpenAuthModal,
}) => {
  const [activeTab, setActiveTab] = useState<SettingsTab>('appearance');
  const [user, setUser] = useState<User>(() => AuthService.getUser());

  const settings = project?.settings;
  const changeSettings = (change: Partial<ApexProject['settings']>, action: string) =>
    onUpdateProject?.((prev) => ({ ...prev, settings: { ...prev.settings, ...change } }), action);

  // The assistant panel keeps its settings under this name
  const [aiModel, setAiModel] = useState<string>(() => {
    try {
      return JSON.parse(readLocal('floz_ai_settings_v1') ?? '{}').model ?? DEFAULT_AI_SETTINGS.model;
    } catch {
      return DEFAULT_AI_SETTINGS.model;
    }
  });
  const chooseModel = (model: string) => {
    let saved = DEFAULT_AI_SETTINGS;
    try {
      saved = { ...saved, ...JSON.parse(readLocal('floz_ai_settings_v1') ?? '{}') };
    } catch {
      // Unreadable settings are replaced
    }
    writeLocal('floz_ai_settings_v1', JSON.stringify({ ...saved, model }));
    setAiModel(model);
  };

  // FLOZ Engineering Presets State
  const [selectedPresetId, setSelectedPresetId] = useState<string>(() => {
    return readLocal('floz_active_preset') || 'floz-proto-2l';
  });
  const [presetNotice, setPresetNotice] = useState<string | null>(null);

  useEffect(() => {
    const unsub = AuthService.subscribe((u) => setUser(u));
    return unsub;
  }, []);

  if (!isOpen) return null;

  const handleApplyPreset = (preset: FlozPreset) => {
    setSelectedPresetId(preset.id);
    writeLocal('floz_active_preset', preset.id);

    onUpdateProject?.((prev) => {
      const wanted = prev.designRules.defaultNetClass;
      return {
        ...prev,
        designRules: {
          ...prev.designRules,
          minClearance: preset.minClearance,
          minTrackWidth: preset.minTrackWidth,
          minViaDiameter: preset.minViaDiameter,
          minDrillDiameter: preset.minDrillDiameter,
          boardEdgeClearance: preset.boardEdgeClearance,
          // New tracks and vias must not start below the new limits
          defaultNetClass: {
            ...wanted,
            clearance: Math.max(wanted.clearance, preset.minClearance),
            trackWidth: Math.max(wanted.trackWidth, preset.minTrackWidth),
            viaDiameter: Math.max(wanted.viaDiameter, preset.minViaDiameter),
            viaDrill: Math.max(wanted.viaDrill, preset.minDrillDiameter),
          },
        },
      };
    }, `Applied ${preset.name} preset`);
    setPresetNotice(`${preset.name} rules are now used in this project. Run the DRC to check the board against them.`);
  };

  return (
    <Dialog labelledBy="settings-dialog-title" onClose={onClose} className="select-none">
      <div className="bg-cad-panel border border-cad-border w-[760px] max-w-full h-[520px] max-h-full rounded-sm shadow-xl overflow-hidden flex flex-col text-cad-text animate-in fade-in zoom-in-95 duration-100">
        {/* Header */}
        <div className="h-9 bg-cad-header border-b border-cad-border px-3.5 flex items-center justify-between">
          <div className="flex items-center space-x-2">
            <Settings size={14} className="text-blue-600 dark:text-blue-400" />
            <h2 id="settings-dialog-title" className="font-semibold text-xs sm:text-sm text-cad-textHeading">
              Preferences &amp; Settings
            </h2>
          </div>
          <button
            onClick={onClose}
            aria-label="Close settings"
            className="p-1 hover:bg-cad-surfaceHover rounded-xs text-cad-textMuted hover:text-cad-text transition-colors duration-fast focus-visible:outline-none"
          >
            <X size={15} />
          </button>
        </div>

        {/* Body (Sidebar + Content) */}
        <div className="flex-1 flex overflow-hidden">
          {/* Left Navigation */}
          <nav
            aria-label="Settings categories"
            className="w-44 border-r border-cad-border bg-cad-subpanel p-1.5 space-y-0.5 shrink-0"
          >
            {[
              { id: 'appearance', label: 'Appearance', icon: Sun },
              { id: 'account', label: 'FLOZ Account', icon: UserIcon },
              { id: 'editor', label: 'Editor & Grid', icon: Sliders },
              { id: 'ai', label: 'FLOZ AI Engine', icon: Sparkles },
              { id: 'application', label: 'Presets & Standards', icon: Layers },
            ].map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setActiveTab(item.id as SettingsTab)}
                  className={`w-full px-2 py-1 rounded-xs text-xs font-medium flex items-center gap-2 transition-colors duration-fast focus-visible:outline-none ${
                    isActive
                      ? 'bg-blue-600 text-white shadow-xs font-semibold'
                      : 'text-cad-text hover:bg-cad-surfaceHover'
                  }`}
                >
                  <Icon size={13} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Right Tab Content */}
          <main className="flex-1 p-4 overflow-y-auto bg-cad-bg">
            {/* 1. Appearance Tab */}
            {activeTab === 'appearance' && (
              <div className="space-y-3 max-w-xl">
                <div>
                  <h3 className="text-xs font-semibold text-cad-textHeading uppercase font-mono tracking-wider mb-0.5">
                    Theme &amp; Color Palette
                  </h3>
                  <p className="text-xs text-cad-textMuted">
                    Select your preferred visual style for schematic, layout, and CAD tool panels.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                  {AVAILABLE_THEMES.map((th) => {
                    const isSelected = theme === th.id;
                    return (
                      <div
                        key={th.id}
                        onClick={() => onSetTheme(th.id)}
                        className={`p-2.5 rounded-xs border cursor-pointer transition-colors duration-fast ${
                          isSelected
                            ? 'bg-cad-subpanel border-blue-600 ring-2 ring-blue-500/25 shadow-xs'
                            : 'bg-cad-panel hover:bg-cad-surfaceHover border-cad-border'
                        }`}
                      >
                        <div className="flex items-center justify-between mb-1">
                          <div className="flex items-center gap-2 font-semibold text-xs text-cad-text">
                            <span
                              className="w-3 h-3 rounded-xs border border-cad-border"
                              style={{ backgroundColor: th.previewColor }}
                            />
                            <span>{th.name}</span>
                          </div>
                          {isSelected && <Check size={13} className="text-blue-600 dark:text-blue-400" />}
                        </div>
                        <p className="text-[11px] text-cad-textMuted leading-tight">{th.description}</p>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 2. Account Tab */}
            {activeTab === 'account' && (
              <div className="space-y-3.5 max-w-xl">
                <div>
                  <h3 className="text-xs font-semibold text-cad-textHeading uppercase font-mono tracking-wider mb-0.5">
                    User Session &amp; Profile
                  </h3>
                  <p className="text-xs text-cad-textMuted">
                    Manage your user profile and workspace session.
                  </p>
                </div>

                <div className="p-4 bg-cad-panel rounded-md border border-cad-border space-y-3 shadow-sm">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-full bg-blue-500/10 border border-blue-500/25 flex items-center justify-center text-blue-600 dark:text-blue-400 font-semibold text-sm">
                        {user.name.charAt(0).toUpperCase()}
                      </div>
                      <div>
                        <div className="font-semibold text-xs text-cad-text flex items-center gap-2">
                          <span>{user.name}</span>
                          {user.isGuest ? (
                            <span className="px-1.5 py-0.2 rounded bg-amber-500/15 text-amber-500 dark:text-amber-400 text-[10px] font-mono">
                              Guest
                            </span>
                          ) : (
                            <span className="px-1.5 py-0.2 rounded bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 text-[10px] font-mono">
                              Authenticated
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-cad-textMuted font-mono">{user.email}</div>
                      </div>
                    </div>

                    {user.isGuest ? (
                      <button
                        onClick={() => {
                          onClose();
                          if (onOpenAuthModal) onOpenAuthModal();
                        }}
                        className="px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white rounded text-xs font-medium shadow-sm transition-colors"
                      >
                        Sign In / Register
                      </button>
                    ) : (
                      <button
                        onClick={() => AuthService.logout()}
                        className="px-3 py-1.5 bg-cad-subpanel hover:bg-cad-surfaceHover text-cad-text border border-cad-border rounded text-xs font-medium flex items-center gap-1.5 transition-colors"
                      >
                        <LogOut size={13} />
                        <span>Sign Out</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* 3. Editor & Grid Tab */}
            {activeTab === 'editor' && (
              <div className="space-y-3.5 max-w-xl">
                <div>
                  <h3 className="text-xs font-semibold text-cad-textHeading uppercase font-mono tracking-wider mb-0.5">
                    CAD Grid &amp; Snapping
                  </h3>
                  <p className="text-xs text-cad-textMuted">These settings are saved in the project and take effect at once.</p>
                </div>

                {!settings ? (
                  <p className="text-xs text-cad-textMuted">Open a project to change its grid.</p>
                ) : (
                  <div className="p-4 bg-cad-panel rounded-md border border-cad-border space-y-3 shadow-sm text-xs">
                    <div className="grid grid-cols-2 gap-3">
                      <SelectField
                        label="Schematic grid"
                        value={String(settings.gridSpacingSchematic)}
                        options={gridOptions([0.635, 1.27, 2.54, 5.08], settings.gridSpacingSchematic)}
                        onCommit={(v) => changeSettings({ gridSpacingSchematic: Number(v) }, 'Change schematic grid')}
                      />
                      <SelectField
                        label="Board grid"
                        value={String(settings.gridSpacingPCB)}
                        options={gridOptions([0.05, 0.1, 0.25, 0.5, 0.635, 1, 1.27, 2.54], settings.gridSpacingPCB)}
                        onCommit={(v) => changeSettings({ gridSpacingPCB: Number(v) }, 'Change board grid')}
                      />
                    </div>
                    {(
                      [
                        ['snapToGrid', 'Snap to grid', 'Parts, wires and tracks are placed on the grid'],
                        ['snapToObjects', 'Snap to connections', 'Wires and tracks are pulled to nearby pins, pads and ends'],
                      ] as const
                    ).map(([key, title, help]) => (
                      <label key={key} className="flex items-center justify-between gap-3 cursor-pointer">
                        <span>
                          <span className="block font-medium text-cad-text">{title}</span>
                          <span className="block text-[11px] text-cad-textMuted">{help}</span>
                        </span>
                        <input type="checkbox" checked={settings[key]} onChange={(e) => changeSettings({ [key]: e.target.checked }, `Turn ${e.target.checked ? 'on' : 'off'} ${title.toLowerCase()}`)} className="w-4 h-4 accent-blue-600" />
                      </label>
                    ))}
                    <SelectField
                      label="Autosave"
                      value={String(settings.autoSaveIntervalSec)}
                      options={[...new Set([10, 30, 60, 300, settings.autoSaveIntervalSec])].sort((a, b) => a - b).map((n) => ({ value: String(n), label: n < 60 ? `Every ${n} seconds` : n === 60 ? 'Every minute' : `Every ${n / 60} minutes` }))}
                      onCommit={(v) => changeSettings({ autoSaveIntervalSec: Number(v) }, 'Change autosave')}
                    />
                  </div>
                )}
              </div>
            )}

            {/* 4. AI Inference Tab */}
            {activeTab === 'ai' && (
              <div className="space-y-3.5 max-w-xl">
                <div>
                  <h3 className="text-xs font-semibold text-cad-textHeading uppercase font-mono tracking-wider mb-0.5">
                    FLOZ AI Engine
                  </h3>
                  <p className="text-xs text-cad-textMuted">
                    Model used by the assistant panel. Its other settings are in the panel itself.
                  </p>
                </div>

                <div className="p-4 bg-cad-panel rounded-md border border-cad-border space-y-3 shadow-sm text-xs">
                  <div>
                    <label className="block font-medium text-cad-text mb-1.5">Active Engineering Model</label>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => chooseModel('floz-super')}
                        className={`p-3 rounded border text-left transition-all ${
                          aiModel === 'floz-super' || !aiModel || aiModel.includes('super')
                            ? 'bg-cad-subpanel border-blue-600 ring-1 ring-blue-500'
                            : 'bg-cad-panel border-cad-border hover:bg-cad-surfaceHover'
                        }`}
                      >
                        <div className="font-semibold text-cad-text flex items-center justify-between">
                          <span className="flex items-center gap-1.5">
                            <Sparkles size={14} className="text-blue-500" />
                            <span>FLOZ Super</span>
                          </span>
                          <span className="px-1.5 py-0.2 rounded bg-blue-500/15 text-blue-600 dark:text-blue-400 text-[9px] font-mono font-bold">
                            Default
                          </span>
                        </div>
                        <div className="text-[11px] font-medium text-cad-textMuted mt-1">Fast &amp; Deterministic</div>
                        <div className="text-[10px] text-cad-textMuted mt-0.5 leading-snug">
                          Interactive schematic synthesis, net analysis &amp; instant ERC validation.
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => chooseModel('floz-ultra')}
                        className={`p-3 rounded border text-left transition-all ${
                          aiModel === 'floz-ultra' || aiModel.includes('ultra')
                            ? 'bg-cad-subpanel border-blue-600 ring-1 ring-blue-500'
                            : 'bg-cad-panel border-cad-border hover:bg-cad-surfaceHover'
                        }`}
                      >
                        <div className="font-semibold text-cad-text flex items-center justify-between">
                          <span className="flex items-center gap-1.5">
                            <Cpu size={14} className="text-purple-500" />
                            <span>FLOZ Ultra</span>
                          </span>
                          <span className="px-1.5 py-0.2 rounded bg-purple-500/15 text-purple-600 dark:text-purple-400 text-[9px] font-mono font-bold">
                            Deep
                          </span>
                        </div>
                        <div className="text-[11px] font-medium text-cad-textMuted mt-1">Deep Reasoning</div>
                        <div className="text-[10px] text-cad-textMuted mt-0.5 leading-snug">
                          Multi-layer PCB architecture, autorouting &amp; complex DRC rule solving.
                        </div>
                      </button>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-cad-border flex items-center justify-between text-[11px]">
                    <span className="text-cad-textMuted">Access key</span>
                    <span className="text-cad-text font-medium">{getFloZAIKey() ? 'Set' : 'Not set. The assistant cannot reach a model.'}</span>
                  </div>
                </div>
              </div>
            )}

            {/* 5. Presets & Standards Tab */}
            {activeTab === 'application' && (
              <div className="space-y-4 max-w-xl pb-2">
                <div>
                  <h3 className="text-xs font-semibold text-cad-textHeading uppercase font-mono tracking-wider mb-0.5">
                    Design rule presets
                  </h3>
                  <p className="text-xs text-cad-textMuted">
                    Limits for the design rule check and the smallest sizes for new tracks and vias. They do not change the layers of the board.
                  </p>
                </div>

                {presetNotice && (
                  <div className="p-2.5 bg-emerald-500/15 border border-emerald-500/30 rounded text-emerald-700 dark:text-emerald-400 text-xs flex items-center gap-2 animate-in fade-in duration-100">
                    <Check size={14} />
                    <span>{presetNotice}</span>
                  </div>
                )}

                {/* Preset Cards */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="block text-xs font-semibold text-cad-text">
                      FLOZ Engineering Presets
                    </label>
                    <span className="text-[10px] text-cad-textMuted font-mono">
                      {project ? `Active: ${project.pcb.stackup?.filter((s) => s.type === 'copper').length || 2}L / ${project.designRules.minClearance}mm` : 'Global Presets'}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {FLOZ_PRESETS.map((preset) => {
                      const isSelected = selectedPresetId === preset.id;
                      return (
                        <div
                          key={preset.id}
                          onClick={() => setSelectedPresetId(preset.id)}
                          className={`p-3 rounded border text-left cursor-pointer transition-all duration-fast ${
                            isSelected
                              ? 'bg-cad-subpanel border-blue-600 ring-1 ring-blue-500 shadow-xs'
                              : 'bg-cad-panel border-cad-border hover:bg-cad-surfaceHover'
                          }`}
                        >
                          <div className="flex items-center justify-between mb-1">
                            <span className="font-semibold text-xs text-cad-text flex items-center gap-1.5">
                              <Zap size={13} className="text-blue-500" />
                              <span>{preset.name}</span>
                            </span>
                            <span className="px-1.5 py-0.2 rounded bg-blue-500/15 text-blue-600 dark:text-blue-400 text-[9px] font-mono font-bold">
                              {preset.badge}
                            </span>
                          </div>

                          <div className="text-[11px] font-medium text-cad-textMuted">{preset.tagline}</div>

                          <p className="text-[10px] text-cad-textMuted mt-1 line-clamp-2 leading-tight">
                            {preset.description}
                          </p>

                          {/* Spec Pills */}
                          <div className="grid grid-cols-2 gap-1 mt-2.5 pt-2 border-t border-cad-border/60 text-[10px] font-mono text-cad-textMuted">
                            <div>Trace: <span className="text-cad-text font-medium">{preset.minTrackWidth}mm</span></div>
                            <div>Clearance: <span className="text-cad-text font-medium">{preset.minClearance}mm</span></div>
                            <div>Drill: <span className="text-cad-text font-medium">{preset.minDrillDiameter}mm</span></div>
                            <div>For: <span className="text-cad-text font-medium">{preset.layers} layers, {preset.copperWeight}</span></div>
                          </div>

                          <div className="mt-2.5 pt-2 border-t border-cad-border/40 flex items-center justify-between">
                            <span />
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleApplyPreset(preset);
                              }}
                              className={`px-2.5 py-1 rounded text-[10px] font-medium transition-colors ${
                                isSelected
                                  ? 'bg-blue-600 text-white hover:bg-blue-500'
                                  : 'bg-cad-subpanel hover:bg-cad-panel text-cad-text border border-cad-border'
                              }`}
                            >
                              Apply Preset
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="p-3.5 bg-cad-panel rounded-md border border-cad-border space-y-1 shadow-sm">
                  <Row label="Application">
                    {APP_NAME} {APP_VERSION}
                  </Row>
                  <Row label="Footprints and 3D models">KiCad libraries, CC-BY-SA 4.0</Row>
                  <Row label="Fabrication files">Gerber X2, Excellon drill, BOM, pick and place</Row>
                  <Notices />
                </div>
              </div>
            )}

          </main>
        </div>
      </div>
    </Dialog>
  );
};
