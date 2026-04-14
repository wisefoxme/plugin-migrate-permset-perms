/* eslint-disable no-await-in-loop -- DML runs in sequential batches */

import type { Connection } from '@salesforce/core';
import { SfError } from '@salesforce/core';
import type { FieldSpec } from './fields.js';
import { uniqueObjectNames } from './fields.js';
import { permissionSetKey } from './permissionSetKeys.js';
import {
  chunkArray,
  indexPermissionSetsByKey,
  queryFieldPermissionsForFields,
  queryFieldPermissionsForParentsAndFields,
  queryObjectPermissions,
  queryPermissionSetsByDeveloperNames,
  type FieldPermissionRecord,
  type ObjectPermissionRecord,
  type PermissionSetRow,
} from './queries.js';

/** Boolean API names on ObjectPermissions to read, compare, and write. */
export const OBJECT_PERMISSION_BOOLEAN_FIELDS = [
  'PermissionsCreate',
  'PermissionsRead',
  'PermissionsDelete',
  'PermissionsEdit',
  'PermissionsViewAllRecords',
  'PermissionsModifyAllRecords',
] as const;

export type SyncResult = {
  fieldPermissions: { inserted: number; updated: number; deleted: number };
  objectPermissions: { inserted: number; updated: number; deleted: number };
  skippedPermissionSets: Array<{ key: string; reason: string }>;
  warnings: string[];
};

type FieldKey = string;
type ObjectKey = string;

type TargetObjectPermRow = {
  id: string;
  booleans: Record<string, boolean>;
};

function fieldMapKey(psKey: string, sobjectType: string, field: string): FieldKey {
  return `${psKey}##${sobjectType}##${field}`;
}

function objectMapKey(psKey: string, sobjectType: string): ObjectKey {
  return `${psKey}##${sobjectType}`;
}

function psKeyFromFieldRow(row: FieldPermissionRecord): string {
  const p = row.Parent;
  return permissionSetKey(p?.NamespacePrefix, p?.Name);
}

function pickObjectBooleans(row: Record<string, unknown>): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const f of OBJECT_PERMISSION_BOOLEAN_FIELDS) {
    out[f] = Boolean(row[f]);
  }
  return out;
}

function objectBooleansEqual(a: Record<string, boolean>, b: Record<string, boolean>): boolean {
  return OBJECT_PERMISSION_BOOLEAN_FIELDS.every((f) => a[f] === b[f]);
}

