/**
 * FLOZ ECA - Project dashboard
 * Lists the projects on this device, in recent files and in the cloud, and starts new ones.
 */

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { ApexProject } from '../core/types';
import { AuthService, User } from '../core/auth';
import { cloudId, CloudProjectService, CloudProjectRecord } from '../core/cloudProjects';
import { platform } from '../platform';
import { ProjectSummary, projectStore, StoredProject, summarize } from '../services/storage/projectStore';
import { Logo } from '../components/branding/Logo';
import {
  FolderOpen,
  Plus,
  Upload,
  AlertTriangle,
  FolderClock,
  HardDrive,
  Cpu,
  Layers,
  Settings,
  User as UserIcon,
  LogOut,
  ArrowRight,
  Search,
  LayoutGrid,
  List,
  Sun,
  Moon,
  Box,
  FileText,
  Sparkles,
  Zap,
  Loader2,
  Info,
  HelpCircle,
  Cloud,
  Trash2,
  RefreshCw,
} from 'lucide-react';
import { AppThemeId } from '../theme/themeManager';
import { SocialLinksRow } from '../components/common/SocialIcons';

interface DashboardProps {
  currentProject: ApexProject;
  user: User;
  onOpenProject: (project: StoredProject) => Promise<void>;
  onNewProject: () => void;
  onOpenFile: () => void;
  onOpenRecentFile: (path: string) => void;
  onSaveToCloud: () => Promise<void>;
  onOpenWorkspaceTab: (tab: 'schematic' | 'pcb' | '3d') => void;
  onOpenPromptSession: (prompt: string) => void;
  onOpenLanding: () => void;
  onOpenSettings: () => void;
  onOpenAuthModal: () => void;
  onOpenPrivacyPolicy: () => void;
  onOpenTerms: () => void;
  onOpenAbout: () => void;
  onOpenFAQ: () => void;
  onOpenContact: () => void;
  theme: AppThemeId;
  onToggleTheme: () => void;
}

interface ProjectItem {
  id: string;
  name: string;
  description: string;
  layers: number;
  partsCount: number;
  updatedAt: string;
  isActive: boolean;
  /** Id of the copy on this device */
  localId?: string;
  /** Id of the copy in the cloud */
  cloudId?: string;
}

const SAMPLE_PROMPTS = [
  { label: '⚡ ESP32 Module', prompt: 'ESP32 module with USB-C and status LED' },
  { label: '🌡️ STM32 Sensor Node', prompt: 'STM32 with USB-C and 3.3V LDO regulator' },
  { label: '💡 555 LED Blinker', prompt: '555 timer LED blinker' },
  { label: '🔌 I2C Pull-Ups', prompt: 'I2C bus pull-up resistors with 4.7k' },
];

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

