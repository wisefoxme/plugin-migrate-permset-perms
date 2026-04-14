/* eslint-disable no-await-in-loop -- SOQL runs in sequential chunks for IN-clause limits */

import type { Connection } from '@salesforce/core';
import { permissionSetKey } from './permissionSetKeys.js';

export function escapeSoqlString(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export function chunkArray<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

export type FieldPermissionRecord = {
  Id: string;
  ParentId: string;
  SobjectType: string;
  Field: string;
  PermissionsRead: boolean;
  PermissionsEdit: boolean;
  Parent?: { Name?: string; NamespacePrefix?: string | null };
};

export type ObjectPermissionRecord = Record<string, boolean | string | null | undefined> & {
  Id: string;
  ParentId: string;
  SobjectType: string;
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

export function objectPermissionSelectFields(booleanFields: readonly string[]): string {
  const base = ['Id', 'ParentId', 'SobjectType', ...booleanFields];
  return [...new Set(base)].join(', ');
}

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

export type PermissionSetRow = {
  Id: string;
  /** Permission set API name (`PermissionSet.Name`, not DeveloperName). */
  Name: string;
  NamespacePrefix: string | null;
};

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

export function indexPermissionSetsByKey(rows: PermissionSetRow[]): Map<string, PermissionSetRow> {
  const m = new Map<string, PermissionSetRow>();
  for (const r of rows) {
    m.set(permissionSetKey(r.NamespacePrefix, r.Name), r);
  }
  return m;
}
