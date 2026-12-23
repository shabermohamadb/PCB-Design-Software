/**
 * FLOZ ECA - Web browser platform
 * Uses the File System Access API where the browser has it, so that Save writes back to the opened
 * file. Elsewhere files are opened with a file input and saved as downloads.
 */

import { APP_VERSION } from '../core/appInfo';
import { ProjectSerializer } from '../core/models/serialization';
import { PROJECT_FILE_EXTENSIONS } from '../core/projectFiles';
import { ApexProject } from '../core/types';
import { FileFilterOption, FloZProjectFile, PlatformAPI, PlatformInfo, SaveResult } from './types';

/** The part of the File System Access API used here; TypeScript does not describe it yet */
interface FileHandle {
  name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<{ write(data: string): Promise<void>; close(): Promise<void> }>;
}
interface PickerWindow {
  showOpenFilePicker?: (options: object) => Promise<FileHandle[]>;
  showSaveFilePicker?: (options: object) => Promise<FileHandle>;
}

const PROJECT_TYPES = [{ description: 'FLOZ ECA project', accept: { 'application/json': PROJECT_FILE_EXTENSIONS.map((e) => `.${e}`) } }];

const isCancel = (err: unknown) => err instanceof DOMException && err.name === 'AbortError';

export function downloadFile(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // The browser reads the data after the click, so it must stay available for a while
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export class WebPlatform implements PlatformAPI {
  /** Opened and saved files of this session, by the path handed out for them */
  private handles = new Map<string, FileHandle>();
  private nextHandle = 1;

  public isDesktop(): boolean {
    return false;
  }

  public getPlatformInfo(): PlatformInfo {
    const userAgent = typeof navigator !== 'undefined' ? navigator.userAgent : '';
    return {
      isElectron: false,
      isWindows: /Windows/i.test(userAgent),
      isLinux: /Linux/i.test(userAgent),
      isMacOS: /Macintosh|Mac OS X/i.test(userAgent),
      isWeb: true,
      platformName: 'web',
      appVersion: APP_VERSION,
    };
  }

  public async openProject(): Promise<FloZProjectFile | null> {
    const picker = (window as PickerWindow).showOpenFilePicker;
    if (picker) {
      try {
        const [handle] = await picker.call(window, { types: PROJECT_TYPES });
        return { ...(await this.readFile(await handle.getFile())), filePath: this.remember(handle) };
      } catch (err) {
        if (isCancel(err)) return null;
        throw err;
      }
    }
    const file = await new Promise<File | null>((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = PROJECT_FILE_EXTENSIONS.map((e) => `.${e}`).join(',');
      const finish = (file: File | null) => {
        input.remove();
        resolve(file);
      };
      input.addEventListener('change', () => finish(input.files?.[0] ?? null));
      input.addEventListener('cancel', () => finish(null));
      // The browser may clear away an input that is not on the page, together with its open file window
      input.hidden = true;
      document.body.append(input);
      input.click();
    });
    return file ? this.readFile(file) : null;
  }

  private async readFile(file: File): Promise<FloZProjectFile> {
    const { project, warnings } = ProjectSerializer.read(await file.text());
    return { fileName: file.name, project, warnings };
  }

  public async saveProject(project: ApexProject, filePath?: string): Promise<SaveResult> {
    const handle = filePath ? this.handles.get(filePath) : undefined;
    if (!handle) return this.saveProjectAs(project);
    await this.write(handle, project);
    return { saved: true, filePath, fileName: handle.name };
  }

  public async saveProjectAs(project: ApexProject): Promise<SaveResult> {
    const fileName = ProjectSerializer.fileName(project);
    const picker = (window as PickerWindow).showSaveFilePicker;
    if (picker) {
      try {
        const handle = await picker.call(window, { suggestedName: fileName, types: PROJECT_TYPES });
        await this.write(handle, project);
        return { saved: true, filePath: this.remember(handle), fileName: handle.name };
      } catch (err) {
        if (isCancel(err)) return { saved: false };
        throw err;
      }
    }
    downloadFile(new Blob([ProjectSerializer.serialize(project)], { type: 'application/json' }), fileName);
    return { saved: true, fileName };
  }

  private async write(handle: FileHandle, project: ApexProject) {
    const stream = await handle.createWritable();
    await stream.write(ProjectSerializer.serialize(project));
    await stream.close();
  }

  private remember(handle: FileHandle): string {
    const key = `web:${this.nextHandle++}:${handle.name}`;
    this.handles.set(key, handle);
    return key;
  }

  public async exportFile(data: string | Uint8Array | Blob, defaultName: string, _filters?: FileFilterOption[]): Promise<boolean> {
    downloadFile(data instanceof Blob ? data : new Blob([data]), defaultName);
    return true;
  }

  public async getRecentProjects(): Promise<string[]> {
    return [];
  }

  public async openRecentProject(): Promise<FloZProjectFile> {
    throw new Error('A web page cannot open a file by its path. Use Open Project.');
  }

  public setWindowModified(_modified: boolean): void {
    // The page asks before it is left with unwritten changes; see the workspace
  }

  public closeWindow(): void {
    window.close();
  }

  public onMenuAction(_callback: (action: string) => void): () => void {
    return () => {};
  }

  public onOpenFile(_callback: (filePath: string) => void): () => void {
    return () => {};
  }
}
