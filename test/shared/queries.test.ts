import { expect } from 'chai';
import {
  chunkArray,
  escapeSoqlString,
  getSObjectRecordId,
  indexPermissionSetsByKey,
  isValidSalesforceId,
  sanitizeIdsForDelete,
} from '../../src/shared/queries.js';

describe('escapeSoqlString', () => {
  it('escapes quotes and backslashes', () => {
    expect(escapeSoqlString("O'Reilly")).to.equal("O\\'Reilly");
    expect(escapeSoqlString('a\\b')).to.equal('a\\\\b');
  });
});

describe('chunkArray', () => {
  it('chunks', () => {
    expect(chunkArray([1, 2, 3, 4], 2)).to.deep.equal([
      [1, 2],
      [3, 4],
    ]);
  });
});

describe('indexPermissionSetsByKey', () => {
  it('indexes by namespace and developer name', () => {
    const m = indexPermissionSetsByKey([
      { Id: '1', Name: 'A', NamespacePrefix: null },
      { Id: '2', Name: 'B', NamespacePrefix: 'ns' },
    ]);
    expect(m.get('|A')?.Id).to.equal('1');
    expect(m.get('ns|B')?.Id).to.equal('2');
  });
});

describe('getSObjectRecordId', () => {
  it('reads Id or id', () => {
    expect(getSObjectRecordId({ Id: '001xx000003DGbQAAW' })).to.equal('001xx000003DGbQAAW');
    expect(getSObjectRecordId({ id: '001xx000003DGbQAAW' })).to.equal('001xx000003DGbQAAW');
    expect(getSObjectRecordId({})).to.equal(undefined);
  });
});

describe('sanitizeIdsForDelete', () => {
  it('drops invalid or duplicate ids', () => {
    expect(
      sanitizeIdsForDelete(['001xx000003DGbQAAW', '', undefined, '001xx000003DGbQAAW', 'not-an-id'])
    ).to.deep.equal(['001xx000003DGbQAAW']);
  });
});

describe('isValidSalesforceId', () => {
  it('accepts 15- and 18-char ids', () => {
    expect(isValidSalesforceId('001xx000003DGbQ')).to.equal(true);
    expect(isValidSalesforceId('001xx000003DGbQAAW')).to.equal(true);
    expect(isValidSalesforceId('')).to.equal(false);
  });
});
