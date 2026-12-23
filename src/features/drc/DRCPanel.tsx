/** FLOZ ECA - Design Rules Check panel */

import React from 'react';
import { ApexProject, DiagnosticViolation } from '@core/types';
import { CheckPanel } from '../../ui/CheckPanel';
import { DRCEngine } from './drcEngine';

interface Props {
  project: ApexProject;
  onLocate: (violation: DiagnosticViolation) => void;
  onAskAssistant?: (question: string) => void;
}

const run = (project: ApexProject) => DRCEngine.run(project);

export const DRCPanel: React.FC<Props> = (props) => (
  <CheckPanel
    {...props}
    name="DRC"
    title="Design Rules Check (DRC)"
    run={run}
    dependsOn={[props.project.pcb, props.project.designRules, props.project.netGraph, props.project.drcConfig]}
  />
);
