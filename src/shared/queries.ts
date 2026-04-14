/* eslint-disable no-await-in-loop -- SOQL runs in sequential chunks for IN-clause limits */

/**
 * SOQL helpers for FieldPermissions, ObjectPermissions, and PermissionSet.
 * Chunks IN lists to stay within governor-friendly query sizes.
 */

import type { Connection } from '@salesforce/core';
import { permissionSetKey } from './permissionSetKeys.js';

/** Escape single quotes and backslashes for SOQL string literals. */
export function escapeSoqlString(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

/**
 * Primary key from a REST query row. Some clients surface `Id` or `id` (casing differs).
 */
export function getSObjectRecordId(row: Record<string, unknown>): string | undefined {
  const v = row.Id ?? row.id;
  return typeof v === 'string' && v.trim().length > 0 ? v.trim() : undefined;
}

/** True if the value looks like a 15- or 18-character Salesforce record Id. */
export function isValidSalesforceId(value: string | undefined | null): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9]{15}(?:[a-zA-Z0-9]{3})?$/.test(value);
}

/**
 * Composite DELETE `.../composite/sobjects?ids=` breaks on empty segments or invalid tokens; dedupe as well.
 */
export function sanitizeIdsForDelete(ids: ReadonlyArray<string | undefined>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of ids) {
    if (!isValidSalesforceId(id) || seen.has(id)) {
      continue;
    }
    seen.add(id);
    out.push(id);
  }
  return out;
}

/** Split an array into fixed-size chunks (used for SOQL `IN` clause batching). */
export function chunkArray<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

/** Shape returned from FieldPermissions queries (relationship fields optional if not selected). */
export type FieldPermissionRecord = {
  Id?: string;
  /** Some REST clients return lowercase `id` instead of `Id`. */
  id?: string;
  ParentId: string;
  SobjectType: string;
  Field: string;
  PermissionsRead: boolean;
  PermissionsEdit: boolean;
  Parent?: { Name?: string; NamespacePrefix?: string | null };
};

/** ObjectPermissions row; boolean fields depend on `objectPermissionSelectFields`. */
export type ObjectPermissionRecord = Record<string, boolean | string | null | undefined> & {
  Id?: string;
  id?: string;
  ParentId: string;
  SobjectType: string;
  /** Present when Parent relationship is queried (discovery / matching permission set keys). */
  Parent?: { Name?: string; NamespacePrefix?: string | null };
};

const FIELD_PERM_SELECT = [
  'Id',
  'ParentId',
  'SobjectType',
  'Field',
  'PermissionsRead',
  'PermissionsEdit',
  'Parent.Name',
  'Parent.NamespacePrefix',
].join(', ');

/**
 * All FieldPermissions rows for the given `Field` values (e.g. `Account.Name`), any parent permission set.
 * Used to discover which permission sets touch these fields on an org.
 */
export async function queryFieldPermissionsForFields(
  conn: Connection,
  canonicalFields: string[],
  profileOwned: boolean
): Promise<FieldPermissionRecord[]> {
  if (canonicalFields.length === 0) {
    return [];
  }
  const parentClause = profileOwned ? '' : 'Parent.IsOwnedByProfile = false AND ';
  const out: FieldPermissionRecord[] = [];
  for (const chunk of chunkArray(canonicalFields, 200)) {
    const inList = chunk.map((f) => `'${escapeSoqlString(f)}'`).join(', ');
    const soql = `SELECT ${FIELD_PERM_SELECT} FROM FieldPermissions WHERE ${parentClause}Field IN (${inList})`;
    const res = await conn.autoFetchQuery(soql);
    out.push(...(res.records as unknown as FieldPermissionRecord[]));
  }
  return out;
}

/**
 * FieldPermissions for specific permission set parent Ids and field API names (narrow query for diff).
 */
export async function queryFieldPermissionsForParentsAndFields(
  conn: Connection,
  parentIds: string[],
  canonicalFields: string[],
  profileOwned: boolean
): Promise<FieldPermissionRecord[]> {
  if (parentIds.length === 0 || canonicalFields.length === 0) {
    return [];
  }
  const parentClause = profileOwned ? '' : 'Parent.IsOwnedByProfile = false AND ';
  const out: FieldPermissionRecord[] = [];
  for (const idChunk of chunkArray(parentIds, 200)) {
    for (const fieldChunk of chunkArray(canonicalFields, 200)) {
      const idIn = idChunk.map((id) => `'${escapeSoqlString(id)}'`).join(', ');
      const fieldIn = fieldChunk.map((f) => `'${escapeSoqlString(f)}'`).join(', ');
      const soql = `SELECT ${FIELD_PERM_SELECT} FROM FieldPermissions WHERE ${parentClause}ParentId IN (${idIn}) AND Field IN (${fieldIn})`;
      const res = await conn.autoFetchQuery(soql);
      out.push(...(res.records as unknown as FieldPermissionRecord[]));
    }
  }
  return out;
}

