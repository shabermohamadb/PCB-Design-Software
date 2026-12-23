/**
 * FLOZ ECA - Commands of the workspace
 * One table for the menus, the toolbar hints, the command palette, the keyboard and the desktop
 * menu, so that they always agree.
 */

export interface CommandDefinition {
  title: string;
  /** Keys as shown to the user. "Ctrl" also accepts the Command key on a Mac. */
  shortcut?: string;
  /** Further keys for the same command */
  aliases?: string[];
  /** The browser keeps this shortcut for itself, so it only exists in the desktop app */
  desktopOnlyShortcut?: boolean;
  /** Changes text when a text field has the focus, so the command must leave it alone there */
  textEditing?: boolean;
}

export const COMMANDS = {
  'project-new': { title: 'New Project...', shortcut: 'Ctrl+N', desktopOnlyShortcut: true },
  'project-open': { title: 'Open Project...', shortcut: 'Ctrl+O' },
  'project-save': { title: 'Save Project', shortcut: 'Ctrl+S' },
  'project-save-as': { title: 'Save Project As...', shortcut: 'Ctrl+Shift+S' },
  'project-start': { title: 'Start Window / Projects...' },
  'project-settings': { title: 'Project Settings...' },
  'project-cloud-save': { title: 'Save Project to Cloud' },
  'export-fabrication': { title: 'Export Gerber Package ZIP...', shortcut: 'Ctrl+E' },
  'export-bom': { title: 'Export Bill of Materials (CSV)...' },
  'export-placement': { title: 'Export Pick and Place (CSV)...' },
  'edit-undo': { title: 'Undo', shortcut: 'Ctrl+Z', textEditing: true },
  'edit-redo': { title: 'Redo', shortcut: 'Ctrl+Y', aliases: ['Ctrl+Shift+Z'], textEditing: true },
  'view-schematic': { title: 'Schematic Capture', shortcut: 'F1' },
  'view-pcb': { title: 'PCB Layout Editor', shortcut: 'F2' },
  'view-3d': { title: '3D Board Viewer', shortcut: 'F3' },
  'view-simulation': { title: 'SPICE Simulation', shortcut: 'F4' },
  'view-gerbview': { title: 'Gerber Viewer', shortcut: 'F5' },
  'view-calculator': { title: 'PCB Calculators', shortcut: 'F6' },
  'view-properties': { title: 'Toggle Properties Inspector' },
  'view-palette': { title: 'Command Palette...', shortcut: 'Ctrl+K' },
  'board-sync': { title: 'Update PCB from Schematic', shortcut: 'F8' },
  'inspect-drc': { title: 'Run Design Rules Check (DRC)', shortcut: 'F9' },
  'inspect-erc': { title: 'Run Electrical Rules Check (ERC)', shortcut: 'Shift+F9' },
  'inspect-health': { title: 'Project Health & Verification...' },
  'library-manager': { title: 'Component Library Manager...' },
  'library-symbols': { title: 'Add Symbol...' },
  'library-footprints': { title: 'Footprint Assignment Table...' },
  'library-missing': { title: 'Missing Assets Resolver...' },
  'tools-sketch': { title: 'Firmware Sketch Checker...' },
  'help-about': { title: 'About FLOZ ECA...' },
} satisfies Record<string, CommandDefinition>;

export type CommandId = keyof typeof COMMANDS;

export const commandDefinition = (id: CommandId): CommandDefinition => COMMANDS[id];

interface KeyLike {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

export function matchesShortcut(e: KeyLike, shortcut: string): boolean {
  const parts = shortcut.split('+');
  const key = parts[parts.length - 1];
  return (
    e.key.toLowerCase() === key.toLowerCase() &&
    (e.ctrlKey || e.metaKey) === parts.includes('Ctrl') &&
    e.shiftKey === parts.includes('Shift') &&
    e.altKey === parts.includes('Alt')
  );
}

export function commandForKey(e: KeyLike): CommandId | undefined {
  return (Object.keys(COMMANDS) as CommandId[]).find((id) => {
    const { shortcut, aliases = [] } = commandDefinition(id);
    return [shortcut, ...aliases].some((s) => s && matchesShortcut(e, s));
  });
}
