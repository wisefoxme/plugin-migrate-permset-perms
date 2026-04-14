import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect } from 'chai';

import { applyOperationsToLayoutXml } from '../../src/shared/layoutXmlApply.js';
import {
  behaviorForField,
  findFieldInDetailSections,
  parseLayoutXml,
  removeFieldFromLayoutXml,
  upsertFieldInLayoutXml,
  verifyFieldAdjacentToReference,
} from '../../src/shared/layoutXml.js';

const here = dirname(fileURLToPath(import.meta.url));
const fixture = join(here, '../fixtures/sample-contact-layout.xml');

describe('layoutXml', () => {
  it('behaviorForField maps flags', () => {
    expect(behaviorForField(false, true)).to.equal('Required');
    expect(behaviorForField(true, false)).to.equal('Readonly');
    expect(behaviorForField(false, false)).to.equal('Edit');
  });

  it('finds fields in fixture', async () => {
    const xml = await readFile(fixture, 'utf8');
    const parsed = parseLayoutXml(xml);
    const hit = findFieldInDetailSections(parsed, 'Email');
    expect(hit).to.not.equal(undefined);
    expect(hit!.itemIndex).to.equal(1);
  });

  it('upsertFieldInLayoutXml inserts at bottomOf reference', async () => {
    const xml = await readFile(fixture, 'utf8');
    const parsed = parseLayoutXml(xml);
    const r = upsertFieldInLayoutXml(parsed, 'Custom__c', 'Email', 'bottomOf', false, false);
    expect(r.modified).to.equal(true);
    expect(r.warning).to.equal(undefined);
    const order = findFieldInDetailSections(parsed, 'Custom__c');
    expect(order).to.not.equal(undefined);
    const email = findFieldInDetailSections(parsed, 'Email');
    expect(order!.itemIndex).to.equal(email!.itemIndex + 1);
  });

  it('verifyFieldAdjacentToReference passes after bottomOf upsert', async () => {
    const xml = await readFile(fixture, 'utf8');
    const parsed = parseLayoutXml(xml);
    upsertFieldInLayoutXml(parsed, 'Custom__c', 'Email', 'bottomOf', false, false);
    const v = verifyFieldAdjacentToReference(parsed, 'Custom__c', 'Email', 'bottomOf');
    expect(v.ok).to.equal(true);
    expect(v.message).to.include('below');
  });

  it('verifyFieldAdjacentToReference fails when fields are not adjacent', async () => {
    const xml = await readFile(fixture, 'utf8');
    const parsed = parseLayoutXml(xml);
    const v = verifyFieldAdjacentToReference(parsed, 'Name', 'Email', 'bottomOf');
    expect(v.ok).to.equal(false);
    expect(v.message).to.include('Expected');
  });

  it('verifyFieldAdjacentToReference fails when target missing', async () => {
    const xml = await readFile(fixture, 'utf8');
    const parsed = parseLayoutXml(xml);
    const v = verifyFieldAdjacentToReference(parsed, 'Missing__c', 'Email', 'bottomOf');
    expect(v.ok).to.equal(false);
    expect(v.message).to.include('Target field');
  });

  it('warns when reference missing', async () => {
    const xml = await readFile(fixture, 'utf8');
    const parsed = parseLayoutXml(xml);
    const r = upsertFieldInLayoutXml(parsed, 'Custom__c', 'DoesNotExist__c', 'topOf', false, false);
    expect(r.modified).to.equal(false);
    expect(r.warning).to.include('not found');
  });

  it('removeFieldFromLayoutXml removes field', async () => {
    const xml = await readFile(fixture, 'utf8');
    const parsed = parseLayoutXml(xml);
    const changed = removeFieldFromLayoutXml(parsed, 'Email');
    expect(changed).to.equal(true);
    expect(findFieldInDetailSections(parsed, 'Email')).to.equal(undefined);
  });

  it('applyOperationsToLayoutXml runs upsert then remove', async () => {
    const xml = await readFile(fixture, 'utf8');
    const {
      xml: out,
      modified,
      warnings,
    } = applyOperationsToLayoutXml(xml, [
      {
        kind: 'upsert',
        fieldApiName: 'Custom__c',
        referenceFieldApiName: 'Name',
        at: 'bottomOf',
        readOnly: false,
        required: false,
      },
      { kind: 'remove', fieldApiName: 'Email' },
    ]);
    expect(modified).to.equal(true);
    expect(warnings.length).to.equal(0);
    const parsed = parseLayoutXml(out);
    expect(findFieldInDetailSections(parsed, 'Custom__c')).to.not.equal(undefined);
    expect(findFieldInDetailSections(parsed, 'Email')).to.equal(undefined);
  });
});
