/**
 * FLOZ ECA - KiCad S-Expression Library Parser
 * Recursive S-expression tokenizer and AST parser for KiCad v6+ (.kicad_sym & .kicad_mod) files.
 */

import {
  SymbolDefinition,
  SymbolUnitDefinition,
  FootprintDefinition,
  SchematicPin,
  SymbolGraphicShape,
  PCBPad,
  FootprintGraphicShape,
  PinElectricalType,
  PadShape,
  PadType,
  PCBLayerId,
  Point2D,
} from '@core/types';

// ==========================================
// 1. S-Expression Tokenizer & AST Types
// ==========================================

export type SExpr = string | SExpr[];

export class SExprParser {
  /**
   * Tokenizes an S-Expression string handling quotes, comments, escapes, and parens
   */
  public static tokenize(input: string): string[] {
    const tokens: string[] = [];
    const len = input.length;
    let i = 0;

    while (i < len) {
      const char = input[i];

      // Skip whitespace
      if (char === ' ' || char === '\t' || char === '\r' || char === '\n') {
        i++;
        continue;
      }

      // Skip comments starting with '#'
      if (char === '#') {
        while (i < len && input[i] !== '\n') i++;
        continue;
      }

      // Parentheses
      if (char === '(' || char === ')') {
        tokens.push(char);
        i++;
        continue;
      }

      // Quoted Strings
      if (char === '"') {
        let str = '';
        i++; // skip opening quote
        while (i < len) {
          if (input[i] === '\\' && i + 1 < len) {
            str += input[i + 1];
            i += 2;
          } else if (input[i] === '"') {
            i++; // skip closing quote
            break;
          } else {
            str += input[i];
            i++;
          }
        }
        tokens.push(`"${str}"`);
        continue;
      }

      // Unquoted atom/symbol/number
      let atom = '';
      while (i < len && !' \t\r\n()#"'.includes(input[i])) {
        atom += input[i];
        i++;
      }
      if (atom) {
        tokens.push(atom);
      }
    }

    return tokens;
  }

  /**
   * Parses token list into nested S-Expression array
   */
  public static parseTokens(tokens: string[]): SExpr[] {
    let index = 0;

    const parseList = (): SExpr[] => {
      const list: SExpr[] = [];
      while (index < tokens.length) {
        const token = tokens[index++];
        if (token === '(') {
          list.push(parseList());
        } else if (token === ')') {
          return list;
        } else {
          // Strip enclosing quotes if any
          const cleanToken = token.startsWith('"') && token.endsWith('"') ? token.slice(1, -1) : token;
          list.push(cleanToken);
        }
      }
      return list;
    };

    const root: SExpr[] = [];
    while (index < tokens.length) {
      if (tokens[index] === '(') {
        index++;
        root.push(parseList());
      } else {
        index++;
      }
    }

    return root;
  }

  public static parse(input: string): SExpr[] {
    const tokens = this.tokenize(input);
    return this.parseTokens(tokens);
  }
}

// ==========================================
// 2. Helper AST Navigation Functions
// ==========================================

function getSubList(list: SExpr[], keyword: string): SExpr[] | null {
  for (const item of list) {
    if (Array.isArray(item) && item[0] === keyword) {
      return item;
    }
  }
  return null;
}

function getAllSubLists(list: SExpr[], keyword: string): SExpr[][] {
  const matches: SExpr[][] = [];
  for (const item of list) {
    if (Array.isArray(item) && item[0] === keyword) {
      matches.push(item);
    }
  }
  return matches;
}

function getProperty(list: SExpr[], propKey: string): string {
  const props = getAllSubLists(list, 'property');
  for (const p of props) {
    if (p[1] === propKey && typeof p[2] === 'string') {
      return p[2];
    }
  }
  return '';
}

function mapElectricalType(typeStr: string): PinElectricalType {
  const lower = (typeStr || '').toLowerCase();
  if (lower === 'input') return 'input';
  if (lower === 'output') return 'output';
  if (lower === 'bidirectional') return 'bidirectional';
  if (lower === 'tri_state' || lower === '3state') return 'tri_state';
  if (lower === 'passive') return 'passive';
  if (lower === 'power_in') return 'power_in';
  if (lower === 'power_out') return 'power_out';
  if (lower === 'open_collector') return 'open_collector';
  if (lower === 'open_emitter') return 'open_emitter';
  if (lower === 'no_connect' || lower === 'free') return 'not_connected';
  return 'unspecified';
}

function mapPadShape(shapeStr: string): PadShape {
  const lower = (shapeStr || '').toLowerCase();
  if (lower === 'rect' || lower === 'rectangle') return 'rect';
  if (lower === 'roundrect' || lower === 'round_rect') return 'roundrect';
  if (lower === 'circle' || lower === 'round') return 'circle';
  if (lower === 'oval' || lower === 'oblong') return 'oval';
  return 'rect';
}

