import { expect } from 'chai';
import { diffFieldPermissions } from '../../src/shared/syncPermissions.js';
import { permissionSetKey } from '../../src/shared/permissionSetKeys.js';
import type { PermissionSetRow } from '../../src/shared/queries.js';

describe('diffFieldPermissions', () => {
  it('deletes target rows when the source map has no entry (source removed FLS)', () => {
    const psKey = permissionSetKey(null, 'MyPermSet');
    const targetByKey = new Map<string, PermissionSetRow>([
      [psKey, { Id: 'psTarget1', Name: 'MyPermSet', NamespacePrefix: null }],
    ]);
    const fieldKey = `${psKey}##Account##Account.AccountNumber`;
    const target = new Map([[fieldKey, { id: 'fpRow1', read: true, edit: false }]]);
    const source = new Map<string, { read: boolean; edit: boolean }>();

    const ops = diffFieldPermissions(source, target, targetByKey);

    expect(ops.deletes).to.deep.equal([{ Id: 'fpRow1' }]);
    expect(ops.inserts).to.have.length(0);
    expect(ops.updates).to.have.length(0);
  });
});
