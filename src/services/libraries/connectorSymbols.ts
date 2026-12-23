/**
 * FLOZ ECA - Symbols of 2.54 mm pin headers, one per size of header in the footprint library
 */

import { SchematicPin, SymbolDefinition } from '../../core/types';

const PITCH = 4;

function header(rows: 1 | 2, columns: number): SymbolDefinition {
  const size = `${String(rows).padStart(2, '0')}x${String(columns).padStart(2, '0')}`;
  const footprint = `PinHeader_${rows}x${String(columns).padStart(2, '0')}_P2.54mm_Vertical`;
  const y = (row: number) => (row - (columns - 1) / 2) * PITCH;
  const width = rows === 1 ? 10 : 16;
  const pins: SchematicPin[] = Array.from({ length: rows * columns }, (_, i) => {
    // Double-row headers are numbered across: odd pins on the left, even pins on the right
    const left = rows === 2 && i % 2 === 0;
    return {
      id: `p${i + 1}`,
      number: String(i + 1),
      name: `Pin_${i + 1}`,
      electricalType: 'passive',
      x: left ? -width / 2 : width / 2,
      y: y(rows === 2 ? Math.floor(i / 2) : i),
      length: 4,
      orientation: left ? 180 : 0,
      visible: true,
    };
  });
  return {
    id: `conn_header_${rows}x${columns}`,
    name: `Conn_${size}_Pin_Header`,
    library: 'Connector_Generic',
    description: `Generic connector, ${rows === 1 ? 'single' : 'double'} row, ${rows * columns} pins, 2.54 mm pitch`,
    category: 'Connectors',
    keywords: ['header', 'pin', 'connector', size, `${rows * columns}pin`],
    defaultPrefix: 'J',
    defaultFootprint: `Connector_PinHeader_2.54mm:${footprint}`,
    pins,
    shapes: [{ type: 'rectangle', strokeWidth: 0.3, x: 0, y: 0, width, height: columns * PITCH + 2, filled: false }],
  };
}

/** Sizes that are not already among the hand-made symbols (1x2 and 1x4) */
export const CONNECTOR_SYMBOLS: SymbolDefinition[] = [
  ...[1, 3, 5, 6, 7, 8, 9, 10, 12, 14, 15, 16, 20].map((n) => header(1, n)),
  ...[2, 3, 4, 5, 6, 7, 8, 10, 12, 13, 20].map((n) => header(2, n)),
];
