/**
 * FLOZ ECA - Workspace
 * Connects the open project with the views: menus, editors, side panels and dialogs.
 */

import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  Box,
  Calculator,
  CheckCircle2,
  Cloud,
  Cpu,
  Download,
  ExternalLink,
  FileCode,
  FilePlus,
  FileText,
  FolderOpen,
  GitMerge,
  HelpCircle,
  Info,
  Layers,
  LayoutDashboard,
  LucideIcon,
  Mail,
  Moon,
  Package,
  Plus,
  Redo2,
  RefreshCw,
  Save,
  Search,
  Settings as SettingsIcon,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Sparkles,
  Sun,
  Terminal,
  Undo2,
  User as UserIcon,
  X,
} from 'lucide-react';

import { SchematicCompiler } from '../ai/generation/schematicCompiler';
import { DesignIntent } from '../ai/generation/designIntent';
import { FloZAIPanel } from '../ai/FloZAIPanel';
import { readLocal, writeLocal } from '../core/localStore';
import { CommandItem, CommandPalette } from '../components/common/CommandPalette';
import { Logo } from '../components/branding/Logo';
import { SplashIntro } from '../components/branding/SplashIntro';
import { AnalyticsService } from '../core/analytics';
import { APP_NAME } from '../core/appInfo';
import { AuthService, User } from '../core/auth';
import { CloudProjectService } from '../core/cloudProjects';
import { CommandId, commandDefinition, commandForKey } from '../core/commands';
import { eventBus } from '../core/eventBus';
import { readableInk } from '../core/pcb/boardColors';
import { ProjectSession } from '../core/models/projectSession';
import { FocusRequest, isBoardItem, SelectedItem } from '../core/selection';
import { SEOEngine } from '../core/seo';
import { ApexProject, DiagnosticViolation, PCBLayerId } from '../core/types';
import { DRCPanel } from '../features/drc/DRCPanel';
import { ERCPanel } from '../features/erc/ERCPanel';
import { FootprintAssignment } from '../features/library-manager/FootprintAssignment';
import { ImportPreviewModal } from '../features/library-manager/ImportPreviewModal';
import { LibraryManager } from '../features/library-manager/LibraryManager';
import { SymbolChooser } from '../features/library-manager/SymbolChooser';
import { BOMGenerator, PickAndPlaceGenerator } from '../features/manufacturing/bomGenerator';
import { packageName } from '../features/manufacturing/fabricationPackage';
import { ManufacturingModal } from '../features/manufacturing/ManufacturingModal';
import { PCBEditor } from '../features/pcb-editor/PCBEditor';
import { PlacingSymbol, SchematicEditor } from '../features/schematic-editor/SchematicEditor';
import { Dashboard } from '../pages/Dashboard';
import { Landing } from '../pages/Landing';
import { Login } from '../pages/auth/Login';
import { FloZProjectFile, platform } from '../platform';
import { AssetResolver } from '../services/libraries/assetResolver';
import { describeImport, ImportAnalysisSummary, LibraryImportAnalyzer } from '../services/libraries/importAnalyzer';
import { Autosave } from '../services/storage/autosave';
import { projectStore } from '../services/storage/projectStore';
import { PROJECT_FILE_EXTENSIONS } from '../core/projectFiles';
import { ProjectSerializer } from '../core/serialization';
import { ECOEngine } from '../sync/ecoEngine';
import { AppThemeId, ThemeManager } from '../theme/themeManager';
import { AboutModal, AboutTabId } from './AboutModal';
import { AuthModal } from './AuthModal';
import { CookieConsentBanner } from './CookieConsentBanner';
import { ErrorBoundary } from './ErrorBoundary';
import { isDialogOpen, isTyping } from './keyboard';
import { MissingAssetsModal } from './MissingAssetsModal';
import { createProject, NewProjectDialog } from './NewProjectDialog';
import { NotFoundPage } from './NotFoundPage';
import { PrivacyPolicyModal } from './PrivacyPolicyModal';
import { ProjectHealthModal } from './ProjectHealthModal';
import { PropertiesPanel } from './PropertiesPanel';
import { currentRoute, Route, showAddress, WorkspaceTab } from './routes';
import { SettingsModal } from './SettingsModal';
import { TermsModal } from './TermsModal';
import { Menu, MenuBar, MenuEntry } from './workspace/MenuBar';
import { PromptToPCBModal } from './workspace/PromptToPCBModal';

// Views that are not needed at the start are loaded when they are opened
const Calculators = lazy(() => import('../calculator/Calculators').then((m) => ({ default: m.Calculators })));
const GerberViewer = lazy(() => import('../features/gerbview/GerberViewer').then((m) => ({ default: m.GerberViewer })));
const LiveCircuitLab = lazy(() => import('../features/simulation/LiveCircuitLab').then((m) => ({ default: m.LiveCircuitLab })));
const SimulationPanel = lazy(() => import('../features/simulation/SimulationPanel').then((m) => ({ default: m.SimulationPanel })));
const Board3DViewer = lazy(() => import('../features/3d-viewer/Board3DViewer').then((m) => ({ default: m.Board3DViewer })));

type SidePanel = 'properties' | 'erc' | 'drc' | 'ai';
type Dialog =
  | 'settings'
  | 'sketch'
  | 'auth'
  | 'prompt'
  | 'symbols'
  | 'footprints'
  | 'library'
  | 'fabrication'
  | 'about'
  | 'health'
  | 'assets'
  | 'privacy'
  | 'terms'
  | 'new-project';

interface Toast {
  id: number;
  text: string;
  kind: 'info' | 'error';
}

interface Props {
  session: ProjectSession;
  autosave: Autosave;
  /** Problems found while starting */
  notices: string[];
}

const TABS: Array<{ id: WorkspaceTab; label: string; icon: LucideIcon; title: string; description: string }> = [
  { id: 'schematic', label: 'Schematic Capture', icon: FileText, title: 'Schematic Capture', description: 'Draw multi-sheet schematics with KiCad compatible symbols and check them with Electrical Rule Checks.' },
  { id: 'pcb', label: 'PCB Layout', icon: Layers, title: 'PCB Layout', description: 'Place parts, route tracks on up to eight copper layers and check the board with Design Rule Checks.' },
  { id: '3d', label: '3D Board Viewer', icon: Box, title: '3D Board Viewer', description: 'Look at the populated board in 3D.' },
  { id: 'simulation', label: 'SPICE Sim', icon: Activity, title: 'Circuit Simulation', description: 'Simulate the circuit: operating point, transient, DC sweep and AC analysis.' },
  { id: 'gerbview', label: 'Gerber Viewer', icon: FileCode, title: 'Gerber and Drill Viewer', description: 'Inspect Gerber and Excellon files before ordering boards.' },
  { id: 'calculator', label: 'Calculators', icon: Calculator, title: 'PCB Calculators', description: 'Calculate track current, impedance and other board values.' },
];

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));
const startParameter = (name: string) => new URLSearchParams(window.location.search).get(name);

