/**
 * FLOZ ECA - Desktop platform (Electron)
 * Reaches native dialogs and files through the bridge that electron/preload puts on the window.
 */

import { ProjectSerializer } from '../core/models/serialization';
import { ApexProject } from '../core/types';
import { FileFilterOption, FileResult, FloZBridge, FloZProjectFile, PlatformAPI, PlatformInfo, SaveResult } from './types';
import { WebPlatform } from './web';

export class DesktopPlatform implements PlatformAPI {
  private fallback = new WebPlatform();

  private get bridge(): FloZBridge | undefined {
    return typeof window !== 'undefined' ? window.flozBridge : undefined;
  }

  public isDesktop(): boolean {
    return !!this.bridge;
  }

  public getPlatformInfo(): PlatformInfo {
    return this.bridge ? this.bridge.getPlatformInfo() : this.fallback.getPlatformInfo();
  }

  public async openProject(): Promise<FloZProjectFile | null> {
    if (!this.bridge) return this.fallback.openProject();
    const result = await this.bridge.openProjectDialog();
    return result.canceled ? null : this.read(result);
  }

  public async openRecentProject(filePath: string): Promise<FloZProjectFile> {
    if (!this.bridge) return this.fallback.openRecentProject();
    return this.read(await this.bridge.openRecentProject(filePath));
  }

  private read(result: FileResult): FloZProjectFile {
    if (!result.success || result.content === undefined) throw new Error(result.error || 'The file could not be read.');
    const { project, warnings } = ProjectSerializer.read(result.content);
    return { filePath: result.filePath, fileName: result.fileName || 'Project.floz', project, warnings };
  }

  public async saveProject(project: ApexProject, filePath?: string): Promise<SaveResult> {
    if (!this.bridge) return this.fallback.saveProject(project, filePath);
    return this.saved(await this.bridge.saveProjectDialog(ProjectSerializer.serialize(project), ProjectSerializer.fileName(project), filePath));
  }

  public async saveProjectAs(project: ApexProject): Promise<SaveResult> {
    if (!this.bridge) return this.fallback.saveProjectAs(project);
    return this.saved(await this.bridge.saveProjectAsDialog(ProjectSerializer.serialize(project), ProjectSerializer.fileName(project)));
  }

  private saved(result: FileResult): SaveResult {
    if (result.canceled) return { saved: false };
    if (!result.success) throw new Error(result.error || 'The file could not be written.');
    return { saved: true, filePath: result.filePath, fileName: result.fileName };
  }

  public async exportFile(data: string | Uint8Array | Blob, defaultName: string, filters?: FileFilterOption[]): Promise<boolean> {
    if (!this.bridge) return this.fallback.exportFile(data, defaultName, filters);
    const content = data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : data;
    return this.saved(await this.bridge.exportFileDialog(content, defaultName, filters)).saved;
  }

  public async getRecentProjects(): Promise<string[]> {
    return this.bridge ? this.bridge.getRecentProjects() : this.fallback.getRecentProjects();
  }

  public setWindowModified(modified: boolean): void {
    this.bridge?.setWindowModified(modified);
  }

  public closeWindow(): void {
    this.bridge?.closeWindow();
  }

  public onMenuAction(callback: (action: string) => void): () => void {
    return this.bridge ? this.bridge.onMenuCommand(callback) : this.fallback.onMenuAction(callback);
  }

  public onOpenFile(callback: (filePath: string) => void): () => void {
    return this.bridge ? this.bridge.onOpenFile(callback) : this.fallback.onOpenFile(callback);
  }
}
