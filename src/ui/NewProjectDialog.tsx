/**
 * FLOZ ECA - New project: name, number of layers and a starting point
 */

import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { ApexProject } from '../core/types';
import { ProjectMigrationAdapter } from '../core/migrationAdapter';
import { createBlankProject, createDemoProject } from '../examples/demoProject';
import { kicadTemplateRegistry } from '../services/kicad/kicadTemplateRegistry';

interface Props {
  author: string;
  onCreate: (project: ApexProject) => void;
  onClose: () => void;
}

const LAYER_COUNTS = [1, 2, 4, 6, 8] as const;

export function createProject(name: string, start: string, layers: (typeof LAYER_COUNTS)[number], author: string): ApexProject {
  if (start === 'demo') {
    const demo = createDemoProject();
    const fresh = createBlankProject(name || demo.metadata.name);
    return { ...demo, metadata: { ...fresh.metadata, author, description: demo.metadata.description } };
  }
  if (start !== 'blank') return kicadTemplateRegistry.instantiateProjectFromTemplate(start, name, author);
  const project = createBlankProject(name || 'Untitled Board');
  project.metadata.author = author;
  project.pcb.stackup = ProjectMigrationAdapter.createDefaultStackup(layers);
  return project;
}

export const NewProjectDialog: React.FC<Props> = ({ author, onCreate, onClose }) => {
  const [name, setName] = useState('New Circuit Design');
  const [start, setStart] = useState('blank');
  const [layers, setLayers] = useState<(typeof LAYER_COUNTS)[number]>(2);
  const templates = kicadTemplateRegistry.getAllTemplates();
  const template = templates.find((t) => t.id === start);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const field =
    'w-full bg-cad-inputBg border border-cad-inputBorder rounded-md px-3 py-1.5 text-xs text-cad-inputText focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition-colors';

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="new-project-title" className="fixed inset-0 z-50 flex items-center justify-center bg-theme-modalBackdrop p-4">
      <div className="bg-cad-panel border border-cad-border w-full max-w-sm rounded-lg shadow-xl p-5 space-y-4 text-cad-text">
        <div className="border-b border-cad-border pb-2 flex items-start justify-between">
          <div>
            <h3 id="new-project-title" className="text-sm font-semibold text-cad-textHeading">New Project</h3>
            <p className="text-xs text-cad-textMuted">Start empty, from a board shape, or from the reference design.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1 text-cad-textMuted hover:text-cad-text">
            <X size={14} />
          </button>
        </div>
        <form
          className="space-y-3.5 text-xs"
          onSubmit={(e) => {
            e.preventDefault();
            onCreate(createProject(name.trim(), start, layers, author));
          }}
        >
          <label className="block space-y-1">
            <span className="block font-medium text-[11px]">Project Name</span>
            <input type="text" value={name} onChange={(e) => setName(e.target.value)} onFocus={(e) => e.target.select()} autoFocus required pattern=".*\S.*" className={field} />
          </label>
          <label className="block space-y-1">
            <span className="block font-medium text-[11px]">Start From</span>
            <select value={start} onChange={(e) => setStart(e.target.value)} className={field}>
              <option value="blank">Blank board</option>
              <option value="demo">Reference design (USB-C sensor board)</option>
              <optgroup label="Board shapes">
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </optgroup>
            </select>
          </label>
          {template && (
            <p className="text-[11px] text-cad-textMuted">
              {template.boardWidth} × {template.boardHeight} mm, {template.layers} layers, {template.mountingHoles.length} mounting holes. Check the outline against the current specification before you order.
            </p>
          )}
          {start === 'blank' && (
            <div className="space-y-1">
              <span className="block font-medium text-[11px]">Board Layers</span>
              <div className="grid grid-cols-5 gap-2">
                {LAYER_COUNTS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    aria-pressed={layers === n}
                    onClick={() => setLayers(n)}
                    className={`py-1.5 rounded-md text-xs font-medium border text-center transition-colors ${
                      layers === n ? 'bg-blue-600 text-white border-blue-600' : 'bg-cad-subpanel text-cad-text border-cad-border hover:bg-cad-surfaceHover'
                    }`}
                  >
                    {n}L
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="pt-2 flex items-center justify-end gap-2">
            <button type="button" onClick={onClose} className="px-3 py-1.5 bg-cad-subpanel hover:bg-cad-surfaceHover rounded-md font-medium border border-cad-border transition-colors">
              Cancel
            </button>
            <button type="submit" className="px-4 py-1.5 bg-blue-600 hover:bg-blue-500 text-white font-medium rounded-md shadow-xs transition-colors">
              Create
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
