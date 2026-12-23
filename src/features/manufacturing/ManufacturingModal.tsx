/** FLOZ ECA - Dialog that checks the design and saves the fabrication package */

import React, { useMemo, useState } from 'react';
import { ApexProject } from '@core/types';
import { platform } from '../../platform';
import { GerberGenerator } from './gerberGenerator';
import { buildFabricationZip, packageName } from './fabricationPackage';
import { ManufacturingReportGenerator } from './manufacturingReport';
import { Download, Package, X, CheckCircle2, AlertTriangle } from 'lucide-react';

interface Props {
  project: ApexProject;
  isOpen: boolean;
  onClose: () => void;
}

export const ManufacturingModal: React.FC<Props> = ({ project, isOpen, onClose }) => {
  const [isGenerating, setIsGenerating] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string>('');

  // Runs the full design checks, so only while the dialog is open and the project changed
  const metrics = useMemo(() => (isOpen ? ManufacturingReportGenerator.generateMetrics(project) : null), [isOpen, project]);
  if (!metrics) return null;

  const handleExportZip = async () => {
    setIsGenerating(true);
    setStatusMessage('Generating files...');
    try {
      // Let the message appear before the work blocks the page
      await new Promise((resolve) => setTimeout(resolve, 20));
      const data = await buildFabricationZip(project, metrics);
      const saved = await platform.exportFile(data, `${packageName(project)}_Fabrication_Package.zip`, [{ name: 'ZIP archive', extensions: ['zip'] }]);
      setStatusMessage(saved ? 'Fabrication package saved.' : 'Export cancelled. No file was written.');
    } catch (error) {
      setStatusMessage(`Export failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setIsGenerating(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-labelledby="mfg-dialog-title"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-theme-modalBackdrop select-none p-3"
    >
      <div className="bg-cad-panel border border-cad-border w-[580px] max-w-full rounded-sm shadow-xl flex flex-col overflow-hidden text-cad-text animate-in fade-in zoom-in-95 duration-100">
        {/* Header */}
        <div className="h-9 bg-cad-header border-b border-cad-border px-3.5 flex items-center justify-between">
          <div className="flex items-center space-x-2">
            <Package size={15} className="text-emerald-600 dark:text-emerald-400" />
            <h2 id="mfg-dialog-title" className="text-xs sm:text-sm font-semibold text-cad-textHeading">
              Generate Manufacturing Outputs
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

        {/* Content */}
        <div className="p-4 space-y-3">
          <p className="text-xs text-cad-text leading-relaxed">
            One ZIP file with everything needed to have the board made and assembled. Check it in the Gerber viewer before you order.
          </p>

          {!metrics.isManufacturable && (
            <div className="p-2 bg-red-500/10 border border-red-500/30 rounded-xs flex items-start gap-2 text-xs text-red-700 dark:text-red-300">
              <AlertTriangle size={14} className="text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold text-xs">Fix this before exporting</div>
                <div className="text-[11px] text-cad-text mt-0.5">{metrics.blockReason}</div>
              </div>
            </div>
          )}

          <div className="space-y-1 border border-cad-border rounded-xs p-2.5 bg-cad-subpanel font-mono text-[11px]">
            <div className="flex items-center gap-2 text-cad-text">
              <CheckCircle2 size={13} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>{GerberGenerator.fabricationLayers(project).length} Gerber files: copper ({metrics.layerCount} layers), mask, silkscreen, paste, outline</span>
            </div>
            <div className="flex items-center gap-2 text-cad-text">
              <CheckCircle2 size={13} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>Excellon drill files, plated and unplated holes apart ({metrics.drillCount} holes)</span>
            </div>
            <div className="flex items-center gap-2 text-cad-text">
              <CheckCircle2 size={13} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>Bill of materials (CSV)</span>
            </div>
            <div className="flex items-center gap-2 text-cad-text">
              <CheckCircle2 size={13} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>Pick-and-place positions (CSV)</span>
            </div>
            <div className="flex items-center gap-2 text-cad-text">
              <CheckCircle2 size={13} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>KiCad project (.kicad_pro, .kicad_sch, .kicad_pcb)</span>
            </div>
            <div className="flex items-center gap-2 text-cad-text">
              <CheckCircle2 size={13} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>Manufacturing report (.txt)</span>
            </div>
          </div>

          {statusMessage && (
            <div className="p-1.5 bg-blue-500/10 border border-blue-500/30 rounded-xs text-xs text-blue-600 dark:text-blue-300 font-mono flex items-center gap-2">
              <div className={`w-1.5 h-1.5 rounded-full bg-blue-500 ${isGenerating ? 'animate-pulse' : ''}`} />
              <span>{statusMessage}</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="h-9 bg-cad-header border-t border-cad-border px-3.5 flex items-center justify-end space-x-2">
          <button
            onClick={onClose}
            className="px-2.5 py-1 bg-cad-subpanel hover:bg-cad-surfaceHover text-xs rounded-xs text-cad-text border border-cad-border font-medium transition-colors duration-fast"
          >
            Close
          </button>
          <button
            onClick={handleExportZip}
            disabled={isGenerating || !metrics.isManufacturable}
            className="px-3 py-1 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-medium text-white rounded-xs flex items-center gap-1.5 shadow-xs transition-colors duration-fast focus-visible:outline-none"
          >
            <Download size={13} />
            <span>Save Fabrication ZIP</span>
          </button>
        </div>
      </div>
    </div>
  );
};
