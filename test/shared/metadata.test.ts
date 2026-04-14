import { expect } from 'chai';
import type { Connection } from '@salesforce/core';
import { parseFields } from '../../src/shared/fields.js';
import { validateFieldMetadata } from '../../src/shared/metadata.js';

describe('validateFieldMetadata', () => {
  it('throws when field is missing on target', async () => {
    const specs = parseFields('Account.Name');
    const field = { name: 'Name' };
    const source = {
      describe: async () => ({ fields: [field] }),
    } as unknown as Connection;
    const target = {
      describe: async () => ({ fields: [] }),
    } as unknown as Connection;

    try {
      await validateFieldMetadata(source, target, specs);
      expect.fail('expected rejection');
    } catch (e) {
      expect((e as Error).message).to.match(/target org/i);
    }
  });

  it('warns when field missing on source', async () => {
    const specs = parseFields('Account.Name');
    const field = { name: 'Name' };
    const source = {
      describe: async () => ({ fields: [] }),
    } as unknown as Connection;
    const target = {
      describe: async () => ({ fields: [field] }),
    } as unknown as Connection;

    const r = await validateFieldMetadata(source, target, specs);
    expect(r.warnings.length).to.be.greaterThan(0);
  });
});
