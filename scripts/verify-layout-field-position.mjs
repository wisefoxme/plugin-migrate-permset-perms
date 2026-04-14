#!/usr/bin/env node
/**
 * Verify field order in a retrieved Layout .layout-meta.xml (post-deploy check).
 *
 * Usage (after `yarn compile`):
 *   node scripts/verify-layout-field-position.mjs <path-to.layout-meta.xml> <targetField> <referenceField> <topOf|bottomOf>
 *
 * Example:
 *   node scripts/verify-layout-field-position.mjs ./unpackaged/layouts/Account-Account\ Layout.layout-meta.xml Type Name bottomOf
 */

import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { parseLayoutXml, verifyFieldAdjacentToReference } = await import(join(root, 'lib/shared/layoutXml.js'));

const [, , xmlPath, targetField, referenceField, atRaw] = process.argv;
if (!xmlPath || !targetField || !referenceField || !atRaw) {
  console.error(
    'Usage: node scripts/verify-layout-field-position.mjs <layout-meta.xml> <targetField> <referenceField> <topOf|bottomOf>'
  );
  process.exit(2);
}
const at = atRaw === 'topOf' || atRaw === 'bottomOf' ? atRaw : null;
if (!at) {
  console.error('Last argument must be topOf or bottomOf');
  process.exit(2);
}

const xml = await readFile(xmlPath, 'utf8');
const parsed = parseLayoutXml(xml);
const { ok, message } = verifyFieldAdjacentToReference(parsed, targetField, referenceField, at);
console.log(message);
process.exit(ok ? 0 : 1);