const KICAD_LAYER_NAMES: Record<string, PCBLayerId> = {
  'f.cu': 'F.Cu', top: 'F.Cu', 'b.cu': 'B.Cu', bottom: 'B.Cu',
  'in1.cu': 'In1.Cu', 'in2.cu': 'In2.Cu', 'in3.cu': 'In3.Cu', 'in4.cu': 'In4.Cu', 'in5.cu': 'In5.Cu', 'in6.cu': 'In6.Cu',
  'f.silks': 'F.Silkscreen', 'f.silkscreen': 'F.Silkscreen', 'f.silk': 'F.Silkscreen',
  'b.silks': 'B.Silkscreen', 'b.silkscreen': 'B.Silkscreen', 'b.silk': 'B.Silkscreen',
  'f.mask': 'F.Mask', 'b.mask': 'B.Mask', 'f.paste': 'F.Paste', 'b.paste': 'B.Paste',
  'f.adhes': 'F.Adhesive', 'f.adhesive': 'F.Adhesive', 'b.adhes': 'B.Adhesive', 'b.adhesive': 'B.Adhesive',
  'f.crtyd': 'F.Courtyard', 'f.courtyard': 'F.Courtyard', 'b.crtyd': 'B.Courtyard', 'b.courtyard': 'B.Courtyard',
  'f.fab': 'F.Fab', 'b.fab': 'B.Fab', 'edge.cuts': 'Edge.Cuts', margin: 'Margin',
};

/** Our layer for a KiCad layer name, or undefined for user layers that have no equivalent */
function mapLayerName(layerStr: string): PCBLayerId | undefined {
  return KICAD_LAYER_NAMES[(layerStr || '').toLowerCase()];
}

/** Pad layers with KiCad wildcards such as `*.Cu` and `F&B.Mask` written out */
function expandPadLayers(node: SExpr[] | null, type: PadType): PCBLayerId[] {
  const layers = new Set<PCBLayerId>();
  (node || []).slice(1).forEach((entry) => {
    if (typeof entry !== 'string') return;
    const both = /^(?:\*|F&B)\.(.+)$/i.exec(entry);
    (both ? [`F.${both[1]}`, `B.${both[1]}`] : [entry]).forEach((name) => {
      const layer = mapLayerName(name);
      if (layer) layers.add(layer);
    });
  });
  if (layers.size === 0) return type === 'smd' ? ['F.Cu', 'F.Mask', 'F.Paste'] : ['F.Cu', 'B.Cu', 'F.Mask', 'B.Mask'];
  return [...layers];
}

// ==========================================
// 3. KiCad Symbol (.kicad_sym) Parser
// ==========================================

export interface KiCadSymbolParseResult {
  symbols: SymbolDefinition[];
  warnings: string[];
  errors: string[];
}

function compute3PointArc(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number
): { cx: number; cy: number; radius: number; startAngle: number; endAngle: number; counterclockwise: boolean } {
  const d = 2 * (x1 * (y2 - y3) + x2 * (y3 - y1) + x3 * (y1 - y2));
  if (Math.abs(d) < 1e-6) {
    const cx = (x1 + x3) / 2;
    const cy = (y1 + y3) / 2;
    const radius = Math.hypot(x3 - x1, y3 - y1) / 2;
    const startAngle = Math.atan2(y1 - cy, x1 - cx);
    const endAngle = Math.atan2(y3 - cy, x3 - cx);
    return { cx, cy, radius, startAngle, endAngle, counterclockwise: false };
  }

  const aSq = x1 * x1 + y1 * y1;
  const bSq = x2 * x2 + y2 * y2;
  const cSq = x3 * x3 + y3 * y3;

  const cx = (aSq * (y2 - y3) + bSq * (y3 - y1) + cSq * (y1 - y2)) / d;
  const cy = (aSq * (x3 - x2) + bSq * (x1 - x3) + cSq * (x2 - x1)) / d;
  const radius = Math.hypot(x1 - cx, y1 - cy);

  const a1 = Math.atan2(y1 - cy, x1 - cx);
  const a2 = Math.atan2(y2 - cy, x2 - cx);
  const a3 = Math.atan2(y3 - cy, x3 - cx);

  const norm = (a: number) => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const na1 = norm(a1);
  const na2 = norm(a2);
  const na3 = norm(a3);

  let isCCW = false;
  if (na1 < na3) {
    isCCW = na2 > na1 && na2 < na3;
  } else {
    isCCW = na2 > na1 || na2 < na3;
  }

  return {
    cx,
    cy,
    radius,
    startAngle: a1,
    endAngle: a3,
    counterclockwise: isCCW,
  };
}