/** Build SELECT list for ObjectPermissions including dynamic boolean column names. */
export function objectPermissionSelectFields(booleanFields: readonly string[]): string {
  const base = ['Id', 'ParentId', 'SobjectType', ...booleanFields];
  return [...new Set(base)].join(', ');
}

/** ObjectPermissions for given parents and object API names. */
export async function queryObjectPermissions(
  conn: Connection,
  parentIds: string[],
  sobjectTypes: string[],
  booleanFields: readonly string[],
  profileOwned: boolean
): Promise<ObjectPermissionRecord[]> {
  if (parentIds.length === 0 || sobjectTypes.length === 0) {
    return [];
  }
  const selectList = objectPermissionSelectFields(booleanFields);
  const parentClause = profileOwned ? '' : 'Parent.IsOwnedByProfile = false AND ';
  const out: ObjectPermissionRecord[] = [];
  for (const idChunk of chunkArray(parentIds, 200)) {
    for (const typeChunk of chunkArray(sobjectTypes, 50)) {
      const idIn = idChunk.map((id) => `'${escapeSoqlString(id)}'`).join(', ');
      const typeIn = typeChunk.map((t) => `'${escapeSoqlString(t)}'`).join(', ');
      const soql = `SELECT ${selectList} FROM ObjectPermissions WHERE ${parentClause}ParentId IN (${idIn}) AND SobjectType IN (${typeIn})`;
      const res = await conn.autoFetchQuery(soql);
      out.push(...(res.records as unknown as ObjectPermissionRecord[]));
    }
  }
  return out;
}

const OBJECT_PERM_DISCOVERY_SELECT = (booleanFields: readonly string[]): string =>
  ['Id', 'ParentId', 'SobjectType', 'Parent.Name', 'Parent.NamespacePrefix', ...booleanFields]
    .filter((x, i, a) => a.indexOf(x) === i)
    .join(', ');

/**
 * ObjectPermissions for given SobjectTypes (any parent), used to discover permission sets for `--perms` object-only tokens.
 */
export async function queryObjectPermissionsForSobjectTypesDiscovery(
  conn: Connection,
  sobjectTypes: string[],
  booleanFields: readonly string[],
  profileOwned: boolean
): Promise<ObjectPermissionRecord[]> {
  if (sobjectTypes.length === 0) {
    return [];
  }
  const selectList = OBJECT_PERM_DISCOVERY_SELECT(booleanFields);
  const parentClause = profileOwned ? '' : 'Parent.IsOwnedByProfile = false AND ';
  const out: ObjectPermissionRecord[] = [];
  for (const typeChunk of chunkArray(sobjectTypes, 50)) {
    const typeIn = typeChunk.map((t) => `'${escapeSoqlString(t)}'`).join(', ');
    const soql = `SELECT ${selectList} FROM ObjectPermissions WHERE ${parentClause}SobjectType IN (${typeIn})`;
    const res = await conn.autoFetchQuery(soql);
    out.push(...(res.records as unknown as ObjectPermissionRecord[]));
  }
  return out;
}

export type PermissionSetRow = {
  Id?: string;
  id?: string;
  /** Permission set API name (`PermissionSet.Name`, not DeveloperName). */
  Name: string;
  NamespacePrefix: string | null;
};

/**
 * PermissionSet rows by API name (`Name`). Despite the name, SOQL uses `PermissionSet.Name`, not DeveloperName.
 */
export async function queryPermissionSetsByDeveloperNames(
  conn: Connection,
  developerNames: string[],
  profileOwned: boolean
): Promise<PermissionSetRow[]> {
  if (developerNames.length === 0) {
    return [];
  }
  const ownedClause = profileOwned ? '' : 'IsOwnedByProfile = false AND ';
  const out: PermissionSetRow[] = [];
  for (const chunk of chunkArray([...new Set(developerNames)], 200)) {
    const inList = chunk.map((d) => `'${escapeSoqlString(d)}'`).join(', ');
    const soql = `SELECT Id, Name, NamespacePrefix FROM PermissionSet WHERE ${ownedClause}Name IN (${inList})`;
    const res = await conn.autoFetchQuery(soql);
    out.push(...(res.records as unknown as PermissionSetRow[]));
  }
  return out;
}

/** Index permission sets by `permissionSetKey(namespace, Name)` for cross-org matching. */
export function indexPermissionSetsByKey(rows: PermissionSetRow[]): Map<string, PermissionSetRow> {
  const m = new Map<string, PermissionSetRow>();
  for (const r of rows) {
    m.set(permissionSetKey(r.NamespacePrefix, r.Name), r);
  }
  return m;
}
