import { expect } from 'chai';
import { parsePermissionSetKey, permissionSetKey } from '../../src/shared/permissionSetKeys.js';

describe('permissionSetKey', () => {
  it('normalizes namespace and developer name', () => {
    expect(permissionSetKey(null, 'MyPerm')).to.equal('|MyPerm');
    expect(permissionSetKey('ns', 'MyPerm')).to.equal('ns|MyPerm');
  });
});

describe('parsePermissionSetKey', () => {
  it('round-trips', () => {
    const k = permissionSetKey('ns', 'X');
    expect(parsePermissionSetKey(k)).to.deep.equal({ namespacePrefix: 'ns', developerName: 'X' });
  });
});