export class KiCadSymbolParser {
  public static parse(content: string, defaultLibName = 'Imported_Symbols'): KiCadSymbolParseResult {
    const warnings: string[] = [];
    const errors: string[] = [];
    const symbols: SymbolDefinition[] = [];

    let ast: SExpr[];
    try {
      ast = SExprParser.parse(content);
    } catch (err: any) {
      errors.push(`S-Expression Parse Error: ${err.message}`);
      return { symbols, warnings, errors };
    }

    if (ast.length === 0) {
      warnings.push('File contains no valid S-expressions.');
      return { symbols, warnings, errors };
    }

    const rootList = ast[0];
    if (!Array.isArray(rootList)) {
      errors.push('Invalid symbol file structure: expected top-level list.');
      return { symbols, warnings, errors };
    }

    let symbolNodes: SExpr[][] = [];

    if (rootList[0] === 'kicad_symbol_lib') {
      symbolNodes = getAllSubLists(rootList, 'symbol');
    } else if (rootList[0] === 'symbol') {
      symbolNodes = [rootList];
    } else {
      errors.push(`Unrecognized top-level keyword: '${rootList[0]}'. Expected 'kicad_symbol_lib' or 'symbol'.`);
      return { symbols, warnings, errors };
    }

    for (const symNode of symbolNodes) {
      try {
        const rawName = typeof symNode[1] === 'string' ? symNode[1] : 'Unnamed_Symbol';
        const nameParts = rawName.split(':');
        const symName = nameParts.pop() || rawName;
        const libName = nameParts.length > 0 ? nameParts.join(':') : defaultLibName;

        const reference = getProperty(symNode, 'Reference') || 'U';
        const value = getProperty(symNode, 'Value') || symName;
        const footprint = getProperty(symNode, 'Footprint') || '';
        const datasheet = getProperty(symNode, 'Datasheet') || '';
        const description = getProperty(symNode, 'ki_description') || getProperty(symNode, 'Description') || '';
        const keywordsStr = getProperty(symNode, 'ki_keywords') || getProperty(symNode, 'Keywords') || '';
        const keywords = keywordsStr.split(/\s+/).filter(Boolean);

        interface UnitStorage {
          pins: SchematicPin[];
          shapes: SymbolGraphicShape[];
          alternateShapes: SymbolGraphicShape[];
        }

        const unitMap = new Map<number, UnitStorage>();
        unitMap.set(0, { pins: [], shapes: [], alternateShapes: [] });

        const processSubUnits = (node: SExpr[], currentUnit = 0) => {
          let unitId = currentUnit;
          let styleId = 1;

          const nodeName = typeof node[1] === 'string' ? node[1] : '';
          const unitMatch = nodeName.match(/_(\d+)_(\d+)$/);
          if (unitMatch) {
            unitId = parseInt(unitMatch[1], 10);
            styleId = parseInt(unitMatch[2], 10);
          }

          if (!unitMap.has(unitId)) {
            unitMap.set(unitId, { pins: [], shapes: [], alternateShapes: [] });
          }
          const currentStorage = unitMap.get(unitId)!;
          const isAlternateStyle = styleId > 1;

          for (const item of node) {
            if (!Array.isArray(item)) continue;

            const keyword = item[0];

            if (keyword === 'symbol') {
              processSubUnits(item, unitId);
            } else if (keyword === 'pin') {
              const electType = mapElectricalType(typeof item[1] === 'string' ? item[1] : 'unspecified');
              const styleStr = typeof item[2] === 'string' ? item[2] : 'line';
              let graphicStyle: any = 'line';
              if (styleStr === 'inverted') graphicStyle = 'inverted';
              else if (styleStr === 'clock') graphicStyle = 'clock';
              else if (styleStr === 'inverted_clock') graphicStyle = 'inverted_clock';

              const atNode = getSubList(item, 'at');
              const lenNode = getSubList(item, 'length');
              const nameNode = getSubList(item, 'name');
              const numNode = getSubList(item, 'number');
              const hideNode = getSubList(item, 'hide');

              let px = 0, py = 0, rawRot = 0;
              if (atNode) {
                px = parseFloat(atNode[1] as string) || 0;
                py = -(parseFloat(atNode[2] as string) || 0); // Invert Y for Canvas
                rawRot = parseInt(atNode[3] as string, 10) || 0;
              }

              const kicadRot = ((rawRot % 360) + 360) % 360;
              const pinLen = lenNode ? parseFloat(lenNode[1] as string) || 2.54 : 2.54;
              const pinName = nameNode && typeof nameNode[1] === 'string' ? nameNode[1] : '~';
              const pinNum = numNode && typeof numNode[1] === 'string' ? numNode[1] : `${currentStorage.pins.length + 1}`;
              const isHidden = !!hideNode || item.some((tok) => tok === 'hide' || tok === '(hide yes)');

              // Convert KiCad pin (outer tip with inward orientation) to FLOZ convention (base with outward orientation)
              const kicadRad = (kicadRot * Math.PI) / 180;
              const baseX = px + Math.cos(kicadRad) * pinLen;
              const baseY = py - Math.sin(kicadRad) * pinLen;
              const flozOrient = (((kicadRot + 180) % 360) as any) as 0 | 90 | 180 | 270;

              currentStorage.pins.push({
                id: `pin_${symName}_u${unitId}_${pinNum}_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`,
                number: pinNum,
                name: pinName,
                electricalType: electType,
                graphicStyle,
                x: baseX,
                y: baseY,
                length: pinLen,
                orientation: flozOrient,
                visible: !isHidden,
              });
            } else if (keyword === 'rectangle') {
              const startNode = getSubList(item, 'start');
              const endNode = getSubList(item, 'end');
              const fillNode = getSubList(item, 'fill');
              const strokeNode = getSubList(item, 'stroke');

              let strokeWidth = 0.25;
              if (strokeNode) {
                const widthNode = getSubList(strokeNode, 'width');
                if (widthNode) strokeWidth = parseFloat(widthNode[1] as string) || 0.25;
              }

              const isFilled = fillNode ? fillNode[1] === 'background' || fillNode[1] === 'yes' : false;

              if (startNode && endNode) {
                const x1 = parseFloat(startNode[1] as string) || 0;
                const y1 = -(parseFloat(startNode[2] as string) || 0);
                const x2 = parseFloat(endNode[1] as string) || 0;
                const y2 = -(parseFloat(endNode[2] as string) || 0);

                const shape: SymbolGraphicShape = {
                  type: 'rectangle',
                  x: (x1 + x2) / 2,
                  y: (y1 + y2) / 2,
                  width: Math.abs(x2 - x1),
                  height: Math.abs(y2 - y1),
                  strokeWidth,
                  filled: isFilled,
                  unit: unitId,
                };

                if (isAlternateStyle) {
                  currentStorage.alternateShapes.push(shape);
                } else {
                  currentStorage.shapes.push(shape);
                }
              }
            } else if (keyword === 'polyline') {
              const ptsNode = getSubList(item, 'pts');
              const fillNode = getSubList(item, 'fill');
              const strokeNode = getSubList(item, 'stroke');

              let strokeWidth = 0.25;
              if (strokeNode) {
                const widthNode = getSubList(strokeNode, 'width');
                if (widthNode) strokeWidth = parseFloat(widthNode[1] as string) || 0.25;
              }

              const isFilled = fillNode ? fillNode[1] === 'background' || fillNode[1] === 'yes' : false;

              if (ptsNode) {
                const points: Point2D[] = [];
                for (const pt of ptsNode) {
                  if (Array.isArray(pt) && pt[0] === 'xy') {
                    points.push({
                      x: parseFloat(pt[1] as string) || 0,
                      y: -(parseFloat(pt[2] as string) || 0),
                    });
                  }
                }
                if (points.length >= 2) {
                  const shape: SymbolGraphicShape = {
                    type: points.length >= 3 && isFilled ? 'polygon' : 'line',
                    points,
                    strokeWidth,
                    filled: isFilled,
                    unit: unitId,
                  };
                  if (isAlternateStyle) {
                    currentStorage.alternateShapes.push(shape);
                  } else {
                    currentStorage.shapes.push(shape);
                  }
                }
              }
            } else if (keyword === 'circle') {
              const centerNode = getSubList(item, 'center');
              const radNode = getSubList(item, 'radius');
              const fillNode = getSubList(item, 'fill');
              const strokeNode = getSubList(item, 'stroke');
              let strokeWidth = 0.25;
              if (strokeNode) {
                const widthNode = getSubList(strokeNode, 'width');
                if (widthNode) strokeWidth = parseFloat(widthNode[1] as string) || 0.25;
              }
              const isFilled = fillNode ? fillNode[1] === 'background' || fillNode[1] === 'yes' : false;

              if (centerNode && radNode) {
                const shape: SymbolGraphicShape = {
                  type: 'circle',
                  x: parseFloat(centerNode[1] as string) || 0,
                  y: -(parseFloat(centerNode[2] as string) || 0),
                  radius: parseFloat(radNode[1] as string) || 1.0,
                  strokeWidth,
                  filled: isFilled,
                  unit: unitId,
                };
                if (isAlternateStyle) {
                  currentStorage.alternateShapes.push(shape);
                } else {
                  currentStorage.shapes.push(shape);
                }
              }
            } else if (keyword === 'arc') {
              const startNode = getSubList(item, 'start');
              const midNode = getSubList(item, 'mid');
              const endNode = getSubList(item, 'end');
              const fillNode = getSubList(item, 'fill');
              const strokeNode = getSubList(item, 'stroke');
              let strokeWidth = 0.25;
              if (strokeNode) {
                const widthNode = getSubList(strokeNode, 'width');
                if (widthNode) strokeWidth = parseFloat(widthNode[1] as string) || 0.25;
              }
              const isFilled = fillNode ? fillNode[1] === 'background' || fillNode[1] === 'yes' : false;

              if (startNode && midNode && endNode) {
                const x1 = parseFloat(startNode[1] as string) || 0;
                const y1 = -(parseFloat(startNode[2] as string) || 0);
                const x2 = parseFloat(midNode[1] as string) || 0;
                const y2 = -(parseFloat(midNode[2] as string) || 0);
                const x3 = parseFloat(endNode[1] as string) || 0;
                const y3 = -(parseFloat(endNode[2] as string) || 0);

                const arcData = compute3PointArc(x1, y1, x2, y2, x3, y3);
                const shape: SymbolGraphicShape = {
                  type: 'arc',
                  x: arcData.cx,
                  y: arcData.cy,
                  radius: arcData.radius,
                  startAngle: arcData.startAngle,
                  endAngle: arcData.endAngle,
                  counterclockwise: arcData.counterclockwise,
                  strokeWidth,
                  filled: isFilled,
                  unit: unitId,
                };
                if (isAlternateStyle) {
                  currentStorage.alternateShapes.push(shape);
                } else {
                  currentStorage.shapes.push(shape);
                }
              }
            } else if (keyword === 'bezier') {
              const ptsNode = getSubList(item, 'pts');
              const strokeNode = getSubList(item, 'stroke');
              let strokeWidth = 0.25;
              if (strokeNode) {
                const widthNode = getSubList(strokeNode, 'width');
                if (widthNode) strokeWidth = parseFloat(widthNode[1] as string) || 0.25;
              }
              if (ptsNode) {
                const points: Point2D[] = [];
                for (const pt of ptsNode) {
                  if (Array.isArray(pt) && pt[0] === 'xy') {
                    points.push({
                      x: parseFloat(pt[1] as string) || 0,
                      y: -(parseFloat(pt[2] as string) || 0),
                    });
                  }
                }
                if (points.length >= 2) {
                  const shape: SymbolGraphicShape = {
                    type: 'bezier',
                    points,
                    strokeWidth,
                    unit: unitId,
                  };
                  if (isAlternateStyle) {
                    currentStorage.alternateShapes.push(shape);
                  } else {
                    currentStorage.shapes.push(shape);
                  }
                }
              }
            } else if (keyword === 'text') {
              const textContent = typeof item[1] === 'string' ? item[1] : '';
              const atNode = getSubList(item, 'at');
              const effectsNode = getSubList(item, 'effects');
              let fontSize = 1.27;
              if (effectsNode) {
                const fontNode = getSubList(effectsNode, 'font');
                if (fontNode) {
                  const sizeNode = getSubList(fontNode, 'size');
                  if (sizeNode) fontSize = parseFloat(sizeNode[1] as string) || 1.27;
                }
              }
              if (textContent && atNode) {
                const shape: SymbolGraphicShape = {
                  type: 'text',
                  x: parseFloat(atNode[1] as string) || 0,
                  y: -(parseFloat(atNode[2] as string) || 0),
                  text: textContent,
                  fontSize,
                  rotation: parseInt(atNode[3] as string, 10) || 0,
                  unit: unitId,
                };
                if (isAlternateStyle) {
                  currentStorage.alternateShapes.push(shape);
                } else {
                  currentStorage.shapes.push(shape);
                }
              }
            }
          }
        };

        processSubUnits(symNode, 0);

        const positiveUnits = Array.from(unitMap.keys()).filter((u) => u > 0).sort((a, b) => a - b);
        const shared = unitMap.get(0) || { pins: [], shapes: [], alternateShapes: [] };

        let finalUnits: SymbolUnitDefinition[] = [];
        let finalPins: SchematicPin[] = [];
        let finalShapes: SymbolGraphicShape[] = [];

        if (positiveUnits.length > 0) {
          finalUnits = positiveUnits.map((unitNum) => {
            const uData = unitMap.get(unitNum)!;
            const isPower =
              uData.pins.length > 0 &&
              uData.pins.every(
                (p) =>
                  p.electricalType === 'power_in' ||
                  p.electricalType === 'power_out' ||
                  p.name === 'VCC' ||
                  p.name === 'GND' ||
                  p.name === 'VDD' ||
                  p.name === 'VSS'
              );

            const unitLetter = unitNum <= 26 ? String.fromCharCode(64 + unitNum) : `Unit ${unitNum}`;
            const name = isPower ? 'Power' : unitLetter;

            // Unit 0 resolution: If unit has no explicit shapes, inherit shared shapes from Unit 0.
            // If unit already has its own shapes, use unit-specific shapes + any non-overlapping shared text/annotations.
            let shapes: SymbolGraphicShape[] = [];
            if (uData.shapes.length > 0) {
              const sharedTexts = shared.shapes.filter((s) => s.type === 'text');
              shapes = [...uData.shapes, ...sharedTexts];
            } else if (shared.shapes.length > 0) {
              shapes = [...shared.shapes];
            }

            // Fallback bounding box only if unit has pins and no geometric shapes
            if (shapes.length === 0 && uData.pins.length > 0) {
              const pinYs = uData.pins.map((p) => p.y);
              const minY = Math.min(...pinYs);
              const maxY = Math.max(...pinYs);
              const h = Math.max(12, maxY - minY + 6);
              shapes.push({
                type: 'rectangle',
                x: 0,
                y: (minY + maxY) / 2,
                width: 14,
                height: h,
                strokeWidth: 0.25,
                unit: unitNum,
              });
            }

            return {
              unit: unitNum,
              name,
              pins: [...uData.pins],
              shapes,
              alternateShapes: uData.alternateShapes.length > 0 ? uData.alternateShapes : undefined,
              isPower,
            };
          });

          // Collect all distinct pins across all units
          const pinSet = new Set<string>();
          finalUnits.forEach((u: SymbolUnitDefinition) => {
            u.pins.forEach((p: SchematicPin) => {
              if (!pinSet.has(p.number)) {
                pinSet.add(p.number);
                finalPins.push(p);
              }
            });
          });
          shared.pins.forEach((p: SchematicPin) => {
            if (!pinSet.has(p.number)) {
              pinSet.add(p.number);
              finalPins.push(p);
            }
          });

          finalShapes = finalUnits[0]?.shapes.length > 0 ? finalUnits[0].shapes : shared.shapes;
        } else {
          // Single unit symbol
          finalPins = shared.pins;
          finalShapes = shared.shapes;
          if (finalShapes.length === 0 && finalPins.length > 0) {
            const pinYs = finalPins.map((p) => p.y);
            const minY = Math.min(...pinYs);
            const maxY = Math.max(...pinYs);
            const h = Math.max(12, maxY - minY + 6);
            finalShapes.push({
              type: 'rectangle',
              x: 0,
              y: (minY + maxY) / 2,
              width: 14,
              height: h,
              strokeWidth: 0.25,
              unit: 1,
            });
          }
          finalUnits = [
            {
              unit: 1,
              name: 'A',
              pins: finalPins,
              shapes: finalShapes,
              alternateShapes: shared.alternateShapes.length > 0 ? shared.alternateShapes : undefined,
            },
          ];
        }

        const symbolDef: SymbolDefinition = {
          // The same symbol keeps its id on every device and after importing it again
          id: `${libName}:${symName}`,
          name: symName,
          library: libName,
          description: description || `Imported symbol ${symName}`,
          keywords: keywords.length > 0 ? keywords : [symName.toLowerCase()],
          category: libName,
          defaultPrefix: reference.replace(/\?$/, '') || 'U',
          defaultFootprint: footprint,
          datasheet,
          pins: finalPins,
          shapes: finalShapes,
          unitCount: finalUnits.length,
          units: finalUnits,
          isPower: symName.startsWith('+') || symName === 'GND' || symName === 'VCC' || symName === 'VDD',
        };

        symbols.push(symbolDef);
      } catch (err: any) {
        warnings.push(`Error parsing symbol node: ${err.message}`);
      }
    }

    return { symbols, warnings, errors };
  }
}

