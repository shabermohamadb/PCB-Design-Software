/**
 * FLOZ ECA — Missing Assets Management Dialog
 * Lists missing symbols, footprints and 3D models, and assigns footprints that are certain to fit.
 */

import React, { useMemo, useState } from 'react';
import { ApexProject } from '../core/types';
import { AssetResolver } from '../library/assetResolver';
import { assignMissingFootprints } from '../validation/autoFixEngine';
import {
  AlertCircle,
  CheckCircle2,
  Cpu,
  Layers,
  Box,
  Wrench,
  X,
} from 'lucide-react';
import { Dialog } from './Dialog';

interface Props {
  project: ApexProject;
  isOpen: boolean;
  onClose: () => void;
  onUpdateProject: (updater: (prev: ApexProject) => ApexProject, actionName?: string) => void;
}

export const MissingAssetsModal: React.FC<Props> = ({
  project,
  isOpen,
  onClose,
  onUpdateProject,
}) => {
  const [outcome, setOutcome] = useState<{ applied: string[]; failed: string[] } | null>(null);
  const scanReport = useMemo(() => AssetResolver.scanProject(project), [project]);
  if (!isOpen) return null;

  const handleResolveAll = () => {
    const { project: fixed, applied, failed } = assignMissingFootprints(project);
    if (applied.length > 0) onUpdateProject(() => fixed, 'Assign missing footprints');
    setOutcome({ applied, failed });
  };

  return (
    <Dialog labelledBy="assets-dialog-title" onClose={onClose} className="select-none">
      <div className="bg-cad-panel border border-cad-border w-full max-w-xl rounded-sm shadow-xl overflow-hidden flex flex-col max-h-[80vh] text-cad-text animate-in fade-in zoom-in-95 duration-100">
        {/* Header */}
        <div className="h-9 px-3.5 bg-cad-header border-b border-cad-border flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AlertCircle size={15} className="text-amber-600 dark:text-amber-400" />
            <div>
              <h2 id="assets-dialog-title" className="text-xs sm:text-sm font-semibold text-cad-textHeading">
                Missing Asset Manager
              </h2>
              <p className="text-[10px] text-cad-textMuted">Symbols, footprints and 3D models</p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="p-1 hover:bg-cad-surfaceHover rounded-xs text-cad-textMuted hover:text-cad-text transition-colors duration-fast focus-visible:outline-none"
          >
            <X size={15} />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 space-y-3 overflow-y-auto flex-1 text-xs">
          {outcome && (
            <div className="p-2 bg-cad-subpanel border border-cad-border rounded-xs space-y-1" role="status">
              {outcome.applied.length > 0 && (
                <p className="text-emerald-700 dark:text-emerald-400">
                  Assigned: {outcome.applied.join(', ')}. Use Sync PCB to bring them to the board.
                </p>
              )}
              {outcome.failed.map((reason) => (
                <p key={reason} className="text-amber-700 dark:text-amber-400">{reason}</p>
              ))}
              {outcome.applied.length + outcome.failed.length === 0 && <p>Only missing footprints can be filled in automatically.</p>}
            </div>
          )}

          {scanReport.missingAssets.length === 0 ? (
            <div className="text-center py-8 space-y-1.5">
              <CheckCircle2 size={28} className="text-emerald-600 dark:text-emerald-400 mx-auto" />
              <div className="font-semibold text-cad-textHeading text-xs">All Assets Resolved &amp; Valid</div>
              <p className="text-cad-textMuted text-[11px] max-w-xs mx-auto">
                All schematic symbols, footprints, and 3D models are fully mapped and registered in the project.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-cad-textHeading">
                  {scanReport.missingCount} missing
                </span>
                <button
                  onClick={handleResolveAll}
                  className="px-2.5 py-1 bg-blue-600 hover:bg-blue-500 text-white font-medium rounded-xs text-xs flex items-center gap-1.5 shadow-xs transition-colors duration-fast focus-visible:outline-none"
                >
                  <Wrench size={12} />
                  <span>Assign Footprints</span>
                </button>
              </div>

              <div className="space-y-1">
                {scanReport.missingAssets.map((asset) => (
                  <div
                    key={asset.id}
                    className="p-2 bg-cad-subpanel border border-cad-border rounded-xs flex items-center justify-between"
                  >
                    <div className="flex items-center gap-2">
                      {asset.type === 'symbol' && <Cpu size={14} className="text-blue-600 dark:text-blue-400" />}
                      {asset.type === 'footprint' && <Layers size={14} className="text-amber-600 dark:text-amber-400" />}
                      {asset.type === 'model3d' && <Box size={14} className="text-purple-600 dark:text-purple-400" />}
                      <div>
                        <div className="font-semibold text-cad-textHeading text-xs">{asset.reference}</div>
                        <div className="text-[11px] text-cad-textMuted">{asset.errorDetails}</div>
                      </div>
                    </div>
                    <span className="px-1.5 py-0.2 rounded-xs bg-amber-500/15 text-amber-600 dark:text-amber-400 text-[10px] font-mono font-medium">
                      Missing {asset.type}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="h-9 bg-cad-header border-t border-cad-border px-3.5 flex items-center justify-end">
          <button
            onClick={onClose}
            className="px-3 py-1 bg-blue-600 hover:bg-blue-500 text-white rounded-xs text-xs font-medium shadow-xs transition-colors duration-fast focus-visible:outline-none"
          >
            Close
          </button>
        </div>
      </div>
    </Dialog>
  );
};
