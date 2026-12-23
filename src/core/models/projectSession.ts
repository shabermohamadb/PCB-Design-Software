/**
 * FLOZ ECA - The open project
 * Holds the project being edited with its undo history, and knows whether it has unsaved changes.
 * It is independent of the user interface, which subscribes to it.
 */

import { ApexProject } from '../types';
import { libraryRegistry } from '../../services/libraries/libraryRegistry';
import { TransactionManager } from './transaction';

export interface SessionState {
  project: ApexProject;
  /** Where the project was opened from or last saved to */
  filePath?: string;
  fileName?: string;
  /** True when the project has changes that are not in its file */
  modified: boolean;
  undoName?: string;
  redoName?: string;
}

export type ProjectUpdater = (prev: ApexProject) => ApexProject;

export class ProjectSession {
  private history = new TransactionManager<ApexProject>(200);
  private state: SessionState;
  private listeners = new Set<() => void>();
  /** Project as it was before a drag or another change that is still going on */
  private pendingBase: ApexProject | null = null;
  private savedProject: ApexProject | null;

  constructor(project: ApexProject, options: { modified?: boolean } = {}) {
    this.savedProject = options.modified ? null : project;
    this.state = { project, modified: options.modified === true };
    libraryRegistry.useProjectLibrary(project);
  }

  public getState = (): SessionState => this.state;

  public subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /**
   * Changes the project. A change with a name becomes one step in the undo history. A change without
   * a name is part of something still going on, such as a drag: all of those are undone together with
   * the next named change.
   */
  public update = (updater: ProjectUpdater, actionName?: string): void => {
    const prev = this.state.project;
    let next = updater(prev);
    if (!actionName) {
      if (next === prev) return;
      if (!this.pendingBase) this.pendingBase = prev;
      this.publish(next);
      return;
    }
    const base = this.pendingBase ?? prev;
    this.pendingBase = null;
    if (next === base) {
      if (next !== prev) this.publish(next);
      return;
    }
    next = { ...next, metadata: { ...next.metadata, updatedAt: new Date().toISOString() } };
    this.record(base, next, actionName);
    this.publish(next);
  };

  /** Changes something that only affects what is shown, such as the active sheet. It is not undone. */
  public show = (updater: ProjectUpdater): void => {
    const prev = this.state.project;
    const next = updater(prev);
    if (next === prev) return;
    if (this.savedProject === prev) this.savedProject = next;
    this.publish(next);
  };

  /** Drops an unfinished change, such as a drag that was cancelled */
  public cancelPending = (): void => {
    if (!this.pendingBase) return;
    const base = this.pendingBase;
    this.pendingBase = null;
    this.publish(base);
  };

  public undo = (): string | undefined => {
    this.commitPending();
    const { state, undoneAction } = this.history.undo(this.state.project);
    if (undoneAction) this.publish(state);
    return undoneAction?.name;
  };

  public redo = (): string | undefined => {
    this.commitPending();
    const { state, redoneAction } = this.history.redo(this.state.project);
    if (redoneAction) this.publish(state);
    return redoneAction?.name;
  };

  /** Replaces the project with another one. Its history starts empty. */
  public open = (project: ApexProject, file: { filePath?: string; fileName?: string; modified?: boolean } = {}): void => {
    this.history.clear();
    this.pendingBase = null;
    this.savedProject = file.modified ? null : project;
    libraryRegistry.useProjectLibrary(project);
    this.state = { ...this.state, filePath: file.filePath, fileName: file.fileName };
    this.publish(project);
  };

  /** Records that this version of the project is in its file. Changes made meanwhile stay unsaved. */
  public markSaved = (project: ApexProject, file: { filePath?: string; fileName?: string } = {}): void => {
    this.savedProject = project;
    this.state = {
      ...this.state,
      filePath: file.filePath ?? this.state.filePath,
      fileName: file.fileName ?? this.state.fileName,
    };
    this.publish(this.state.project);
  };

  private commitPending() {
    if (!this.pendingBase) return;
    this.record(this.pendingBase, this.state.project, 'Edit');
    this.pendingBase = null;
  }

  private record(before: ApexProject, after: ApexProject, name: string) {
    this.history.execute(before, { name, apply: () => after, invert: () => before });
  }

  private publish(project: ApexProject) {
    this.state = {
      ...this.state,
      project,
      modified: project !== this.savedProject,
      undoName: this.pendingBase ? 'Edit' : this.history.undoName(),
      redoName: this.history.redoName(),
    };
    this.listeners.forEach((l) => l());
  }
}