// ==========================================
// 4. KiCad Footprint (.kicad_mod) Parser
// ==========================================

export interface KiCadFootprintParseResult {
  footprints: FootprintDefinition[];
  warnings: string[];
  errors: string[];
}

/** Numbers of a list node, e.g. (at 1 2 90) → [1, 2, 90] */
function nodeNumbers(node: SExpr[] | null): number[] {
  return node ? node.slice(1).map((v) => parseFloat(v as string)).filter((n) => Number.isFinite(n)) : [];
}

function nodePoint(node: SExpr[] | null): Point2D | null {
  const [x, y] = nodeNumbers(node);
  return x === undefined || y === undefined ? null : { x, y };
}

function nodeText(node: SExpr[] | null): string {
  return node && typeof node[1] === 'string' ? node[1] : '';
}

/** Line width: `(stroke (width w))` since KiCad 6, `(width w)` before */
function strokeWidthOf(item: SExpr[], fallback = 0.12): number {
  const stroke = getSubList(item, 'stroke');
  const [w] = nodeNumbers((stroke && getSubList(stroke, 'width')) || getSubList(item, 'width'));
  return w !== undefined && w > 0 ? w : fallback;
}

function shapePoints(item: SExpr[]): Point2D[] {
  const pts = getSubList(item, 'pts');
  return pts ? getAllSubLists(pts, 'xy').map(nodePoint).filter((p): p is Point2D => p !== null) : [];
}