export async function syncPermissionSets(
  source: Connection,
  target: Connection,
  specs: FieldSpec[],
  profileOwned: boolean,
  metadataWarnings: string[]
): Promise<SyncResult> {
  const warnings = [...metadataWarnings];
  const canonicalFields = specs.map((s) => s.canonicalField);
  const objects = uniqueObjectNames(specs);

  const skippedPermissionSets: Array<{ key: string; reason: string }> = [];

  const sourceFieldRows = await queryFieldPermissionsForFields(source, canonicalFields, profileOwned);

  const sourceParentIdToPsKey = new Map<string, string>();
  for (const row of sourceFieldRows) {
    if (!sourceParentIdToPsKey.has(row.ParentId)) {
      sourceParentIdToPsKey.set(row.ParentId, psKeyFromFieldRow(row));
    }
  }

  const devNames = [...new Set(sourceFieldRows.map((r) => r.Parent?.Name).filter((d): d is string => Boolean(d)))];

  const targetPsRows = await queryPermissionSetsByDeveloperNames(target, devNames, profileOwned);
  const targetByKey = indexPermissionSetsByKey(targetPsRows);

  const sourceKeysSeen = new Set<string>();
  for (const row of sourceFieldRows) {
    sourceKeysSeen.add(psKeyFromFieldRow(row));
  }

  for (const k of sourceKeysSeen) {
    if (!targetByKey.has(k)) {
      skippedPermissionSets.push({
        key: k,
        reason: 'No matching PermissionSet (Name and NamespacePrefix) on the target org.',
      });
    }
  }

  const matchedKeys = new Set([...sourceKeysSeen].filter((k) => targetByKey.has(k)));

  if (matchedKeys.size === 0) {
    return {
      fieldPermissions: { inserted: 0, updated: 0, deleted: 0 },
      objectPermissions: { inserted: 0, updated: 0, deleted: 0 },
      skippedPermissionSets,
      warnings,
    };
  }

  const sourceParentIds = [...new Set(sourceFieldRows.map((r) => r.ParentId))];

  const sourceObjectRows = await queryObjectPermissions(
    source,
    sourceParentIds,
    objects,
    OBJECT_PERMISSION_BOOLEAN_FIELDS,
    profileOwned
  );

  const targetParentIds = [...new Set([...matchedKeys].map((k) => targetByKey.get(k)!.Id))];

  const [targetFieldRows, targetObjectRows] = await Promise.all([
    queryFieldPermissionsForParentsAndFields(target, targetParentIds, canonicalFields, profileOwned),
    queryObjectPermissions(target, targetParentIds, objects, OBJECT_PERMISSION_BOOLEAN_FIELDS, profileOwned),
  ]);

  const sourceFieldMap = buildSourceFieldMap(sourceFieldRows, matchedKeys);
  const targetFieldMap = buildTargetFieldMap(targetFieldRows, targetByKey);

  const sourceObjectMap = buildSourceObjectMapWithParentMap(sourceObjectRows, sourceParentIdToPsKey, matchedKeys);
  const targetObjectMap = buildTargetObjectMap(targetObjectRows, targetByKey);

  const fieldOps = diffFieldPermissions(sourceFieldMap, targetFieldMap, targetByKey);
  const objectOps = diffObjectPermissions(sourceObjectMap, targetObjectMap, targetByKey);

  const dml = await applyObjectAndFieldPermissions(target, objectOps, fieldOps);

  return {
    fieldPermissions: dml.field,
    objectPermissions: dml.object,
    skippedPermissionSets,
    warnings,
  };
}

function buildSourceFieldMap(
  rows: FieldPermissionRecord[],
  matchedKeys: Set<string>
): Map<FieldKey, { read: boolean; edit: boolean }> {
  const m = new Map<FieldKey, { read: boolean; edit: boolean }>();
  for (const row of rows) {
    const psKey = psKeyFromFieldRow(row);
    if (!matchedKeys.has(psKey)) {
      continue;
    }
    const k = fieldMapKey(psKey, row.SobjectType, row.Field);
    m.set(k, { read: Boolean(row.PermissionsRead), edit: Boolean(row.PermissionsEdit) });
  }
  return m;
}

function buildTargetFieldMap(
  rows: FieldPermissionRecord[],
  targetByKey: Map<string, PermissionSetRow>
): Map<FieldKey, { id: string; read: boolean; edit: boolean }> {
  const idToKey = new Map<string, string>();
  for (const [, row] of targetByKey) {
    idToKey.set(row.Id, permissionSetKey(row.NamespacePrefix, row.Name));
  }
  const m = new Map<FieldKey, { id: string; read: boolean; edit: boolean }>();
  for (const row of rows) {
    const psKey = idToKey.get(row.ParentId);
    if (!psKey) {
      continue;
    }
    const k = fieldMapKey(psKey, row.SobjectType, row.Field);
    m.set(k, { id: row.Id, read: Boolean(row.PermissionsRead), edit: Boolean(row.PermissionsEdit) });
  }
  return m;
}

function buildSourceObjectMapWithParentMap(
  rows: ObjectPermissionRecord[],
  parentIdToPsKey: Map<string, string>,
  matchedKeys: Set<string>
): Map<ObjectKey, Record<string, boolean>> {
  const m = new Map<ObjectKey, Record<string, boolean>>();
  for (const row of rows) {
    const psKey = parentIdToPsKey.get(row.ParentId);
    if (!psKey || !matchedKeys.has(psKey)) {
      continue;
    }
    const k = objectMapKey(psKey, String(row.SobjectType));
    m.set(k, pickObjectBooleans(row as unknown as Record<string, unknown>));
  }
  return m;
}

