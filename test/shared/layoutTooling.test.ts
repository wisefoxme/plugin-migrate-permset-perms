import { expect } from 'chai';
import type { Connection } from '@salesforce/core';
import { SfError } from '@salesforce/core';

import { listLayoutFullNames } from '../../src/shared/layoutTooling.js';

/** EntityDefinition → DurableId, then Layout rows (TableEnumOrId = durableId). */
function connEntityThenLayout(
  qualifiedApiName: string,
  durableId: string,
  layoutRecords: Array<Record<string, unknown>>
): Connection {
  return {
    autoFetchQuery: async (soql: string, opts?: { tooling?: boolean }) => {
      expect(opts?.tooling).to.equal(true);
      if (soql.includes('FROM EntityDefinition')) {
        expect(soql).to.include('QualifiedApiName');
        expect(soql).to.include(`'${qualifiedApiName.replace(/'/g, "\\'")}'`);
        return { records: [{ DurableId: durableId }] };
      }
      if (soql.includes('FROM Layout')) {
        expect(soql).to.include('TableEnumOrId');
        expect(soql).to.include(`'${durableId.replace(/'/g, "\\'")}'`);
        expect(soql).to.include('Id');
        expect(soql).to.include('Name');
        expect(soql).to.not.include('FullName');
        return { records: layoutRecords };
      }
      throw new Error(`unexpected soql: ${soql}`);
    },
  } as unknown as Connection;
}

describe('layoutTooling', () => {
  it('listLayoutFullNames returns sorted FullName values (multi-row)', async () => {
    const conn = connEntityThenLayout('Account', 'Account', [
      { Id: '1', Name: 'Z' },
      { Id: '2', Name: 'A' },
      { Id: '3', Name: 'B' },
    ]);
    const names = await listLayoutFullNames(conn, 'Account');
    expect(names).to.deep.equal(['Account-A', 'Account-B', 'Account-Z']);
  });

  it('listLayoutFullNames uses Entity DurableId for Layout.TableEnumOrId (custom object)', async () => {
    const durable = '01If4000002Vo8x';
    const conn = connEntityThenLayout('Decision__c', durable, [{ Id: 'x', Name: 'Decision Layout' }]);
    const names = await listLayoutFullNames(conn, 'Decision__c');
    expect(names).to.deep.equal(['Decision__c-Decision Layout']);
  });

  it('listLayoutFullNames throws UnknownObjectApiName when EntityDefinition returns no rows', async () => {
    const conn = {
      autoFetchQuery: async (soql: string, opts?: { tooling?: boolean }) => {
        expect(opts?.tooling).to.equal(true);
        if (soql.includes('FROM EntityDefinition')) {
          return { records: [] };
        }
        throw new Error('Layout should not be queried');
      },
    } as unknown as Connection;
    try {
      await listLayoutFullNames(conn, 'NoSuchObject__c');
      expect.fail('expected SfError');
    } catch (e) {
      expect(e).to.be.instanceOf(SfError);
      expect((e as SfError).name).to.equal('UnknownObjectApiName');
      expect((e as SfError).message).to.include('Unknown object API name');
    }
  });

  it('listLayoutFullNames throws NoLayoutsForObject when Layout returns no rows', async () => {
    const conn = connEntityThenLayout('Account', 'Account', []);
    try {
      await listLayoutFullNames(conn, 'Account');
      expect.fail('expected SfError');
    } catch (e) {
      expect(e).to.be.instanceOf(SfError);
      expect((e as SfError).name).to.equal('NoLayoutsForObject');
      expect((e as SfError).message).to.include('No layouts found');
    }
  });

  it('listLayoutFullNames throws NoLayoutsForObject when rows lack Name', async () => {
    const conn = connEntityThenLayout('Account', 'Account', [{ Id: 'x' }]);
    try {
      await listLayoutFullNames(conn, 'Account');
      expect.fail('expected SfError');
    } catch (e) {
      expect(e).to.be.instanceOf(SfError);
      expect((e as SfError).name).to.equal('NoLayoutsForObject');
    }
  });

  it('listLayoutFullNames throws LayoutListError when EntityDefinition query rejects', async () => {
    const conn = {
      autoFetchQuery: async (soql: string) => {
        if (soql.includes('FROM EntityDefinition')) {
          throw new Error('QUERY_FAILED');
        }
        return { records: [] };
      },
    } as unknown as Connection;
    try {
      await listLayoutFullNames(conn, 'Account');
      expect.fail('expected SfError');
    } catch (e) {
      expect(e).to.be.instanceOf(SfError);
      expect((e as SfError).name).to.equal('LayoutListError');
      expect((e as SfError).message).to.include('EntityDefinition');
    }
  });

  it('listLayoutFullNames throws LayoutListError when Layout query rejects', async () => {
    let layoutCalled = false;
    const conn = {
      autoFetchQuery: async (soql: string) => {
        if (soql.includes('FROM EntityDefinition')) {
          return { records: [{ DurableId: 'Account' }] };
        }
        if (soql.includes('FROM Layout')) {
          layoutCalled = true;
          throw new Error('QUERY_FAILED');
        }
        return { records: [] };
      },
    } as unknown as Connection;
    try {
      await listLayoutFullNames(conn, 'Account');
      expect.fail('expected SfError');
    } catch (e) {
      expect(layoutCalled).to.equal(true);
      expect(e).to.be.instanceOf(SfError);
      expect((e as SfError).name).to.equal('LayoutListError');
      expect((e as SfError).message).to.include('Layout query failed');
    }
  });
});
