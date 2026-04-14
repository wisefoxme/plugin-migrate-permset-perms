/**
 * Apply parsed assign YAML to one org: resolve permission sets, compute Upsert→Remove FLS + object perm state, DML.
 */

import type { Connection } from '@salesforce/core';
import { SfError } from '@salesforce/core';
import { OBJECT_ASSIGN_PREFIX, parseCombineKey, type ParsedAssignSpec } from './assignSpec.js';
import { firstObjectFieldSeparator } from './fields.js';
import { permissionSetKey } from './permissionSetKeys.js';
import {
  getSObjectRecordId,
  indexPermissionSetsByKey,
  isValidSalesforceId,
  queryFieldPermissionsForParentsAndFields,
  queryObjectPermissions,
  queryPermissionSetsByDeveloperNames,
  type FieldPermissionRecord,
  type ObjectPermissionRecord,
  type PermissionSetRow,
} from './queries.js';
import {
  OBJECT_PERMISSION_BOOLEAN_FIELDS,
  applyAssignPermissionDml,
  buildTargetObjectMap,
  diffFieldPermissionsAssign,
  diffObjectPermissionsAssign,
  fieldPermissionCompositeKey,
  objectPermissionRowKey,
  type SyncResult,
  type TargetObjectPermRow,
} from './syncPermissions.js';

/** `SobjectType` and `Field` column values for FieldPermissions (full `Object.Field` API name). */
function parseCanonicalField(full: string): { sobjectType: string; fieldColumn: string } {
  const sep = firstObjectFieldSeparator(full);
  if (sep < 0) {
    throw new SfError(`Invalid field "${full}": expected Object.Field`, 'AssignSpecError');
  }
  const sobjectType = full.slice(0, sep).trim();
  const rest = full.slice(sep + 1).trim();
  if (!sobjectType || !rest) {
    throw new SfError(`Invalid field "${full}": expected Object.Field`, 'AssignSpecError');
  }
  const fieldColumn = `${sobjectType}.${rest}`;
  return { sobjectType, fieldColumn };
}

function permissionSetRecordId(ps: PermissionSetRow): string {
  const id = getSObjectRecordId(ps as unknown as Record<string, unknown>);
  if (!isValidSalesforceId(id)) {
    throw new SfError(`Permission set "${ps.Name}" has no valid Id (required for assign).`, 'PermissionSyncError');
  }
  return id;
}

export function filterMapsByCanonical(
  upsert: ParsedAssignSpec['upsert'],
  remove: ParsedAssignSpec['remove'],
  validCanonicalFields: Set<string>
): { upsert: ParsedAssignSpec['upsert']; remove: ParsedAssignSpec['remove'] } {
  const u = new Map(upsert);
  const r = new Map(remove);
  for (const k of [...u.keys()]) {
    if (!validCanonicalFields.has(parseCombineKey(k).canonicalField)) {
      u.delete(k);
    }
  }
  for (const k of [...r.keys()]) {
    if (!validCanonicalFields.has(parseCombineKey(k).canonicalField)) {
      r.delete(k);
    }
  }
  return { upsert: u, remove: r };
}

function computeDesiredFieldAccess(
  existing: { read: boolean; edit: boolean },
  g: { grantRead: boolean; grantEdit: boolean },
  rv: { revokeRead: boolean; revokeEdit: boolean }
): { read: boolean; edit: boolean } {
  let read1 = existing.read || g.grantRead;
  const edit1 = existing.edit || g.grantEdit;
  if (g.grantEdit) {
    read1 = true;
  }
  const read2 = read1 && !rv.revokeRead;
  let edit2 = edit1 && !rv.revokeEdit;
  if (rv.revokeRead) {
    edit2 = false;
  }
  return { read: read2, edit: edit2 };
}

