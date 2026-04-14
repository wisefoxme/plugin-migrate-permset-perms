/**
 * Describe-based checks before syncing: objects must exist; for field tokens, target must expose the field.
 */

import type { Connection } from '@salesforce/core';
import type { PermSpec } from './fields.js';
import { fieldSpecs } from './fields.js';

export type MetadataValidationResult = {
  /** Warnings when a field exists on target but not on source (still copy what we can). */
  warnings: string[];
};

/** Ensure referenced objects (and fields for field tokens) exist; target must have every field we sync. */
export async function validatePermMetadata(
  source: Connection,
  target: Connection,
  specs: PermSpec[]
): Promise<MetadataValidationResult> {
  const objects = [...new Set(specs.map((s) => s.objectApiName))];

  const warnChunks = await Promise.all(
    objects.map(async (obj) => {
      const [srcDesc, tgtDesc] = await Promise.all([source.describe(obj), target.describe(obj)]);
      const fieldsToCheck = fieldSpecs(specs).filter((s) => s.objectApiName === obj);
      const local: string[] = [];
      for (const spec of fieldsToCheck) {
        const srcField = srcDesc.fields.find((f) => f.name === spec.fieldApiName);
        const tgtField = tgtDesc.fields.find((f) => f.name === spec.fieldApiName);
        if (!tgtField) {
          throw new Error(
            `Field "${spec.canonicalField}" does not exist or is not visible in the target org (object ${obj}).`
          );
        }
        if (!srcField) {
          local.push(
            `Field "${spec.canonicalField}" was not found on the source org; permissions for it will not be read from source.`
          );
        }
      }
      return local;
    })
  );

  return { warnings: warnChunks.flat() };
}
