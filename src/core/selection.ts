/** FLOZ ECA - What is selected in the editors, shared with the inspector and the check panels */

export type SchematicItemKind = 'symbol' | 'wire' | 'junction' | 'label' | 'power' | 'noConnect' | 'bus' | 'busEntry' | 'text' | 'sheet';
export type BoardItemKind = 'footprint' | 'track' | 'via' | 'zone' | 'keepout' | 'graphic' | 'boardText' | 'dimension';

export interface SelectedItem {
  kind: SchematicItemKind | BoardItemKind;
  /** Board graphics have no id; theirs is their place in the list */
  id: string;
}

export const sameItem = (a: SelectedItem, b: SelectedItem) => a.kind === b.kind && a.id === b.id;

const BOARD_KINDS: ReadonlySet<string> = new Set<BoardItemKind>(['footprint', 'track', 'via', 'zone', 'keepout', 'graphic', 'boardText', 'dimension']);
export const isBoardItem = (item: SelectedItem): boolean => BOARD_KINDS.has(item.kind);

/** A place an editor should show, such as the location of a rule violation */
export interface FocusRequest {
  editor: 'schematic' | 'pcb';
  x: number;
  y: number;
  sheetId?: string;
  severity?: 'error' | 'warning' | 'info';
  /** Counts up, so that asking for the same place twice shows it twice */
  serial: number;
}
