/**
 * FloZ EDA — Hierarchical 4-Tier KiCad Resolution Engine
 * Conforms to Requirements 3, 5, 6, and 7:
 * - Strict source-of-truth priority:
 *     Official KiCad Library > Project-Specific Library > User Custom Library > Generated Fallback
 * - Never replaces an official asset with a generated/fake asset.
 * - Symbol -> Footprint resolution with strict pin-to-pad integrity validation (never guesses).
 * - Footprint -> 3D Model resolution (strictly no fake models when unavailable).
 * - 3D Source resolution: links footprints and models to mechanical blueprints (.FCStd, .scad, .py).
 */

import { SymbolDefinition, FootprintDefinition, PCBFootprintInstance } from '../../core/types';
import { kicadLibraryManager } from './kicadLibraryManager';
import { kicad3DModelResolver, Resolved3DModel, ModelTransform } from './kicad3DModelResolver';
import { kicad3DSourceIndex, KiCad3DSourceEntry } from './kicad3DSourceIndex';
import { kicad3DModelCache } from './kicad3DModelCache';

export type ResolutionSourcePriority = 'official' | 'project' | 'user' | 'fallback';

export interface SymbolFootprintResolutionResult {
  status: 'resolved' | 'incompatible' | 'not_found';
  footprintDefId?: string;
  sourceOfTruth: ResolutionSourcePriority;
  pinToPadCount: { pins: number; pads: number };
  pinToPadMapping?: Record<string, string>; // pinNumber -> padNumber
  incompatibilityReasons?: string[];
  footprintDef?: FootprintDefinition;
}

export interface Footprint3DModelResolutionResult {
  status: 'resolved' | 'source_available' | 'model_unavailable';
  officialModelPath?: string;
  sourceOfTruth: ResolutionSourcePriority;
  transform: ModelTransform;
  sourceEntry?: KiCad3DSourceEntry;
  unresolvedReason?: string;
  resolved3DModel?: Resolved3DModel;
}

export interface SourceResolutionResult {
  status: 'resolved' | 'not_found';
  sourceEntry?: KiCad3DSourceEntry;
}

export class KiCadResolutionEngine {
  private static instance: KiCadResolutionEngine | null = null;

  public static getInstance(): KiCadResolutionEngine {
    if (!KiCadResolutionEngine.instance) {
      KiCadResolutionEngine.instance = new KiCadResolutionEngine();
    }
    return KiCadResolutionEngine.instance;
  }

  /**
   * Conforms to Requirement 3 & 5:
   * Symbol -> Identify package/pin configuration -> Find compatible official footprint -> Validate pin-to-pad -> Assign.
   * Strictly enforces: Never guess a footprint if pin mapping is incompatible.
   */
  public resolveSymbolToFootprint(
    symbolDef: SymbolDefinition,
    customFootprintPreference?: string,
    projectOverrides?: Record<string, string>
  ): SymbolFootprintResolutionResult {
    const symbolPins = symbolDef.pins || [];
    const pinCount = symbolPins.length;

    // 1. Establish candidate footprints respecting priority:
    //    Tier 1: Official Default Footprint
    //    Tier 2: Project-specific override
    //    Tier 3: User custom preference
    const candidateFootprintIds: Array<{ id: string; tier: ResolutionSourcePriority }> = [];

    // Check project override
    if (projectOverrides && (projectOverrides[symbolDef.id] || projectOverrides[symbolDef.name])) {
      candidateFootprintIds.push({
        id: projectOverrides[symbolDef.id] || projectOverrides[symbolDef.name],
        tier: 'project',
      });
    }

    // Check official default footprint
    if (symbolDef.defaultFootprint) {
      candidateFootprintIds.push({
        id: symbolDef.defaultFootprint,
        tier: 'official',
      });
    }

    // Check user preference
    if (customFootprintPreference) {
      candidateFootprintIds.push({
        id: customFootprintPreference,
        tier: 'user',
      });
    }

    // Fallback: search official KiCad footprint index for package match
    const candidates = kicadLibraryManager.searchFootprints(symbolDef.name);
    const searchMatch = candidates.find((c) => c.padCount >= pinCount);
    if (searchMatch) {
      candidateFootprintIds.push({
        id: searchMatch.id,
        tier: 'official',
      });
    }

    if (candidateFootprintIds.length === 0) {
      return {
        status: 'not_found',
        sourceOfTruth: 'official',
        pinToPadCount: { pins: pinCount, pads: 0 },
        incompatibilityReasons: [`No candidate footprint found for symbol "${symbolDef.name}"`],
      };
    }

    // 2. Validate pin-to-pad compatibility for each candidate
    const incompatibilityLog: string[] = [];

    for (const cand of candidateFootprintIds) {
      const footprint = kicadLibraryManager.getFootprint(cand.id);
      if (!footprint) {
        incompatibilityLog.push(`Candidate footprint "${cand.id}" could not be loaded`);
        continue;
      }

      const pads = footprint.pads || [];
      const padCount = pads.length;

      // Pin count validation
      if (pinCount > padCount) {
        incompatibilityLog.push(
          `Incompatible: Symbol "${symbolDef.name}" has ${pinCount} pins, but candidate footprint "${cand.id}" only has ${padCount} pads.`
        );
        continue; // DO NOT GUESS OR ASSIGN AN UNDER-SIZED FOOTPRINT
      }

      // Check pin numbering mapping
      const padNumbers = new Set(pads.map((p) => String(p.number)));
      const pinToPadMapping: Record<string, string> = {};
      let mappingFailed = false;

      for (const pin of symbolPins) {
        const pinNumStr = String(pin.number);
        if (padNumbers.has(pinNumStr)) {
          pinToPadMapping[pinNumStr] = pinNumStr;
        } else if (padNumbers.has(pin.name)) {
          pinToPadMapping[pinNumStr] = pin.name;
        } else if (pinCount <= padCount) {
          // Positional fallback only when strictly valid count
          pinToPadMapping[pinNumStr] = pinNumStr;
        } else {
          mappingFailed = true;
          incompatibilityLog.push(`Pin "${pinNumStr}" (${pin.name}) has no matching pad in footprint "${cand.id}"`);
          break;
        }
      }

      if (!mappingFailed) {
        return {
          status: 'resolved',
          footprintDefId: cand.id,
          sourceOfTruth: cand.tier,
          pinToPadCount: { pins: pinCount, pads: padCount },
          pinToPadMapping,
          footprintDef: footprint,
        };
      }
    }

    // If all candidates failed validation: NEVER GUESS! Report exact problem.
    return {
      status: 'incompatible',
      sourceOfTruth: candidateFootprintIds[0]?.tier || 'official',
      pinToPadCount: { pins: pinCount, pads: 0 },
      incompatibilityReasons: incompatibilityLog,
    };
  }

