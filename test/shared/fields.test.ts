import { expect } from 'chai';
import { fieldSpecs, objectOnlySpecs, parsePerms, uniqueObjectNamesFromPerms } from '../../src/shared/fields.js';

describe('parsePerms', () => {
  it('parses dot and colon field separators and dedupes', () => {
    const specs = parsePerms('Account.Name, Contact:Email__c, Account.Name');
    expect(specs).to.have.length(2);
    const fields = fieldSpecs(specs);
    expect(fields.map((s) => s.canonicalField).sort()).to.deep.equal(['Account.Name', 'Contact.Email__c']);
  });

  it('parses object-only tokens', () => {
    const specs = parsePerms('Account, Custom_Object__c');
    expect(specs).to.have.length(2);
    expect(
      objectOnlySpecs(specs)
        .map((s) => s.objectApiName)
        .sort()
    ).to.deep.equal(['Account', 'Custom_Object__c']);
  });

  it('mixes object and field tokens', () => {
    const specs = parsePerms('Account, Contact.Email');
    expect(fieldSpecs(specs)).to.have.length(1);
    expect(objectOnlySpecs(specs)).to.have.length(1);
    expect(uniqueObjectNamesFromPerms(specs).sort()).to.deep.equal(['Account', 'Contact']);
  });

  it('parses field wildcard Object.* and Object:*', () => {
    const dot = parsePerms('Contact.*');
    expect(dot).to.have.length(1);
    expect(dot[0].kind).to.equal('fieldWildcard');
    if (dot[0].kind === 'fieldWildcard') {
      expect(dot[0].objectApiName).to.equal('Contact');
      expect(dot[0].canonical).to.equal('Contact.*');
    }
    const colon = parsePerms('Contact:*');
    expect(colon[0].kind).to.equal('fieldWildcard');
  });

  it('treats a single token without separator as an object API name', () => {
    const specs = parsePerms('no_separator');
    expect(objectOnlySpecs(specs)).to.have.length(1);
  });

  it('throws when field token has an empty object or field segment', () => {
    expect(() => parsePerms('.Name')).to.throw();
  });

  it('throws on empty field segment after separator', () => {
    expect(() => parsePerms('Account.')).to.throw();
  });
});

describe('uniqueObjectNamesFromPerms', () => {
  it('returns unique object API names from field and object specs', () => {
    const specs = parsePerms('A.F1,B.F2,A,Object__c');
    expect(uniqueObjectNamesFromPerms(specs).sort()).to.deep.equal(['A', 'B', 'Object__c']);
  });
});
