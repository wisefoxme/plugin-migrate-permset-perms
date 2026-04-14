import { expect } from 'chai';
import type { Connection } from '@salesforce/core';
import { parsePerms } from '../../src/shared/fields.js';
import { validateAssignMetadata, validatePermMetadata } from '../../src/shared/metadata.js';

/** Mocks Tooling EntityDefinition + FieldDefinition responses per SOQL. */
function connWithTooling(handlers: { entity?: boolean; fields?: Array<{ QualifiedApiName: string }> }): Connection {
  return {
    autoFetchQuery: async (soql: string, opts?: { tooling?: boolean }) => {
      expect(opts?.tooling).to.equal(true);
      // FieldDefinition queries also reference EntityDefinition in the WHERE clause — branch on FROM.
      if (soql.includes('FROM FieldDefinition')) {
        return { records: handlers.fields ?? [] };
      }
      if (soql.includes('FROM EntityDefinition')) {
        return { records: handlers.entity === false ? [] : [{ DurableId: 'ed1' }] };
      }
      return { records: [] };
    },
  } as unknown as Connection;
}

describe('validatePermMetadata', () => {
  it('throws when field is missing on target', async () => {
    const specs = parsePerms('Account.Name');
    const source = connWithTooling({
      fields: [{ QualifiedApiName: 'Name' }],
    });
    const target = connWithTooling({
      fields: [],
    });

    try {
      await validatePermMetadata(source, target, specs, { strict: true });
      expect.fail('expected rejection');
    } catch (e) {
      expect((e as Error).message).to.match(/target org/i);
    }
  });

  it('skips fields missing on the target when not strict', async () => {
    const specs = parsePerms('Account.Name,Account.Phone');
    const source = connWithTooling({
      fields: [{ QualifiedApiName: 'Name' }, { QualifiedApiName: 'Phone' }],
    });
    const target = connWithTooling({
      fields: [{ QualifiedApiName: 'Name' }],
    });

    const r = await validatePermMetadata(source, target, specs, { strict: false });
    expect(r.specs).to.have.length(1);
    expect(r.specs[0]).to.include({ kind: 'field', canonicalField: 'Account.Name' });
    expect(r.warnings.some((w) => /Phone.*target org/i.test(w))).to.equal(true);
  });

  it('warns when field missing on source', async () => {
    const specs = parsePerms('Account.Name');
    const source = connWithTooling({
      fields: [],
    });
    const target = connWithTooling({
      fields: [{ QualifiedApiName: 'Name' }],
    });

    const r = await validatePermMetadata(source, target, specs);
    expect(r.warnings.length).to.be.greaterThan(0);
    expect(r.specs).to.have.length(1);
  });

  it('validates object-only tokens with EntityDefinition', async () => {
    const specs = parsePerms('Account');
    const source = connWithTooling({ entity: true });
    const target = connWithTooling({ entity: true });

    const r = await validatePermMetadata(source, target, specs);
    expect(r.warnings).to.deep.equal([]);
    expect(r.specs).to.have.length(1);
  });
});

describe('validateAssignMetadata', () => {
  it('returns valid canonical fields on the target when metadata exists', async () => {
    const target = connWithTooling({
      fields: [{ QualifiedApiName: 'Name' }],
    });
    const r = await validateAssignMetadata(target, ['Account.Name'], { strict: true });
    expect(r.validCanonicalFields.has('Account.Name')).to.equal(true);
    expect(r.warnings).to.deep.equal([]);
  });

  it('skips fields missing on the target when not strict', async () => {
    const target = connWithTooling({
      fields: [{ QualifiedApiName: 'Name' }],
    });
    const r = await validateAssignMetadata(target, ['Account.Name', 'Account.Phone'], { strict: false });
    expect(r.validCanonicalFields.has('Account.Name')).to.equal(true);
    expect(r.validCanonicalFields.has('Account.Phone')).to.equal(false);
    expect(r.warnings.some((w) => /Phone.*target org/i.test(w))).to.equal(true);
  });

  it('validates object: pseudo keys with EntityDefinition only', async () => {
    const target = connWithTooling({ entity: true });
    const r = await validateAssignMetadata(target, ['object:Account'], { strict: true });
    expect(r.validCanonicalFields.has('object:Account')).to.equal(true);
  });
});
