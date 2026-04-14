import type { Connection } from '@salesforce/core';
import type { FieldPermSpec, PermSpec } from './fields.js';
import type { FieldNameCache } from './toolingSchema.js';
import { loadPermissionableFieldNamesForEntity } from './toolingSchema.js';

/** Dedupe object and field entries after wildcard expansion. */
function dedupePermSpecs(specs: PermSpec[]): PermSpec[] {
  const m = new Map<string, PermSpec>();
  for (const s of specs) {
    if (s.kind === 'object') {
      m.set(s.canonical, s);
    } else if (s.kind === 'field') {
      m.set(s.canonicalField, s);
    }
  }
  return [...m.values()];
}

/**
 * Replace each `Object.*` token with concrete `FieldPermSpec` rows using Tooling `FieldDefinition` on `conn`
 * (typically the source org). Listing is metadata-based and does not depend on FLS visibility for the user.
 */
export async function expandPermWildcards(
  conn: Connection,
  specs: PermSpec[],
  fieldNameCache?: FieldNameCache
): Promise<PermSpec[]> {
  const chunks = await Promise.all(
    specs.map(async (s) => {
      if (s.kind !== 'fieldWildcard') {
        return [s];
      }
      const fieldNames = await loadPermissionableFieldNamesForEntity(conn, s.objectApiName, fieldNameCache);
      const fields: FieldPermSpec[] = [];
      for (const fieldApiName of fieldNames) {
        fields.push({
          kind: 'field',
          objectApiName: s.objectApiName,
          fieldApiName,
          canonicalField: `${s.objectApiName}.${fieldApiName}`,
        });
      }
      return fields;
    })
  );
  return dedupePermSpecs(chunks.flat());
}
