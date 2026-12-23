/**
 * FLOZ ECA - Platform interface
 * What the program needs from its surroundings, implemented for the web browser and for the desktop
 * app (Electron).
 */

import { ApexProject } from '../core/types';

export interface PlatformInfo {
  isElectron: boolean;
  isWindows: boolean;
  isLinux: boolean;
  isMacOS: boolean;
  isWeb: boolean;
  platformName: 'web' | 'win32' | 'linux' | 'darwin';
  appVersion: string;
}

export interface FloZProjectFile {
  filePath?: string;
  fileName: string;
  project: ApexProject;
  /** What was repaired or left out while reading */
  warnings: string[];
}

export interface FileFilterOption {
  name: string;
  extensions: string[];
}

/** `saved` is false only when the user cancelled. A failure throws an error. */
export interface SaveResult {
  saved: boolean;
  filePath?: string;
  fileName?: string;
}

export interface PlatformAPI {
  isDesktop(): boolean;
  getPlatformInfo(): PlatformInfo;

  /** Lets the user pick a project file. Null when they cancel; an error when it cannot be read. */
  openProject(): Promise<FloZProjectFile | null>;

  /** Saves to the file the project came from, or asks for one when it has none */
  saveProject(project: ApexProject, filePath?: string): Promise<SaveResult>;

  /** Asks where to save, and saves there */
  saveProjectAs(project: ApexProject): Promise<SaveResult>;

  /** Saves any other file, such as an export. False when the user cancelled. */
  exportFile(data: string | Uint8Array | Blob, defaultName: string, filters?: FileFilterOption[]): Promise<boolean>;

  /** Paths of project files used recently. Always empty in the browser, which gives no access to them. */
  getRecentProjects(): Promise<string[]>;
  openRecentProject(filePath: string): Promise<FloZProjectFile>;

  /** Tells the window whether closing it would lose changes that are not in a file */
  setWindowModified(modified: boolean): void;
  closeWindow(): void;

  /** Commands chosen in the native application menu */
  onMenuAction(callback: (action: string) => void): () => void;
  /** Project files the operating system asks the program to open */
  onOpenFile(callback: (filePath: string) => void): () => void;
}

export interface FileResult {
  success: boolean;
  canceled?: boolean;
  filePath?: string;
  fileName?: string;
  content?: string;
  error?: string;
}

/** Functions that the desktop shell offers to the page; see electron/preload */
export interface FloZBridge {
  getPlatformInfo: () => PlatformInfo;
  openProjectDialog: () => Promise<FileResult>;
  openRecentProject: (filePath: string) => Promise<FileResult>;
  saveProjectDialog: (content: string, defaultName: string, filePath?: string) => Promise<FileResult>;
  saveProjectAsDialog: (content: string, defaultName: string) => Promise<FileResult>;
  exportFileDialog: (data: string | Uint8Array, defaultName: string, filters?: FileFilterOption[]) => Promise<FileResult>;
  getRecentProjects: () => Promise<string[]>;
  onMenuCommand: (callback: (action: string) => void) => () => void;
  onOpenFile: (callback: (filePath: string) => void) => () => void;
  setWindowModified: (modified: boolean) => void;
  closeWindow: () => void;
}

declare global {
  interface Window {
    flozBridge?: FloZBridge;
  }
}
