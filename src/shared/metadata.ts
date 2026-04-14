/**
 * Tooling-based checks before syncing: objects must exist; for field tokens, target metadata can be enforced (--strict) or skipped with warnings (default).
 */

import type { Connection } from '@salesforce/core';
import { OBJECT_ASSIGN_PREFIX } from './assignSpec.js';
import type { FieldPermSpec, PermSpec } from './fields.js';
import { fieldSpecs, parsePerms } from './fields.js';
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

export type AssignMetadataResult = {
  warnings: string[];
  /** Canonical fields (Object.Field) that exist on the target and may be assigned. */
  validCanonicalFields: Set<string>;
};

/**
 * Target-org-only validation for `migrate permset assign`: objects/fields must exist in Tooling (or are skipped with warnings when not strict).
 */
export async function validateAssignMetadata(
  target: Connection,
  canonicalFields: string[],
  options?: { strict?: boolean; targetFieldCache?: FieldNameCache }
): Promise<AssignMetadataResult> {
  const strict = options?.strict === true;
  const tgtCache = options?.targetFieldCache;
  if (canonicalFields.length === 0) {
    return { warnings: [], validCanonicalFields: new Set() };
  }

  const objectPseudoKeys: string[] = [];
  const fieldCanon: string[] = [];
  for (const cf of canonicalFields) {
    if (cf.startsWith(OBJECT_ASSIGN_PREFIX)) {
      objectPseudoKeys.push(cf);
    } else {
      fieldCanon.push(cf);
    }
  }

  const warnings: string[] = [];
  const validCanonicalFields = new Set<string>();

  const objectEntityChunks = await Promise.all(
    objectPseudoKeys.map(async (pseudo) => {
      const obj = pseudo.slice(OBJECT_ASSIGN_PREFIX.length);
      return { pseudo, obj, tgtEntity: obj ? await entityExists(target, obj) : false };
    })
  );
  for (const { pseudo, obj, tgtEntity } of objectEntityChunks) {
    if (!obj) {
      if (strict) {
        throw new Error(`Invalid object assign key "${pseudo}".`);
      }
      warnings.push(`Invalid object assign key "${pseudo}"; skipping.`);
      continue;
    }
    if (!tgtEntity) {
      if (strict) {
        throw new Error(`Object "${obj}" does not exist in the target org (Tooling EntityDefinition).`);
      }
      warnings.push(`Object "${obj}" does not exist on the target org; skipping object-level permissions for it.`);
      continue;
    }
    validCanonicalFields.add(pseudo);
  }

  if (fieldCanon.length === 0) {
    return { warnings, validCanonicalFields };
  }

  const specs = parsePerms(fieldCanon.join(','));
  const fs = fieldSpecs(specs);
  const objects = [...new Set(fs.map((s) => s.objectApiName))];

  const skippedObjects = new Set<string>();
  const entityChunks = await Promise.all(
    objects.map(async (obj) => ({ obj, tgtEntity: await entityExists(target, obj) }))
  );
  for (const { obj, tgtEntity } of entityChunks) {
    if (!tgtEntity) {
      if (strict) {
        throw new Error(`Object "${obj}" does not exist in the target org (Tooling EntityDefinition).`);
      }
      skippedObjects.add(obj);
      warnings.push(`Object "${obj}" does not exist on the target org; skipping.`);
    }
  }

  const objectsWithFieldChecks = objects.filter((obj) => !skippedObjects.has(obj));

  const fieldChunks = await Promise.all(
    objectsWithFieldChecks.map(async (obj) => {
      const fieldsToCheck = fs.filter((s) => s.objectApiName === obj);
      if (fieldsToCheck.length === 0) {
        return { fieldsToCheck: [] as FieldPermSpec[], tgtFields: new Set<string>() };
      }
      const tgtFields = await loadPermissionableFieldNamesForEntity(target, obj, tgtCache);
      return { fieldsToCheck, tgtFields };
    })
  );

  for (let i = 0; i < objectsWithFieldChecks.length; i++) {
    const obj = objectsWithFieldChecks[i];
    const { fieldsToCheck, tgtFields } = fieldChunks[i];
    for (const spec of fieldsToCheck) {
      if (!tgtFields.has(spec.fieldApiName)) {
        if (strict) {
          throw new Error(
            `Field "${spec.canonicalField}" does not exist on the target org (Tooling FieldDefinition for ${obj}).`
          );
        }
        warnings.push(`Field "${spec.canonicalField}" does not exist on the target org; skipping.`);
        continue;
      }
      validCanonicalFields.add(spec.canonicalField);
    }
  }

  return { warnings, validCanonicalFields };
}
