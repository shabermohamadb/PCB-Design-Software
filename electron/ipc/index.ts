/**
 * FLOZ ECA - File access of the desktop app
 * The page never names a file to write on its own: it can only write to files that the user picked
 * in a dialog or opened, and read those plus the recent ones.
 */

import { app, BrowserWindow, dialog, FileFilter, ipcMain, IpcMainInvokeEvent } from 'electron';
import { promises as fs } from 'fs';
import path from 'path';
import { PROJECT_FILE_EXTENSIONS } from '../../src/core/projectFiles';
import type { FileResult, PlatformInfo } from '../../src/platform/types';

const PROJECT_FILTERS: FileFilter[] = [
  { name: 'FLOZ ECA project', extensions: PROJECT_FILE_EXTENSIONS },
  { name: 'All files', extensions: ['*'] },
];
const MAX_RECENT = 15;

/** Files the user has picked or opened since the start */
const allowed = new Set<string>();
const recentFile = () => path.join(app.getPath('userData'), 'recent_projects.json');

/** Lets the page read this project file, because the user or the system asked to open it */
export function allowFile(filePath: string): string {
  const full = path.resolve(filePath);
  allowed.add(full);
  return full;
}

async function recentProjects(): Promise<string[]> {
  try {
    const list = JSON.parse(await fs.readFile(recentFile(), 'utf-8'));
    return Array.isArray(list) ? list.filter((p): p is string => typeof p === 'string') : [];
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') console.error('The list of recent projects could not be read:', err);
    return [];
  }
}

async function rememberProject(filePath: string) {
  const list = [filePath, ...(await recentProjects()).filter((p) => p !== filePath)].slice(0, MAX_RECENT);
  try {
    await writeWhole(recentFile(), JSON.stringify(list, null, 2));
    app.addRecentDocument(filePath);
  } catch (err) {
    console.error('The list of recent projects could not be updated:', err);
  }
}

/** Writes next to the target and then renames, so that a crash or full disk never leaves half a file */
async function writeWhole(filePath: string, data: string | Uint8Array) {
  const temporary = `${filePath}.${process.pid}.tmp`;
  try {
    const file = await fs.open(temporary, 'w');
    try {
      await file.writeFile(data);
      await file.sync();
    } finally {
      await file.close();
    }
    await fs.rename(temporary, filePath);
  } catch (err) {
    await fs.rm(temporary, { force: true });
    throw err;
  }
}

const failure = (err: unknown): FileResult => ({ success: false, error: err instanceof Error ? err.message : String(err) });

async function readProject(filePath: string): Promise<FileResult> {
  try {
    const content = await fs.readFile(filePath, 'utf-8');
    await rememberProject(filePath);
    return { success: true, filePath, fileName: path.basename(filePath), content };
  } catch (err) {
    return failure(err);
  }
}

async function saveAs(window: BrowserWindow, data: string | Uint8Array, defaultName: string, filters: FileFilter[], title: string): Promise<FileResult> {
  const picked = await dialog.showSaveDialog(window, { title, defaultPath: defaultName, filters });
  if (picked.canceled || !picked.filePath) return { success: false, canceled: true };
  try {
    await writeWhole(picked.filePath, data);
    return { success: true, filePath: picked.filePath, fileName: path.basename(picked.filePath) };
  } catch (err) {
    return failure(err);
  }
}

async function saveProjectAs(window: BrowserWindow, content: string, defaultName: string): Promise<FileResult> {
  const result = await saveAs(window, content, defaultName, PROJECT_FILTERS, 'Save project');
  if (result.success && result.filePath) {
    allowFile(result.filePath);
    await rememberProject(result.filePath);
  }
  return result;
}

/** Registers the handlers once for the whole program; each call acts on the window it came from */
export function registerIPCHandlers() {
  const windowOf = (event: IpcMainInvokeEvent) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!window) throw new Error('The window is closed.');
    return window;
  };

  ipcMain.on('platform:info', (event) => {
    const info: PlatformInfo = {
      isElectron: true,
      isWindows: process.platform === 'win32',
      isLinux: process.platform === 'linux',
      isMacOS: process.platform === 'darwin',
      isWeb: false,
      platformName: process.platform as PlatformInfo['platformName'],
      appVersion: app.getVersion(),
    };
    event.returnValue = info;
  });

  ipcMain.handle('project:open', async (event): Promise<FileResult> => {
    const picked = await dialog.showOpenDialog(windowOf(event), { title: 'Open project', filters: PROJECT_FILTERS, properties: ['openFile'] });
    if (picked.canceled || picked.filePaths.length === 0) return { success: false, canceled: true };
    return readProject(allowFile(picked.filePaths[0]));
  });

  ipcMain.handle('project:open-recent', async (_event, filePath: unknown): Promise<FileResult> => {
    if (typeof filePath !== 'string') return { success: false, error: 'No file was named.' };
    const full = path.resolve(filePath);
    if (!allowed.has(full) && !(await recentProjects()).includes(full)) return { success: false, error: 'This file is not one of the recent projects.' };
    return readProject(allowFile(full));
  });

  ipcMain.handle('project:save', async (event, content: string, defaultName: string, filePath?: string): Promise<FileResult> => {
    if (!filePath || !(allowed.has(path.resolve(filePath)) || (await recentProjects()).includes(filePath))) {
      return saveProjectAs(windowOf(event), content, filePath || defaultName);
    }
    try {
      await writeWhole(filePath, content);
      await rememberProject(filePath);
      return { success: true, filePath, fileName: path.basename(filePath) };
    } catch (err) {
      return failure(err);
    }
  });

  ipcMain.handle('project:save-as', (event, content: string, defaultName: string) => saveProjectAs(windowOf(event), content, defaultName));

  ipcMain.handle('file:export', (event, data: string | Uint8Array, defaultName: string, filters?: FileFilter[]) =>
    saveAs(windowOf(event), data, defaultName, [...(filters || []), { name: 'All files', extensions: ['*'] }], 'Export file')
  );

  ipcMain.handle('project:recent', recentProjects);
}
