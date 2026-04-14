import type { Connection } from '@salesforce/core';
import type { FieldSpec } from './fields.js';

export type MetadataValidationResult = {
  /** Warnings when a field exists on target but not on source (still copy what we can). */
  warnings: string[];
};

/** Ensure objects and fields exist; target must have all fields. */
export async function validateFieldMetadata(
  source: Connection,
  target: Connection,
  specs: FieldSpec[]
): Promise<MetadataValidationResult> {
  const objects = [...new Set(specs.map((s) => s.objectApiName))];

  const warnChunks = await Promise.all(
    objects.map(async (obj) => {
      const [srcDesc, tgtDesc] = await Promise.all([source.describe(obj), target.describe(obj)]);
      const specsForObj = specs.filter((s) => s.objectApiName === obj);
      const local: string[] = [];
      for (const spec of specsForObj) {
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