function splitAssignKeys(keys: Iterable<string>): { fieldKeys: string[]; objectKeys: string[] } {
  const fieldKeys: string[] = [];
  const objectKeys: string[] = [];
  for (const k of keys) {
    if (parseCombineKey(k).canonicalField.startsWith(OBJECT_ASSIGN_PREFIX)) {
      objectKeys.push(k);
    } else {
      fieldKeys.push(k);
    }
  }
  return { fieldKeys, objectKeys };
}

function buildDesiredFieldAndObjectMaps(
  fieldKeys: string[],
  objectKeys: string[],
  u0: ParsedAssignSpec['upsert'],
  r0: ParsedAssignSpec['remove'],
  byName: Map<string, PermissionSetRow>,
  targetFieldMap: Map<string, { id: string; read: boolean; edit: boolean }>,
  targetObjectMap: Map<string, TargetObjectPermRow>
): {
  desiredField: Map<string, { read: boolean; edit: boolean }>;
  desiredObject: Map<string, { read: boolean; edit: boolean }>;
} {
  const desiredField = new Map<string, { read: boolean; edit: boolean }>();
  for (const k of fieldKeys) {
    const { psDevName, canonicalField } = parseCombineKey(k);
    const row = byName.get(psDevName);
    if (!row) {
      continue;
    }
    const psKey = permissionSetKey(row.NamespacePrefix, row.Name);
    const { sobjectType, fieldColumn } = parseCanonicalField(canonicalField);
    const fk = fieldPermissionCompositeKey(psKey, sobjectType, fieldColumn);

    const existing = targetFieldMap.get(fk) ?? { id: '', read: false, edit: false };
    const g = u0.get(k) ?? { grantRead: false, grantEdit: false };
    const rv = r0.get(k) ?? { revokeRead: false, revokeEdit: false };

    desiredField.set(fk, computeDesiredFieldAccess({ read: existing.read, edit: existing.edit }, g, rv));
  }

  const desiredObject = new Map<string, { read: boolean; edit: boolean }>();
  for (const k of objectKeys) {
    const { psDevName, canonicalField } = parseCombineKey(k);
    const row = byName.get(psDevName);
    if (!row) {
      continue;
    }
    const psKey = permissionSetKey(row.NamespacePrefix, row.Name);
    const sobjectType = canonicalField.slice(OBJECT_ASSIGN_PREFIX.length);
    const ok = objectPermissionRowKey(psKey, sobjectType);

    const existing = targetObjectMap.get(ok);
    const read0 = existing ? Boolean(existing.booleans.PermissionsRead) : false;
    const edit0 = existing ? Boolean(existing.booleans.PermissionsEdit) : false;

    const g = u0.get(k) ?? { grantRead: false, grantEdit: false };
    const rv = r0.get(k) ?? { revokeRead: false, revokeEdit: false };

    desiredObject.set(ok, computeDesiredFieldAccess({ read: read0, edit: edit0 }, g, rv));
  }

  return { desiredField, desiredObject };
}

/**
 * Apply assign spec to a target org (after `validateAssignMetadata` and `filterMapsByCanonical` if needed).
 */
