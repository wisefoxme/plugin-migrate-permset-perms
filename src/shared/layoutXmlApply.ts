/**
 * Apply a sequence of layout operations to a Layout XML string.
 */

import { parseLayoutXml, removeFieldFromLayoutXml, serializeLayoutXml, upsertFieldInLayoutXml } from './layoutXml.js';
import type { LayoutFileOperation } from './layoutTypes.js';

export function applyOperationsToLayoutXml(
  xml: string,
  operations: readonly LayoutFileOperation[]
): { xml: string; modified: boolean; warnings: string[] } {
  const parsed = parseLayoutXml(xml);
  const warnings: string[] = [];
  let modified = false;

  for (const op of operations) {
    if (op.kind === 'remove') {
      if (removeFieldFromLayoutXml(parsed, op.fieldApiName)) {
        modified = true;
      }
    } else {
      const r = upsertFieldInLayoutXml(
        parsed,
        op.fieldApiName,
        op.referenceFieldApiName,
        op.at,
        op.readOnly,
        op.required
      );
      if (r.warning) {
        warnings.push(r.warning);
      }
      if (r.modified) {
        modified = true;
      }
    }
  }

  if (!modified) {
    return { xml, modified: false, warnings };
  }
  return { xml: serializeLayoutXml(parsed), modified: true, warnings };
}