/** Points along an arc that is given either by three points or by centre, start and angle (KiCad 5) */
function arcOutline(item: SExpr[]): Point2D[] {
  const start = nodePoint(getSubList(item, 'start'));
  const mid = nodePoint(getSubList(item, 'mid'));
  const end = nodePoint(getSubList(item, 'end'));
  if (!start || !end) return [];
  let centre: Point2D;
  let from: number;
  let sweep: number;
  let radius: number;
  if (mid) {
    const d = 2 * (start.x * (mid.y - end.y) + mid.x * (end.y - start.y) + end.x * (start.y - mid.y));
    if (Math.abs(d) < 1e-9) return [start, end];
    const arc = compute3PointArc(start.x, start.y, mid.x, mid.y, end.x, end.y);
    centre = { x: arc.cx, y: arc.cy };
    radius = arc.radius;
    from = arc.startAngle;
    sweep = arc.endAngle - arc.startAngle;
    // compute3PointArc reports whether the angle grows from start to end through the midpoint
    if (arc.counterclockwise) while (sweep <= 0) sweep += 2 * Math.PI;
    else while (sweep >= 0) sweep -= 2 * Math.PI;
  } else {
    // KiCad 5: `start` is the centre and `end` is the start of the arc
    const [deg] = nodeNumbers(getSubList(item, 'angle'));
    if (deg === undefined) return [start, end];
    centre = start;
    radius = Math.hypot(end.x - start.x, end.y - start.y);
    from = Math.atan2(end.y - start.y, end.x - start.x);
    sweep = (deg * Math.PI) / 180;
  }
  const steps = Math.max(4, Math.ceil(Math.abs(sweep) / (Math.PI / 18)));
  return Array.from({ length: steps + 1 }, (_, i) => ({
    x: centre.x + radius * Math.cos(from + (sweep * i) / steps),
    y: centre.y + radius * Math.sin(from + (sweep * i) / steps),
  }));
}

