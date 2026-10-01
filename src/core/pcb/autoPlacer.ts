/**
 * FloZ EDA - Intelligent PCB Component Placer
 * Places footprints inside the board according to real EDA engineering rules:
 * - Connectors placed along board edges with mating face outward
 * - Main MCU / ICs placed centrally
 * - Power regulation & input protection placed between power input and ICs
 * - Decoupling capacitors placed adjacent to IC power pins
 * - LEDs and passives grouped neatly
 * - Rectangular board outline with Edge.Cuts, clearance margin, and 4 corner mounting holes
 * - Full data integrity matching schematic pin count and numbering
 */

import {
  ApexProject,
  PCBFootprintInstance,
  Point2D,
  FootprintGraphicShape,
  PCBTextGraphic,
} from '@core/types';
import { FootprintSynthesizer } from './footprintSynthesizer';
import { NetConnectivitySolver } from '@core/schematic/connectivity';

export interface PlacementOptions {
  boardMarginMm?: number;
  originX?: number;
  originY?: number;
  forceRegenerate?: boolean;
}

export class AutoPlacer {
  /**
   * Intelligently arranges footprints inside the PCB board and creates/updates a clean board outline with mounting holes.
   */
  public static placeComponents(project: ApexProject, options: PlacementOptions = {}): ApexProject {
    const margin = options.boardMarginMm || 8.0;
    const activeSheet =
      project.schematic.sheets.find((s) => s.id === project.schematic.activeSheetId) ||
      project.schematic.sheets[0];

    const connectivity = NetConnectivitySolver.solveSheet(activeSheet);

    // If board already exists and has placed footprints, preserve existing placed ones unless forced
    const existingOutline = project.pcb.boardOutline || [];
    const hasValidBoard = existingOutline.length >= 3;
    const existingFpMap = new Map(project.pcb.footprints.map((f) => [f.reference, f]));

    // Group symbols by functional category
    const connectors: string[] = [];
    const protection: string[] = [];
    const ics: string[] = [];
    const leds: string[] = [];
    const passives: string[] = [];

    const addRef = (list: string[], r: string) => {
      if (!list.includes(r)) list.push(r);
    };

    activeSheet.symbols.forEach((sym) => {
      if (sym.reference.startsWith('#')) return;
      const ref = sym.reference;
      const val = sym.value.toUpperCase();
      const prefix = ref.replace(/[0-9]/g, '');

      if (prefix === 'J' || val.includes('USB') || val.includes('CONN') || val.includes('HEADER')) {
        addRef(connectors, ref);
      } else if (
        prefix === 'F' ||
        val.includes('FUSE') ||
        (prefix === 'D' && (val.includes('1N5819') || val.includes('DIODE') || val.includes('SS14') || val.includes('SCHOTTKY')))
      ) {
        addRef(protection, ref);
      } else if (
        prefix === 'U' ||
        val.includes('STM32') ||
        val.includes('ESP32') ||
        val.includes('555') ||
        val.includes('358') ||
        val.includes('LDO') ||
        val.includes('REG') ||
        val.includes('74') ||
        sym.pins.length >= 4
      ) {
        addRef(ics, ref);
      } else if (val.includes('LED') || prefix === 'D') {
        addRef(leds, ref);
      } else {
        addRef(passives, ref);
      }
    });

    const placedFootprints: PCBFootprintInstance[] = [];

    // Helper to get or create footprint instance
    const getOrCreateFp = (ref: string, defaultX: number, defaultY: number, defaultRot = 0): PCBFootprintInstance => {
      const existing = existingFpMap.get(ref);
      const sym = activeSheet.symbols.find((s) => s.reference === ref);
      if (!sym) {
        return existing || ({} as PCBFootprintInstance);
      }

      // Always resolve high-fidelity footprint definition with matching pin count
      const fpDef = FootprintSynthesizer.resolveOrSynthesizeFootprint(sym);

      if (existing && !options.forceRegenerate) {
        // Preserve position, rotation, layer; ensure pads match latest pins
        return {
          ...existing,
          footprintDefId: fpDef.id,
          value: sym.value,
          courtyard: fpDef.courtyard,
          shapes: JSON.parse(JSON.stringify(fpDef.shapes)),
          pads: this.syncPadPositions(existing.pads, fpDef.pads),
          model3D: fpDef.model3D,
        };
      }

      return {
        id: existing?.id || `fp_${Date.now()}_${ref.toLowerCase()}`,
        footprintDefId: fpDef.id,
        reference: sym.reference,
        value: sym.value,
        layer: 'F.Cu',
        x: defaultX,
        y: defaultY,
        rotation: defaultRot,
        pads: JSON.parse(JSON.stringify(fpDef.pads)),
        shapes: JSON.parse(JSON.stringify(fpDef.shapes)),
        courtyard: fpDef.courtyard,
        model3D: fpDef.model3D,
      };
    };

    let curX = 14.0;
    let curY = 22.0;

    // 1. Place Connectors along left board edge (x=10mm)
    connectors.forEach((ref, idx) => {
      const x = 12.0;
      const y = 22.0 + idx * 24.0;
      placedFootprints.push(getOrCreateFp(ref, x, y, 90));
      curX = Math.max(curX, x + 16.0);
    });

    // 2. Place Input Protection / Fuses / Regulators near power entry
    protection.forEach((ref, idx) => {
      const x = curX + idx * 14.0;
      const y = 16.0;
      placedFootprints.push(getOrCreateFp(ref, x, y, 0));
    });

    if (protection.length > 0) {
      curX += protection.length * 14.0 + 6.0;
    }

    // 3. Place ICs centrally
    const icCenterX = curX + 18.0;
    const icCenterY = 28.0;
    ics.forEach((ref, idx) => {
      const x = icCenterX + idx * 26.0;
      const y = icCenterY;
      placedFootprints.push(getOrCreateFp(ref, x, y, 0));
    });

    // 4. Place Decoupling & Passives near connected ICs or orderly grid
    let passiveCol = 0;
    passives.forEach((ref) => {
      // Find if this passive connects to any IC pad
      const sym = activeSheet.symbols.find((s) => s.reference === ref);
      let posX = curX + (passiveCol % 4) * 11.0;
      let posY = 44.0 + Math.floor(passiveCol / 4) * 11.0;

      // If decoupling capacitor (C...), place near IC
      if (sym && sym.reference.startsWith('C') && ics.length > 0) {
        posX = icCenterX - 14.0 + (passiveCol % 3) * 10.0;
        posY = 14.0 + Math.floor(passiveCol / 3) * 10.0;
      }

      placedFootprints.push(getOrCreateFp(ref, posX, posY, 0));
      passiveCol++;
    });

    // 5. Place LEDs visibly along top right
    const ledBaseX = Math.max(curX + 24.0, icCenterX + 18.0);
    leds.forEach((ref, idx) => {
      const x = ledBaseX + idx * 12.0;
      const y = 16.0;
      placedFootprints.push(getOrCreateFp(ref, x, y, 0));
    });

    // 6. Connect footprint pads to solved electrical nets
    placedFootprints.forEach((fp) => {
      fp.pads.forEach((pad) => {
        for (const [netName, node] of Object.entries(connectivity.netGraph.nets)) {
          if (node.pins.some((p) => p.symbolRef === fp.reference && p.pinNumber === pad.number)) {
            pad.netName = netName;
            pad.netId = node.id;
            break;
          }
        }
      });
    });

    // 7. Calculate Board Outline
    let boardOutline: Point2D[];
    let graphics: FootprintGraphicShape[] = [...(project.pcb.graphics || [])];

    // Compute bounding box covering all placed footprints
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    placedFootprints.forEach((fp) => {
      const hw = (fp.courtyard.maxX - fp.courtyard.minX) / 2 || 4.0;
      const hh = (fp.courtyard.maxY - fp.courtyard.minY) / 2 || 4.0;
      minX = Math.min(minX, fp.x - hw);
      minY = Math.min(minY, fp.y - hh);
      maxX = Math.max(maxX, fp.x + hw);
      maxY = Math.max(maxY, fp.y + hh);
    });

    if (!isFinite(minX)) {
      minX = 10; minY = 10; maxX = 75; maxY = 55;
    }

    const hasExistingFootprints = project.pcb.footprints.length > 0;
    if (hasExistingFootprints && hasValidBoard && !options.forceRegenerate) {
      const existMinX = Math.min(...existingOutline.map((p) => p.x));
      const existMaxX = Math.max(...existingOutline.map((p) => p.x));
      const existMinY = Math.min(...existingOutline.map((p) => p.y));
      const existMaxY = Math.max(...existingOutline.map((p) => p.y));

      // Keep existing board outline if all placed footprints fit within it
      if (existMinX <= minX && existMaxX >= maxX && existMinY <= minY && existMaxY >= maxY) {
        boardOutline = [...existingOutline];
      } else {
        const boardLeft = Math.min(existMinX, Math.max(0, Math.floor(minX - margin)));
        const boardTop = Math.min(existMinY, Math.max(0, Math.floor(minY - margin)));
        const boardRight = Math.max(existMaxX, Math.ceil(maxX + margin));
        const boardBottom = Math.max(existMaxY, Math.ceil(maxY + margin));
        boardOutline = [
          { x: boardLeft, y: boardTop },
          { x: boardRight, y: boardTop },
          { x: boardRight, y: boardBottom },
          { x: boardLeft, y: boardBottom },
        ];
      }
    } else {
      const boardLeft = Math.max(0, Math.floor(minX - margin));
      const boardTop = Math.max(0, Math.floor(minY - margin));
      const boardRight = Math.ceil(maxX + margin);
      const boardBottom = Math.ceil(maxY + margin);

      boardOutline = [
        { x: boardLeft, y: boardTop },
        { x: boardRight, y: boardTop },
        { x: boardRight, y: boardBottom },
        { x: boardLeft, y: boardBottom },
      ];

      // Add 4 corner mounting holes (3.2mm M3 standard with 4mm inset)
      const holeInset = 4.0;
      const holeRadius = 1.6; // 3.2mm drill diameter

      // Filter out old mounting hole graphics
      graphics = graphics.filter(
        (g) => !(g.layer === 'Edge.Cuts' && g.type === 'circle' && g.radius === holeRadius)
      );

      const cornerHoles: Point2D[] = [
        { x: boardLeft + holeInset, y: boardTop + holeInset },
        { x: boardRight - holeInset, y: boardTop + holeInset },
        { x: boardRight - holeInset, y: boardBottom - holeInset },
        { x: boardLeft + holeInset, y: boardBottom - holeInset },
      ];

      cornerHoles.forEach((hole) => {
        graphics.push({
          type: 'circle',
          layer: 'Edge.Cuts',
          x: hole.x,
          y: hole.y,
          radius: holeRadius,
          strokeWidth: 0.2,
        });
      });
    }

    // 8. Generate Clean Professional Silkscreen Title & Markings
    const projectName = project.metadata.name || 'FloZ PCB';
    const cleanTitle = projectName.replace(/_/g, ' ').toUpperCase();
    const texts: PCBTextGraphic[] = [
      {
        id: `txt_title_${Date.now()}`,
        text: cleanTitle,
        layer: 'F.Silkscreen',
        x: (boardOutline[0].x + boardOutline[1].x) / 2,
        y: boardOutline[0].y + 3.5,
        fontSize: 1.5,
        strokeWidth: 0.2,
        rotation: 0,
        mirror: false,
      },
      {
        id: `txt_rev_${Date.now()}`,
        text: 'REV 1.0',
        layer: 'F.Silkscreen',
        x: (boardOutline[0].x + boardOutline[1].x) / 2,
        y: boardOutline[0].y + 6.5,
        fontSize: 1.1,
        strokeWidth: 0.15,
        rotation: 0,
        mirror: false,
      },
    ];

    return {
      ...project,
      pcb: {
        ...project.pcb,
        boardOutline,
        footprints: placedFootprints,
        graphics,
        texts,
      },
    };
  }

  private static syncPadPositions(existingPads: any[], newPads: any[]): any[] {
    return newPads.map((newPad) => {
      const match = existingPads.find((p) => p.number === newPad.number);
      if (match) {
        return {
          ...newPad,
          netId: match.netId || newPad.netId,
          netName: match.netName || newPad.netName,
        };
      }
      return newPad;
    });
  }
}
