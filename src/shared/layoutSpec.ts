/**
 * Parse layout edit YAML: upsert (field placement) and remove (field removal) with Layout filters.
 */

import { parse as parseYaml } from 'yaml';
import { firstObjectFieldSeparator } from './fields.js';

export type LayoutPosition = 'topOf' | 'bottomOf';

export type LayoutUpsertLocation = {
  referenceObject: string;
  referenceField: string;
  /** Same object as `field` expected; stored split for clarity */
  at: LayoutPosition;
  readOnly: boolean;
  required: boolean;
};

export type LayoutUpsertEntry = {
  objectApiName: string;
  fieldApiName: string;
  /** Patterns like Layout:* or Layout:Contact-Foo Layout */
  where: string[];
  locations: LayoutUpsertLocation[];
};

export type LayoutRemoveEntry = {
  objectApiName: string;
  fieldApiName: string;
  where: string[];
};

export type ParsedLayoutSpec = {
  upsert: LayoutUpsertEntry[];
  remove: LayoutRemoveEntry[];
};

function assertRecord(x: unknown, ctx: string): Record<string, unknown> {
  if (x === null || typeof x !== 'object' || Array.isArray(x)) {
    throw new Error(`${ctx}: expected object`);
  }
  return x as Record<string, unknown>;
}

function assertString(x: unknown, ctx: string): string {
  if (typeof x !== 'string' || x.trim().length === 0) {
    throw new Error(`${ctx}: expected non-empty string`);
  }
  return x.trim();
}

function splitObjectField(full: string, ctx: string): { objectApiName: string; fieldApiName: string } {
  const sep = firstObjectFieldSeparator(full);
  if (sep < 0) {
    throw new Error(`${ctx}: expected Object.Field form, got "${full}"`);
  }
  const objectApiName = full.slice(0, sep).trim();
  const fieldApiName = full.slice(sep + 1).trim();
  if (!objectApiName || !fieldApiName) {
    throw new Error(`${ctx}: invalid Object.Field "${full}"`);
  }
  return { objectApiName, fieldApiName };
}

function parseWhereClause(raw: unknown, ctx: string): string[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new Error(`${ctx}: expected non-empty array of Layout:... patterns`);
  }
  return raw.map((w, i) => {
    const s = assertString(w, `${ctx}[${i}]`);
    if (!s.startsWith('Layout:')) {
      throw new Error(`${ctx}[${i}]: expected pattern starting with "Layout:", got "${s}"`);
    }
    return s;
  });
}

function parseLocation(raw: unknown, ctx: string): LayoutUpsertLocation {
  const o = assertRecord(raw, ctx);
  const type = assertString(o.type, `${ctx}.type`);
  if (type !== 'field') {
    throw new Error(`${ctx}.type: expected "field"`);
  }
  const ref = splitObjectField(assertString(o.reference, `${ctx}.reference`), `${ctx}.reference`);
  const atRaw = assertString(o.at, `${ctx}.at`);
  if (atRaw !== 'topOf' && atRaw !== 'bottomOf') {
    throw new Error(`${ctx}.at: expected "topOf" or "bottomOf"`);
  }
  const readOnly = o.readOnly === true;
  const required = o.required === true;
  return {
    referenceObject: ref.objectApiName,
    referenceField: ref.fieldApiName,
    at: atRaw,
    readOnly,
    required,
  };
}

function parseUpsertEntry(raw: unknown, idx: number): LayoutUpsertEntry {
  const ctx = `upsert[${idx}]`;
  const o = assertRecord(raw, ctx);
  const field = splitObjectField(assertString(o.field, `${ctx}.field`), `${ctx}.field`);
  const where = parseWhereClause(o.where, `${ctx}.where`);
  const locRaw = o.location;
  if (!Array.isArray(locRaw) || locRaw.length === 0) {
    throw new Error(`${ctx}.location: expected non-empty array`);
  }
  const locations = locRaw.map((l, i) => parseLocation(l, `${ctx}.location[${i}]`));
  for (let i = 0; i < locations.length; i++) {
    if (locations[i].referenceObject !== field.objectApiName) {
      throw new Error(
        `${ctx}.location[${i}].reference: object must match field object "${field.objectApiName}" (got "${locations[i].referenceObject}")`
      );
    }
  }
  return {
    objectApiName: field.objectApiName,
    fieldApiName: field.fieldApiName,
    where,
    locations,
  };
}

function parseRemoveEntry(raw: unknown, idx: number): LayoutRemoveEntry {
  const ctx = `remove[${idx}]`;
  const o = assertRecord(raw, ctx);
  const field = splitObjectField(assertString(o.field, `${ctx}.field`), `${ctx}.field`);
  const where = parseWhereClause(o.where, `${ctx}.where`);
  return {
    objectApiName: field.objectApiName,
    fieldApiName: field.fieldApiName,
    where,
  };
}

export function parseLayoutSpecYaml(yamlText: string): ParsedLayoutSpec {
  const doc: unknown = parseYaml(yamlText);
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) {
    throw new Error('Layout spec: expected a YAML mapping at the root');
  }
  const root = doc as Record<string, unknown>;
  const upsertRaw = root.upsert;
  const removeRaw = root.remove;
  const upsert: LayoutUpsertEntry[] = [];
  const remove: LayoutRemoveEntry[] = [];
  if (upsertRaw !== undefined) {
    if (!Array.isArray(upsertRaw)) {
      throw new Error('upsert: expected array');
    }
    for (let i = 0; i < upsertRaw.length; i++) {
      upsert.push(parseUpsertEntry(upsertRaw[i], i));
    }
  }
  if (removeRaw !== undefined) {
    if (!Array.isArray(removeRaw)) {
      throw new Error('remove: expected array');
    }
    for (let i = 0; i < removeRaw.length; i++) {
      remove.push(parseRemoveEntry(removeRaw[i], i));
    }
  }
  return { upsert, remove };
}

/**
 * True if a layout FullName matches a `where` pattern (`Layout:*` or `Layout:<exact FullName>`).
 */
export function layoutMatchesWhere(fullName: string, pattern: string): boolean {
  if (pattern === 'Layout:*') {
    return true;
  }
  if (!pattern.startsWith('Layout:')) {
    return false;
  }
  const suffix = pattern.slice('Layout:'.length);
  return fullName === suffix;
}

/** True if the layout matches any pattern in the entry's where list. */
export function layoutMatchesAnyPattern(fullName: string, patterns: string[]): boolean {
  return patterns.some((p) => layoutMatchesWhere(fullName, p));
}
