/**
 * Tooling-based checks before syncing: objects must exist; for field tokens, target metadata can be enforced (--strict) or skipped with warnings (default).
 */

import type { Connection } from '@salesforce/core';
import type { PermSpec } from './fields.js';
import { fieldSpecs } from './fields.js';
import type { FieldNameCache } from './toolingSchema.js';
import { entityExists, loadPermissionableFieldNamesForEntity } from './toolingSchema.js';

export type MetadataValidationResult = {
  /** Warnings when a field exists on target but not on source, or when target-only gaps are skipped (non-strict). */
  warnings: string[];
  /** Specs to sync: excludes fields/objects absent on the target when not strict. */
  specs: PermSpec[];
};

export type MetadataValidationOptions = {
  /** Optional cache so source/target FieldDefinition queries are not duplicated in one run. */
  sourceFieldCache?: FieldNameCache;
  targetFieldCache?: FieldNameCache;
  /**
   * When true, throw if a referenced field or object is missing on the target.
   * When false (default), omit those from the sync and add warnings instead.
   */
  strict?: boolean;
};

function filterSpecs(
  specs: PermSpec[],
  skippedObjects: ReadonlySet<string>,
  skippedFields: ReadonlySet<string>
): PermSpec[] {
  return specs.filter((s) => {
    if (s.kind === 'object') {
      return !skippedObjects.has(s.objectApiName);
    }
    if (s.kind === 'field') {
      if (skippedObjects.has(s.objectApiName)) {
        return false;
      }
      return !skippedFields.has(s.canonicalField);
    }
    return true;
  });
}

/** Ensure referenced objects/fields exist where required; optionally filter out target gaps. */
export async function validatePermMetadata(
  source: Connection,
  target: Connection,
  specs: PermSpec[],
  options?: MetadataValidationOptions
): Promise<MetadataValidationResult> {
  const strict = options?.strict === true;
  const srcCache = options?.sourceFieldCache;
  const tgtCache = options?.targetFieldCache;

  const objects = [...new Set(specs.map((s) => s.objectApiName))];

  const entityChunks = await Promise.all(
    objects.map(async (obj) => {
      const [srcEntity, tgtEntity] = await Promise.all([entityExists(source, obj), entityExists(target, obj)]);
      return { obj, srcEntity, tgtEntity };
    })
  );

  const skippedObjects = new Set<string>();
  const warnings: string[] = [];

  for (const { obj, srcEntity, tgtEntity } of entityChunks) {
    if (!tgtEntity) {
      if (strict) {
        throw new Error(`Object "${obj}" does not exist in the target org (Tooling EntityDefinition).`);
      }
      skippedObjects.add(obj);
      warnings.push(`Object "${obj}" does not exist on the target org; skipping.`);
      continue;
    }

    if (!srcEntity) {
      warnings.push(
        `Object "${obj}" was not found on the source org; permissions for it will not be read from source.`
      );
    }
  }

  const objectsWithFieldChecks = objects.filter((obj) => !skippedObjects.has(obj));

  const fieldChunks = await Promise.all(
    objectsWithFieldChecks.map(async (obj) => {
      const fieldsToCheck = fieldSpecs(specs).filter((s) => s.objectApiName === obj);
      if (fieldsToCheck.length === 0) {
        return { skippedFields: [] as string[], warnings: [] as string[] };
      }

      const [srcFields, tgtFields] = await Promise.all([
        loadPermissionableFieldNamesForEntity(source, obj, srcCache),
        loadPermissionableFieldNamesForEntity(target, obj, tgtCache),
      ]);

      const skippedFields: string[] = [];
      const localWarnings: string[] = [];

      for (const spec of fieldsToCheck) {
        const onTgt = tgtFields.has(spec.fieldApiName);
        const onSrc = srcFields.has(spec.fieldApiName);
        if (!onTgt) {
          if (strict) {
            throw new Error(
              `Field "${spec.canonicalField}" does not exist on the target org (Tooling FieldDefinition for ${obj}).`
            );
          }
          skippedFields.push(spec.canonicalField);
          localWarnings.push(`Field "${spec.canonicalField}" does not exist on the target org; skipping.`);
          continue;
        }
        if (!onSrc) {
          localWarnings.push(
            `Field "${spec.canonicalField}" was not found on the source org; permissions for it will not be read from source.`
          );
        }
      }

      return { skippedFields, warnings: localWarnings };
    })
  );

  const skippedFields = new Set<string>();
  for (const chunk of fieldChunks) {
    for (const f of chunk.skippedFields) {
      skippedFields.add(f);
    }
    warnings.push(...chunk.warnings);
  }

  return { warnings, specs: filterSpecs(specs, skippedObjects, skippedFields) };
}
