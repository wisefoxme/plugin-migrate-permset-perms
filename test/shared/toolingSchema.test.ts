import { expect } from 'chai';
import type { Connection } from '@salesforce/core';
import { entityExists, loadPermissionableFieldNamesForEntity } from '../../src/shared/toolingSchema.js';

describe('toolingSchema', () => {
  it('entityExists is true when EntityDefinition returns a row', async () => {
    const conn = {
      autoFetchQuery: async (soql: string, opts?: { tooling?: boolean }) => {
        expect(opts?.tooling).to.equal(true);
        expect(soql).to.include('FROM EntityDefinition');
        return { records: [{ DurableId: 'x' }] };
      },
    } as unknown as Connection;
    expect(await entityExists(conn, 'Account')).to.equal(true);
  });

  it('entityExists is false when EntityDefinition returns no rows', async () => {
    const conn = {
      autoFetchQuery: async () => ({ records: [] }),
    } as unknown as Connection;
    expect(await entityExists(conn, 'NoSuch__c')).to.equal(false);
  });

  it('loadPermissionableFieldNamesForEntity falls back when IsFlsEnabled is not supported in WHERE', async () => {
    let first = true;
    const conn = {
      autoFetchQuery: async (soql: string, opts?: { tooling?: boolean }) => {
        expect(opts?.tooling).to.equal(true);
        if (first && soql.includes('IsFlsEnabled = true')) {
          first = false;
          throw new Error('INVALID_FIELD: IsFlsEnabled');
        }
        expect(soql).to.include('QualifiedApiName');
        expect(soql).to.include('IsFlsEnabled');
        return {
          records: [
            { QualifiedApiName: 'Keep__c', IsFlsEnabled: true },
            { QualifiedApiName: 'Skip__c', IsFlsEnabled: false },
          ],
        };
      },
    } as unknown as Connection;

    const names = await loadPermissionableFieldNamesForEntity(conn, 'Custom__c');
    expect(names.has('Keep__c')).to.equal(true);
    expect(names.has('Skip__c')).to.equal(false);
  });
});
