import { expect } from 'chai';
import MigrateLayoutEdit from '../../../../src/commands/migrate/layout/edit.js';

describe('migrate layout edit', () => {
  it('exposes summary and flags', () => {
    expect(MigrateLayoutEdit.summary).to.be.a('string').and.not.empty;
    expect(MigrateLayoutEdit.flags).to.have.property('target-org');
    expect(MigrateLayoutEdit.flags).to.have.property('file');
    expect(MigrateLayoutEdit.flags).to.have.property('field');
    expect(MigrateLayoutEdit.flags).to.have.property('remove');
  });
});
