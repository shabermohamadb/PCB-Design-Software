/**
 * FLOZ ECA - Project file format
 * A project file (.floz) is the project as JSON. Reading goes through the migration adapter, which
 * upgrades older files and checks every item.
 */

import { ApexProject } from '../types';
import { PROJECT_FILE_EXTENSION } from '../projectFiles';
import { libraryRegistry } from '../../services/libraries/libraryRegistry';
import { MigrationReport, ProjectMigrationAdapter } from '../migrationAdapter';


export class ProjectSerializer {
  public static serialize(project: ApexProject, pretty = true): string {
    const data: ApexProject = {
      ...libraryRegistry.withProjectLibrary(project),
      metadata: { ...project.metadata, schemaVersion: ProjectMigrationAdapter.CURRENT_SCHEMA_VERSION },
    };
    return JSON.stringify(data, null, pretty ? 2 : undefined);
  }

  /** Reads a project file; throws an error with the reason if the text is not one */
  public static deserialize(text: string): ApexProject {
    return this.read(text).project;
  }

  public static read(text: string): MigrationReport {
    let data: any;
    try {
      data = JSON.parse(text.replace(/^\uFEFF/, ''));
    } catch (err) {
      throw new Error(`The file is not a readable project file (${err instanceof Error ? err.message : String(err)}).`, { cause: err });
    }
    // Some earlier versions wrapped the project in an outer object
    const inner = data && typeof data === 'object' && data.project && typeof data.project === 'object' ? data.project : data;
    return ProjectMigrationAdapter.migrateWithReport(inner);
  }

  /** File name for a project, safe on every operating system */
  public static fileName(project: ApexProject): string {
    // eslint-disable-next-line no-control-regex -- Windows refuses control characters in names
    const name = (project.metadata.name || '').trim().replace(/[<>:"/\\|?*\u0000-\u001f]/g, '').replace(/\s+/g, '_').replace(/^\.+|\.+$/g, '');
    return `${name || 'Project'}.${PROJECT_FILE_EXTENSION}`;
  }
}