export class KiCadFootprintParser {
  public static parse(content: string, defaultLibName = 'Imported_Footprints'): KiCadFootprintParseResult {
    const warnings: string[] = [];
    const errors: string[] = [];
    const footprints: FootprintDefinition[] = [];

    let ast: SExpr[];
    try {
      ast = SExprParser.parse(content);
    } catch (err: any) {
      errors.push(`S-Expression Parse Error: ${err.message}`);
      return { footprints, warnings, errors };
    }

    if (ast.length === 0) {
      warnings.push('Footprint file contains no valid S-expressions.');
      return { footprints, warnings, errors };
    }

    const rootList = ast[0];
    if (!Array.isArray(rootList)) {
      errors.push('Invalid footprint file structure: expected top-level list.');
      return { footprints, warnings, errors };
    }

    const fpNodes =
      rootList[0] === 'footprint' || rootList[0] === 'module'
        ? [rootList]
        : [...getAllSubLists(rootList, 'footprint'), ...getAllSubLists(rootList, 'module')];

    if (fpNodes.length === 0) {
      errors.push(`Unrecognized footprint keyword '${rootList[0]}'. Expected 'footprint' or 'module'.`);
      return { footprints, warnings, errors };
    }

    for (const fpNode of fpNodes) {
      try {
        footprints.push(this.parseFootprint(fpNode, defaultLibName, warnings));
      } catch (err: any) {
        warnings.push(`Error parsing footprint node: ${err.message}`);
      }
    }

    return { footprints, warnings, errors };
  }