function buildTargetObjectMap(
  rows: ObjectPermissionRecord[],
  targetByKey: Map<string, PermissionSetRow>
): Map<ObjectKey, TargetObjectPermRow> {
  const idToKey = new Map<string, string>();
  for (const [, row] of targetByKey) {
    idToKey.set(row.Id, permissionSetKey(row.NamespacePrefix, row.Name));
  }
  const m = new Map<ObjectKey, TargetObjectPermRow>();
  for (const row of rows) {
    const psKey = idToKey.get(row.ParentId);
    if (!psKey) {
      continue;
    }
    const k = objectMapKey(psKey, String(row.SobjectType));
    m.set(k, {
      id: row.Id,
      booleans: pickObjectBooleans(row as unknown as Record<string, unknown>),
    });
  }
  return m;
}

type FieldInsert = {
  ParentId: string;
  SobjectType: string;
  Field: string;
  PermissionsRead: boolean;
  PermissionsEdit: boolean;
};

type FieldUpdate = { Id: string; PermissionsRead: boolean; PermissionsEdit: boolean };

type FieldDelete = { Id: string };

type ObjectInsert = Record<string, string | boolean> & {
  ParentId: string;
  SobjectType: string;
};

type ObjectUpdate = Record<string, string | boolean> & { Id: string };

type ObjectDelete = { Id: string };

type FieldOps = {
  inserts: FieldInsert[];
  updates: FieldUpdate[];
  deletes: FieldDelete[];
};

type ObjectOps = {
  inserts: ObjectInsert[];
  updates: ObjectUpdate[];
  deletes: ObjectDelete[];
};

function parseFieldCompositeKey(k: FieldKey): { psKey: string; sobjectType: string; field: string } {
  const parts = k.split('##');
  if (parts.length < 3) {
    throw new SfError(`Invalid internal field key: ${k}`);
  }
  const [psKey, sobjectType, ...rest] = parts;
  return { psKey, sobjectType, field: rest.join('##') };
}

function parseObjectCompositeKey(k: ObjectKey): { psKey: string; sobjectType: string } {
  const idx = k.indexOf('##');
  if (idx < 0) {
    throw new SfError(`Invalid internal object key: ${k}`);
  }
  return { psKey: k.slice(0, idx), sobjectType: k.slice(idx + 2) };
}

function diffFieldPermissions(
  source: Map<FieldKey, { read: boolean; edit: boolean }>,
  target: Map<FieldKey, { id: string; read: boolean; edit: boolean }>,
  targetByKey: Map<string, PermissionSetRow>
): FieldOps {
  const inserts: FieldInsert[] = [];
  const updates: FieldUpdate[] = [];
  const deletes: FieldDelete[] = [];

  for (const [k, src] of source) {
    const { psKey, sobjectType, field } = parseFieldCompositeKey(k);
    const ps = targetByKey.get(psKey);
    if (!ps) {
      continue;
    }
    const tgt = target.get(k);
    if (!tgt) {
      inserts.push({
        ParentId: ps.Id,
        SobjectType: sobjectType,
        Field: field,
        PermissionsRead: src.read,
        PermissionsEdit: src.edit,
      });
    } else if (tgt.read !== src.read || tgt.edit !== src.edit) {
      updates.push({ Id: tgt.id, PermissionsRead: src.read, PermissionsEdit: src.edit });
    }
  }

  for (const [k, tgt] of target) {
    if (!source.has(k)) {
      deletes.push({ Id: tgt.id });
    }
  }

  return { inserts, updates, deletes };
}

