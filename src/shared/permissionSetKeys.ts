/**
 * Stable string key for matching a PermissionSet across orgs: `namespacePrefix|PermissionSet.Name`.
 * Empty namespace means non-namespaced metadata.
 */
export function permissionSetKey(
  namespacePrefix: string | null | undefined,
  /** Permission set API name (SOQL `PermissionSet.Name`). */
  permissionSetName: string | null | undefined
): string {
  const ns = (namespacePrefix ?? '').trim();
  const dn = (permissionSetName ?? '').trim();
  return `${ns}|${dn}`;
}

/**
 * Split a key from `permissionSetKey` back into namespace + name parts.
 * `developerName` is the permission set API name (legacy property name).
 */
export function parsePermissionSetKey(key: string): { namespacePrefix: string; developerName: string } {
  const pipe = key.indexOf('|');
  if (pipe < 0) {
    return { namespacePrefix: '', developerName: key };
  }
  return { namespacePrefix: key.slice(0, pipe), developerName: key.slice(pipe + 1) };
}
