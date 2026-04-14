import { expect } from 'chai';
import type { Connection } from '@salesforce/core';
import { parsePerms } from '../../src/shared/fields.js';
import { validatePermMetadata } from '../../src/shared/metadata.js';

describe('validatePermMetadata', () => {
  it('throws when field is missing on target', async () => {
    const specs = parsePerms('Account.Name');
    const field = { name: 'Name' };
    const source = {
      describe: async () => ({ fields: [field] }),
    } as unknown as Connection;
    const target = {
      describe: async () => ({ fields: [] }),
    } as unknown as Connection;

    try {
      await validatePermMetadata(source, target, specs);
      expect.fail('expected rejection');
    } catch (e) {
      expect((e as Error).message).to.match(/target org/i);
    }
  });

  it('warns when field missing on source', async () => {
    const specs = parsePerms('Account.Name');
    const field = { name: 'Name' };
    const source = {
      describe: async () => ({ fields: [] }),
    } as unknown as Connection;
    const target = {
      describe: async () => ({ fields: [field] }),
    } as unknown as Connection;

    const r = await validatePermMetadata(source, target, specs);
    expect(r.warnings.length).to.be.greaterThan(0);
  });

  it('validates object-only tokens with describe', async () => {
    const specs = parsePerms('Account');
    const source = {
      describe: async () => ({ fields: [] }),
    } as unknown as Connection;
    const target = {
      describe: async () => ({ fields: [] }),
    } as unknown as Connection;

    const r = await validatePermMetadata(source, target, specs);
    expect(r.warnings).to.deep.equal([]);
  });
});