function diffObjectPermissions(
  source: Map<ObjectKey, Record<string, boolean>>,
  target: Map<ObjectKey, TargetObjectPermRow>,
  targetByKey: Map<string, PermissionSetRow>
): ObjectOps {
  const inserts: ObjectInsert[] = [];
  const updates: ObjectUpdate[] = [];
  const deletes: ObjectDelete[] = [];

  for (const [k, src] of source) {
    const { psKey, sobjectType } = parseObjectCompositeKey(k);
    const ps = targetByKey.get(psKey);
    if (!ps) {
      continue;
    }
    const tgt = target.get(k);
    if (!tgt) {
      const row: ObjectInsert = {
        ParentId: ps.Id,
        SobjectType: sobjectType,
      };
      for (const f of OBJECT_PERMISSION_BOOLEAN_FIELDS) {
        row[f] = src[f];
      }
      inserts.push(row);
    } else if (!objectBooleansEqual(src, tgt.booleans)) {
      const row: ObjectUpdate = { Id: tgt.id };
      for (const f of OBJECT_PERMISSION_BOOLEAN_FIELDS) {
        row[f] = src[f];
      }
      updates.push(row);
    }
  }

  for (const [k, tgt] of target) {
    if (!source.has(k)) {
      deletes.push({ Id: tgt.id });
    }
  }

  return { inserts, updates, deletes };
}

const DML_BATCH = 200;

type DmlCounts = {
  field: { inserted: number; updated: number; deleted: number };
  object: { inserted: number; updated: number; deleted: number };
};

async function applyObjectAndFieldPermissions(
  conn: Connection,
  objectOps: ObjectOps,
  fieldOps: FieldOps
): Promise<DmlCounts> {
  const errors: string[] = [];

  const runCreates = async (
    type: 'ObjectPermissions' | 'FieldPermissions',
    rows: Array<Record<string, unknown>>
  ): Promise<void> => {
    for (const batch of chunkArray(rows, DML_BATCH)) {
      // jsforce typed DML expects full Schema; runtime shape is valid for these objects.
      const res = await conn.sobject(type).create(batch as never);
      const list = Array.isArray(res) ? res : [res];
      for (const r of list) {
        if (!r.success) {
          errors.push(`${type} create: ${r.errors?.map((e) => e.message).join('; ') ?? 'unknown'}`);
        }
      }
    }
  };

  const runUpdates = async (
    type: 'ObjectPermissions' | 'FieldPermissions',
    rows: Array<Record<string, unknown>>
  ): Promise<void> => {
    for (const batch of chunkArray(rows, DML_BATCH)) {
      const res = await conn.sobject(type).update(batch as never);
      const list = Array.isArray(res) ? res : [res];
      for (const r of list) {
        if (!r.success) {
          errors.push(`${type} update: ${r.errors?.map((e) => e.message).join('; ') ?? 'unknown'}`);
        }
      }
    }
  };

  const runDeletes = async (type: 'ObjectPermissions' | 'FieldPermissions', ids: string[]): Promise<void> => {
    for (const batch of chunkArray(ids, DML_BATCH)) {
      const res = await conn.sobject(type).delete(batch as never);
      const list = Array.isArray(res) ? res : [res];
      for (const r of list) {
        if (!r.success) {
          errors.push(`${type} delete: ${r.errors?.map((e) => e.message).join('; ') ?? 'unknown'}`);
        }
      }
    }
  };

  await runCreates('ObjectPermissions', objectOps.inserts as unknown as Array<Record<string, unknown>>);
  await runCreates('FieldPermissions', fieldOps.inserts as unknown as Array<Record<string, unknown>>);
  await runUpdates('ObjectPermissions', objectOps.updates as unknown as Array<Record<string, unknown>>);
  await runUpdates('FieldPermissions', fieldOps.updates as unknown as Array<Record<string, unknown>>);
  await runDeletes(
    'FieldPermissions',
    fieldOps.deletes.map((d) => d.Id)
  );
  await runDeletes(
    'ObjectPermissions',
    objectOps.deletes.map((d) => d.Id)
  );

  if (errors.length > 0) {
    throw new SfError(errors.join('\n'), 'PermissionSyncError');
  }

  return {
    field: {
      inserted: fieldOps.inserts.length,
      updated: fieldOps.updates.length,
      deleted: fieldOps.deletes.length,
    },
    object: {
      inserted: objectOps.inserts.length,
      updated: objectOps.updates.length,
      deleted: objectOps.deletes.length,
    },
  };
}
