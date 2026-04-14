/**
 * Tooling API schema discovery: FieldDefinition / EntityDefinition reflect metadata regardless of
 * the running user's field-level visibility (unlike REST describe).
 */

import type { Connection } from '@salesforce/core';
import { escapeSoqlString } from './queries.js';

/** In-memory cache of in-flight or resolved field-name sets per object API name (one command run). */
export type FieldNameCache = Map<string, Promise<Set<string>>>;

function toolingErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function isInsufficientAccess(msg: string): boolean {
  const m = msg.toLowerCase();
  return m.includes('insufficient') || m.includes('forbidden') || m.includes('request refused');
}

/** Hint when Tooling queries fail (permissions or API restrictions). */
export const TOOLING_ACCESS_HINT =
  'Ensure the integration user can use the Tooling API and has View Setup and Configuration (or equivalent).';

function mapToolingFailure(operation: string, objectApiName: string, err: unknown): Error {
  const msg = toolingErrorMessage(err);
  if (isInsufficientAccess(msg)) {
    return new Error(`${operation} for "${objectApiName}" was denied. ${TOOLING_ACCESS_HINT} Original: ${msg}`);
  }
  return new Error(`${operation} for "${objectApiName}" failed: ${msg}`);
}

async function toolingQueryRecords(conn: Connection, soql: string): Promise<Array<Record<string, unknown>>> {
  const res = await conn.autoFetchQuery(soql, { tooling: true });
  return res.records as Array<Record<string, unknown>>;
}

/** True if FieldDefinition likely lacks IsFlsEnabled on this API version. */
function isMissingIsFlsEnabledFieldError(err: unknown): boolean {
  const msg = toolingErrorMessage(err);
  return /IsFlsEnabled|invalid_field|no such column|field.*does not exist/i.test(msg);
}

function rowToQualifiedFieldName(row: Record<string, unknown>): string | null {
  const q = row.QualifiedApiName;
  return typeof q === 'string' && q.length > 0 ? q : null;
}

/** Build a set of field API names suitable for FLS (IsFlsEnabled when available). */
function buildFieldNameSet(records: Array<Record<string, unknown>>, respectIsFlsFlag: boolean): Set<string> {
  const out = new Set<string>();
  for (const row of records) {
    if (respectIsFlsFlag && row.IsFlsEnabled === false) {
      continue;
    }
    const name = rowToQualifiedFieldName(row);
    if (name) {
      out.add(name);
    }
  }
  return out;
}

async function fetchFieldNamesUncached(conn: Connection, objectApiName: string): Promise<Set<string>> {
  const e = escapeSoqlString(objectApiName);
  const whereEntity = `EntityDefinition.QualifiedApiName = '${e}'`;

  try {
    const soql = `SELECT QualifiedApiName FROM FieldDefinition WHERE ${whereEntity} AND IsFlsEnabled = true`;
    const recs = await toolingQueryRecords(conn, soql);
    return buildFieldNameSet(recs, false);
  } catch (err) {
    if (!isMissingIsFlsEnabledFieldError(err)) {
      throw mapToolingFailure('FieldDefinition query', objectApiName, err);
    }
  }

  try {
    const soql = `SELECT QualifiedApiName, IsFlsEnabled FROM FieldDefinition WHERE ${whereEntity}`;
    const recs = await toolingQueryRecords(conn, soql);
    return buildFieldNameSet(recs, true);
  } catch (err) {
    throw mapToolingFailure('FieldDefinition query', objectApiName, err);
  }
}

/**
 * Permissionable field API names for an entity (Tooling FieldDefinition), filtered with IsFlsEnabled when supported.
 * Optional cache avoids duplicate queries for the same object in one run.
 */
export async function loadPermissionableFieldNamesForEntity(
  conn: Connection,
  objectApiName: string,
  cache?: FieldNameCache
): Promise<Set<string>> {
  if (cache?.has(objectApiName)) {
    return cache.get(objectApiName)!;
  }
  const p = fetchFieldNamesUncached(conn, objectApiName);
  if (cache) {
    cache.set(objectApiName, p);
  }
  return p;
}

/**
 * Whether an sObject exists in the org (Tooling EntityDefinition by QualifiedApiName).
 */
export async function entityExists(conn: Connection, objectApiName: string): Promise<boolean> {
  const e = escapeSoqlString(objectApiName);
  const soql = `SELECT DurableId FROM EntityDefinition WHERE QualifiedApiName = '${e}' LIMIT 1`;
  try {
    const recs = await toolingQueryRecords(conn, soql);
    return recs.length > 0;
  } catch (err) {
    throw mapToolingFailure('EntityDefinition query', objectApiName, err);
  }
}
