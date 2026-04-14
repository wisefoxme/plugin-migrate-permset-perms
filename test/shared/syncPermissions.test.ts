import { expect } from 'chai';
import {
  OBJECT_PERMISSION_BOOLEAN_FIELDS,
  diffFieldPermissions,
  diffFieldPermissionsAssign,
  diffObjectPermissionsAssign,
  objectPermissionRowKey,
  type TargetObjectPermRow,
} from '../../src/shared/syncPermissions.js';
import { permissionSetKey } from '../../src/shared/permissionSetKeys.js';
import type { PermissionSetRow } from '../../src/shared/queries.js';

describe('diffFieldPermissions', () => {
  it('deletes target rows when the source map has no entry (source removed FLS)', () => {
    const psKey = permissionSetKey(null, 'MyPermSet');
    const targetByKey = new Map<string, PermissionSetRow>([
      [psKey, { Id: '0PS000000000001', Name: 'MyPermSet', NamespacePrefix: null }],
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

describe('diffFieldPermissionsAssign', () => {
  it('deletes when desired read/edit are both false and a row exists', () => {
    const psKey = permissionSetKey(null, 'MyPermSet');
    const targetByKey = new Map<string, PermissionSetRow>([
      [psKey, { Id: '0PS000000000001', Name: 'MyPermSet', NamespacePrefix: null }],
    ]);
    const fieldKey = `${psKey}##Account##Account.Name`;
    const target = new Map([[fieldKey, { id: 'fpRow1', read: true, edit: false }]]);
    const desired = new Map<string, { read: boolean; edit: boolean }>([[fieldKey, { read: false, edit: false }]]);

    const ops = diffFieldPermissionsAssign(desired, target, targetByKey);

    expect(ops.deletes).to.deep.equal([{ Id: 'fpRow1' }]);
    expect(ops.inserts).to.have.length(0);
    expect(ops.updates).to.have.length(0);
  });

  it('does not delete target rows that are not listed in desired', () => {
    const psKey = permissionSetKey(null, 'MyPermSet');
    const targetByKey = new Map<string, PermissionSetRow>([
      [psKey, { Id: '0PS000000000001', Name: 'MyPermSet', NamespacePrefix: null }],
    ]);
    const fieldKey = `${psKey}##Account##Account.Name`;
    const target = new Map([[fieldKey, { id: 'fpRow1', read: true, edit: false }]]);
    const desired = new Map<string, { read: boolean; edit: boolean }>();

    const ops = diffFieldPermissionsAssign(desired, target, targetByKey);

    expect(ops.deletes).to.have.length(0);
  });
});

describe('diffObjectPermissionsAssign', () => {
  it('inserts ObjectPermissions when desired read/edit and no row exists', () => {
    const psKey = permissionSetKey(null, 'MyPermSet');
    const targetByKey = new Map<string, PermissionSetRow>([
      [psKey, { Id: '0PS000000000001', Name: 'MyPermSet', NamespacePrefix: null }],
    ]);
    const objectKey = objectPermissionRowKey(psKey, 'Account');
    const target = new Map<string, TargetObjectPermRow>();
    const desired = new Map([[objectKey, { read: true, edit: false }]]);

    const ops = diffObjectPermissionsAssign(desired, target, targetByKey);

    expect(ops.inserts).to.have.length(1);
    expect(ops.inserts[0].ParentId).to.equal('0PS000000000001');
    expect(ops.inserts[0].SobjectType).to.equal('Account');
    expect(ops.inserts[0].PermissionsRead).to.equal(true);
    expect(ops.inserts[0].PermissionsEdit).to.equal(false);
    for (const f of OBJECT_PERMISSION_BOOLEAN_FIELDS) {
      if (f !== 'PermissionsRead' && f !== 'PermissionsEdit') {
        expect(Boolean(ops.inserts[0][f])).to.equal(false);
      }
    }
  });
});
