/**
 * List layout FullNames via Tooling API SOQL.
 * `Layout.TableEnumOrId` must be **EntityDefinition.DurableId** (for custom objects this is the 01I… entity id;
 * for standard objects it matches the object API name, e.g. `Account`).
 * Tooling rejects `FullName` in the SELECT when **more than one row** is returned (MALFORMED_QUERY).
 * We query `Id`, `Name` only on Layout, then build metadata FullName as `<ObjectApiName>-<Name>` (same value as Layout.FullName).
 */

import type { Connection } from '@salesforce/core';
import { SfError } from '@salesforce/core';
import { escapeSoqlString } from './queries.js';

async function toolingQueryRecords(conn: Connection, soql: string): Promise<Array<Record<string, unknown>>> {
  const res = await conn.autoFetchQuery(soql, { tooling: true });
  return res.records as Array<Record<string, unknown>>;
}

/**
 * Resolve the value used in `Layout.TableEnumOrId` for Tooling queries (DurableId from EntityDefinition).
 */
async function resolveLayoutTableEnumOrId(conn: Connection, objectApiName: string): Promise<string> {
  const e = escapeSoqlString(objectApiName);
  const soql = `SELECT DurableId FROM EntityDefinition WHERE QualifiedApiName = '${e}'`;
  let recs: Array<Record<string, unknown>>;
  try {
    recs = await toolingQueryRecords(conn, soql);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new SfError(`Tooling EntityDefinition query failed for object "${objectApiName}": ${msg}`, 'LayoutListError');
  }
  if (recs.length === 0) {
    throw new SfError(
      `Unknown object API name "${objectApiName}" (Tooling EntityDefinition returned no rows).`,
      'UnknownObjectApiName'
    );
  }
  const durable = recs[0].DurableId;
  if (typeof durable !== 'string' || durable.length === 0) {
    throw new SfError(`EntityDefinition for "${objectApiName}" had no DurableId (Tooling).`, 'LayoutListError');
  }
  return durable;
}

/**
 * Returns layout FullName strings (e.g. `Contact-Contact Layout`) for the given object.
 * Tooling-only: EntityDefinition DurableId, then `SELECT Id, Name FROM Layout WHERE TableEnumOrId = '<DurableId>'` (no Metadata list fallback).
 */
export async function listLayoutFullNames(conn: Connection, objectApiName: string): Promise<string[]> {
  const tableEnumOrId = await resolveLayoutTableEnumOrId(conn, objectApiName);
  const t = escapeSoqlString(tableEnumOrId);
  const soql = `SELECT Id, Name FROM Layout WHERE TableEnumOrId = '${t}'`;
  let recs: Array<Record<string, unknown>>;
  try {
    recs = await toolingQueryRecords(conn, soql);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new SfError(
      `Tooling Layout query failed for object "${objectApiName}" (TableEnumOrId): ${msg}`,
      'LayoutListError'
    );
  }
  if (recs.length === 0) {
    throw new SfError(
      `No layouts found for object "${objectApiName}" (Tooling: Layout WHERE TableEnumOrId = '${tableEnumOrId}').`,
      'NoLayoutsForObject'
    );
  }
  const out: string[] = [];
  for (const row of recs) {
    const n = row.Name;
    if (typeof n === 'string' && n.length > 0) {
      out.push(`${objectApiName}-${n}`);
    }
  }
  if (out.length === 0) {
    throw new SfError(
      `No layouts found for object "${objectApiName}" (Tooling returned rows without Name).`,
      'NoLayoutsForObject'
    );
  }
  return out.sort();
}