export const Dashboard: React.FC<DashboardProps> = ({
  currentProject,
  user,
  onOpenProject,
  onNewProject,
  onOpenFile,
  onOpenRecentFile,
  onSaveToCloud,
  onOpenWorkspaceTab,
  onOpenPromptSession,
  onOpenLanding,
  onOpenSettings,
  onOpenAuthModal,
  onOpenPrivacyPolicy,
  onOpenTerms,
  onOpenAbout,
  onOpenFAQ,
  onOpenContact,
  theme,
  onToggleTheme,
}) => {
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [searchQuery, setSearchQuery] = useState('');
  const [localProjects, setLocalProjects] = useState<ProjectSummary[]>([]);
  const [cloudProjects, setCloudProjects] = useState<CloudProjectRecord[]>([]);
  const [recentFiles, setRecentFiles] = useState<string[]>([]);
  const [loadingProjects, setLoadingProjects] = useState(false);
  const [isSavingCloud, setIsSavingCloud] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [aiPrompt, setAiPrompt] = useState('');

  const current = useMemo(() => summarize(currentProject), [currentProject]);
  const cloudAvailable = CloudProjectService.isAvailable();

  // Only the answer to the latest request may fill the lists
  const request = useRef(0);
  const loadProjects = useCallback(async () => {
    const mine = ++request.current;
    setLoadingProjects(true);
    const [local, cloud, recent] = await Promise.allSettled([projectStore.list(), CloudProjectService.listProjects(), platform.getRecentProjects()]);
    if (mine !== request.current) return;
    if (local.status === 'fulfilled') setLocalProjects(local.value);
    if (cloud.status === 'fulfilled') setCloudProjects(cloud.value);
    if (recent.status === 'fulfilled') setRecentFiles(recent.value);
    const failures = [local, cloud, recent].flatMap((r) => (r.status === 'rejected' ? [errorText(r.reason)] : []));
    setProblem(failures.length > 0 ? failures.join(' ') : null);
    setLoadingProjects(false);
  }, []);

  useEffect(() => {
    void loadProjects();
    return () => {
      // eslint-disable-next-line react-hooks/exhaustive-deps -- follows only these values on purpose
      request.current++;
    };
  }, [loadProjects, user.id]);

  const submitPrompt = (text: string) => {
    if (text.trim()) onOpenPromptSession(text.trim());
  };

  // One entry for each project, also when it is both on this device and in the cloud
  const myProjects: ProjectItem[] = useMemo(() => {
    const local = [current, ...localProjects.filter((p) => p.id !== current.id)];
    const inCloud = new Set(cloudProjects.map((p) => p.id));
    const onDevice = new Set(local.map((p) => cloudId(p.id)));
    return [
      ...local.map((p) => ({
        id: p.id,
        name: p.name,
        description: p.description,
        layers: p.layers,
        partsCount: p.parts,
        updatedAt: p.updatedAt,
        isActive: p.id === current.id,
        localId: p.id,
        cloudId: inCloud.has(cloudId(p.id)) ? cloudId(p.id) : undefined,
      })),
      ...cloudProjects
        .filter((p) => !onDevice.has(p.id))
        .map((p) => ({
          id: p.id,
          name: p.name,
          description: p.description,
          layers: p.layers,
          partsCount: p.partsCount,
          updatedAt: p.updatedAt,
          isActive: false,
          cloudId: p.id,
        })),
    ];
  }, [current, localProjects, cloudProjects]);

  const items = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return q ? myProjects.filter((p) => p.name.toLowerCase().includes(q) || p.description.toLowerCase().includes(q)) : myProjects;
  }, [myProjects, searchQuery]);

  const handleOpenItem = async (item: ProjectItem) => {
    if (item.isActive) {
      onOpenWorkspaceTab('schematic');
      return;
    }
    setLoadingProjects(true);
    try {
      const stored = item.localId
        ? await projectStore.load(item.localId)
        : { project: await CloudProjectService.loadProject(item.cloudId!), modified: true };
      if (!stored) throw new Error('It is no longer on this device.');
      await onOpenProject(stored);
    } catch (err) {
      setProblem(`"${item.name}" could not be opened: ${errorText(err)}`);
    } finally {
      setLoadingProjects(false);
    }
  };

  const handleSaveActiveToCloud = async () => {
    setIsSavingCloud(true);
    await onSaveToCloud();
    setIsSavingCloud(false);
    void loadProjects();
  };

  const handleDeleteItem = async (e: React.MouseEvent, item: ProjectItem) => {
    e.stopPropagation();
    const places = [item.localId && 'this device', item.cloudId && 'the cloud'].filter(Boolean).join(' and ');
    if (!window.confirm(`Delete "${item.name}" from ${places}? This cannot be undone. Project files you saved yourself are kept.`)) return;
    try {
      if (item.cloudId) await CloudProjectService.deleteProject(item.cloudId);
      if (item.localId) await projectStore.remove(item.localId);
      await loadProjects();
    } catch (err) {
      setProblem(`"${item.name}" could not be deleted: ${errorText(err)}`);
    }
  };

  const badges = (item: ProjectItem) =>
    item.cloudId && (
      <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-blue-500/10 text-blue-400 border border-blue-500/20 font-medium flex items-center gap-1">
        <Cloud size={10} /> Cloud
      </span>
    );
  // The open project can be deleted only after another one is opened
  const deleteButton = (item: ProjectItem) =>
    !item.isActive && (
      <button
        onClick={(e) => void handleDeleteItem(e, item)}
        className="p-1 text-cad-textMuted hover:text-red-400 transition-colors"
        title="Delete project"
        aria-label={`Delete ${item.name}`}
      >
        <Trash2 size={13} />
      </button>
    );
  const openOnEnter = (item: ProjectItem) => ({
    role: 'button',
    tabIndex: 0,
    onClick: () => void handleOpenItem(item),
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === 'Enter' && e.target === e.currentTarget) void handleOpenItem(item);
    },
  });

  return (
    <div className="h-screen w-screen flex flex-col bg-cad-bg text-cad-text overflow-hidden font-sans select-none">
      {/* 1. Header Bar */}
      <header className="h-14 border-b border-cad-border bg-cad-panel px-4 sm:px-6 flex items-center justify-between shrink-0 gap-4">
        <div className="flex items-center gap-6">
          <Logo size="sm" subtitle={false} onClick={onOpenLanding} />

          {/* Quick Search */}
          <div className="relative w-56 sm:w-72">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-cad-textMuted pointer-events-none" />
            <input
              type="text"
              placeholder="Search projects..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-3 py-1.5 bg-cad-inputBg border border-cad-inputBorder rounded-md text-xs text-cad-inputText placeholder:text-cad-textMuted focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition-colors"
            />
          </div>
        </div>

        <div className="flex items-center gap-2 sm:gap-3">
          {/* New Project Button */}
          <button
            onClick={onNewProject}
            className="px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white rounded-md text-xs font-medium flex items-center gap-1.5 shadow-xs transition-colors duration-fast eng-tactile"
          >
            <Plus size={14} />
            <span>New Project</span>
          </button>

          {/* Import File */}
          <button
            onClick={onOpenFile}
            className="px-3 py-1.5 bg-cad-subpanel hover:bg-cad-surfaceHover border border-cad-border text-cad-text rounded-md text-xs font-medium flex items-center gap-1.5 transition-colors duration-fast eng-tactile"
            title="Open a project file (.floz)"
          >
            <Upload size={14} className="text-emerald-500" />
            <span className="hidden sm:inline">Open File</span>
          </button>

          {/* Theme Switcher */}
                      <button
              onClick={onToggleTheme}
              className="p-2 text-cad-text hover:bg-cad-surfaceHover rounded-md border border-cad-border transition-colors duration-fast eng-tactile"
              title="Toggle Theme"
            >
              {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
            </button>

          {/* User Session */}
          <div className="flex items-center gap-2 bg-cad-subpanel px-3 py-1.5 rounded-md border border-cad-border text-xs">
            <UserIcon size={13} className="text-cad-textMuted" />
            <span className="font-medium text-cad-text max-w-[120px] truncate">
              {user.name}
            </span>
            {user.isGuest ? (
                <button
                  onClick={onOpenAuthModal}
                  className="text-blue-500 hover:text-blue-400 font-medium ml-1 transition-colors text-[11px]"
                >
                  Sign In
                </button>
            ) : (
              <button
                onClick={() => void AuthService.logout()}
                className="text-cad-textMuted hover:text-red-400 ml-1 transition-colors"
                title="Sign Out"
              >
                <LogOut size={13} />
              </button>
            )}
          </div>

          {/* Open CAD Button */}
          <button
            onClick={() => onOpenWorkspaceTab('schematic')}
            className="px-3.5 py-1.5 bg-cad-subpanel hover:bg-cad-surfaceHover border border-cad-border text-cad-text font-medium text-xs rounded-md flex items-center gap-1.5 transition-colors duration-fast eng-tactile"
          >
            <span>Open CAD</span>
            <ArrowRight size={13} />
          </button>
        </div>
      </header>

      {/* 2. Main Content Area */}
      <div className="flex-1 flex overflow-hidden">
        {/* Clean Minimal Sidebar */}
        <aside className="w-56 border-r border-cad-border bg-cad-subpanel p-4 flex flex-col justify-between shrink-0">
          <div className="space-y-6">
            <div className="space-y-1">
              <div
                className="w-full px-3 py-2 rounded-md text-xs font-semibold flex items-center gap-2.5 bg-blue-600 text-white shadow-xs"
              >
                <FolderOpen size={15} />
                <span>My Projects</span>
                <span className="ml-auto text-[10px] px-1.5 py-0.2 rounded-full bg-black/20 text-white/90">
                  {myProjects.length}
                </span>
              </div>
            </div>

            <div className="space-y-1 pt-4 border-t border-cad-border">
                              <button
                  onClick={onOpenSettings}
                  className="w-full px-3 py-2 rounded-md text-xs font-medium flex items-center gap-2.5 text-cad-text hover:bg-cad-surfaceHover transition-colors duration-fast"
                >
                  <Settings size={15} />
                  <span>Settings</span>
                </button>
                              <button
                  onClick={onOpenAbout}
                  className="w-full px-3 py-2 rounded-md text-xs font-medium flex items-center gap-2.5 text-cad-text hover:bg-cad-surfaceHover transition-colors duration-fast"
                >
                  <Info size={15} />
                  <span>About FLOZ ECA</span>
                </button>
                              <button
                  onClick={onOpenFAQ}
                  className="w-full px-3 py-2 rounded-md text-xs font-medium flex items-center gap-2.5 text-cad-text hover:bg-cad-surfaceHover transition-colors duration-fast"
                >
                  <HelpCircle size={15} />
                  <span>FAQ & Support</span>
                </button>
            </div>
          </div>

          {/* Where projects are kept */}
          <div className="pt-4 border-t border-cad-border flex flex-col gap-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-medium text-cad-text flex items-center gap-1.5">
                <HardDrive size={12} className="text-emerald-500" />
                <span>On this device</span>
              </span>
              <span className="text-[10px] font-mono text-cad-textMuted">{cloudAvailable ? 'Signed in' : 'Guest'}</span>
            </div>
            <div className="text-[10px] text-cad-textMuted leading-tight">
              {cloudAvailable
                ? 'Projects are kept here as you work. Use Save to Cloud to reach one from another device.'
                : 'Projects are kept here as you work. Save to a file to back them up or move them.'}
            </div>
          </div>

          {/* Official FLOZ Social & Contact Links */}
          <div className="pt-2 border-t border-cad-border/50">
            <SocialLinksRow iconSize={13} />
          </div>

          <div className="flex items-center gap-2 text-[10px] text-cad-textMuted pt-1 flex-wrap">
            <button onClick={onOpenTerms} className="hover:text-cad-text transition-colors">Terms</button>
            <span>·</span>
            <button onClick={onOpenPrivacyPolicy} className="hover:text-cad-text transition-colors">Privacy</button>
            <span>·</span>
            <button onClick={onOpenContact} className="hover:text-cad-text transition-colors">Contact</button>
          </div>
        </aside>

        {/* Content Canvas */}
        <main className="flex-1 flex flex-col overflow-y-auto bg-cad-bg p-6 space-y-6">
          {problem && (
            <div role="alert" className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-400 text-xs flex items-start justify-between gap-3">
              <span className="flex items-start gap-2 min-w-0 break-words">
                <AlertTriangle size={15} className="shrink-0" />
                <span>{problem}</span>
              </span>
              <button onClick={() => setProblem(null)} aria-label="Dismiss">
                &times;
              </button>
            </div>
          )}

          {/* A. Circuits from a description */}
          <div className="bg-gradient-to-r from-blue-900/20 via-cad-panel to-cad-panel border border-blue-500/30 rounded-xl p-5 shadow-md space-y-3.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-semibold text-blue-400">
                <Sparkles size={15} />
                <span>Prompt to PCB</span>
              </div>
              <span className="text-[10px] text-cad-textMuted font-mono">
                Built-in circuits matched to your words
              </span>
            </div>

            <div className="relative">
              <textarea
                value={aiPrompt}
                onChange={(e) => setAiPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    submitPrompt(aiPrompt);
                  }
                }}
                rows={2}
                placeholder="Describe your electronics project in plain language (e.g. 'STM32 board with USB-C power and a 3.3V regulator')..."
                className="w-full bg-cad-inputBg border border-cad-inputBorder rounded-lg p-3 text-xs text-cad-inputText placeholder:text-cad-textMuted focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 resize-none transition-colors"
              />

              <button
                type="button"
                onClick={() => submitPrompt(aiPrompt)}
                disabled={!aiPrompt.trim()}
                className="absolute right-2.5 bottom-3.5 px-3.5 py-1.5 bg-blue-600 hover:bg-blue-500 disabled:opacity-40 disabled:pointer-events-none text-white font-semibold rounded-md text-xs flex items-center gap-1.5 shadow-sm transition-all duration-fast eng-tactile"
              >
                <Zap size={13} />
                <span>Generate PCB</span>
              </button>
            </div>

            {/* Quick Inspiration Chips */}
            <div className="flex items-center gap-2 flex-wrap pt-1">
              <span className="text-[11px] text-cad-textMuted font-medium">Try:</span>
              {SAMPLE_PROMPTS.map((p, idx) => (
                <button
                  key={idx}
                  onClick={() => submitPrompt(p.prompt)}
                  className="px-2.5 py-1 rounded-md text-[11px] bg-cad-subpanel hover:bg-cad-surfaceHover border border-cad-border text-cad-textMuted hover:text-cad-text transition-colors"
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          {/* B. Active Project Quick-Resume Hero */}
          <div className="bg-cad-panel border border-cad-border rounded-lg p-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-500 text-[10px] font-medium">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                <span>Current Board</span>
              </div>

              <h2 className="text-lg font-bold text-cad-textHeading flex items-center gap-2">
                <Cpu size={18} className="text-blue-500 shrink-0" />
                <span>{current.name}</span>
              </h2>

              <p className="text-xs text-cad-textMuted max-w-lg">
                {current.description}
              </p>

              <div className="flex items-center gap-4 text-xs text-cad-textMuted pt-1">
                <span>{current.parts} components</span>
                <span>·</span>
                <span>{current.tracks} tracks</span>
                <span>·</span>
                <span>{current.layers} {current.layers === 1 ? 'layer' : 'layers'}</span>
              </div>
            </div>

            {/* Action Buttons */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => void handleSaveActiveToCloud()}
                disabled={isSavingCloud}
                className="px-3.5 py-2 bg-cad-subpanel hover:bg-cad-surfaceHover border border-cad-border text-cad-text rounded-md text-xs font-medium flex items-center gap-1.5 transition-colors duration-fast eng-tactile"
                title="Save current circuit to cloud"
              >
                {isSavingCloud ? (
                  <Loader2 size={14} className="animate-spin text-blue-500" />
                ) : (
                  <Cloud size={14} className="text-blue-500" />
                )}
                <span>{isSavingCloud ? 'Saving...' : 'Save to Cloud'}</span>
              </button>

              <button
                onClick={() => onOpenWorkspaceTab('schematic')}
                className="px-3.5 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-md text-xs font-medium flex items-center gap-1.5 shadow-xs transition-colors duration-fast eng-tactile"
              >
                <FileText size={14} />
                <span>Schematic</span>
              </button>

              <button
                onClick={() => onOpenWorkspaceTab('pcb')}
                className="px-3.5 py-2 bg-cad-subpanel hover:bg-cad-surfaceHover border border-cad-border text-cad-text rounded-md text-xs font-medium flex items-center gap-1.5 transition-colors duration-fast eng-tactile"
              >
                <Layers size={14} className="text-blue-500" />
                <span>PCB Layout</span>
              </button>

              <button
                onClick={() => onOpenWorkspaceTab('3d')}
                className="px-3.5 py-2 bg-cad-subpanel hover:bg-cad-surfaceHover border border-cad-border text-cad-text rounded-md text-xs font-medium flex items-center gap-1.5 transition-colors duration-fast eng-tactile"
              >
                <Box size={14} className="text-cyan-500" />
                <span>3D View</span>
              </button>
            </div>
          </div>

          {/* Section Header */}
          <div className="flex items-center justify-between pt-1">
            <div className="flex items-center gap-3">
              <div>
                <h3 className="text-sm font-semibold text-cad-textHeading">
                  Your Projects
                </h3>
                <p className="text-xs text-cad-textMuted">
                  On this device{cloudAvailable ? ' and in the cloud' : ''}.
                </p>
              </div>

              <button
                onClick={() => void loadProjects()}
                disabled={loadingProjects}
                className="p-1.5 rounded-md hover:bg-cad-surfaceHover text-cad-textMuted hover:text-cad-text transition-colors"
                title="Refresh the list"
              >
                <RefreshCw size={13} className={loadingProjects ? 'animate-spin text-blue-500' : ''} />
              </button>
            </div>

            {/* View Toggle */}
            <div className="flex items-center bg-cad-subpanel border border-cad-border rounded-md p-0.5">
              <button
                onClick={() => setViewMode('grid')}
                className={`p-1.5 rounded transition-colors ${
                  viewMode === 'grid' ? 'bg-cad-panel text-blue-500 shadow-xs' : 'text-cad-textMuted hover:text-cad-text'
                }`}
                title="Grid View"
              >
                <LayoutGrid size={14} />
              </button>
              <button
                onClick={() => setViewMode('list')}
                className={`p-1.5 rounded transition-colors ${
                  viewMode === 'list' ? 'bg-cad-panel text-blue-500 shadow-xs' : 'text-cad-textMuted hover:text-cad-text'
                }`}
                title="List View"
              >
                <List size={14} />
              </button>
            </div>
          </div>

          {/* Grid / List Cards */}
          {items.length === 0 ? (
            <div className="flex flex-col items-center justify-center p-12 border border-cad-border rounded-lg bg-cad-panel text-center space-y-3">
              <FolderOpen size={28} className="text-cad-textMuted opacity-40" />
              <div className="text-xs text-cad-textMuted">No project matches this search.</div>
            </div>
          ) : viewMode === 'grid' ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {items.map((item) => (
                <div
                  key={item.id}
                  {...openOnEnter(item)}
                  className="bg-cad-panel border border-cad-border hover:border-blue-500/60 rounded-lg p-5 cursor-pointer transition-all duration-150 flex flex-col justify-between group shadow-xs hover:shadow-md hover:-translate-y-0.5 eng-tactile"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[11px] px-2 py-0.5 rounded-full bg-cad-subpanel border border-cad-border text-cad-textMuted">
                          {item.layers} {item.layers === 1 ? 'Layer' : 'Layers'}
                        </span>
                        {badges(item)}
                      </div>

                      <div className="flex items-center gap-2">
                        {item.isActive && (
                          <span className="text-[11px] text-emerald-500 font-medium flex items-center gap-1">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                            Active
                          </span>
                        )}
                        {deleteButton(item)}
                      </div>
                    </div>

                    <h4 className="text-sm font-semibold text-cad-textHeading group-hover:text-blue-500 transition-colors flex items-center gap-2">
                      <Cpu size={15} className="text-blue-500 shrink-0" />
                      <span>{item.name}</span>
                    </h4>

                    <p className="text-xs text-cad-textMuted line-clamp-2 leading-relaxed">
                      {item.description}
                    </p>
                  </div>

                  <div className="pt-4 mt-3 border-t border-cad-border flex items-center justify-between text-xs text-cad-textMuted">
                    <span>
                      {item.partsCount} components · {new Date(item.updatedAt).toLocaleDateString()}
                    </span>
                    <span className="group-hover:translate-x-0.5 transition-transform text-cad-text font-medium flex items-center gap-1">
                      <span>Open</span>
                      <ArrowRight size={13} />
                    </span>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="bg-cad-panel border border-cad-border rounded-lg overflow-hidden divide-y divide-cad-border shadow-xs">
              {items.map((item) => (
                <div
                  key={item.id}
                  {...openOnEnter(item)}
                  className="p-3.5 hover:bg-cad-surfaceHover cursor-pointer flex items-center justify-between transition-colors"
                >
                  <div className="flex items-center gap-3">
                    <Cpu size={16} className="text-blue-500" />
                    <div>
                      <div className="text-xs font-semibold text-cad-textHeading flex items-center gap-2">
                        <span>{item.name}</span>
                        {badges(item)}
                      </div>
                      <div className="text-[11px] text-cad-textMuted">{item.description}</div>
                    </div>
                  </div>

                  <div className="flex items-center gap-4 text-xs">
                    <span className="text-cad-textMuted">{item.layers} {item.layers === 1 ? 'Layer' : 'Layers'}</span>
                    {deleteButton(item)}
                    <button className="px-2.5 py-1 bg-cad-subpanel hover:bg-blue-600 hover:text-white border border-cad-border rounded text-xs transition-colors">
                      Open
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {recentFiles.length > 0 && (
            <section className="space-y-2">
              <h3 className="text-sm font-semibold text-cad-textHeading">Recent Files</h3>
              <div className="bg-cad-panel border border-cad-border rounded-lg overflow-hidden divide-y divide-cad-border shadow-xs">
                {recentFiles.map((path) => (
                  <button
                    key={path}
                    onClick={() => onOpenRecentFile(path)}
                    title={path}
                    className="w-full p-2.5 text-left text-xs flex items-center gap-2.5 hover:bg-cad-surfaceHover transition-colors"
                  >
                    <FolderClock size={14} className="text-blue-500 shrink-0" />
                    <span className="truncate">{path}</span>
                  </button>
                ))}
              </div>
            </section>
          )}
        </main>
      </div>
    </div>
  );
};
