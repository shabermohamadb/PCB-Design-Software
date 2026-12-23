/** FLOZ ECA - Inspector: shows and changes what is selected in the editors */

import React from 'react';
import { Sliders } from 'lucide-react';
import { ApexProject } from '../core/types';
import { isBoardItem, SelectedItem } from '../core/selection';
import { BoardProperties } from './inspector/BoardProperties';
import { SchematicProperties } from './inspector/SchematicProperties';

interface Props {
  project: ApexProject;
  /** Which editor is open; decides what is shown while nothing is selected */
  editor: 'schematic' | 'pcb';
  selection: SelectedItem[];
  onUpdateProject: (updater: (prev: ApexProject) => ApexProject, actionName?: string) => void;
  onOpenFootprintAssignment?: (symbolId?: string) => void;
}

export const PropertiesPanel: React.FC<Props> = ({ project, editor, selection, onUpdateProject, onOpenFootprintAssignment }) => {
  // Selecting a part selects its symbol and its footprint; each editor shows its own side
  const onBoard = selection.filter(isBoardItem);
  const inSchematic = selection.filter((i) => !isBoardItem(i));
  const shown = editor === 'pcb' ? onBoard : inSchematic;
  // Fields belong to the selected item, so a change that was not finished does not move to the next one
  const key = `${editor}:${shown.map((i) => i.id).join(',')}`;
  return (
    <div data-testid="properties" className="w-full h-full bg-cad-panel border-l border-cad-border flex flex-col select-none text-cad-text text-xs">
      <div className="h-8 bg-cad-header border-b border-cad-border px-2.5 flex items-center shrink-0">
        <span className="text-[11px] font-semibold text-cad-textHeading flex items-center gap-1.5">
          <Sliders size={13} className="text-blue-600 dark:text-blue-400" />
          Properties Inspector
        </span>
      </div>
      <div className="flex-1 overflow-y-auto p-2.5">
        {editor === 'pcb' ? (
          <BoardProperties key={key} project={project} selection={shown} onUpdateProject={onUpdateProject} />
        ) : (
          <SchematicProperties key={key} project={project} selection={shown} onUpdateProject={onUpdateProject} onOpenFootprintAssignment={onOpenFootprintAssignment} />
        )}
      </div>
    </div>
  );
};
