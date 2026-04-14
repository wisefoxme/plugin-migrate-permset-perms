/** One Object.Field pair from --fields (API names). */
export type FieldSpec = {
  objectApiName: string;
  fieldApiName: string;
  /** Full API name used in FieldPermissions.Field, e.g. Account.Name */
  canonicalField: string;
};

function splitObjectAndField(token: string): [string, string] {
  const colon = token.indexOf(':');
  const dot = token.indexOf('.');
  let sep = -1;
  if (colon >= 0 && dot >= 0) {
    sep = Math.min(colon, dot);
  } else {
    sep = Math.max(colon, dot);
  }
  if (sep < 0) {
    throw new Error(`Invalid field token "${token}": expected Object.Field or Object:Field`);
  }
  const objectApiName = token.slice(0, sep).trim();
  const fieldApiName = token.slice(sep + 1).trim();
  if (!objectApiName || !fieldApiName) {
    throw new Error(`Invalid field token "${token}": missing object or field name`);
  }
  return [objectApiName, fieldApiName];
}

/** Parse comma-separated --fields; dedupe by canonicalField. */
export function parseFields(raw: string): FieldSpec[] {
  const parts = raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  const byCanon = new Map<string, FieldSpec>();
  for (const p of parts) {
    const [objectApiName, fieldApiName] = splitObjectAndField(p);
    const canonicalField = `${objectApiName}.${fieldApiName}`;
    if (!byCanon.has(canonicalField)) {
      byCanon.set(canonicalField, { objectApiName, fieldApiName, canonicalField });
    }
  }
  return [...byCanon.values()];
}

export function uniqueObjectNames(specs: FieldSpec[]): string[] {
  return [...new Set(specs.map((s) => s.objectApiName))];
}
