import { expect } from 'chai';
import { parseFields, uniqueObjectNames } from '../../src/shared/fields.js';

describe('parseFields', () => {
  it('parses dot and colon separators and dedupes', () => {
    const specs = parseFields('Account.Name, Contact:Email__c, Account.Name');
    expect(specs).to.have.length(2);
    expect(specs.map((s) => s.canonicalField).sort()).to.deep.equal(['Account.Name', 'Contact.Email__c']);
  });

  it('throws on invalid token', () => {
    expect(() => parseFields('no_separator')).to.throw();
  });
});

describe('uniqueObjectNames', () => {
  it('returns unique object API names', () => {
    const specs = parseFields('A.F1,B.F2,A.F3');
    expect(uniqueObjectNames(specs).sort()).to.deep.equal(['A', 'B']);
  });
});
