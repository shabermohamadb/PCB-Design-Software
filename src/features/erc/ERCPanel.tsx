/** FLOZ ECA - Electrical Rules Check panel */

import React from 'react';
import { ApexProject, DiagnosticViolation } from '@core/types';
import { CheckPanel } from '../../ui/CheckPanel';
import { ERCEngine } from './ercEngine';

interface Props {
  project: ApexProject;
  onLocate: (violation: DiagnosticViolation) => void;
  onAskAssistant?: (question: string) => void;
}

const run = (project: ApexProject) => ERCEngine.run(project);

export const ERCPanel: React.FC<Props> = (props) => (
  <CheckPanel {...props} name="ERC" title="Electrical Rules Check (ERC)" run={run} dependsOn={[props.project.schematic, props.project.ercConfig]} />
);
