/**
 * Parse and validate assign YAML: PermsetGroups, Upsert, Remove → flat grant/revoke maps
 * keyed by `${permissionSetDeveloperName}\t${canonicalField}` before org resolution.
 */

import { parse as parseYaml } from 'yaml';
import { firstObjectFieldSeparator } from './fields.js';

/** One row under `perms`: read/edit and which named groups apply. */
export type PermRow = {
  type: 'read' | 'edit';
  permsets: string[];
};

export type ParsedAssignSpec = {
  /** Group display name → permission set API names (PermissionSet.Name). */
  groupToPermsetNames: Map<string, string[]>;
  /** Key: `${psDevName}\t${canonicalField}` → upsert OR-merge flags. */
  upsert: Map<string, { grantRead: boolean; grantEdit: boolean }>;
  /** Key: `${psDevName}\t${canonicalField}` → remove flags. */
  remove: Map<string, { revokeRead: boolean; revokeEdit: boolean }>;
  /** Distinct canonical fields (Object.Field) referenced after flattening. */
  canonicalFields: string[];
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

function parsePermType(raw: unknown, ctx: string): 'read' | 'edit' {
  const s = assertString(raw, ctx);
  if (s !== 'read' && s !== 'edit') {
    throw new Error(`${ctx}: expected "read" or "edit", got "${s}"`);
  }
  return s;
}

function parsePermRows(raw: unknown, ctx: string): PermRow[] {
  if (!Array.isArray(raw)) {
    throw new Error(`${ctx}: expected array of perms`);
  }
  const out: PermRow[] = [];
  for (let i = 0; i < raw.length; i++) {
    const row = assertRecord(raw[i], `${ctx}[${i}]`);
    const type = parsePermType(row.type, `${ctx}[${i}].type`);
    const ps = row.permsets;
    if (!Array.isArray(ps) || ps.length === 0) {
      throw new Error(`${ctx}[${i}].permsets: expected non-empty array of group names`);
    }
    const permsets = ps.map((g, j) => assertString(g, `${ctx}[${i}].permsets[${j}]`));
    out.push({ type, permsets });
  }
  return out;
}

function splitCanonicalField(
  full: string,
  ctx: string
): { objectApiName: string; fieldApiName: string; canonicalField: string } {
  const sep = firstObjectFieldSeparator(full);
  if (sep < 0) {
    throw new Error(`${ctx}: expected Object.Field form, got "${full}"`);
  }
  const objectApiName = full.slice(0, sep).trim();
  const fieldApiName = full.slice(sep + 1).trim();
  if (!objectApiName || !fieldApiName) {
    throw new Error(`${ctx}: invalid Object.Field "${full}"`);
  }
  const canonicalField = `${objectApiName}.${fieldApiName}`;
  return { objectApiName, fieldApiName, canonicalField };
}

/** Prefix for object-level (ObjectPermissions) rows in the combined assign key namespace. */
export const OBJECT_ASSIGN_PREFIX = 'object:';

function pushEntriesForYamlObject(
  sectionLabel: string,
  objectPath: string,
  obj: Record<string, unknown>,
  entries: Array<{ canonicalField: string; perms: PermRow[] }>
): void {
  const objectApiName = assertString(obj.name, `${objectPath}.name`);
  const fieldsRaw = obj.fields;
  const hasFieldList = Array.isArray(fieldsRaw) && fieldsRaw.length > 0;
  if (hasFieldList) {
    const fields = fieldsRaw as unknown[];
    for (let fi = 0; fi < fields.length; fi++) {
      const f = assertRecord(fields[fi], `${objectPath}.fields[${fi}]`);
      const fieldApiName = assertString(f.name, 'field.name');
      const canonicalField = `${objectApiName}.${fieldApiName}`;
      const perms = parsePermRows(f.perms, `${sectionLabel} field ${canonicalField}.perms`);
      entries.push({ canonicalField, perms });
    }
  }
  const permsAtObject = obj.perms;
  if (permsAtObject !== undefined && permsAtObject !== null) {
    const objectPseudo = `${OBJECT_ASSIGN_PREFIX}${objectApiName}`;
    const perms = parsePermRows(permsAtObject, `${sectionLabel} object ${objectApiName}.perms`);
    entries.push({ canonicalField: objectPseudo, perms });
  }
  if (!hasFieldList && (permsAtObject === undefined || permsAtObject === null)) {
    throw new Error(
      `${objectPath}: provide a non-empty "fields" list and/or object-level "perms" (read/edit on ObjectPermissions)`
    );
  }
}

/** Flatten nested Objects + Fields blocks into (canonicalField, perms[]). */
function collectFieldPermEntries(
  sectionLabel: string,
  section: unknown
): Array<{ canonicalField: string; perms: PermRow[] }> {
  if (section === undefined || section === null) {
    return [];
  }
  if (!Array.isArray(section)) {
    throw new Error(`${sectionLabel}: expected array of Objects/Fields entries`);
  }
  const entries: Array<{ canonicalField: string; perms: PermRow[] }> = [];
  for (let i = 0; i < section.length; i++) {
    const item = assertRecord(section[i], `${sectionLabel}[${i}]`);
    const keys = Object.keys(item);
    if (keys.length !== 1) {
      throw new Error(`${sectionLabel}[${i}]: each entry must have exactly one of Objects or Fields`);
    }
    const k = keys[0];
    if (k !== 'Objects' && k !== 'Fields') {
      throw new Error(`${sectionLabel}[${i}]: unknown key "${k}" (expected Objects or Fields)`);
    }
    if (k === 'Objects') {
      const objects = item.Objects;
      if (!Array.isArray(objects)) {
        throw new Error(`${sectionLabel}[${i}].Objects: expected array`);
      }
      for (let oi = 0; oi < objects.length; oi++) {
        const obj = assertRecord(objects[oi], `${sectionLabel}[${i}].Objects[${oi}]`);
        pushEntriesForYamlObject(sectionLabel, `${sectionLabel}[${i}].Objects[${oi}]`, obj, entries);
      }
    } else {
      const fields = item.Fields;
      if (!Array.isArray(fields)) {
        throw new Error(`${sectionLabel}[${i}].Fields: expected array`);
      }
      for (let fi = 0; fi < fields.length; fi++) {
        const f = assertRecord(fields[fi], `${sectionLabel}[${i}].Fields[${fi}]`);
        const full = assertString(f.name, 'name');
        const { canonicalField } = splitCanonicalField(full, `${sectionLabel} Fields[${fi}].name`);
        const perms = parsePermRows(f.perms, `${sectionLabel} field ${canonicalField}.perms`);
        entries.push({ canonicalField, perms });
      }
    }
  }
  return entries;
}

function mergePermRows(rows: PermRow[]): PermRow[] {
  const byType = new Map<'read' | 'edit', Set<string>>();
  for (const r of rows) {
    if (!byType.has(r.type)) {
      byType.set(r.type, new Set());
    }
    for (const g of r.permsets) {
      byType.get(r.type)!.add(g);
    }
  }
  const out: PermRow[] = [];
  for (const t of ['read', 'edit'] as const) {
    const set = byType.get(t);
    if (set && set.size > 0) {
      out.push({ type: t, permsets: [...set] });
    }
  }
  return out;
}

function combineEntries(entries: Array<{ canonicalField: string; perms: PermRow[] }>): Map<string, PermRow[]> {
  const byField = new Map<string, PermRow[]>();
  for (const e of entries) {
    const cur = byField.get(e.canonicalField) ?? [];
    cur.push(...e.perms);
    byField.set(e.canonicalField, cur);
  }
  const merged = new Map<string, PermRow[]>();
  for (const [cf, rows] of byField) {
    merged.set(cf, mergePermRows(rows));
  }
  return merged;
}

function expandGroupsToPsNames(
  groupToPermsetNames: Map<string, string[]>,
  groupNames: string[],
  ctx: string
): string[] {
  const out = new Set<string>();
  for (const gn of groupNames) {
    const list = groupToPermsetNames.get(gn);
    if (!list) {
      throw new Error(`${ctx}: unknown PermsetGroup name "${gn}"`);
    }
    for (const n of list) {
      out.add(n);
    }
  }
  return [...out];
}

const COMBINE = '\t';

export function combineKey(psDevName: string, canonicalField: string): string {
  return `${psDevName}${COMBINE}${canonicalField}`;
}

export function parseCombineKey(key: string): { psDevName: string; canonicalField: string } {
  const idx = key.indexOf(COMBINE);
  if (idx < 0) {
    throw new Error(`Invalid internal assign key: ${key}`);
  }
  return { psDevName: key.slice(0, idx), canonicalField: key.slice(idx + COMBINE.length) };
}

function applyPermRowsToMap(
  fieldToPerms: Map<string, PermRow[]>,
  groupToPermsetNames: Map<string, string[]>,
  mode: 'upsert' | 'remove',
  target: Map<string, { grantRead?: boolean; grantEdit?: boolean; revokeRead?: boolean; revokeEdit?: boolean }>
): void {
  for (const [canonicalField, rows] of fieldToPerms) {
    for (const row of rows) {
      const psNames = expandGroupsToPsNames(groupToPermsetNames, row.permsets, `${mode} ${canonicalField}`);
      for (const psDev of psNames) {
        const k = combineKey(psDev, canonicalField);
        const cur = target.get(k) ?? {};
        if (mode === 'upsert') {
          if (row.type === 'read') {
            cur.grantRead = true;
          } else {
            cur.grantEdit = true;
          }
        } else if (row.type === 'read') {
          cur.revokeRead = true;
        } else {
          cur.revokeEdit = true;
        }
        target.set(k, cur);
      }
    }
  }
}

function finalizeUpsertRemove(
  raw: Map<string, { grantRead?: boolean; grantEdit?: boolean; revokeRead?: boolean; revokeEdit?: boolean }>
): { upsert: ParsedAssignSpec['upsert']; remove: ParsedAssignSpec['remove'] } {
  const upsert = new Map<string, { grantRead: boolean; grantEdit: boolean }>();
  const remove = new Map<string, { revokeRead: boolean; revokeEdit: boolean }>();
  for (const [k, v] of raw) {
    if ((v.grantRead ?? false) || (v.grantEdit ?? false)) {
      upsert.set(k, { grantRead: Boolean(v.grantRead), grantEdit: Boolean(v.grantEdit) });
    }
    if ((v.revokeRead ?? false) || (v.revokeEdit ?? false)) {
      remove.set(k, { revokeRead: Boolean(v.revokeRead), revokeEdit: Boolean(v.revokeEdit) });
    }
  }
  return { upsert, remove };
}

/**
 * Parse assign YAML text into group maps and upsert/remove matrices (developer names × canonical fields).
 */
export function parseAssignSpecYaml(yamlText: string): ParsedAssignSpec {
  const doc: unknown = parseYaml(yamlText);
  const root = assertRecord(doc, 'root');

  const groupsRaw = root.PermsetGroups;
  if (!Array.isArray(groupsRaw) || groupsRaw.length === 0) {
    throw new Error('PermsetGroups: required non-empty array');
  }
  const groupToPermsetNames = new Map<string, string[]>();
  const seenNames = new Set<string>();
  for (let i = 0; i < groupsRaw.length; i++) {
    const g = assertRecord(groupsRaw[i], `PermsetGroups[${i}]`);
    const name = assertString(g.name, `PermsetGroups[${i}].name`);
    if (seenNames.has(name)) {
      throw new Error(`PermsetGroups: duplicate group name "${name}"`);
    }
    seenNames.add(name);
    const permsets = g.permsets;
    if (!Array.isArray(permsets) || permsets.length === 0) {
      throw new Error(`PermsetGroups[${i}].permsets: expected non-empty array`);
    }
    const names = permsets.map((p, j) => assertString(p, `PermsetGroups[${i}].permsets[${j}]`));
    groupToPermsetNames.set(name, names);
  }

  const upsertEntries = collectFieldPermEntries('Upsert', root.Upsert);
  const removeEntries = collectFieldPermEntries('Remove', root.Remove);

  const upsertByField = combineEntries(upsertEntries);
  const removeByField = combineEntries(removeEntries);

  const combined = new Map<
    string,
    { grantRead?: boolean; grantEdit?: boolean; revokeRead?: boolean; revokeEdit?: boolean }
  >();

  applyPermRowsToMap(upsertByField, groupToPermsetNames, 'upsert', combined);
  applyPermRowsToMap(removeByField, groupToPermsetNames, 'remove', combined);

  const { upsert, remove } = finalizeUpsertRemove(combined);

  const canonicalFields = [
    ...new Set([...upsert.keys(), ...remove.keys()].map((k) => parseCombineKey(k).canonicalField)),
  ];

  return { groupToPermsetNames, upsert, remove, canonicalFields };
}