export async function applyAssignSpec(
  conn: Connection,
  parsed: ParsedAssignSpec,
  validCanonicalFields: Set<string>,
  profileOwned: boolean,
  metadataWarnings: string[]
): Promise<SyncResult> {
  const warnings = [...metadataWarnings];
  const { upsert: u0, remove: r0 } = filterMapsByCanonical(parsed.upsert, parsed.remove, validCanonicalFields);

  const unionKeys = new Set([...u0.keys(), ...r0.keys()]);
  if (unionKeys.size === 0) {
    return {
      fieldPermissions: { inserted: 0, updated: 0, deleted: 0 },
      objectPermissions: { inserted: 0, updated: 0, deleted: 0 },
      skippedPermissionSets: [],
      warnings,
    };
  }

  const { fieldKeys, objectKeys } = splitAssignKeys(unionKeys);

  const neededPsNames = new Set<string>();
  for (const k of unionKeys) {
    neededPsNames.add(parseCombineKey(k).psDevName);
  }

  const psRows = await queryPermissionSetsByDeveloperNames(conn, [...neededPsNames], profileOwned);
  const byName = new Map<string, PermissionSetRow>();
  for (const row of psRows) {
    byName.set(row.Name, row);
  }

  const skippedPermissionSets: Array<{ key: string; reason: string }> = [];
  for (const name of neededPsNames) {
    if (!byName.has(name)) {
      skippedPermissionSets.push({
        key: permissionSetKey(null, name),
        reason: 'No matching PermissionSet (Name) on the target org.',
      });
    }
  }

  const targetByKey = indexPermissionSetsByKey(psRows);

  const parentIds: string[] = [];
  for (const k of unionKeys) {
    const { psDevName } = parseCombineKey(k);
    const row = byName.get(psDevName);
    if (!row) {
      continue;
    }
    parentIds.push(permissionSetRecordId(row));
  }
  const uniqueParentIds = [...new Set(parentIds)];

  const fieldCanonicalList = [...new Set(fieldKeys.map((x) => parseCombineKey(x).canonicalField))].filter((cf) =>
    validCanonicalFields.has(cf)
  );

  const objectSobjectTypes = [
    ...new Set(objectKeys.map((k) => parseCombineKey(k).canonicalField.slice(OBJECT_ASSIGN_PREFIX.length))),
  ].filter((t) => t.length > 0);

  const [fieldRows, objectRows] = await Promise.all([
    fieldCanonicalList.length > 0 && uniqueParentIds.length > 0
      ? queryFieldPermissionsForParentsAndFields(conn, uniqueParentIds, fieldCanonicalList, profileOwned)
      : Promise.resolve([] as FieldPermissionRecord[]),
    objectSobjectTypes.length > 0 && uniqueParentIds.length > 0
      ? queryObjectPermissions(
          conn,
          uniqueParentIds,
          objectSobjectTypes,
          OBJECT_PERMISSION_BOOLEAN_FIELDS,
          profileOwned
        )
      : Promise.resolve([] as ObjectPermissionRecord[]),
  ]);

  const idToPsKey = new Map<string, string>();
  for (const [, row] of targetByKey) {
    idToPsKey.set(permissionSetRecordId(row), permissionSetKey(row.NamespacePrefix, row.Name));
  }

  const targetFieldMap = new Map<string, { id: string; read: boolean; edit: boolean }>();
  for (const row of fieldRows) {
    const psKey = idToPsKey.get(row.ParentId);
    if (!psKey) {
      continue;
    }
    const fpId = getSObjectRecordId(row as unknown as Record<string, unknown>);
    if (!isValidSalesforceId(fpId)) {
      throw new SfError(
        `FieldPermissions row has no valid Id (ParentId=${row.ParentId}, Field=${row.Field}).`,
        'PermissionSyncError'
      );
    }
    const fk = fieldPermissionCompositeKey(psKey, row.SobjectType, row.Field);
    targetFieldMap.set(fk, { id: fpId, read: Boolean(row.PermissionsRead), edit: Boolean(row.PermissionsEdit) });
  }

  const targetObjectMap = buildTargetObjectMap(objectRows, targetByKey);

  const { desiredField, desiredObject } = buildDesiredFieldAndObjectMaps(
    fieldKeys,
    objectKeys,
    u0,
    r0,
    byName,
    targetFieldMap,
    targetObjectMap
  );

  const fieldOps = diffFieldPermissionsAssign(desiredField, targetFieldMap, targetByKey);
  const objectOps = diffObjectPermissionsAssign(desiredObject, targetObjectMap, targetByKey);
  const dml = await applyAssignPermissionDml(conn, objectOps, fieldOps);

  return {
    fieldPermissions: dml.field,
    objectPermissions: dml.object,
    skippedPermissionSets,
    warnings,
  };
}
