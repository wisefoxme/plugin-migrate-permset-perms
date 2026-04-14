import { expect } from 'chai';
import type { Connection } from '@salesforce/core';
import { expandPermWildcards } from '../../src/shared/expandPermWildcards.js';
import { parsePerms } from '../../src/shared/fields.js';

function toolingConn(fieldRows: Array<{ QualifiedApiName: string }>): Connection {
  return {
    autoFetchQuery: async (soql: string, opts?: { tooling?: boolean }) => {
      expect(opts?.tooling).to.equal(true);
      expect(soql).to.include('FROM FieldDefinition');
      expect(soql).to.include('Contact');
      return { records: fieldRows };
    },
  } as unknown as Connection;
}

describe('expandPermWildcards', () => {
  it('expands Object.* into FLS-enabled fields from Tooling FieldDefinition', async () => {
    const conn = toolingConn([{ QualifiedApiName: 'FirstName' }, { QualifiedApiName: 'LastName' }]);

    const expanded = await expandPermWildcards(conn, parsePerms('Contact.*'));
    const names = expanded
      .filter((s) => s.kind === 'field')
      .map((s) => (s.kind === 'field' ? s.canonicalField : ''))
      .sort();
    expect(names).to.deep.equal(['Contact.FirstName', 'Contact.LastName']);
  });

  it('dedupes overlapping explicit field and wildcard', async () => {
    const conn = {
      autoFetchQuery: async (soql: string, opts?: { tooling?: boolean }) => {
        expect(opts?.tooling).to.equal(true);
        return {
          records: [{ QualifiedApiName: 'Email' }, { QualifiedApiName: 'Phone' }],
        };
      },
    } as unknown as Connection;

    const expanded = await expandPermWildcards(conn, parsePerms('Contact.Email,Contact.*'));
    const fields = expanded.filter((s) => s.kind === 'field');
    expect(fields).to.have.length(2);
  });
});
