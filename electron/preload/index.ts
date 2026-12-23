/**
 * FLOZ ECA - Bridge between the page and the desktop app
 * Runs in the sandbox with context isolation: the page gets these functions and nothing else.
 */

import { contextBridge, ipcRenderer } from 'electron';
import type { FloZBridge } from '../../src/platform/types';

function listen(channel: string, callback: (value: string) => void): () => void {
  const handler = (_event: unknown, value: string) => callback(value);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

const bridge: FloZBridge = {
  getPlatformInfo: () => ipcRenderer.sendSync('platform:info'),
  openProjectDialog: () => ipcRenderer.invoke('project:open'),
  openRecentProject: (filePath) => ipcRenderer.invoke('project:open-recent', filePath),
  saveProjectDialog: (content, defaultName, filePath) => ipcRenderer.invoke('project:save', content, defaultName, filePath),
  saveProjectAsDialog: (content, defaultName) => ipcRenderer.invoke('project:save-as', content, defaultName),
  exportFileDialog: (data, defaultName, filters) => ipcRenderer.invoke('file:export', data, defaultName, filters),
  getRecentProjects: () => ipcRenderer.invoke('project:recent'),
  onMenuCommand: (callback) => listen('menu:action', callback),
  onOpenFile: (callback) => {
    const stop = listen('file:open', callback);
    // The program may have been started by opening a file, before the page was listening
    ipcRenderer.send('file:ready');
    return stop;
  },
  setWindowModified: (modified) => ipcRenderer.send('window:modified', modified),
  closeWindow: () => ipcRenderer.send('window:close'),
};

contextBridge.exposeInMainWorld('flozBridge', bridge);