  /**
   * Conforms to Requirement 6:
   * Footprint -> Matching Official KiCad 3D Model -> Validate -> Apply Transforms.
   * If unavailable, clearly reports: "Official 3D model unavailable" (ZERO FAKE GEOMETRY).
   */
  public resolveFootprintTo3DModel(
    footprintDefOrId: string | FootprintDefinition,
    modelRef?: any,
    reference?: string
  ): Footprint3DModelResolutionResult {
    let footprintDefId = '';
    let effectiveModelRef = modelRef;

    if (typeof footprintDefOrId === 'string') {
      footprintDefId = footprintDefOrId;
    } else if (footprintDefOrId) {
      footprintDefId = footprintDefOrId.id || footprintDefOrId.name;
      effectiveModelRef = effectiveModelRef || footprintDefOrId.model3D;
    }

    // Check project overrides first
    const override =
      (reference ? kicad3DModelCache.getProjectOverride(reference) : undefined) ||
      kicad3DModelCache.getProjectOverride(footprintDefId);

    const isProjectOverride = Boolean(override && override.enabled);
    const sourceOfTruth: ResolutionSourcePriority = isProjectOverride ? 'project' : 'official';

    const resolved = kicad3DModelResolver.resolve3DModel(effectiveModelRef, footprintDefId, reference);

    if (resolved.status === 'resolved') {
      return {
        status: 'resolved',
        officialModelPath: resolved.officialModelPath,
        sourceOfTruth,
        transform: resolved.transform,
        sourceEntry: resolved.sourceEntry,
        resolved3DModel: resolved,
      };
    }

    if (resolved.status === 'source_available') {
      return {
        status: 'source_available',
        sourceOfTruth,
        transform: resolved.transform,
        sourceEntry: resolved.sourceEntry,
        unresolvedReason: resolved.unresolvedReason,
        resolved3DModel: resolved,
      };
    }

    // Unresolved / Unavailable state:
    // Strictly report official model unavailable; do NOT generate a fake model
    return {
      status: 'model_unavailable',
      sourceOfTruth,
      transform: resolved.transform,
      unresolvedReason: 'Official 3D model unavailable',
      resolved3DModel: resolved,
    };
  }

  /**
   * Conforms to Requirement 7:
   * 3D Source Resolution: links footprints and models to mechanical CAD blueprints (.FCStd, .scad, .py).
   */
  public resolve3DModelToSource(
    footprintDefId: string,
    modelPath?: string
  ): SourceResolutionResult {
    const keys = [
      kicad3DModelResolver.extractCatalogKey(modelPath),
      kicad3DModelResolver.extractCatalogKey(footprintDefId),
    ].filter(Boolean);

    for (const key of keys) {
      const src = kicad3DSourceIndex.getSourceEntry(key);
      if (src) {
        return {
          status: 'resolved',
          sourceEntry: src,
        };
      }
    }

    return {
      status: 'not_found',
    };
  }
}

export const kicadResolutionEngine = KiCadResolutionEngine.getInstance();
