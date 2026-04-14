import { expect } from 'chai';
import MigratePermsetAssign from '../../../../src/commands/migrate/permset/assign.js';

describe('migrate permset assign', () => {
  it('exposes summary and flags', () => {
    expect(MigratePermsetAssign.summary).to.be.a('string').and.not.empty;
    expect(MigratePermsetAssign.flags).to.have.property('file');
    expect(MigratePermsetAssign.flags).to.have.property('target-org');
    expect(MigratePermsetAssign.flags).to.have.property('strict');
  });
});