function savedPanelWidth(): number {
  const wanted = parseInt(startParameter('panel_width') || readLocal('floz_right_panel_width') || '', 10);
  return Number.isFinite(wanted) ? Math.min(850, Math.max(260, wanted)) : 300;
}

export const Workspace: React.FC<Props> = ({ session, autosave, notices }) => {
  const { project, modified, fileName, filePath, undoName, redoName } = useSyncExternalStore(session.subscribe, session.getState);
  const saveStatus = useSyncExternalStore(autosave.subscribe, autosave.getStatus);
  const updateProject = session.update;

  const [route, setRoute] = useState<Route>(currentRoute);
  const [dialog, setDialog] = useState<Dialog | null>(route.dialog ?? null);
  const [showPalette, setShowPalette] = useState(false);
  const [aboutTab, setAboutTab] = useState<AboutTabId>('about-eca');
  const [footprintFor, setFootprintFor] = useState<string | undefined>();
  const [importAnalysis, setImportAnalysis] = useState<ImportAnalysisSummary | null>(null);
  const [user, setUser] = useState<User>(() => AuthService.getUser());
  const [theme, setTheme] = useState<AppThemeId>(() => ThemeManager.getInitialTheme());

  const [panel, setPanel] = useState<SidePanel>(() => {
    const wanted = startParameter('panel');
    return wanted === 'erc' || wanted === 'drc' || wanted === 'ai' ? wanted : 'properties';
  });
  const [panelOpen, setPanelOpen] = useState(() => {
    if (startParameter('right_panel') === 'collapsed' || startParameter('panel') === 'none') return false;
    return startParameter('right_panel') === 'open' || window.innerWidth >= 900;
  });
  const [panelWidth, setPanelWidth] = useState(savedPanelWidth);

  const [selection, setSelection] = useState<SelectedItem[]>([]);
  const [focus, setFocus] = useState<FocusRequest | null>(null);
  const [placing, setPlacing] = useState<PlacingSymbol | null>(null);
  const [activeLayer, setActiveLayer] = useState<PCBLayerId>('F.Cu');

  // ----- Messages -----
  const [toasts, setToasts] = useState<Toast[]>(() => notices.map((text, i) => ({ id: -1 - i, text, kind: 'error' })));
  const nextToast = useRef(1);
  const dismiss = useCallback((id: number) => setToasts((all) => all.filter((t) => t.id !== id)), []);
  const notify = useCallback(
    (text: string, kind: Toast['kind'] = 'info') => {
      const id = nextToast.current++;
      setToasts((all) => [...all.slice(-3), { id, text, kind }]);
      // A failure stays until it has been read
      if (kind === 'info') setTimeout(() => dismiss(id), 4000);
    },
    [dismiss]
  );
  const attempt = useCallback(
    async (what: string, work: () => unknown) => {
      try {
        await work();
      } catch (err) {
        console.error(`${what}:`, err);
        notify(`${what}: ${errorText(err)}`, 'error');
      }
    },
    [notify]
  );

  const changeMaskColor = useCallback(
    (solderMaskColor: string) =>
      updateProject((p) => ({ ...p, pcb: { ...p.pcb, solderMaskColor, silkscreenColor: readableInk(solderMaskColor, p.pcb.silkscreenColor) } }), 'Change solder mask colour'),
    [updateProject]
  );

  // ----- Navigation -----
  const goTo = useCallback((next: Partial<Route>) => {
    setRoute((prev) => {
      const target = { ...prev, dialog: undefined, ...next };
      showAddress(target);
      return target;
    });
  }, []);
  const openTab = useCallback((tab: WorkspaceTab) => goTo({ view: 'workspace', tab }), [goTo]);

  useEffect(() => {
    const onPop = () => {
      const next = currentRoute();
      setRoute(next);
      setDialog(next.dialog ?? null);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    const tab = TABS.find((t) => t.id === route.tab) ?? TABS[0];
    const page =
      route.view === 'not-found'
        ? { title: 'Page Not Found (404)', description: 'There is no such page.', path: '/404' }
        : route.view === 'dashboard'
          ? { title: 'Projects', description: 'Create, open and manage board projects.', path: '/dashboard' }
          : route.view === 'workspace'
            ? { title: tab.title, description: tab.description, path: `/workspace/${tab.id}` }
            : null;
    if (!page) return;
    SEOEngine.updateMeta({ title: page.title, description: page.description, canonicalPath: page.path, noIndex: route.view === 'not-found' });
    AnalyticsService.trackPageView(page.path, page.title);
  }, [route.view, route.tab]);

  useEffect(() => AuthService.subscribe(setUser), []);
  useEffect(() => ThemeManager.applyTheme(theme), [theme]);

  // ----- Project -----
  const showProject = useCallback(
    async (next: ApexProject, file: { filePath?: string; fileName?: string; modified?: boolean } = {}) => {
      await autosave.flush();
      session.open(next, file);
      setSelection([]);
      setFocus(null);
      setPlacing(null);
      await autosave.flush();
    },
    [session, autosave]
  );

  /** Opens a project that was read from a file */
  const showFile = useCallback(
    async (file: FloZProjectFile) => {
      await autosave.flush();
      let opened = file.project;
      const kept = await projectStore.load(opened.metadata.id);
      const differs = kept && ProjectSerializer.serialize(kept.project, false) !== ProjectSerializer.serialize(opened, false);
      if (kept?.modified && differs) {
        // Both versions are worth keeping: the file's gets an identity of its own
        opened = { ...opened, metadata: { ...opened.metadata, id: `${opened.metadata.id}_file_${Date.now().toString(36)}` } };
        notify('This device also has a version of the project with changes that are not in the file. Both are in your project list.');
      }
      await showProject(opened, file);
      if (file.warnings.length > 0) notify(`${file.fileName} was opened with repairs: ${file.warnings.join(' ')}`, 'error');
      else notify(`Opened ${file.fileName}`);
      goTo({ view: 'workspace', tab: opened.schematic.sheets.every((s) => s.symbols.length === 0) && opened.pcb.footprints.length > 0 ? 'pcb' : 'schematic' });
    },
    [autosave, showProject, notify, goTo]
  );

  const openFile = useCallback(
    () =>
      attempt('The project could not be opened', async () => {
        const file = await platform.openProject();
        if (file) await showFile(file);
      }),
    [attempt, showFile]
  );

  const save = useCallback(
    async (as: boolean): Promise<boolean> => {
      const state = session.getState();
      try {
        const result = as ? await platform.saveProjectAs(state.project) : await platform.saveProject(state.project, state.filePath);
        if (!result.saved) return false;
        session.markSaved(state.project, result);
        notify(`Saved ${result.fileName}`);
      } catch (err) {
        console.error('Save failed:', err);
        notify(`The project was not saved: ${errorText(err)}`, 'error');
        return false;
      }
      return true;
    },
    [session, notify]
  );

  const saveToCloud = useCallback(
    () =>
      attempt('The project was not saved to the cloud', async () => {
        if (!CloudProjectService.isAvailable()) {
          setDialog('auth');
          return;
        }
        await CloudProjectService.saveProject(session.getState().project);
        notify('Saved to the cloud');
      }),
    [attempt, session, notify]
  );

  const exportText = useCallback(
    (generate: (p: ApexProject) => string, suffix: string) =>
      attempt('The file was not exported', async () => {
        const current = session.getState().project;
        const name = `${packageName(current)}_${suffix}.csv`;
        if (await platform.exportFile(generate(current), name, [{ name: 'CSV table', extensions: ['csv'] }])) notify(`Exported ${name}`);
      }),
    [attempt, session, notify]
  );

  const undo = useCallback(() => {
    const name = session.undo();
    if (name) notify(`Undo: ${name}`);
  }, [session, notify]);
  const redo = useCallback(() => {
    const name = session.redo();
    if (name) notify(`Redo: ${name}`);
  }, [session, notify]);

  const syncBoard = useCallback(
    () =>
      attempt('The board was not updated', () => {
        const { project: next, report } = ECOEngine.synchronize(session.getState().project);
        updateProject(() => next, 'Update PCB from schematic');
        const changes = [
          report.newFootprintsCount && `${report.newFootprintsCount} added`,
          report.removedFootprintsCount && `${report.removedFootprintsCount} removed`,
          report.updatedFootprintsCount && `${report.updatedFootprintsCount} changed`,
          report.netChangesCount && `${report.netChangesCount} with new nets`,
        ].filter(Boolean);
        notify(changes.length > 0 ? `Board updated: parts ${changes.join(', ')}` : 'The board already matches the schematic');
        if (report.warnings.length > 0) notify(report.warnings.join(' '), 'error');
        openTab('pcb');
      }),
    [attempt, session, updateProject, notify, openTab]
  );

  const generateFromPrompt = (prompt: string) => {
    const plan = DesignIntent.parsePrompt(prompt);
    const proposal = plan && SchematicCompiler.compilePlan(plan, session.getState().project);
    if (!plan || !proposal) throw new Error('No built-in circuit fits this description, so nothing was added. Try one of the examples, or name the main parts.');
    if (proposal.validation && !proposal.validation.valid) throw new Error(`The circuit was not added: ${proposal.validation.issues.join(' ')}`);
    updateProject((prev) => ECOEngine.synchronize(proposal.applyAction(prev)).project, `Add circuit: ${plan.title}`);
    setDialog(null);
    openTab('schematic');
    notify(`Added "${plan.title}" with ${proposal.diff.addedComponents?.length ?? 0} parts. Check that it covers what you asked for.`);
    if (/left out/.test(proposal.description)) notify(proposal.description, 'error');
  };

  // Keep the window from closing over work that is not written yet
  useEffect(() => platform.setWindowModified(modified), [modified]);
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') void autosave.flush();
    };
    const onUnload = (e: BeforeUnloadEvent) => {
      if (autosave.getStatus().state === 'saved') return;
      void autosave.flush();
      if (!platform.isDesktop()) e.preventDefault();
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('beforeunload', onUnload);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('beforeunload', onUnload);
    };
  }, [autosave]);

  // ----- Panels and selection -----
  const showPanel = useCallback((next: SidePanel) => {
    setPanel(next);
    setPanelOpen(true);
  }, []);
  const togglePanel = (next: SidePanel) => {
    if (panel === next && panelOpen) setPanelOpen(false);
    else showPanel(next);
  };

  const askAssistant = useCallback(
    (question: string) => {
      showPanel('ai');
      // The panel listens once it is on screen
      setTimeout(() => eventBus.emit('FLOZ_AI_SUBMIT_PROMPT', { prompt: question }), 50);
    },
    [showPanel]
  );

  const showSheet = useCallback(
    (id: string) => session.show((prev) => ({ ...prev, schematic: { ...prev.schematic, activeSheetId: id } })),
    [session]
  );
  const locate = useCallback(
    (editor: 'schematic' | 'pcb', v: DiagnosticViolation) => {
      if (editor === 'schematic' && v.sheetId && v.sheetId !== session.getState().project.schematic.activeSheetId) {
        showSheet(v.sheetId);
      }
      setFocus((prev) => ({ editor, x: v.x, y: v.y, sheetId: v.sheetId, severity: v.severity, serial: (prev?.serial ?? 0) + 1 }));
      openTab(editor);
    },
    [session, showSheet, openTab]
  );

  // Parts selected in one editor are selected in the other when it opens
  const switchTab = useCallback(
    (tab: WorkspaceTab) => {
      const { schematic, pcb } = session.getState().project;
      setSelection((prev) => {
        if (tab === 'pcb' && prev.some((i) => !isBoardItem(i))) {
          const references = new Set(schematic.sheets.flatMap((s) => s.symbols).filter((s) => prev.some((i) => i.kind === 'symbol' && i.id === s.id)).map((s) => s.reference));
          return pcb.footprints.filter((f) => references.has(f.reference)).map((f) => ({ kind: 'footprint' as const, id: f.id }));
        }
        if (tab === 'schematic' && prev.some(isBoardItem)) {
          const references = new Set(pcb.footprints.filter((f) => prev.some((i) => i.kind === 'footprint' && i.id === f.id)).map((f) => f.reference));
          const sheet = schematic.sheets.find((s) => s.id === schematic.activeSheetId) ?? schematic.sheets[0];
          return sheet.symbols.filter((s) => references.has(s.reference)).map((s) => ({ kind: 'symbol' as const, id: s.id }));
        }
        return prev;
      });
      openTab(tab);
    },
    [session, openTab]
  );

  // The assistant selects parts by reference
  useEffect(() => {
    const select = (kind: 'symbol' | 'footprint', id?: string, reference?: string) => {
      const { schematic, pcb } = session.getState().project;
      const items = kind === 'symbol' ? schematic.sheets.flatMap((s) => s.symbols) : pcb.footprints;
      const found = items.find((i) => i.id === id || (reference && i.reference === reference));
      setSelection(found ? [{ kind, id: found.id }] : []);
    };
    const stop = [
      eventBus.on('SELECT_SYMBOL', (e) => select('symbol', e.symbolId, e.reference)),
      eventBus.on('SELECT_FOOTPRINT', (e) => select('footprint', e.footprintId, e.reference)),
    ];
    return () => stop.forEach((s) => s());
  }, [session]);

  const startSplitterDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    let width = panelWidth;
    const move = (ev: PointerEvent) => {
      width = Math.min(Math.max(300, window.innerWidth - 320), Math.max(260, window.innerWidth - ev.clientX));
      setPanelWidth(width);
    };
    const stop = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', stop);
      handle.removeEventListener('pointercancel', stop);
      writeLocal('floz_right_panel_width', String(Math.round(width)));
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', stop);
    handle.addEventListener('pointercancel', stop);
  };

  // ----- Commands -----
  const openAbout = (tab: AboutTabId) => {
    setAboutTab(tab);
    setDialog('about');
  };
  const run: Record<CommandId, () => void> = {
    'project-new': () => setDialog('new-project'),
    'project-open': () => void openFile(),
    'project-save': () => void save(false),
    'project-save-as': () => void save(true),
    'project-start': () => goTo({ view: 'dashboard' }),
    'project-settings': () => setDialog('settings'),
    'project-cloud-save': () => void saveToCloud(),
    'export-fabrication': () => setDialog('fabrication'),
    'export-bom': () => void exportText((p) => BOMGenerator.exportCSV(p), 'BOM'),
    'export-placement': () => void exportText((p) => PickAndPlaceGenerator.generate(p), 'PickAndPlace'),
    'edit-undo': undo,
    'edit-redo': redo,
    'view-schematic': () => switchTab('schematic'),
    'view-pcb': () => switchTab('pcb'),
    'view-3d': () => switchTab('3d'),
    'view-simulation': () => switchTab('simulation'),
    'view-gerbview': () => switchTab('gerbview'),
    'view-calculator': () => switchTab('calculator'),
    'view-properties': () => togglePanel('properties'),
    'view-palette': () => setShowPalette((v) => !v),
    'board-sync': syncBoard,
    'inspect-drc': () => {
      openTab('pcb');
      showPanel('drc');
    },
    'inspect-erc': () => {
      openTab('schematic');
      showPanel('erc');
    },
    'inspect-health': () => setDialog('health'),
    'library-manager': () => setDialog('library'),
    'library-symbols': () => {
      openTab('schematic');
      setDialog('symbols');
    },
    'library-footprints': () => {
      setFootprintFor(undefined);
      setDialog('footprints');
    },
    'library-missing': () => setDialog('assets'),
    'tools-sketch': () => setDialog('sketch'),
    'help-about': () => openAbout('about-eca'),
  };

  // Listeners stay for the life of the workspace and always use the latest state
  const live = useRef({ run, view: route.view, save, showFile, attempt });
  live.current = { run, view: route.view, save, showFile, attempt };

  useEffect(() => {
    const execute = (id: CommandId) => {
      const { view } = live.current;
      // Without an open editor only the commands about whole projects make sense
      if (view !== 'workspace' && !['project-new', 'project-open', 'project-save', 'project-save-as', 'project-start', 'help-about'].includes(id)) return;
      if (view === 'landing' || view === 'login' || view === 'signup') return;
      live.current.run[id]();
    };
    const onKey = (e: KeyboardEvent) => {
      const id = commandForKey(e);
      if (!id || e.defaultPrevented) return;
      if (commandDefinition(id).textEditing && isTyping(e.target)) return;
      e.preventDefault();
      if (e.repeat && id !== 'edit-undo' && id !== 'edit-redo') return;
      if (isDialogOpen() && id !== 'project-save') return;
      execute(id);
    };
    const onMenu = (action: string) => {
      if (action === 'project-save-and-close') {
        void live.current.save(false).then((saved) => {
          if (!saved) return;
          platform.setWindowModified(false);
          platform.closeWindow();
        });
      } else if (action in live.current.run && !isDialogOpen()) execute(action as CommandId);
    };
    const onOpenFile = (path: string) =>
      void live.current.attempt('The project could not be opened', async () => live.current.showFile(await platform.openRecentProject(path)));

    // Files dropped anywhere on the window
    const onDrop = (e: DragEvent) => {
      const files = Array.from(e.dataTransfer?.files ?? []);
      if (files.length === 0) return;
      e.preventDefault();
      const extension = (f: File) => f.name.toLowerCase().split('.').pop() || '';
      const projectFile = files.find((f) => PROJECT_FILE_EXTENSIONS.includes(extension(f)));
      const libraryFiles = files.filter((f) => ['kicad_sym', 'kicad_mod'].includes(extension(f)));
      void live.current.attempt('The file could not be read', async () => {
        if (libraryFiles.length > 0) setImportAnalysis(await LibraryImportAnalyzer.analyzeFiles(libraryFiles));
        else if (projectFile) await live.current.showFile({ fileName: projectFile.name, ...ProjectSerializer.read(await projectFile.text()) });
        else throw new Error('Drop a project (.floz) or a KiCad library file (.kicad_sym, .kicad_mod).');
      });
    };
    const onDragOver = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
    };

    window.addEventListener('keydown', onKey);
    window.addEventListener('drop', onDrop);
    window.addEventListener('dragover', onDragOver);
    const stopMenu = platform.onMenuAction(onMenu);
    const stopFiles = platform.onOpenFile(onOpenFile);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('drop', onDrop);
      window.removeEventListener('dragover', onDragOver);
      stopMenu();
      stopFiles();
    };
  }, []);

  const shortcutOf = (id: CommandId) => {
    const { shortcut, desktopOnlyShortcut } = commandDefinition(id);
    if (!shortcut || (desktopOnlyShortcut && !platform.isDesktop())) return undefined;
    return platform.getPlatformInfo().isMacOS ? shortcut.replace('Ctrl', '⌘') : shortcut;
  };
  const hint = (id: CommandId, title: string = commandDefinition(id).title) => {
    const keys = shortcutOf(id);
    return keys ? `${title} (${keys})` : title;
  };
  const entry = (id: CommandId, icon: LucideIcon, disabled = false): MenuEntry => ({
    label: commandDefinition(id).title,
    icon,
    shortcut: shortcutOf(id),
    disabled,
    action: () => live.current.run[id](),
  });

  const toggleTheme = () => setTheme(theme === 'dark' ? 'light' : 'dark');
  const menus: Menu[] = [
    {
      id: 'file',
      label: 'File',
      items: [
        entry('project-new', FilePlus),
        entry('project-open', FolderOpen),
        entry('project-start', LayoutDashboard),
        'separator',
        entry('project-save', Save),
        entry('project-save-as', Save),
        entry('project-cloud-save', Cloud),
        'separator',
        entry('export-fabrication', Download),
        entry('export-bom', FileText),
        entry('export-placement', FileText),
        'separator',
        entry('project-settings', SettingsIcon),
      ],
    },
    {
      id: 'edit',
      label: 'Edit',
      items: [
        { ...entry('edit-undo', Undo2, !undoName), label: undoName ? `Undo ${undoName}` : 'Undo' },
        { ...entry('edit-redo', Redo2, !redoName), label: redoName ? `Redo ${redoName}` : 'Redo' },
        'separator',
        { label: 'Preferences...', icon: SettingsIcon, action: () => setDialog('settings') },
      ],
    },
    {
      id: 'view',
      label: 'View',
      items: [
        ...TABS.map((t) => entry(`view-${t.id}` as CommandId, t.icon)),
        'separator',
        entry('view-properties', Sliders),
        { label: 'Toggle Electrical Rules (ERC)', icon: AlertTriangle, action: () => togglePanel('erc') },
        { label: 'Toggle Design Rules (DRC)', icon: ShieldAlert, action: () => togglePanel('drc') },
      ],
    },
    {
      id: 'project',
      label: 'Project',
      items: [
        entry('board-sync', RefreshCw),
        entry('inspect-health', ShieldCheck),
        entry('library-missing', AlertCircle),
        'separator',
        entry('library-manager', Layers),
        entry('library-footprints', Cpu),
      ],
    },
    { id: 'tools', label: 'Tools', items: [entry('tools-sketch', Activity), entry('library-symbols', Plus), entry('view-calculator', Calculator)] },
    { id: 'inspect', label: 'Inspect', items: [entry('inspect-erc', AlertTriangle), entry('inspect-drc', ShieldAlert)] },
    {
      id: 'help',
      label: 'Help',
      items: [
        entry('view-palette', Terminal),
        { label: 'Product Landing Page...', icon: ExternalLink, action: () => goTo({ view: 'landing' }) },
        'separator',
        entry('help-about', Info),
        { label: 'FLOZ AI Overview...', icon: Sparkles, action: () => openAbout('floz-ai') },
        { label: `How ${APP_NAME} Works...`, icon: GitMerge, action: () => openAbout('how-it-works') },
        { label: 'Features & Capabilities...', icon: Layers, action: () => openAbout('features') },
        { label: 'AI Disclaimer & Verification...', icon: ShieldAlert, action: () => openAbout('disclaimer') },
        { label: 'Frequently Asked Questions (FAQ)...', icon: HelpCircle, action: () => openAbout('faq') },
        { label: 'Contact & Support...', icon: Mail, action: () => openAbout('contact') },
        'separator',
        { label: 'Privacy Policy...', icon: ShieldCheck, action: () => setDialog('privacy') },
        { label: 'Terms of Service...', icon: FileText, action: () => setDialog('terms') },
      ],
    },
  ];

  const paletteCommands: CommandItem[] = [
    ...menus.flatMap((menu) =>
      menu.items.flatMap((item, i): CommandItem[] => {
        if (item === 'separator' || item.disabled || !item.icon) return [];
        const category = menu.id === 'view' ? 'Workspace' : menu.id === 'file' || menu.id === 'project' ? 'Project' : menu.id === 'help' ? 'System' : 'Tool';
        return [{ id: `${menu.id}_${i}`, title: item.label.replace(/\.\.\.$/, ''), category, shortcut: item.shortcut, icon: item.icon, action: item.action }];
      })
    ),
    { id: 'theme', title: `Switch to ${theme === 'dark' ? 'Light' : 'Dark'} Theme`, category: 'System', icon: theme === 'dark' ? Sun : Moon, action: toggleTheme },
  ].filter((c, i, all) => all.findIndex((o) => o.title === c.title) === i) as CommandItem[];

  const missingAssets = useMemo(
    () => (route.view === 'workspace' ? AssetResolver.scanProject(project).missingCount : 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- follows only these values on purpose
    [route.view, project.schematic, project.pcb.footprints]
  );

  // ----- Views -----
  const close = () => setDialog(null);
  const dialogs = (
    <>
      {dialog === 'new-project' && (
        <NewProjectDialog
          author={user.isGuest ? '' : user.name}
          onClose={close}
          onCreate={(created) => {
            close();
            void attempt('The project could not be created', async () => {
              await showProject(created, { modified: true });
              openTab('schematic');
            });
          }}
        />
      )}
      {dialog === 'settings' && (
        <SettingsModal
          isOpen
          onClose={close}
          project={project}
          onUpdateProject={updateProject}
          theme={theme}
          onSetTheme={setTheme}
          onOpenAuthModal={() => setDialog('auth')}
        />
      )}
      {dialog === 'auth' && <AuthModal isOpen onClose={close} onAuthSuccess={(u) => !u.isGuest && notify(`Signed in as ${u.name}`)} onOpenTerms={() => setDialog('terms')} onOpenPrivacyPolicy={() => setDialog('privacy')} />}
      {dialog === 'sketch' && (
        <Suspense fallback={null}>
          <LiveCircuitLab isOpen onClose={close} />
        </Suspense>
      )}
      {dialog === 'about' && <AboutModal isOpen onClose={close} initialTab={aboutTab} />}
      {dialog === 'privacy' && <PrivacyPolicyModal isOpen onClose={close} />}
      {dialog === 'terms' && <TermsModal isOpen onClose={close} />}
      {dialog === 'library' && <LibraryManager isOpen onClose={close} />}
      {dialog === 'prompt' && <PromptToPCBModal onGenerate={generateFromPrompt} onClose={close} />}
      {dialog === 'symbols' && (
        <SymbolChooser
          isOpen
          onClose={close}
          onSelectSymbol={(symbol, unitIndex) => {
            close();
            setPlacing({ symbol, unit: typeof unitIndex === 'number' ? symbol.units?.[unitIndex]?.unit : undefined, allUnits: unitIndex === 'all' });
          }}
        />
      )}
      {dialog === 'footprints' && <FootprintAssignment project={project} isOpen onClose={close} onUpdateProject={updateProject} initialSymbolId={footprintFor} />}
      {dialog === 'fabrication' && <ManufacturingModal project={project} isOpen onClose={close} />}
      {dialog === 'health' && <ProjectHealthModal isOpen onClose={close} project={project} onUpdateProject={updateProject} onNavigateTab={openTab} />}
      {dialog === 'assets' && <MissingAssetsModal isOpen onClose={close} project={project} onUpdateProject={updateProject} />}
      {importAnalysis && (
        <ImportPreviewModal analysis={importAnalysis} isOpen onClose={() => setImportAnalysis(null)} onImportComplete={(result) => notify(describeImport(result), result.storageError ? 'error' : undefined)} />
      )}
      <div className="fixed bottom-8 right-5 z-[60] flex flex-col items-end gap-1.5 pointer-events-none" aria-live="polite">
        {toasts.map((t) => (
          <div
            key={t.id}
            role={t.kind === 'error' ? 'alert' : 'status'}
            className="pointer-events-auto max-w-md bg-cad-panel text-cad-text border border-cad-border px-3 py-1.5 rounded-xs shadow-md text-xs font-medium flex items-start gap-2 animate-in fade-in slide-in-from-bottom-2 duration-100 font-mono"
          >
            {t.kind === 'error' ? <AlertTriangle size={13} className="text-amber-500 shrink-0 mt-0.5" /> : <CheckCircle2 size={13} className="text-emerald-500 shrink-0 mt-0.5" />}
            <span className="break-words min-w-0">{t.text}</span>
            <button onClick={() => dismiss(t.id)} aria-label="Dismiss" className="text-cad-textMuted hover:text-cad-text shrink-0 mt-0.5">
              <X size={12} />
            </button>
          </div>
        ))}
      </div>
      {!platform.isDesktop() && <CookieConsentBanner onOpenPrivacyPolicy={() => setDialog('privacy')} />}
    </>
  );
  const page = (content: React.ReactNode) => (
    <div className="h-screen w-screen flex flex-col bg-cad-bg text-cad-text">
      <SplashIntro />
      {content}
      {dialogs}
    </div>
  );

  if (route.view === 'landing') {
    return page(
      <Landing
        onOpenDashboard={() => goTo({ view: 'dashboard' })}
        onOpenLogin={() => goTo({ view: 'login' })}
        onOpenSignup={() => goTo({ view: 'signup' })}
        onOpenPrivacyPolicy={() => setDialog('privacy')}
        onOpenTerms={() => setDialog('terms')}
        onOpenAbout={() => openAbout('about-eca')}
        onOpenFAQ={() => openAbout('faq')}
        onOpenContact={() => openAbout('contact')}
      />
    );
  }
  if (route.view === 'login' || route.view === 'signup') {
    return page(
      <Login
        key={route.view}
        initialMode={route.view}
        onAuthSuccess={() => goTo({ view: 'dashboard' })}
        onSwitchToSignup={() => goTo({ view: 'signup' })}
        onSwitchToLogin={() => goTo({ view: 'login' })}
        onNavigateHome={() => goTo({ view: 'landing' })}
        onContinueAsGuest={() => goTo({ view: 'dashboard' })}
        onOpenTerms={() => setDialog('terms')}
        onOpenPrivacyPolicy={() => setDialog('privacy')}
      />
    );
  }
  if (route.view === 'not-found') {
    return page(<NotFoundPage onNavigateHome={() => goTo({ view: 'dashboard' })} onNavigateTab={openTab} />);
  }
  if (route.view === 'dashboard') {
    return page(
      <Dashboard
        currentProject={project}
        user={user}
        onOpenProject={(next) =>
          attempt('The project could not be opened', async () => {
            await showProject(next.project, next);
            openTab('schematic');
          })
        }
        onNewProject={() => setDialog('new-project')}
        onOpenFile={() => void openFile()}
        onOpenRecentFile={(path) => void attempt('The project could not be opened', async () => showFile(await platform.openRecentProject(path)))}
        onSaveToCloud={saveToCloud}
        onOpenWorkspaceTab={openTab}
        onOpenPromptSession={(prompt) =>
          void attempt('The project could not be created', async () => {
            await showProject(projectFromPrompt(prompt, user), { modified: true });
            openTab('schematic');
            askAssistant(prompt);
          })
        }
        onOpenLanding={() => goTo({ view: 'landing' })}
        onOpenSettings={() => setDialog('settings')}
        onOpenAuthModal={() => setDialog('auth')}
        onOpenAbout={() => openAbout('about-eca')}
        onOpenFAQ={() => openAbout('faq')}
        onOpenContact={() => openAbout('contact')}
        onOpenPrivacyPolicy={() => setDialog('privacy')}
        onOpenTerms={() => setDialog('terms')}
        theme={theme}
        onToggleTheme={toggleTheme}
      />
    );
  }

  const tab = route.tab;
  const sheets = project.schematic.sheets;
  const sheetIndex = Math.max(0, sheets.findIndex((s) => s.id === project.schematic.activeSheetId));
  const hasPanel = tab === 'schematic' || tab === 'pcb' || tab === '3d';
  const SAVE_TEXT = { saved: 'Saved on this device', pending: 'Saving soon', saving: 'Saving...', error: 'Not saved' };
  const toolButton =
    'px-2 py-0.5 bg-cad-panel hover:bg-cad-surfaceHover text-cad-text rounded-xs text-[11px] font-medium flex items-center gap-1.5 border border-cad-border transition-colors duration-fast';
  const iconButton = 'p-1.5 hover:bg-cad-surfaceHover rounded-xs disabled:opacity-30 text-cad-text hover:text-cad-textHeading transition-colors duration-fast';

  return (
    <div className="w-full h-screen flex flex-col bg-cad-bg text-cad-text select-none overflow-hidden font-sans">
      <SplashIntro />

      {/* 1. Menu bar */}
      <div className="h-7 bg-cad-header border-b border-cad-border px-2 flex items-center justify-between text-xs select-none z-50 shrink-0 min-w-0">
        <div className="flex items-center space-x-0.5">
          <button onClick={() => goTo({ view: 'dashboard' })} className="flex items-center px-1.5 py-0.5 rounded-xs hover:bg-cad-surfaceHover transition-colors duration-fast mr-1" title="Projects">
            <Logo size="sm" />
          </button>
          <MenuBar menus={menus} />
        </div>
        <div className="flex items-center gap-1.5 font-mono text-[11px] min-w-0">
          <ProjectName name={project.metadata.name} onRename={(name) => updateProject((prev) => ({ ...prev, metadata: { ...prev.metadata, name } }), 'Rename project')} />
          <span className="text-cad-textMuted text-[10px] truncate max-w-[200px]" title={filePath}>
            {fileName ? `${fileName}${modified ? ' (changed)' : ''}` : 'not in a file'}
          </span>
        </div>
      </div>

      {/* 2. Workstation tabs and quick controls */}
      <header className="h-8 bg-cad-panel border-b border-cad-border px-2 flex items-center justify-between text-xs select-none shrink-0 min-w-0 overflow-x-auto no-scrollbar">
        <div role="tablist" className="flex items-center h-full shrink-0">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              role="tab"
              aria-selected={tab === id}
              onClick={() => switchTab(id)}
              title={hint(`view-${id}` as CommandId, label)}
              className={`h-full px-3 text-xs font-medium flex items-center gap-1.5 transition-colors duration-fast border-b-2 border-r border-cad-border/30 shrink-0 ${
                tab === id
                  ? 'bg-cad-bg text-cad-textHeading border-b-blue-600 font-semibold'
                  : 'text-cad-textMuted border-b-transparent hover:text-cad-text hover:bg-cad-surfaceHover'
              }`}
            >
              <Icon size={13} className={tab === id ? 'text-blue-600 dark:text-blue-400' : 'text-cad-textMuted'} />
              <span>{label}</span>
            </button>
          ))}
        </div>

        <div className="flex items-center space-x-1 shrink-0 ml-2">
          <button onClick={() => void save(false)} title={hint('project-save')} aria-label="Save Project" className={iconButton}>
            <Save size={13} />
          </button>
          <button onClick={undo} disabled={!undoName} title={hint('edit-undo', undoName ? `Undo ${undoName}` : 'Undo')} aria-label="Undo" className={iconButton}>
            <Undo2 size={13} />
          </button>
          <button onClick={redo} disabled={!redoName} title={hint('edit-redo', redoName ? `Redo ${redoName}` : 'Redo')} aria-label="Redo" className={iconButton}>
            <Redo2 size={13} />
          </button>
          <div className="h-3.5 w-px bg-cad-border mx-1" />
          <button
            onClick={() => setShowPalette(true)}
            title={hint('view-palette', 'Open Command Palette')}
            aria-label="Open Command Palette"
            className="hidden sm:flex items-center gap-1.5 px-2 py-0.5 rounded-xs bg-cad-subpanel hover:bg-cad-surfaceHover border border-cad-border text-cad-textMuted hover:text-cad-text text-[11px] font-mono transition-colors duration-fast"
          >
            <Search size={11} />
            <span className="hidden md:inline">Commands</span>
            <kbd className="text-[9px] bg-cad-panel px-1 py-0.2 rounded-xs border border-cad-border">{shortcutOf('view-palette')}</kbd>
          </button>
          <button onClick={toggleTheme} title={theme === 'dark' ? 'Switch to Light Theme' : 'Switch to Dark Theme'} aria-label="Switch theme" className={iconButton}>
            {theme === 'dark' ? <Sun size={13} /> : <Moon size={13} />}
          </button>
          <button onClick={() => setDialog('settings')} title="Settings" aria-label="Settings" className={iconButton}>
            <SettingsIcon size={13} />
          </button>
          <button
            onClick={() => setDialog(user.isGuest ? 'auth' : 'settings')}
            title={user.isGuest ? 'Working as a guest. Sign in to use cloud storage.' : `Signed in as ${user.name}`}
            className="px-2 py-0.5 bg-cad-subpanel hover:bg-cad-surfaceHover text-cad-text rounded-xs text-[11px] font-medium flex items-center gap-1.5 border border-cad-border transition-colors duration-fast"
          >
            <UserIcon size={11} className="text-emerald-600 dark:text-emerald-400" />
            <span className="truncate max-w-[120px]">{user.name}</span>
          </button>
        </div>
      </header>

      {/* 3. Quick actions */}
      <div className="h-8 bg-cad-toolbar border-b border-cad-border px-2 flex items-center justify-between text-xs select-none shrink-0 min-w-0 overflow-x-auto no-scrollbar">
        <div className="flex items-center space-x-1 shrink-0">
          <button
            onClick={() => setDialog('prompt')}
            title="Add a built-in circuit from a description"
            className="px-2.5 py-0.5 bg-blue-600 hover:bg-blue-500 text-white rounded-xs text-[11px] font-semibold flex items-center gap-1.5 shadow-xs transition-colors duration-fast eng-tactile"
          >
            <Sparkles size={11} className="text-white" />
            <span>Prompt to PCB</span>
          </button>
          <button onClick={() => void syncBoard()} title={hint('board-sync')} className={toolButton}>
            <RefreshCw size={11} className="text-blue-600 dark:text-blue-400" />
            <span>Sync PCB (F8)</span>
          </button>
          <div className="h-3.5 w-px bg-cad-border mx-0.5" />
          <button onClick={run['library-manager']} title="Open Component Library Manager" className={toolButton}>
            <Package size={11} className="text-emerald-600 dark:text-emerald-400" />
            <span>Libraries</span>
          </button>
          <button onClick={run['library-footprints']} title="Assign Footprints to Components" className={toolButton}>
            <Cpu size={11} className="text-amber-600 dark:text-amber-400" />
            <span>Footprints</span>
          </button>
          <button
            onClick={run['library-missing']}
            title="Find and resolve missing symbols or footprints"
            className={missingAssets > 0 ? `${toolButton} !bg-amber-500/15 !text-amber-700 dark:!text-amber-400 !border-amber-500/40 font-semibold` : toolButton}
          >
            <AlertCircle size={11} className={missingAssets > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-cad-textMuted'} />
            <span>Assets</span>
            {missingAssets > 0 && <span className="px-1 py-0.1 bg-amber-500 text-slate-950 font-bold text-[9px] rounded-xs font-mono">{missingAssets}</span>}
          </button>
          <div className="h-3.5 w-px bg-cad-border mx-0.5" />
          <button
            onClick={run['export-fabrication']}
            title={hint('export-fabrication', 'Generate Gerber and Drill Package')}
            className="px-2.5 py-0.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xs text-[11px] font-medium flex items-center gap-1.5 transition-colors duration-fast"
          >
            <Download size={11} />
            <span>Export Gerber ZIP</span>
          </button>
        </div>

        {hasPanel && (
          <div className="flex items-center space-x-0.5 bg-cad-subpanel p-0.5 rounded-xs border border-cad-border shrink-0 ml-2">
            {(
              [
                ['properties', 'Inspector', Sliders, 'Properties Inspector'],
                ['erc', 'ERC', AlertTriangle, 'Electrical Rules Check'],
                ['drc', 'DRC', ShieldAlert, 'Design Rules Check'],
                ['ai', 'FLOZ AI', Sparkles, 'FLOZ AI Assistant'],
              ] as Array<[SidePanel, string, LucideIcon, string]>
            ).map(([id, label, Icon, title]) => (
              <button
                key={id}
                onClick={() => togglePanel(id)}
                aria-pressed={panelOpen && panel === id}
                title={`${title} (Toggle)`}
                className={`px-2 py-0.5 rounded-xs text-[11px] font-medium flex items-center gap-1 transition-colors duration-fast ${
                  panelOpen && panel === id ? 'bg-blue-600 text-white shadow-xs font-semibold' : 'text-cad-text hover:bg-cad-surfaceHover'
                }`}
              >
                <Icon size={11} />
                <span>{label}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* 4. Working area */}
      <main className="flex-1 flex overflow-hidden relative min-w-0 min-h-0">
        <div className="flex-1 h-full relative min-w-0 min-h-0 flex flex-col overflow-hidden">
          <ErrorBoundary
            key={tab}
            name={TABS.find((t) => t.id === tab)!.label}
            resetKey={project}
            actions={
              <button onClick={() => void save(true)} className="px-3 py-1 bg-cad-subpanel hover:bg-cad-surfaceHover border border-cad-border rounded-xs font-medium">
                Save project to a file
              </button>
            }
          >
            <Suspense fallback={<div role="status" className="h-full grid place-items-center text-xs text-cad-textMuted">Loading…</div>}>
              {tab === 'schematic' && (
                <SchematicEditor
                  project={project}
                  onUpdateProject={updateProject}
                  onCancelUpdate={session.cancelPending}
                  onShowSheet={showSheet}
                  notify={notify}
                  selection={selection}
                  onSelect={setSelection}
                  focus={focus?.editor === 'schematic' ? focus : null}
                  placing={placing}
                  onPlaceSymbol={setPlacing}
                  onOpenSymbolChooser={() => setDialog('symbols')}
                  theme={theme}
                />
              )}
              {tab === 'pcb' && (
                <PCBEditor
                  project={project}
                  onUpdateProject={updateProject}
                  onCancelUpdate={session.cancelPending}
                  selection={selection}
                  onSelect={setSelection}
                  focus={focus?.editor === 'pcb' ? focus : null}
                  activeLayer={activeLayer}
                  onSelectLayer={setActiveLayer}
                  onRunDRC={() => showPanel('drc')}
                  onSwitchTo3D={() => switchTab('3d')}
                  onSyncBoard={() => void syncBoard()}
                  notify={notify}
                  theme={theme}
                />
              )}
              {tab === '3d' && (
                <Board3DViewer pcb={project.pcb} theme={theme} onMaskColorChange={changeMaskColor} />
              )}
              {tab === 'simulation' && <SimulationPanel project={project} />}
              {tab === 'gerbview' && <GerberViewer project={project} />}
              {tab === 'calculator' && <Calculators />}
            </Suspense>
          </ErrorBoundary>
        </div>

        {panelOpen && hasPanel && (
          <aside
            style={{ width: `min(${panelWidth}px, max(280px, calc(100vw - 300px)))` }}
            className="h-full flex flex-col relative shrink-0 select-none bg-cad-panel border-l border-cad-border min-w-0 overflow-hidden"
          >
            <div
              onPointerDown={startSplitterDrag}
              title="Drag to resize"
              className="absolute top-0 bottom-0 left-0 w-1.5 cursor-col-resize z-40 group flex items-center justify-center hover:bg-blue-500/20 transition-colors touch-none"
            >
              <div className="w-0.5 h-14 rounded bg-cad-border group-hover:bg-blue-400 transition-all" />
            </div>
            <ErrorBoundary key={panel} name="This panel" resetKey={project}>
              {panel === 'properties' && (
                <PropertiesPanel
                  editor={tab === 'schematic' ? 'schematic' : 'pcb'}
                  project={project}
                  selection={selection}
                  onUpdateProject={updateProject}
                  onOpenFootprintAssignment={(symbolId) => {
                    setFootprintFor(symbolId);
                    setDialog('footprints');
                  }}
                />
              )}
              {panel === 'erc' && <ERCPanel project={project} onLocate={(v) => locate('schematic', v)} onAskAssistant={askAssistant} />}
              {panel === 'drc' && <DRCPanel project={project} onLocate={(v) => locate('pcb', v)} onAskAssistant={askAssistant} />}
              {panel === 'ai' && (
                <FloZAIPanel
                  project={project}
                  selectedSymbolId={selection.find((i) => i.kind === 'symbol')?.id}
                  selectedFootprintId={selection.find((i) => i.kind === 'footprint')?.id}
                  onUpdateProject={updateProject}
                />
              )}
            </ErrorBoundary>
          </aside>
        )}
      </main>

      {/* 5. Status bar */}
      <footer className="h-6 bg-cad-header border-t border-cad-border px-3 flex items-center justify-between text-[11px] text-cad-textMuted font-mono select-none shrink-0 min-w-0 overflow-x-auto no-scrollbar">
        <div className="flex items-center space-x-4 shrink-0">
          <span className="text-cad-text font-medium">Units: {project.metadata.units}</span>
          <span>Grid: {tab === 'schematic' ? project.settings.gridSpacingSchematic : project.settings.gridSpacingPCB} mm</span>
          {tab === 'schematic' ? (
            <span>Symbols: {project.schematic.sheets.reduce((n, s) => n + s.symbols.length, 0)}</span>
          ) : (
            <>
              <span>Components: {project.pcb.footprints.length}</span>
              <span>Nets: {Object.keys(project.netGraph.nets).length}</span>
              <span>Tracks: {project.pcb.tracks.length}</span>
              <span>Vias: {project.pcb.vias.length}</span>
            </>
          )}
        </div>
        <div className="flex items-center space-x-4 shrink-0 ml-4">
          <span
            data-testid="save-status"
            title={saveStatus.message ?? 'Projects are kept on this device as you work. Save writes them to a file.'}
            className={saveStatus.state === 'error' ? 'text-amber-600 dark:text-amber-400 font-semibold' : ''}
          >
            {SAVE_TEXT[saveStatus.state]}
          </span>
          {tab === 'schematic' && (
            <span>
              Sheet: {sheetIndex + 1}/{sheets.length}
            </span>
          )}
          {tab === 'pcb' && <span>Layer: {activeLayer}</span>}
        </div>
      </footer>

      {dialogs}
      <CommandPalette isOpen={showPalette} onClose={() => setShowPalette(false)} commands={paletteCommands} />
    </div>
  );
};

function projectFromPrompt(prompt: string, user: User): ApexProject {
  const project = createProject(prompt.slice(0, 40).trim(), 'blank', 2, user.isGuest ? '' : user.name);
  return { ...project, metadata: { ...project.metadata, description: prompt } };
}

/** The project name in the menu bar, which can be edited in place */
const ProjectName: React.FC<{ name: string; onRename: (name: string) => void }> = ({ name, onRename }) => {
  const [text, setText] = useState(name);
  useEffect(() => setText(name), [name]);
  const commit = () => {
    const next = text.trim();
    if (next && next !== name) onRename(next);
    else setText(name);
  };
  return (
    <input
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') {
          setText(name);
          requestAnimationFrame(() => (document.activeElement as HTMLElement | null)?.blur());
        }
      }}
      aria-label="Project name"
      title="Project name (click to rename)"
      size={Math.min(30, Math.max(8, text.length + 1))}
      className="bg-transparent text-cad-textHeading font-semibold text-right border border-transparent hover:border-cad-border focus:border-blue-500 focus:bg-cad-inputBg rounded-xs px-1 outline-none min-w-0"
    />
  );
};
