/**
 * Parsing for `--perms`: object API name alone, or `Object.Field` / `Object:Field` for field-level FLS.
 */

/** Sync ObjectPermissions only for this object (no FieldPermissions). */
export type ObjectPermSpec = {
  kind: 'object';
  objectApiName: string;
  /** Dedup key */
  canonical: string;
};

/** Sync FieldPermissions (and object perms for this object for PS that have source field rows). */
export type FieldPermSpec = {
  kind: 'field';
  objectApiName: string;
  fieldApiName: string;
  /** Full API name used in FieldPermissions.Field, e.g. Account.Name */
  canonicalField: string;
};

/**
 * Expands to one FieldPermSpec per permissionable field on the object (Tooling FieldDefinition on the source org).
 * Parse `Object.*` or `Object:*`.
 */
export type FieldWildcardSpec = {
  kind: 'fieldWildcard';
  objectApiName: string;
  /** e.g. `Contact.*` */
  canonical: string;
};

export type PermSpec = ObjectPermSpec | FieldPermSpec | FieldWildcardSpec;

/** Split one token on the first `.` or `:` (whichever appears first if both exist). Returns null if neither. */
export function firstObjectFieldSeparator(token: string): number {
  const colon = token.indexOf(':');
  const dot = token.indexOf('.');
  if (colon >= 0 && dot >= 0) {
    return Math.min(colon, dot);
  }
  return Math.max(colon, dot);
}

/**
 * Comma-separated tokens: `Account` (object perms only), `Object.*` (all permissionable fields), or
 * `Object.Field` / `Object:Field` (single field). Deduped by canonical string per token kind.
 */
export function parsePerms(raw: string): PermSpec[] {
  const parts = raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  const byCanon = new Map<string, PermSpec>();
  for (const p of parts) {
    const sep = firstObjectFieldSeparator(p);
    if (sep < 0) {
      const objectApiName = p.trim();
      if (!objectApiName) {
        throw new Error(`Invalid permission token "${p}": empty object name`);
      }
      const canonical = `object:${objectApiName}`;
      if (!byCanon.has(canonical)) {
        byCanon.set(canonical, { kind: 'object', objectApiName, canonical });
      }
      continue;
    }
    const objectApiName = p.slice(0, sep).trim();
    const fieldApiName = p.slice(sep + 1).trim();
    if (!objectApiName || !fieldApiName) {
      throw new Error(`Invalid permission token "${p}": expected Object.Field or Object:Field`);
    }
    if (fieldApiName === '*') {
      const canonical = `${objectApiName}.*`;
      if (!byCanon.has(canonical)) {
        byCanon.set(canonical, { kind: 'fieldWildcard', objectApiName, canonical });
      }
      continue;
    }
    const canonicalField = `${objectApiName}.${fieldApiName}`;
    if (!byCanon.has(canonicalField)) {
      byCanon.set(canonicalField, { kind: 'field', objectApiName, fieldApiName, canonicalField });
    }
  }
  return [...byCanon.values()];
}

/** Distinct object API names from all permission specs (field, wildcard, and object-only). */
export function uniqueObjectNamesFromPerms(specs: PermSpec[]): string[] {
  return [...new Set(specs.map((s) => s.objectApiName))];
}

export function fieldSpecs(specs: PermSpec[]): FieldPermSpec[] {
  return specs.filter((s): s is FieldPermSpec => s.kind === 'field');
}

export function objectOnlySpecs(specs: PermSpec[]): ObjectPermSpec[] {
  return specs.filter((s): s is ObjectPermSpec => s.kind === 'object');
}