  private static parseFootprint(fpNode: SExpr[], defaultLibName: string, warnings: string[]): FootprintDefinition {
    const rawName = typeof fpNode[1] === 'string' ? fpNode[1] : 'Unnamed_Footprint';
    const nameParts = rawName.split(':');
    const fpName = nameParts.pop() || rawName;
    const libName = nameParts.length > 0 ? nameParts.join(':') : defaultLibName;
    const description = nodeText(getSubList(fpNode, 'descr'));
    const tags = nodeText(getSubList(fpNode, 'tags')).split(/\s+/).filter(Boolean);

    const pads: PCBPad[] = [];
    const shapes: FootprintGraphicShape[] = [];

    for (const item of fpNode) {
      if (!Array.isArray(item)) continue;
      const keyword = item[0];
      if (keyword === 'pad') {
        const pad = this.parsePad(item, pads.length, fpName, warnings);
        if (pad) pads.push(pad);
        continue;
      }
      if (keyword === 'property' || keyword === 'fp_text') {
        const text = this.parseText(item);
        if (text) shapes.push(text);
        continue;
      }
      if (typeof keyword !== 'string' || !/^(fp|gr)_/.test(keyword)) continue;
      // Drawing, comment and other user layers are not manufactured and are left out
      const layer = mapLayerName(nodeText(getSubList(item, 'layer')) || 'F.SilkS');
      if (!layer) continue;
      const strokeWidth = strokeWidthOf(item);
      const start = nodePoint(getSubList(item, 'start'));
      const end = nodePoint(getSubList(item, 'end'));

      switch (keyword.slice(3)) {
        case 'line':
          if (start && end) shapes.push({ type: 'line', layer, points: [start, end], strokeWidth });
          break;
        case 'rect':
          if (start && end) {
            shapes.push({
              type: 'rect',
              layer,
              x: (start.x + end.x) / 2,
              y: (start.y + end.y) / 2,
              width: Math.abs(end.x - start.x),
              height: Math.abs(end.y - start.y),
              strokeWidth,
            });
          }
          break;
        case 'circle': {
          const c = nodePoint(getSubList(item, 'center'));
          if (c && end) shapes.push({ type: 'circle', layer, x: c.x, y: c.y, radius: Math.hypot(end.x - c.x, end.y - c.y), strokeWidth });
          break;
        }
        case 'arc': {
          const points = arcOutline(item);
          if (points.length >= 2) shapes.push({ type: 'arc', layer, points, strokeWidth });
          break;
        }
        case 'poly': {
          const points = shapePoints(item);
          if (points.length >= 3) {
            const fill = getSubList(item, 'fill')?.[1];
            const type = Array.isArray(fill) ? fill[1] : fill;
            shapes.push({ type: 'polygon', layer, points, strokeWidth, ...(type === undefined ? {} : { filled: type === 'yes' || type === 'solid' }) });
          }
          break;
        }
        default:
          warnings.push(`${fpName}: '${keyword}' graphics are not supported and were left out.`);
      }
    }

    return {
      id: `${libName}:${fpName}`,
      name: fpName,
      library: libName,
      description: description || `Imported footprint ${fpName}`,
      keywords: tags.length > 0 ? tags : [fpName.toLowerCase()],
      category: libName,
      pads,
      shapes,
      courtyard: this.courtyardOf(shapes, pads),
      isSMD: pads.some((p) => p.type === 'smd') && !pads.some((p) => p.type === 'through_hole' && p.number !== '' && !/^(SH|S\d*|MP)$/i.test(p.number)),
      model3D: this.parseModel(getSubList(fpNode, 'model'), fpName),
    };
  }

  private static parsePad(item: SExpr[], index: number, fpName: string, warnings: string[]): PCBPad | null {
    const number = typeof item[1] === 'string' ? item[1] : '';
    const kind = typeof item[2] === 'string' ? item[2] : 'smd';
    const type: PadType = kind === 'np_thru_hole' ? 'npth' : kind === 'thru_hole' || kind === 'through_hole' ? 'through_hole' : 'smd';
    const shapeName = typeof item[3] === 'string' ? item[3].toLowerCase() : 'rect';

    const [x = 0, y = 0, angle = 0] = nodeNumbers(getSubList(item, 'at'));
    let [width, height] = nodeNumbers(getSubList(item, 'size'));
    if (!(width > 0)) throw new Error(`pad '${number}' of ${fpName} has no size`);
    if (!(height > 0)) height = width;
    let cx = x;
    let cy = y;
    // KiCad angles turn counter-clockwise on screen, ours turn clockwise
    const rotation = angle ? ((-angle % 360) + 360) % 360 : 0;

    if (shapeName === 'custom') {
      // A free-form pad is represented by the rectangle that encloses all of its copper
      const primitives = getSubList(item, 'primitives');
      const pts: Point2D[] = [];
      (primitives || []).forEach((prim) => {
        if (!Array.isArray(prim)) return;
        pts.push(...shapePoints(prim));
        const a = nodePoint(getSubList(prim, 'start'));
        const b = nodePoint(getSubList(prim, 'end'));
        const c = nodePoint(getSubList(prim, 'center'));
        if (c && b) {
          const r = Math.hypot(b.x - c.x, b.y - c.y);
          pts.push({ x: c.x - r, y: c.y - r }, { x: c.x + r, y: c.y + r });
        } else {
          if (a) pts.push(a);
          if (b) pts.push(b);
        }
      });
      if (pts.length > 0) {
        const minX = Math.min(-width / 2, ...pts.map((p) => p.x));
        const maxX = Math.max(width / 2, ...pts.map((p) => p.x));
        const minY = Math.min(-height / 2, ...pts.map((p) => p.y));
        const maxY = Math.max(height / 2, ...pts.map((p) => p.y));
        const rad = (rotation * Math.PI) / 180;
        const ox = (minX + maxX) / 2;
        const oy = (minY + maxY) / 2;
        cx = x + ox * Math.cos(rad) - oy * Math.sin(rad);
        cy = y + ox * Math.sin(rad) + oy * Math.cos(rad);
        width = maxX - minX;
        height = maxY - minY;
      }
      warnings.push(`${fpName}: custom-shaped pad '${number}' is represented by its bounding rectangle.`);
    }

    const pad: PCBPad = {
      id: `pad_${index + 1}`,
      number,
      name: number,
      type,
      shape: mapPadShape(shapeName),
      x: cx,
      y: cy,
      width,
      height,
      layers: expandPadLayers(getSubList(item, 'layers'), type),
      rotation,
    };

    if (type !== 'smd') {
      const drill = getSubList(item, 'drill');
      const sizes = nodeNumbers(drill).filter((n) => n > 0);
      if (sizes.length === 0) throw new Error(`plated hole '${number}' of ${fpName} has no drill size`);
      if (sizes.length > 1 && Math.abs(sizes[0] - sizes[1]) > 1e-6) {
        pad.drillDiameter = Math.min(sizes[0], sizes[1]);
        pad.drillSlot = { width: sizes[0], height: sizes[1] };
      } else {
        pad.drillDiameter = sizes[0];
      }
      if (drill && getSubList(drill, 'offset')) {
        warnings.push(`${fpName}: the hole of pad '${number}' is offset from its copper; the hole is placed at the pad centre.`);
      }
    }
    if (pad.shape === 'roundrect') {
      const [ratio] = nodeNumbers(getSubList(item, 'roundrect_rratio'));
      pad.roundRadiusRatio = ratio ?? 0.25;
    }
    return pad;
  }

