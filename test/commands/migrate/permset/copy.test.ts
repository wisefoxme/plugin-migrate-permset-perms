import { expect } from 'chai';
import MigratePermsetCopy from '../../../../src/commands/migrate/permset/copy.js';

describe('migrate permset copy', () => {
  it('exposes summary and flags', () => {
    expect(MigratePermsetCopy.summary).to.be.a('string').and.not.empty;
    expect(MigratePermsetCopy.flags).to.have.property('fields');
    expect(MigratePermsetCopy.flags).to.have.property('source-org');
    expect(MigratePermsetCopy.flags).to.have.property('target-org');
  });
});
