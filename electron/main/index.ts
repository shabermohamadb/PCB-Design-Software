/**
 * FLOZ ECA - Desktop app (Electron main process)
 * Opens the window, builds the native menu and guards unsaved work.
 */

import { app, BrowserWindow, dialog, ipcMain, Menu, MenuItemConstructorOptions, session, shell } from 'electron';
import path from 'path';
import { CommandId, commandDefinition } from '../../src/core/commands';
import { PROJECT_FILE_EXTENSION } from '../../src/core/projectFiles';
import { allowFile, registerIPCHandlers } from '../ipc/index';

const APP_NAME = 'FLOZ ECA';
const isMac = process.platform === 'darwin';
const devServerUrl = app.isPackaged ? undefined : process.env.VITE_DEV_SERVER_URL;

let mainWindow: BrowserWindow | null = null;
/** The project has changes that are not in a file */
let modified = false;
/** Project file to open as soon as the page listens */
let fileToOpen: string | null = null;

const projectFileIn = (args: string[]) => args.slice(1).find((a) => a.toLowerCase().endsWith(`.${PROJECT_FILE_EXTENSION}`));

function openFile(filePath: string) {
  fileToOpen = allowFile(filePath);
  mainWindow?.webContents.send('file:open', fileToOpen);
}

function createWindow() {
  const window = new BrowserWindow({
    width: 1366,
    height: 850,
    minWidth: 1024,
    minHeight: 700,
    title: APP_NAME,
    backgroundColor: '#1e1e1e',
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
    show: false,
  });
  mainWindow = window;
  modified = false;

  window.once('ready-to-show', () => window.show());
  window.on('page-title-updated', (event) => event.preventDefault());

  // The window only ever shows the program itself. Web links open in the user's browser.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^(https?|mailto):/.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event, url) => {
    if (devServerUrl && url.startsWith(devServerUrl)) return;
    event.preventDefault();
    if (/^(https?|mailto):/.test(url)) void shell.openExternal(url);
  });

  window.on('close', (event) => {
    if (!modified) return;
    event.preventDefault();
    const choice = dialog.showMessageBoxSync(window, {
      type: 'warning',
      title: APP_NAME,
      message: 'Save the changes to your project before closing?',
      detail: 'The project stays on this computer either way and opens again next time, but its file will not have your latest changes.',
      buttons: ['Save', "Don't Save", 'Cancel'],
      defaultId: 0,
      cancelId: 2,
      noLink: true,
    });
    if (choice === 0) window.webContents.send('menu:action', 'project-save-and-close');
    if (choice === 1) {
      modified = false;
      window.close();
    }
  });
  window.on('closed', () => {
    mainWindow = null;
  });

  if (devServerUrl) void window.loadURL(devServerUrl);
  else void window.loadFile(path.join(__dirname, '../dist-desktop/index.html'));
}

function buildApplicationMenu(): Menu {
  const command = (id: CommandId): MenuItemConstructorOptions => {
    const { title, shortcut } = commandDefinition(id);
    return {
      label: title,
      accelerator: shortcut?.replace('Ctrl', 'CmdOrCtrl'),
      // The page handles the keys itself, because it knows when the user is typing in a field
      registerAccelerator: false,
      click: () => mainWindow?.webContents.send('menu:action', id),
    };
  };
  const separator: MenuItemConstructorOptions = { type: 'separator' };

  const template: MenuItemConstructorOptions[] = [
    ...(isMac ? [{ role: 'appMenu' } as MenuItemConstructorOptions] : []),
    {
      label: '&File',
      submenu: [
        command('project-new'),
        command('project-open'),
        command('project-start'),
        separator,
        command('project-save'),
        command('project-save-as'),
        separator,
        command('export-fabrication'),
        command('export-bom'),
        command('export-placement'),
        separator,
        { role: isMac ? 'close' : 'quit' },
      ],
    },
    {
      label: '&Edit',
      submenu: [command('edit-undo'), command('edit-redo'), separator, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }],
    },
    {
      label: '&View',
      submenu: [
        command('view-schematic'),
        command('view-pcb'),
        command('view-3d'),
        command('view-simulation'),
        command('view-gerbview'),
        command('view-calculator'),
        separator,
        command('view-properties'),
        command('view-palette'),
        separator,
        { role: 'togglefullscreen', accelerator: 'F11' },
      ],
    },
    {
      label: '&Project',
      submenu: [
        command('board-sync'),
        command('inspect-erc'),
        command('inspect-drc'),
        command('inspect-health'),
        separator,
        command('library-manager'),
        command('library-footprints'),
        command('library-missing'),
        separator,
        command('project-settings'),
      ],
    },
    { label: '&Help', submenu: [command('help-about')] },
  ];
  return Menu.buildFromTemplate(template);
}

// The browser inside looks for updates of its own parts; the program works without a network
app.commandLine.appendSwitch('disable-component-update');

if (!app.requestSingleInstanceLock()) {
  // Another window is open already; it receives the file through second-instance
  app.quit();
} else {
  const startFile = projectFileIn(process.argv);
  if (startFile) fileToOpen = allowFile(startFile);

  app.on('second-instance', (_event, argv, workingDirectory) => {
    const file = projectFileIn(argv);
    if (file) openFile(path.resolve(workingDirectory, file));
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
  app.on('open-file', (event, filePath) => {
    event.preventDefault();
    openFile(filePath);
  });

  ipcMain.on('file:ready', (event) => {
    if (!fileToOpen) return;
    event.sender.send('file:open', fileToOpen);
    fileToOpen = null;
  });
  ipcMain.on('window:modified', (_event, value: unknown) => {
    modified = value === true;
    mainWindow?.setDocumentEdited(modified);
    mainWindow?.setTitle(modified ? `${APP_NAME} (unsaved changes)` : APP_NAME);
  });
  ipcMain.on('window:close', () => mainWindow?.close());

  void app.whenReady().then(() => {
    // The program needs none of the browser's device permissions
    session.defaultSession.setPermissionRequestHandler((_contents, permission, allow) => allow(permission === 'clipboard-sanitized-write' || permission === 'fullscreen'));
    // It would download dictionaries from the internet
    session.defaultSession.setSpellCheckerEnabled(false);
    session.defaultSession.setSpellCheckerLanguages([]);
    registerIPCHandlers();
    Menu.setApplicationMenu(buildApplicationMenu());
    createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (!isMac) app.quit();
  });
}
