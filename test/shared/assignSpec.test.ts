import { expect } from 'chai';
import { combineKey, parseAssignSpecYaml, parseCombineKey } from '../../src/shared/assignSpec.js';

const sampleYaml = `
PermsetGroups:
  - name: "Group 1"
    permsets: [set1, set2]
  - name: "Group 2"
    permsets: [set3]

Upsert:
  - Objects:
      - name: "Account"
        fields:
          - name: "Name"
            perms:
              - type: read
                permsets: ["Group 1"]
  - Fields:
      - name: "Contact.Email"
        perms:
          - type: edit
            permsets: ["Group 2"]

Remove:
  - Fields:
      - name: "Account.Name"
        perms:
          - type: read
            permsets: ["Group 1"]
`;

describe('parseAssignSpecYaml', () => {
  it('parses PermsetGroups, Upsert, Remove and expands groups to permission set names', () => {
    const p = parseAssignSpecYaml(sampleYaml);
    expect(p.groupToPermsetNames.get('Group 1')).to.deep.equal(['set1', 'set2']);
    expect(p.canonicalFields).to.include.members(['Account.Name', 'Contact.Email']);

    expect(p.upsert.get(combineKey('set1', 'Account.Name'))).to.deep.equal({ grantRead: true, grantEdit: false });
    expect(p.upsert.get(combineKey('set2', 'Account.Name'))).to.deep.equal({ grantRead: true, grantEdit: false });

    const contactEmail = combineKey('set3', 'Contact.Email');
    expect(p.upsert.get(contactEmail)).to.deep.equal({ grantRead: false, grantEdit: true });

    expect(p.remove.get(combineKey('set1', 'Account.Name'))).to.deep.equal({ revokeRead: true, revokeEdit: false });
    expect(p.remove.get(combineKey('set2', 'Account.Name'))).to.deep.equal({ revokeRead: true, revokeEdit: false });
  });

  it('throws on unknown group reference', () => {
    const bad = `
PermsetGroups:
  - name: "G1"
    permsets: [a]
Upsert:
  - Fields:
      - name: "Account.Name"
        perms:
          - type: read
            permsets: ["NoSuchGroup"]
`;
    expect(() => parseAssignSpecYaml(bad)).to.throw(/unknown PermsetGroup name/i);
  });
});

describe('parseCombineKey', () => {
  it('round-trips combineKey', () => {
    const k = combineKey('MySet', 'Foo.Bar__c');
    expect(parseCombineKey(k)).to.deep.equal({ psDevName: 'MySet', canonicalField: 'Foo.Bar__c' });
  });

  it('supports object-level ObjectPermissions via object: prefix', () => {
    const yaml = `
PermsetGroups:
  - name: G1
    permsets: [Testing_2]
Upsert:
  - Objects:
      - name: Account
        perms:
          - type: read
            permsets: ["G1"]
          - type: edit
            permsets: ["G1"]
`;
    const p = parseAssignSpecYaml(yaml);
    expect(p.upsert.get(combineKey('Testing_2', 'object:Account'))).to.deep.equal({
      grantRead: true,
      grantEdit: true,
    });
    expect(p.canonicalFields).to.include('object:Account');
  });
});
