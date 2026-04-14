/** Stable key for matching PermissionSet across orgs (namespace + developer name). */
export function permissionSetKey(
  namespacePrefix: string | null | undefined,
  developerName: string | null | undefined
): string {
  const ns = (namespacePrefix ?? '').trim();
  const dn = (developerName ?? '').trim();
  return `${ns}|${dn}`;
}

export function parsePermissionSetKey(key: string): { namespacePrefix: string; developerName: string } {
  const pipe = key.indexOf('|');
  if (pipe < 0) {
    return { namespacePrefix: '', developerName: key };
  }
  return { namespacePrefix: key.slice(0, pipe), developerName: key.slice(pipe + 1) };
}
