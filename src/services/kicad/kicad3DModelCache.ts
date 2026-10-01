/**
 * FloZ EDA — KiCad 3D Model Cache & Project Overrides Engine
 * Conforms to Official KiCad 3D Architecture Requirement 6:
 * - Local model index & caching
 * - Tracking footprint name, model name, model path, source path, formats, generator info,
 *   scale, rotation, offset, top/bottom orientation, and availability status.
 * - Strict separation between read-only official KiCad assets and project-specific custom overrides.
 * - KiCad WRL unit normalization (0.1 inch / 2.54mm to millimeter conversion).
 */

export type Model3DAvailabilityStatus =
  | 'rendered_model_available'
  | 'source_available_model_missing'
  | 'model_unavailable'
  | 'custom_override'
  | 'validation_error';

export type ModelFileFormat = 'step' | 'stp' | 'wrl' | 'vrml' | 'glb' | 'gltf' | 'none';
export type SourceFileFormat = 'FCStd' | 'scad' | 'py' | 'stepup' | 'none';

export interface GeneratorInfo {
  tool: string; // 'CadQuery' | 'FreeCAD' | 'OpenSCAD' | 'StepUp' | 'Custom'
  script?: string;
  buildCommand?: string;
  description?: string;
}

export interface ModelCacheEntry {
  footprintName: string; // e.g. 'R_0805_2012Metric'
  modelName: string; // e.g. 'R_0805_2012Metric.step'
  modelPath: string; // e.g. 'Resistor_SMD.3dshapes/R_0805_2012Metric.step'
  sourcePath?: string; // e.g. 'Resistor_SMD/cq_models/cq_chip_resistor.py'
  modelFormat: ModelFileFormat;
  sourceFormat: SourceFileFormat;
  generatorInfo?: GeneratorInfo;
  scale: { x: number; y: number; z: number };
  rotation: { x: number; y: number; z: number }; // In radians or degrees
  offset: { x: number; y: number; z: number }; // In mm
  layer: 'top' | 'bottom';
  availabilityStatus: Model3DAvailabilityStatus;
  isOfficial: boolean; // True if from official KiCad library, false if user custom override
  lastResolved: number;
}

export interface ProjectModelOverride {
  targetFootprintId: string;
  customModelPath?: string;
  customModelFormat?: ModelFileFormat;
  customOffset?: { x: number; y: number; z: number };
  customScale?: { x: number; y: number; z: number };
  customRotation?: { x: number; y: number; z: number };
  enabled: boolean;
  notes?: string;
}

/**
 * KiCad VRML unit conversion factor.
 * Historically, KiCad WRL models use 0.1 inch units (2.54 mm per unit).
 * When converting raw VRML coordinates to millimeters: 1 unit * 2.54 = 2.54 mm.
 * If a model was modeled in 0.1-inch units and placed in a millimeter canvas,
 * the scaling factor is 2.54 (or 1/2.54 if normalizing scale factors).
 */
export const KICAD_WRL_SCALE_FACTOR = 2.54; // 1 WRL unit = 0.1 inch = 2.54 mm

export class KiCad3DModelCache {
  private static instance: KiCad3DModelCache | null = null;
  private cache: Map<string, ModelCacheEntry> = new Map();
  private projectOverrides: Map<string, ProjectModelOverride> = new Map();

  public static getInstance(): KiCad3DModelCache {
    if (!KiCad3DModelCache.instance) {
      KiCad3DModelCache.instance = new KiCad3DModelCache();
    }
    return KiCad3DModelCache.instance;
  }

  // ==========================================================================
  // CACHE ACCESS METHODS
  // ==========================================================================

  public get(key: string): ModelCacheEntry | undefined {
    if (!key) return undefined;
    return this.cache.get(key.toLowerCase().trim());
  }

  public set(key: string, entry: ModelCacheEntry): void {
    if (!key) return;
    this.cache.set(key.toLowerCase().trim(), entry);
  }

  public has(key: string): boolean {
    if (!key) return false;
    return this.cache.has(key.toLowerCase().trim());
  }

  public clear(): void {
    this.cache.clear();
  }

  public getAll(): ModelCacheEntry[] {
    return Array.from(this.cache.values());
  }

  public size(): number {
    return this.cache.size;
  }

  // ==========================================================================
  // PROJECT-SPECIFIC CUSTOM OVERRIDES (Conforms to Requirement 7)
  // Preserves official KiCad assets as read-only; custom overrides stored separately.
  // ==========================================================================

  public setProjectOverride(footprintIdOrRef: string, override: Partial<ProjectModelOverride>): void {
    if (!footprintIdOrRef) return;
    const cleanId = footprintIdOrRef.toLowerCase().trim();
    const existing = this.projectOverrides.get(cleanId);

    const updated: ProjectModelOverride = {
      targetFootprintId: footprintIdOrRef,
      customModelPath: override.customModelPath ?? existing?.customModelPath,
      customModelFormat: override.customModelFormat ?? existing?.customModelFormat ?? 'step',
      customOffset: override.customOffset ?? existing?.customOffset ?? { x: 0, y: 0, z: 0 },
      customScale: override.customScale ?? existing?.customScale ?? { x: 1, y: 1, z: 1 },
      customRotation: override.customRotation ?? existing?.customRotation ?? { x: 0, y: 0, z: 0 },
      enabled: override.enabled ?? existing?.enabled ?? true,
      notes: override.notes ?? existing?.notes,
    };

    this.projectOverrides.set(cleanId, updated);
  }

  public getProjectOverride(footprintIdOrRef: string): ProjectModelOverride | undefined {
    if (!footprintIdOrRef) return undefined;
    return this.projectOverrides.get(footprintIdOrRef.toLowerCase().trim());
  }

  public clearProjectOverride(footprintIdOrRef: string): boolean {
    if (!footprintIdOrRef) return false;
    return this.projectOverrides.delete(footprintIdOrRef.toLowerCase().trim());
  }

  public clearAllProjectOverrides(): void {
    this.projectOverrides.clear();
  }

  public getAllProjectOverrides(): Record<string, ProjectModelOverride> {
    const result: Record<string, ProjectModelOverride> = {};
    for (const [key, val] of this.projectOverrides.entries()) {
      result[key] = { ...val };
    }
    return result;
  }

  // ==========================================================================
  // WRL / VRML UNIT NORMALIZATION
  // ==========================================================================

  /**
   * Normalizes scale factors for KiCad VRML (.wrl) models.
   * If a VRML model was authored with 0.1-inch units (standard KiCad vrml export),
   * applying unit normalization converts it accurately to 1:1 millimeters.
   */
  public normalizeWRLScale(scale: { x: number; y: number; z: number }): { x: number; y: number; z: number } {
    return {
      x: scale.x * (1 / KICAD_WRL_SCALE_FACTOR),
      y: scale.y * (1 / KICAD_WRL_SCALE_FACTOR),
      z: scale.z * (1 / KICAD_WRL_SCALE_FACTOR),
    };
  }
}

export const kicad3DModelCache = KiCad3DModelCache.getInstance();
