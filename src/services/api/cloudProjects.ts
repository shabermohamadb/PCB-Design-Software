/**
 * FLOZ ECA - Projects in the cloud
 * Stores whole projects in the account of a signed-in user (Supabase). Every failure is reported to
 * the caller; nothing is ever shown as synchronized that is not.
 */

import { ApexProject } from '@core/types';
import { boardCopperLayers } from '@core/pcb/boardItems';
import { ProjectSerializer } from '@core/models/serialization';
import { stableUuid } from '@core/util/uuid';
import { isSupabaseConfigured, supabase } from '../database/supabase';
import { ProjectMigrationAdapter } from '../storage/migrationAdapter';
import { AuthService } from './auth';

export interface CloudProjectRecord {
  id: string;
  userId: string;
  name: string;
  description: string;
  layers: number;
  partsCount: number;
  netsCount: number;
  createdAt: string;
  updatedAt: string;
}

/** Key of a project in the cloud, which only takes UUIDs */
export function cloudId(projectId: string): string {
  return /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(projectId) ? projectId : stableUuid(projectId);
}

export class CloudProjectService {
  /** True when a user is signed in to a configured account service */
  public static isAvailable(): boolean {
    return isSupabaseConfigured() && supabase !== null && !AuthService.isGuest();
  }

  private static table() {
    if (!this.isAvailable()) throw new Error('Sign in to use cloud storage.');
    return (supabase as any).from('projects');
  }

  /** The user's projects, most recently changed first. Empty for a guest. */
  public static async listProjects(): Promise<CloudProjectRecord[]> {
    if (!this.isAvailable()) return [];
    const { data, error } = await this.table()
      .select('id, user_id, name, description, layers, parts_count, nets_count, created_at, updated_at')
      .order('updated_at', { ascending: false });
    if (error) throw new Error(`The cloud projects could not be listed: ${error.message}`);
    return (data || []).map((row: any) => ({
      id: row.id,
      userId: row.user_id,
      name: row.name || 'Untitled Board',
      description: row.description || '',
      layers: row.layers || 2,
      partsCount: row.parts_count || 0,
      netsCount: row.nets_count || 0,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  }

  public static async saveProject(project: ApexProject): Promise<void> {
    const { error } = await this.table().upsert(
      {
        id: cloudId(project.metadata.id),
        user_id: AuthService.getUser().id,
        name: project.metadata.name || 'Untitled Board',
        description: project.metadata.description || '',
        // The table only takes even numbers of layers
        layers: Math.max(2, boardCopperLayers(project.pcb).length),
        parts_count: project.pcb.footprints.length,
        nets_count: Object.keys(project.netGraph.nets).length,
        data: JSON.parse(ProjectSerializer.serialize(project)),
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'id' }
    );
    if (error) throw new Error(`The project could not be saved to the cloud: ${error.message}`);
  }

  public static async loadProject(projectId: string): Promise<ApexProject> {
    const { data, error } = await this.table().select('data').eq('id', cloudId(projectId)).single();
    if (error) throw new Error(`The project could not be loaded from the cloud: ${error.message}`);
    return ProjectMigrationAdapter.migrate(data?.data);
  }

  public static async deleteProject(projectId: string): Promise<void> {
    const { error } = await this.table().delete().eq('id', cloudId(projectId));
    if (error) throw new Error(`The project could not be deleted from the cloud: ${error.message}`);
  }
}
