/* eslint-disable no-await-in-loop -- DML runs in sequential batches */

/**
 * Cross-org permission sync: compares source vs target FieldPermissions and ObjectPermissions,
 * then applies inserts/updates/deletes on the target (source wins).
 *
 * Flow: discover FieldPermissions and/or ObjectPermissions (from `--perms`) → match PermissionSet rows →
 * build maps → diff → DML. Object-only tokens sync ObjectPermissions only; field tokens sync FLS (and object
 * perms for those PS/objects via field scope).
 */

import type { Connection } from '@salesforce/core';
import { SfError } from '@salesforce/core';
import { fieldSpecs, objectOnlySpecs, uniqueObjectNamesFromPerms, type PermSpec } from './fields.js';
import { permissionSetKey } from './permissionSetKeys.js';
import {
  chunkArray,
  getSObjectRecordId,
  indexPermissionSetsByKey,
  isValidSalesforceId,
  queryFieldPermissionsForFields,
  queryFieldPermissionsForParentsAndFields,
  queryObjectPermissions,
  queryObjectPermissionsForSobjectTypesDiscovery,
  queryPermissionSetsByDeveloperNames,
  sanitizeIdsForDelete,
  type FieldPermissionRecord,
  type ObjectPermissionRecord,
  type PermissionSetRow,
} from './queries.js';

/**
 * Boolean API names on ObjectPermissions to read, compare, and write.
 * `PermissionsViewAllFields` exists from API v63.0+ (View All Fields on the object).
 */
export const OBJECT_PERMISSION_BOOLEAN_FIELDS = [
  'PermissionsCreate',
  'PermissionsRead',
  'PermissionsDelete',
  'PermissionsEdit',
  'PermissionsViewAllRecords',
  'PermissionsViewAllFields',
  'PermissionsModifyAllRecords',
] as const;

export type SyncResult = {
  fieldPermissions: { inserted: number; updated: number; deleted: number };
  objectPermissions: { inserted: number; updated: number; deleted: number };
  skippedPermissionSets: Array<{ key: string; reason: string }>;
  warnings: string[];
};

/** Composite key: permission set match key + SobjectType + Field API name (see `fieldPermissionCompositeKey`). */
export type FieldPermissionCompositeKey = string;
type FieldKey = FieldPermissionCompositeKey;
/** Composite key: permission set match key + SobjectType (see `objectMapKey`). */
type ObjectKey = string;

export type TargetObjectPermRow = {
  id: string;
  booleans: Record<string, boolean>;
};

/** Stable key for one FieldPermissions row: `psKey##SobjectType##Field`. */
export function fieldPermissionCompositeKey(psKey: string, sobjectType: string, field: string): string {
  return `${psKey}##${sobjectType}##${field}`;
}

function fieldMapKey(psKey: string, sobjectType: string, field: string): FieldKey {
  return fieldPermissionCompositeKey(psKey, sobjectType, field);
}

/** Stable key for one ObjectPermissions row: `psKey##SobjectType`. */
export function objectPermissionRowKey(psKey: string, sobjectType: string): string {
  return `${psKey}##${sobjectType}`;
}

function objectMapKey(psKey: string, sobjectType: string): ObjectKey {
  return objectPermissionRowKey(psKey, sobjectType);
}

/** Map a FieldPermissions query row to our cross-org permission set key. */
function psKeyFromFieldRow(row: FieldPermissionRecord): string {
  const p = row.Parent;
  return permissionSetKey(p?.NamespacePrefix, p?.Name);
}

/** Map an ObjectPermissions query row to our cross-org permission set key (when Parent is selected). */
function psKeyFromObjectRow(row: ObjectPermissionRecord): string {
  const p = row.Parent;
  return permissionSetKey(p?.NamespacePrefix, p?.Name);
}

/** Extract the boolean columns we care about from an ObjectPermissions row. */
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

function permissionSetRecordId(ps: PermissionSetRow): string {
  const id = getSObjectRecordId(ps as unknown as Record<string, unknown>);
  if (!isValidSalesforceId(id)) {
    throw new SfError(`Permission set "${ps.Name}" has no valid Id (required for sync).`, 'PermissionSyncError');
  }
  return id;
}

