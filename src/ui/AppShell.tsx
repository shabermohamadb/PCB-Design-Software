/**
 * FLOZ ECA - Start of the program
 * Reads the last project from this device, then shows the workspace.
 */

import React, { useEffect, useState } from 'react';
import { ProjectSession } from '../core/models/projectSession';
import { createBlankProject } from '../examples/demoProject';
import { libraryRegistry } from '../services/libraries/libraryRegistry';
import { Autosave } from '../services/storage/autosave';
import { projectStore } from '../services/storage/projectStore';
import { ErrorBoundary } from './ErrorBoundary';
import { Workspace } from './Workspace';

interface Loaded {
  session: ProjectSession;
  autosave: Autosave;
  notices: string[];
}

async function load(): Promise<Loaded> {
  const notices = await projectStore.importLegacy();
  try {
    await libraryRegistry.load();
  } catch (err) {
    notices.push(`Your imported libraries could not be read: ${err instanceof Error ? err.message : String(err)}`);
  }
  let last = null;
  try {
    last = await projectStore.loadLast();
  } catch (err) {
    notices.push(`The last project could not be opened: ${err instanceof Error ? err.message : String(err)}`);
  }
  const session = new ProjectSession(last?.project ?? createBlankProject(), { modified: last?.modified });
  if (last) session.open(last.project, last);
  const autosave = new Autosave(session, projectStore, () => session.getState().project.settings.autoSaveIntervalSec);
  return { session, autosave, notices };
}

// Loaded once per page, also when React mounts the component twice during development
let loading: Promise<Loaded> | null = null;

export const AppShell: React.FC = () => {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failure, setFailure] = useState<Error | null>(null);

  useEffect(() => {
    loading ??= load();
    loading.then(setLoaded, (err) => setFailure(err instanceof Error ? err : new Error(String(err))));
  }, []);

  if (failure) throw failure;
  if (!loaded) {
    return (
      <div role="status" className="h-screen w-screen flex items-center justify-center bg-cad-bg text-cad-textMuted text-xs font-mono">
        Opening your projects...
      </div>
    );
  }
  return (
    <ErrorBoundary name="FLOZ ECA">
      <Workspace {...loaded} />
    </ErrorBoundary>
  );
};
