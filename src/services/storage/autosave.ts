/**
 * FLOZ ECA - Autosave
 * Writes the open project to this device shortly after a change, and reports when that fails.
 */

import { ProjectSession, SessionState } from '@core/models/projectSession';
import { ProjectStore } from './projectStore';

export interface AutosaveStatus {
  state: 'saved' | 'pending' | 'saving' | 'error';
  message?: string;
}

/** Quiet time after a change before it is written, so that a drag is written once */
const SETTLE_MS = 1200;

export class Autosave {
  private status: AutosaveStatus = { state: 'saved' };
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private firstChange = 0;
  private written: SessionState | null = null;
  private running: Promise<void> | null = null;
  private stop: () => void;

  constructor(
    private session: ProjectSession,
    private store: ProjectStore,
    /** Longest time in seconds that changes may stay unwritten while editing goes on */
    private maxWaitSec: () => number
  ) {
    this.written = session.getState();
    this.stop = session.subscribe(() => this.changed());
  }

  public getStatus = (): AutosaveStatus => this.status;

  public subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  public dispose() {
    this.stop();
    if (this.timer) clearTimeout(this.timer);
  }

  /** Writes now whatever has not been written yet */
  public flush = async (): Promise<void> => {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.running) await this.running;
    if (!this.isBehind()) return;
    this.running = this.write();
    await this.running;
    this.running = null;
    if (this.isBehind() && this.status.state !== 'error') this.changed();
  };

  private isBehind(): boolean {
    const now = this.session.getState();
    return (
      !this.written ||
      now.project !== this.written.project ||
      now.modified !== this.written.modified ||
      now.filePath !== this.written.filePath
    );
  }

  private changed() {
    if (!this.isBehind()) return;
    const now = Date.now();
    if (!this.timer) this.firstChange = now;
    else clearTimeout(this.timer);
    const longest = Math.max(SETTLE_MS, this.maxWaitSec() * 1000);
    const wait = Math.max(0, Math.min(SETTLE_MS, this.firstChange + longest - now));
    this.timer = setTimeout(() => void this.flush(), wait);
    this.setStatus({ state: 'pending' });
  }

  private async write() {
    const state = this.session.getState();
    this.setStatus({ state: 'saving' });
    try {
      const { project, filePath, fileName, modified } = state;
      await this.store.save({ project, filePath, fileName, modified });
      this.written = state;
      this.setStatus(
        this.store.persistent
          ? { state: 'saved' }
          : { state: 'error', message: 'This browser does not let the program keep projects. Save your work to a file before you close the page.' }
      );
    } catch (err) {
      this.setStatus({
        state: 'error',
        message: `The project could not be kept on this device (${err instanceof Error ? err.message : String(err)}). Save it to a file.`,
      });
    }
  }

  private setStatus(status: AutosaveStatus) {
    if (status.state === this.status.state && status.message === this.status.message) return;
    this.status = status;
    this.listeners.forEach((l) => l());
  }
}
