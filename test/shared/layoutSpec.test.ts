import { expect } from 'chai';

import { expandYamlToPlan, filterLayoutsByCli } from '../../src/shared/layoutEditRun.js';
import { layoutMatchesAnyPattern, layoutMatchesWhere, parseLayoutSpecYaml } from '../../src/shared/layoutSpec.js';

describe('layoutSpec', () => {
  it('parses upsert and remove with defaults for readOnly/required', () => {
    const yaml = `
upsert:
  - field: Contact.Custom__c
    where: ["Layout:*"]
    location:
      - reference: Contact.Email
        type: field
        at: bottomOf
remove:
  - field: Contact.Old__c
    where: ["Layout:Contact-Contact Layout"]
`;
    const p = parseLayoutSpecYaml(yaml);
    expect(p.upsert).to.have.length(1);
    expect(p.upsert[0].fieldApiName).to.equal('Custom__c');
    expect(p.upsert[0].locations[0].readOnly).to.equal(false);
    expect(p.upsert[0].locations[0].required).to.equal(false);
    expect(p.remove).to.have.length(1);
    expect(p.remove[0].fieldApiName).to.equal('Old__c');
  });

  it('layoutMatchesWhere supports wildcard and exact FullName', () => {
    expect(layoutMatchesWhere('Contact-Contact Layout', 'Layout:*')).to.equal(true);
    expect(layoutMatchesWhere('Contact-Contact Layout', 'Layout:Contact-Contact Layout')).to.equal(true);
    expect(layoutMatchesWhere('Contact-Foo', 'Layout:Contact-Contact Layout')).to.equal(false);
  });

  it('layoutMatchesAnyPattern', () => {
    expect(layoutMatchesAnyPattern('Contact-A', ['Layout:*'])).to.equal(true);
    expect(layoutMatchesAnyPattern('Contact-A', ['Layout:Contact-B'])).to.equal(false);
  });

  it('expandYamlToPlan builds operations per layout', () => {
    const yaml = `
upsert:
  - field: Contact.New__c
    where: ["Layout:*"]
    location:
      - reference: Contact.Email
        type: field
        at: topOf
remove:
  - field: Contact.Old__c
    where: ["Layout:*"]
`;
    const spec = parseLayoutSpecYaml(yaml);
    const layoutsByObject = new Map<string, string[]>([['Contact', ['Contact-A', 'Contact-B']]]);
    const plan = expandYamlToPlan(spec, layoutsByObject);
    expect(plan.size).to.equal(2);
    const opsA = plan.get('Contact-A')!;
    expect(opsA).to.have.length(2);
    expect(opsA[0].kind).to.equal('upsert');
    expect(opsA[1].kind).to.equal('remove');
  });
});

describe('filterLayoutsByCli', () => {
  it('returns all when cli list empty', () => {
    expect(filterLayoutsByCli(['a', 'b'], undefined)).to.deep.equal(['a', 'b']);
  });

  it('filters by exact names', () => {
    expect(filterLayoutsByCli(['a', 'b', 'c'], ['b'])).to.deep.equal(['b']);
  });
});