  private static parseText(item: SExpr[]): FootprintGraphicShape | null {
    const kind = item[1];
    const content = typeof item[2] === 'string' ? item[2] : '';
    if (item[0] === 'property' && kind !== 'Reference' && kind !== 'Value') return null;
    const hidden = item.includes('hide') || nodeText(getSubList(item, 'hide')) === 'yes';
    const at = nodeNumbers(getSubList(item, 'at'));
    const layer = mapLayerName(nodeText(getSubList(item, 'layer')) || 'F.SilkS');
    if (hidden || !content || at.length < 2 || !layer) return null;
    const effects = getSubList(item, 'effects');
    const font = effects && getSubList(effects, 'font');
    const [fontSize = 1] = nodeNumbers(font ? getSubList(font, 'size') : null);
    const [strokeWidth = 0.15] = nodeNumbers(font ? getSubList(font, 'thickness') : null);
    const role = String(kind).toLowerCase();
    return {
      type: 'text',
      layer,
      x: at[0],
      y: at[1],
      text: role === 'reference' ? '${REFERENCE}' : role === 'value' ? '${VALUE}' : content,
      fontSize,
      strokeWidth,
    };
  }

  /** The drawn courtyard, or the pads plus 0.25 mm when the footprint has none */
  private static courtyardOf(shapes: FootprintGraphicShape[], pads: PCBPad[]) {
    const pts: Point2D[] = [];
    shapes
      .filter((s) => s.layer === 'F.Courtyard' || s.layer === 'B.Courtyard')
      .forEach((s) => {
        if (s.points) pts.push(...s.points);
        else if (s.type === 'circle') {
          const r = s.radius || 0;
          pts.push({ x: s.x! - r, y: s.y! - r }, { x: s.x! + r, y: s.y! + r });
        } else if (s.type === 'rect') {
          pts.push({ x: s.x! - s.width! / 2, y: s.y! - s.height! / 2 }, { x: s.x! + s.width! / 2, y: s.y! + s.height! / 2 });
        }
      });
    if (pts.length === 0) {
      pads.forEach((p) => {
        const rad = ((p.rotation || 0) * Math.PI) / 180;
        const hx = (Math.abs(p.width * Math.cos(rad)) + Math.abs(p.height * Math.sin(rad))) / 2 + 0.25;
        const hy = (Math.abs(p.width * Math.sin(rad)) + Math.abs(p.height * Math.cos(rad))) / 2 + 0.25;
        pts.push({ x: p.x - hx, y: p.y - hy }, { x: p.x + hx, y: p.y + hy });
      });
    }
    if (pts.length === 0) return { minX: -1, maxX: 1, minY: -1, maxY: 1 };
    return {
      minX: Math.min(...pts.map((p) => p.x)),
      maxX: Math.max(...pts.map((p) => p.x)),
      minY: Math.min(...pts.map((p) => p.y)),
      maxY: Math.max(...pts.map((p) => p.y)),
    };
  }

  private static parseModel(modelNode: SExpr[] | null, packageType: string) {
    const modelPath = nodeText(modelNode);
    if (!modelNode || !modelPath) return undefined;
    const xyz = (name: string, fallback: number) => {
      const node = getSubList(modelNode, name);
      const [x = fallback, y = fallback, z = fallback] = nodeNumbers(node && getSubList(node, 'xyz'));
      return [x, y, z];
    };
    const offset = xyz('offset', 0);
    const rotate = xyz('rotate', 0);
    const scale = xyz('scale', 1);
    return {
      modelPath,
      packageType,
      offsetX: offset[0],
      offsetY: offset[1],
      offsetZ: offset[2],
      rotationX: rotate[0],
      rotationY: rotate[1],
      rotationZ: rotate[2],
      scaleX: scale[0],
      scaleY: scale[1],
      scaleZ: scale[2],
    };
  }
}
