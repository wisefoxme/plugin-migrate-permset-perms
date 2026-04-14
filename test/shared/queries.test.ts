import { expect } from 'chai';
import { chunkArray, escapeSoqlString, indexPermissionSetsByKey } from '../../src/shared/queries.js';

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