/**
 * Load FLS/object perms from both orgs, match permission sets, diff, and apply changes on `target`.
 *
 * @param metadataWarnings - Preflight warnings (e.g. field missing on source); copied into the result.
 */
export async function syncPermissionSets(
  source: Connection,
  target: Connection,
  specs: PermSpec[],
  profileOwned: boolean,
  metadataWarnings: string[]
): Promise<SyncResult> {
  const warnings = [...metadataWarnings];
  const fs = fieldSpecs(specs);
  const objectOnly = objectOnlySpecs(specs);
  const canonicalFields = fs.map((s) => s.canonicalField);
  const objectsObjectOnly = [...new Set(objectOnly.map((s) => s.objectApiName))];
  const allObjectTypes = uniqueObjectNamesFromPerms(specs);
  /** Only FieldPermissions rows for these SobjectTypes participate in FLS diff (matches `--perms` objects). */
  const fieldSyncObjectTypes = new Set(allObjectTypes);

  const skippedPermissionSets: Array<{ key: string; reason: string }> = [];

  // Field discovery (both orgs). Object-only discovery for matching PS when there are no field tokens.
  const [sourceFieldRows, targetFieldRowsForDiscovery, sourceObjectDisc, targetObjectDisc] = await Promise.all([
    queryFieldPermissionsForFields(source, canonicalFields, profileOwned),
    queryFieldPermissionsForFields(target, canonicalFields, profileOwned),
    queryObjectPermissionsForSobjectTypesDiscovery(
      source,
      objectsObjectOnly,
      OBJECT_PERMISSION_BOOLEAN_FIELDS,
      profileOwned
    ),
    queryObjectPermissionsForSobjectTypesDiscovery(
      target,
      objectsObjectOnly,
      OBJECT_PERMISSION_BOOLEAN_FIELDS,
      profileOwned
    ),
  ]);

  const sourceFieldRowsInScope = sourceFieldRows.filter((r) => fieldSyncObjectTypes.has(r.SobjectType));
  const targetFieldRowsForDiscoveryInScope = targetFieldRowsForDiscovery.filter((r) =>
    fieldSyncObjectTypes.has(r.SobjectType)
  );

  const sourceParentIdToPsKey = new Map<string, string>();
  for (const row of sourceFieldRowsInScope) {
    if (!sourceParentIdToPsKey.has(row.ParentId)) {
      sourceParentIdToPsKey.set(row.ParentId, psKeyFromFieldRow(row));
    }
  }
  for (const row of sourceObjectDisc) {
    if (!sourceParentIdToPsKey.has(row.ParentId)) {
      sourceParentIdToPsKey.set(row.ParentId, psKeyFromObjectRow(row));
    }
  }

  const devNames = [
    ...new Set(
      [...sourceFieldRowsInScope, ...targetFieldRowsForDiscoveryInScope, ...sourceObjectDisc, ...targetObjectDisc]
        .map((r) => r.Parent?.Name)
        .filter((d): d is string => Boolean(d))
    ),
  ];

  const [sourcePsRows, targetPsRows] = await Promise.all([
    queryPermissionSetsByDeveloperNames(source, devNames, profileOwned),
    queryPermissionSetsByDeveloperNames(target, devNames, profileOwned),
  ]);
  const sourceByKey = indexPermissionSetsByKey(sourcePsRows);
  const targetByKey = indexPermissionSetsByKey(targetPsRows);

  const sourcePsKeysFromFieldsOnly = new Set(sourceFieldRowsInScope.map(psKeyFromFieldRow));
  const sourcePsKeysFromObjectOnlyDisc = new Set(sourceObjectDisc.map(psKeyFromObjectRow));

  const sourceKeysSeen = new Set<string>();
  for (const row of sourceFieldRowsInScope) {
    sourceKeysSeen.add(psKeyFromFieldRow(row));
  }
  for (const row of sourceObjectDisc) {
    sourceKeysSeen.add(psKeyFromObjectRow(row));
  }

  const targetKeysSeen = new Set<string>();
  for (const row of targetFieldRowsForDiscoveryInScope) {
    targetKeysSeen.add(psKeyFromFieldRow(row));
  }
  for (const row of targetObjectDisc) {
    targetKeysSeen.add(psKeyFromObjectRow(row));
  }

  const unionKeysSeen = new Set<string>([...sourceKeysSeen, ...targetKeysSeen]);

  // PS keys that appear in field rows on either side but only exist in one org cannot be synced.
  for (const k of unionKeysSeen) {
    if (!targetByKey.has(k)) {
      skippedPermissionSets.push({
        key: k,
        reason: 'No matching PermissionSet (Name and NamespacePrefix) on the target org.',
      });
    } else if (!sourceByKey.has(k)) {
      skippedPermissionSets.push({
        key: k,
        reason: 'No matching PermissionSet (Name and NamespacePrefix) on the source org.',
      });
    }
  }

  const matchedKeys = new Set([...unionKeysSeen].filter((k) => sourceByKey.has(k) && targetByKey.has(k)));

  if (matchedKeys.size === 0) {
    return {
      fieldPermissions: { inserted: 0, updated: 0, deleted: 0 },
      objectPermissions: { inserted: 0, updated: 0, deleted: 0 },
      skippedPermissionSets,
      warnings,
    };
  }

  // Ensure every matched permission set on the source contributes ParentId (PermissionSet Id) so we load
  // **all** ObjectPermissions for `allObjectTypes`. Discovery alone can omit a PS (e.g. only seen on target,
  // or field rows removed on source) and then source object rows were never queried.
  for (const k of matchedKeys) {
    const ps = sourceByKey.get(k);
    if (ps) {
      const pid = permissionSetRecordId(ps);
      if (!sourceParentIdToPsKey.has(pid)) {
        sourceParentIdToPsKey.set(pid, k);
      }
    }
  }

  const sourceParentIdsFromDiscovery = [
    ...new Set([...sourceFieldRowsInScope, ...sourceObjectDisc].map((r) => r.ParentId)),
  ];
  const sourceParentIdsFromMatched = [...matchedKeys].map((k) => permissionSetRecordId(sourceByKey.get(k)!));
  const sourceParentIds = [...new Set([...sourceParentIdsFromDiscovery, ...sourceParentIdsFromMatched])];

  const sourceObjectRows = await queryObjectPermissions(
    source,
    sourceParentIds,
    allObjectTypes,
    OBJECT_PERMISSION_BOOLEAN_FIELDS,
    profileOwned
  );

  /** Target parent IDs for all matched PS (used for field FLS diff, including removing target-only rows). */
  const targetParentIdsForFields = [
    ...new Set([...matchedKeys].map((k) => permissionSetRecordId(targetByKey.get(k)!))),
  ];

  /**
   * Object-level sync on target: PS that have source field/object discovery rows, **or** any matched PS when
   * the user requested object-only tokens (`Account`) so we sync ObjectPermissions for every matched set.
   * Otherwise target-only object rows could never be deleted when the source had no discovery row for that PS.
   */
  const keysForObjectSync = new Set(
    [...matchedKeys].filter((k) => {
      if (sourcePsKeysFromFieldsOnly.has(k) || sourcePsKeysFromObjectOnlyDisc.has(k)) {
        return true;
      }
      return objectOnly.length > 0;
    })
  );
  const targetParentIdsForObjects = [
    ...new Set([...keysForObjectSync].map((k) => permissionSetRecordId(targetByKey.get(k)!))),
  ];

  const [targetFieldRowsRaw, targetObjectRows] = await Promise.all([
    queryFieldPermissionsForParentsAndFields(target, targetParentIdsForFields, canonicalFields, profileOwned),
    queryObjectPermissions(
      target,
      targetParentIdsForObjects,
      allObjectTypes,
      OBJECT_PERMISSION_BOOLEAN_FIELDS,
      profileOwned
    ),
  ]);

  const targetFieldRows = targetFieldRowsRaw.filter((r) => fieldSyncObjectTypes.has(r.SobjectType));

  const sourceFieldMap = buildSourceFieldMap(sourceFieldRowsInScope, matchedKeys);
  const targetFieldMap = buildTargetFieldMap(targetFieldRows, targetByKey);

  const sourceObjectMap = buildSourceObjectMapWithParentMap(sourceObjectRows, sourceParentIdToPsKey, keysForObjectSync);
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

/** Source FLS map: one entry per (PS key × object × field) that is both in `rows` and `matchedKeys`. */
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

/** Target FLS map: includes Salesforce row `Id` so we can update/delete. */
function buildTargetFieldMap(
  rows: FieldPermissionRecord[],
  targetByKey: Map<string, PermissionSetRow>
): Map<FieldKey, { id: string; read: boolean; edit: boolean }> {
  const idToKey = new Map<string, string>();
  for (const [, row] of targetByKey) {
    idToKey.set(permissionSetRecordId(row), permissionSetKey(row.NamespacePrefix, row.Name));
  }
  const m = new Map<FieldKey, { id: string; read: boolean; edit: boolean }>();
  for (const row of rows) {
    const psKey = idToKey.get(row.ParentId);
    if (!psKey) {
      continue;
    }
    const fpId = getSObjectRecordId(row as unknown as Record<string, unknown>);
    if (!isValidSalesforceId(fpId)) {
      throw new SfError(
        `FieldPermissions row has no valid Id (ParentId=${row.ParentId}, Field=${row.Field}, SobjectType=${row.SobjectType}).`,
        'PermissionSyncError'
      );
    }
    const k = fieldMapKey(psKey, row.SobjectType, row.Field);
    m.set(k, { id: fpId, read: Boolean(row.PermissionsRead), edit: Boolean(row.PermissionsEdit) });
  }
  return m;
}

/**
 * Source object-level booleans keyed by `objectMapKey`. `parentIdToPsKey` comes from source FieldPermissions.
 *
 * @param scopeKeys - Only PS keys in this set (typically `keysForObjectSync`) are included.
 */
function buildSourceObjectMapWithParentMap(
  rows: ObjectPermissionRecord[],
  parentIdToPsKey: Map<string, string>,
  scopeKeys: Set<string>
): Map<ObjectKey, Record<string, boolean>> {
  const m = new Map<ObjectKey, Record<string, boolean>>();
  for (const row of rows) {
    const psKey = parentIdToPsKey.get(row.ParentId);
    if (!psKey || !scopeKeys.has(psKey)) {
      continue;
    }
    const k = objectMapKey(psKey, String(row.SobjectType));
    m.set(k, pickObjectBooleans(row as unknown as Record<string, unknown>));
  }
  return m;
}

/** Target object-level rows keyed by `objectMapKey`, with row id for updates/deletes. */
export function buildTargetObjectMap(
  rows: ObjectPermissionRecord[],
  targetByKey: Map<string, PermissionSetRow>
): Map<ObjectKey, TargetObjectPermRow> {
  const idToKey = new Map<string, string>();
  for (const [, row] of targetByKey) {
    idToKey.set(permissionSetRecordId(row), permissionSetKey(row.NamespacePrefix, row.Name));
  }
  const m = new Map<ObjectKey, TargetObjectPermRow>();
  for (const row of rows) {
    const psKey = idToKey.get(row.ParentId);
    if (!psKey) {
      continue;
    }
    const opId = getSObjectRecordId(row as unknown as Record<string, unknown>);
    if (!isValidSalesforceId(opId)) {
      throw new SfError(
        `ObjectPermissions row has no valid Id (ParentId=${row.ParentId}, SobjectType=${String(row.SobjectType)}).`,
        'PermissionSyncError'
      );
    }
    const k = objectMapKey(psKey, String(row.SobjectType));
    m.set(k, {
      id: opId,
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

export type FieldPermissionDmlBatch = {
  inserts: FieldInsert[];
  updates: FieldUpdate[];
  deletes: FieldDelete[];
};

type FieldOps = FieldPermissionDmlBatch;

export type ObjectPermissionDmlBatch = {
  inserts: ObjectInsert[];
  updates: ObjectUpdate[];
  deletes: ObjectDelete[];
};

type ObjectOps = ObjectPermissionDmlBatch;

/** Inverse of `fieldPermissionCompositeKey` (field segment may contain `##` so we join the tail). */
export function parseFieldPermissionCompositeKey(k: FieldKey): { psKey: string; sobjectType: string; field: string } {
  const parts = k.split('##');
  if (parts.length < 3) {
    throw new SfError(`Invalid internal field key: ${k}`);
  }
  const [psKey, sobjectType, ...rest] = parts;
  return { psKey, sobjectType, field: rest.join('##') };
}

/** Inverse of `objectPermissionRowKey`. */
export function parseObjectPermissionRowKey(k: ObjectKey): { psKey: string; sobjectType: string } {
  const idx = k.indexOf('##');
  if (idx < 0) {
    throw new SfError(`Invalid internal object key: ${k}`);
  }
  return { psKey: k.slice(0, idx), sobjectType: k.slice(idx + 2) };
}

function parseObjectCompositeKey(k: ObjectKey): { psKey: string; sobjectType: string } {
  return parseObjectPermissionRowKey(k);
}

/**
 * Field-level diff: insert/update from `source`; delete any `target` key missing from `source`.
 * Exported for unit tests (e.g. source empty ⇒ delete target-only rows).
 */
/**
 * Diff for YAML assign / declarative updates: only keys present in `desired` are considered; other existing
 * FieldPermissions rows are left unchanged.
 */
export function diffFieldPermissionsAssign(
  desired: Map<FieldKey, { read: boolean; edit: boolean }>,
  target: Map<FieldKey, { id: string; read: boolean; edit: boolean }>,
  targetByKey: Map<string, PermissionSetRow>
): FieldOps {
  const inserts: FieldInsert[] = [];
  const updates: FieldUpdate[] = [];
  const deletes: FieldDelete[] = [];

  for (const [k, d] of desired) {
    const { psKey, sobjectType, field } = parseFieldPermissionCompositeKey(k);
    const ps = targetByKey.get(psKey);
    if (!ps) {
      continue;
    }
    const tgt = target.get(k);
    if (!d.read && !d.edit) {
      if (tgt) {
        deletes.push({ Id: tgt.id });
      }
      continue;
    }
    if (!tgt) {
      inserts.push({
        ParentId: permissionSetRecordId(ps),
        SobjectType: sobjectType,
        Field: field,
        PermissionsRead: d.read,
        PermissionsEdit: d.edit,
      });
    } else if (tgt.read !== d.read || tgt.edit !== d.edit) {
      updates.push({ Id: tgt.id, PermissionsRead: d.read, PermissionsEdit: d.edit });
    }
  }

  return { inserts, updates, deletes };
}

/**
 * Object-level assign diff: only `PermissionsRead` / `PermissionsEdit` are set from `desired`; other object permission
 * booleans are preserved from the target row on update, or false on insert.
 */
export function diffObjectPermissionsAssign(
  desired: Map<ObjectKey, { read: boolean; edit: boolean }>,
  target: Map<ObjectKey, TargetObjectPermRow>,
  targetByKey: Map<string, PermissionSetRow>
): ObjectOps {
  const inserts: ObjectInsert[] = [];
  const updates: ObjectUpdate[] = [];
  const deletes: ObjectDelete[] = [];

  for (const [k, d] of desired) {
    const { psKey, sobjectType } = parseObjectPermissionRowKey(k);
    const ps = targetByKey.get(psKey);
    if (!ps) {
      continue;
    }
    const tgt = target.get(k);
    if (!d.read && !d.edit) {
      if (tgt) {
        deletes.push({ Id: tgt.id });
      }
      continue;
    }
    if (!tgt) {
      const row: ObjectInsert = {
        ParentId: permissionSetRecordId(ps),
        SobjectType: sobjectType,
      };
      for (const f of OBJECT_PERMISSION_BOOLEAN_FIELDS) {
        row[f] = false;
      }
      row.PermissionsRead = d.read;
      row.PermissionsEdit = d.edit;
      inserts.push(row);
    } else {
      const next = { ...tgt.booleans };
      next.PermissionsRead = d.read;
      next.PermissionsEdit = d.edit;
      if (!objectBooleansEqual(next, tgt.booleans)) {
        const row: ObjectUpdate = { Id: tgt.id };
        for (const f of OBJECT_PERMISSION_BOOLEAN_FIELDS) {
          row[f] = next[f];
        }
        updates.push(row);
      }
    }
  }

  return { inserts, updates, deletes };
}

export function diffFieldPermissions(
  source: Map<FieldKey, { read: boolean; edit: boolean }>,
  target: Map<FieldKey, { id: string; read: boolean; edit: boolean }>,
  targetByKey: Map<string, PermissionSetRow>
): FieldOps {
  const inserts: FieldInsert[] = [];
  const updates: FieldUpdate[] = [];
  const deletes: FieldDelete[] = [];

  for (const [k, src] of source) {
    const { psKey, sobjectType, field } = parseFieldPermissionCompositeKey(k);
    const ps = targetByKey.get(psKey);
    if (!ps) {
      continue;
    }
    const tgt = target.get(k);
    if (!tgt) {
      inserts.push({
        ParentId: permissionSetRecordId(ps),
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

/** Same idea as `diffFieldPermissions` for ObjectPermissions (boolean columns in `OBJECT_PERMISSION_BOOLEAN_FIELDS`). */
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
        ParentId: permissionSetRecordId(ps),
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

export type PermissionDmlCounts = {
  field: { inserted: number; updated: number; deleted: number };
  object: { inserted: number; updated: number; deleted: number };
};

type DmlCounts = PermissionDmlCounts;

/** Run create/update then deletes in batch on the target connection. */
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

  /**
   * Single-record DELETE `/services/data/vXX/sobjects/{Type}/{id}`.
   * Passing an array to jsforce routes to `composite/sobjects?ids=...`, which has surfaced
   * `invalid record id` for FieldPermissions/ObjectPermissions in some orgs (URL batching quirks).
   */
  const runDeletes = async (type: 'ObjectPermissions' | 'FieldPermissions', ids: string[]): Promise<void> => {
    const clean = sanitizeIdsForDelete(ids);
    const concurrency = 25;
    for (const batch of chunkArray(clean, concurrency)) {
      const batchErrors = await Promise.all(
        batch.map((id) =>
          conn
            .destroy(type, id)
            .then((): string | null => null)
            .catch((e: unknown): string => {
              const msg = e instanceof Error ? e.message : String(e);
              return `${type} delete (${id}): ${msg}`;
            })
        )
      );
      for (const line of batchErrors) {
        if (line) {
          errors.push(line);
        }
      }
    }
  };

  await runCreates('ObjectPermissions', objectOps.inserts as unknown as Array<Record<string, unknown>>);
  await runCreates('FieldPermissions', fieldOps.inserts as unknown as Array<Record<string, unknown>>);
  await runUpdates('ObjectPermissions', objectOps.updates as unknown as Array<Record<string, unknown>>);
  await runUpdates('FieldPermissions', fieldOps.updates as unknown as Array<Record<string, unknown>>);
  // Remove FLS rows before object-level rows when both are deleted (narrow dependency).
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

/** FieldPermissions create/update/delete only (no ObjectPermissions). */
export async function applyFieldPermissionDml(
  conn: Connection,
  fieldOps: FieldPermissionDmlBatch
): Promise<{ inserted: number; updated: number; deleted: number }> {
  const emptyObject: ObjectOps = { inserts: [], updates: [], deletes: [] };
  const dml = await applyObjectAndFieldPermissions(conn, emptyObject, fieldOps);
  return dml.field;
}

/** ObjectPermissions + FieldPermissions DML (assign command). */
export async function applyAssignPermissionDml(
  conn: Connection,
  objectOps: ObjectPermissionDmlBatch,
  fieldOps: FieldPermissionDmlBatch
): Promise<DmlCounts> {
  return applyObjectAndFieldPermissions(conn, objectOps, fieldOps);
}
