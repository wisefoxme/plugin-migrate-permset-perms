/**
 * Parse and edit Salesforce Layout metadata XML (detail layoutSections only).
 */

import { XMLBuilder, XMLParser } from 'fast-xml-parser';
import type { LayoutPosition } from './layoutSpec.js';

const REPEATING_TAGS = new Set([
  'layoutSections',
  'layoutColumns',
  'layoutItems',
  'miniLayout',
  'relatedLists',
  'summaryLayout',
  'quickActionList',
]);

function createParser(): XMLParser {
  return new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    trimValues: true,
    isArray: (tagName: string) => REPEATING_TAGS.has(tagName),
  });
}

function createBuilder(): XMLBuilder {
  return new XMLBuilder({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    format: true,
    suppressEmptyNode: false,
  });
}

export function behaviorForField(readOnly: boolean, required: boolean): 'Edit' | 'Readonly' | 'Required' {
  if (required) {
    return 'Required';
  }
  if (readOnly) {
    return 'Readonly';
  }
  return 'Edit';
}

type LayoutItemRef = {
  section: Record<string, unknown>;
  column: Record<string, unknown>;
  items: Array<Record<string, unknown>>;
  itemIndex: number;
};

function asRecordArray(x: unknown): Array<Record<string, unknown>> {
  if (x === undefined) {
    return [];
  }
  if (Array.isArray(x)) {
    return x.filter((e): e is Record<string, unknown> => e !== null && typeof e === 'object' && !Array.isArray(e));
  }
  if (typeof x === 'object' && !Array.isArray(x)) {
    return [x as Record<string, unknown>];
  }
  return [];
}

function getLayoutRoot(parsed: Record<string, unknown>): Record<string, unknown> {
  const layout = parsed.Layout;
  if (layout && typeof layout === 'object' && !Array.isArray(layout)) {
    return layout as Record<string, unknown>;
  }
  return parsed;
}

function fieldFromLayoutItem(item: Record<string, unknown>): string | undefined {
  const f = item.field;
  return typeof f === 'string' ? f : undefined;
}

/**
 * Find the first layoutItem with the given field API name under layoutSections (detail only).
 */
export function findFieldInDetailSections(
  parsedXml: Record<string, unknown>,
  fieldApiName: string
): LayoutItemRef | undefined {
  const layout = getLayoutRoot(parsedXml);
  const sections = asRecordArray(layout.layoutSections);
  for (const section of sections) {
    const cols = asRecordArray(section.layoutColumns);
    for (const column of cols) {
      const items = asRecordArray(column.layoutItems);
      for (let i = 0; i < items.length; i++) {
        if (fieldFromLayoutItem(items[i]) === fieldApiName) {
          return { section, column, items, itemIndex: i };
        }
      }
    }
  }
  return undefined;
}

/**
 * After retrieve, confirm `targetFieldApiName` sits immediately before/after `referenceFieldApiName`
 * in the same detail column (matches `topOf` / `bottomOf` placement).
 */
export function verifyFieldAdjacentToReference(
  parsedXml: Record<string, unknown>,
  targetFieldApiName: string,
  referenceFieldApiName: string,
  at: LayoutPosition
): { ok: boolean; message: string } {
  const ref = findFieldInDetailSections(parsedXml, referenceFieldApiName);
  const tgt = findFieldInDetailSections(parsedXml, targetFieldApiName);
  if (!ref) {
    return { ok: false, message: `Reference field "${referenceFieldApiName}" not found in detail sections.` };
  }
  if (!tgt) {
    return { ok: false, message: `Target field "${targetFieldApiName}" not found in detail sections.` };
  }
  // Compare column identity — `items` arrays from `asRecordArray` may be new wrappers per lookup, not stable refs.
  if (ref.section !== tgt.section || ref.column !== tgt.column) {
    return { ok: false, message: 'Target and reference are not in the same layout column.' };
  }
  const expected = at === 'bottomOf' ? tgt.itemIndex === ref.itemIndex + 1 : tgt.itemIndex === ref.itemIndex - 1;
  if (!expected) {
    const rel = at === 'bottomOf' ? 'immediately after' : 'immediately before';
    return {
      ok: false,
      message: `Expected "${targetFieldApiName}" ${rel} "${referenceFieldApiName}" (target index ${tgt.itemIndex}, reference index ${ref.itemIndex}).`,
    };
  }
  return {
    ok: true,
    message: `OK: "${targetFieldApiName}" is ${at === 'bottomOf' ? 'below' : 'above'} "${referenceFieldApiName}".`,
  };
}

function buildLayoutItem(fieldApiName: string, behavior: 'Edit' | 'Readonly' | 'Required'): Record<string, unknown> {
  return {
    behavior,
    field: fieldApiName,
  };
}

export type UpsertFieldResult = {
  /** True if XML content changed */
  modified: boolean;
  /** Set when reference field was not found (no change) */
  warning?: string;
};

/**
 * Remove every layoutItem under layoutSections whose field matches `fieldApiName`.
 */
export function removeFieldFromLayoutXml(parsedXml: Record<string, unknown>, fieldApiName: string): boolean {
  const layout = getLayoutRoot(parsedXml);
  const sections = asRecordArray(layout.layoutSections);
  let changed = false;
  for (const section of sections) {
    const cols = asRecordArray(section.layoutColumns);
    for (const column of cols) {
      const items = asRecordArray(column.layoutItems);
      for (let i = items.length - 1; i >= 0; i--) {
        if (fieldFromLayoutItem(items[i]) === fieldApiName) {
          items.splice(i, 1);
          changed = true;
        }
      }
      if (items.length === 0) {
        column.layoutItems = [];
      } else if (items.length === 1) {
        column.layoutItems = items;
      } else {
        column.layoutItems = items;
      }
    }
  }
  return changed;
}

/**
 * Insert or move `fieldApiName` relative to `referenceFieldApiName` in the same column as the reference.
 * Any existing `layoutItem` for `fieldApiName` is removed first, then the field is placed next to the reference.
 */
export function upsertFieldInLayoutXml(
  parsedXml: Record<string, unknown>,
  fieldApiName: string,
  referenceFieldApiName: string,
  at: LayoutPosition,
  readOnly: boolean,
  required: boolean
): UpsertFieldResult {
  removeFieldFromLayoutXml(parsedXml, fieldApiName);

  const ref = findFieldInDetailSections(parsedXml, referenceFieldApiName);
  if (!ref) {
    return {
      modified: false,
      warning: `Reference field "${referenceFieldApiName}" not found on layout; skipped.`,
    };
  }

  const behavior = behaviorForField(readOnly, required);
  const newItem = buildLayoutItem(fieldApiName, behavior);

  const insertIndex = at === 'topOf' ? ref.itemIndex : ref.itemIndex + 1;
  ref.items.splice(insertIndex, 0, newItem);
  ref.column.layoutItems = ref.items;

  return { modified: true };
}

export function parseLayoutXml(xml: string): Record<string, unknown> {
  const p = createParser();
  return p.parse(xml) as Record<string, unknown>;
}

export function serializeLayoutXml(parsed: Record<string, unknown>): string {
  const b = createBuilder();
  return b.build(parsed);
}
