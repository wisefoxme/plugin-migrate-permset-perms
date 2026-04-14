/**
 * Build per-layout operation maps for `migrate layout edit` (YAML file or CLI flags).
 */

import { readFile } from 'node:fs/promises';

import { SfError } from '@salesforce/core';

import { firstObjectFieldSeparator } from './fields.js';
import { expandYamlToPlan, filterLayoutsByCli } from './layoutEditRun.js';
import { parseLayoutSpecYaml } from './layoutSpec.js';
import { listLayoutFullNames } from './layoutTooling.js';
import type { LayoutFileOperation } from './layoutTypes.js';

export function splitCanonicalField(full: string): { objectApiName: string; fieldApiName: string } {
  const sep = firstObjectFieldSeparator(full);
  if (sep < 0) {
    throw new SfError(`Expected Object.Field form, got "${full}"`, 'InvalidField');
  }
  const objectApiName = full.slice(0, sep).trim();
  const fieldApiName = full.slice(sep + 1).trim();
  if (!objectApiName || !fieldApiName) {
    throw new SfError(`Invalid Object.Field "${full}"`, 'InvalidField');
  }
  return { objectApiName, fieldApiName };
}

export async function buildLayoutPlanFromYaml(
  conn: Parameters<typeof listLayoutFullNames>[0],
  filePath: string
): Promise<Map<string, LayoutFileOperation[]>> {
  let yamlText: string;
  try {
    yamlText = await readFile(filePath, 'utf8');
  } catch (e) {
    const err = e instanceof Error ? e : new Error(String(e));
    throw new SfError(`Could not read file "${filePath}": ${err.message}`, 'LayoutFileReadError');
  }

  let parsed;
  try {
    parsed = parseLayoutSpecYaml(yamlText);
  } catch (e) {
    const err = e instanceof Error ? e : new Error(String(e));
    throw new SfError(err.message, 'InvalidLayoutYaml');
  }

  if (parsed.upsert.length === 0 && parsed.remove.length === 0) {
    throw new SfError('Nothing to apply: upsert and remove are empty.', 'EmptyLayoutYaml');
  }

  const objects = new Set<string>();
  for (const u of parsed.upsert) {
    objects.add(u.objectApiName);
  }
  for (const r of parsed.remove) {
    objects.add(r.objectApiName);
  }

  const layoutsByObject = new Map<string, string[]>();
  /* eslint-disable no-await-in-loop -- one Tooling query per distinct object */
  for (const objectApiName of objects) {
    const names = await listLayoutFullNames(conn, objectApiName);
    layoutsByObject.set(objectApiName, names);
  }
  /* eslint-enable no-await-in-loop */

  return expandYamlToPlan(parsed, layoutsByObject);
}

export type CliLayoutPlanInput = {
  objectApiName: string;
  fieldApiName: string;
  remove: boolean;
  referenceFieldApiName: string | undefined;
  at: 'topOf' | 'bottomOf' | undefined;
  layouts: string[] | undefined;
  readOnly: boolean;
  required: boolean;
};

export async function buildLayoutPlanFromCli(
  conn: Parameters<typeof listLayoutFullNames>[0],
  input: CliLayoutPlanInput
): Promise<Map<string, LayoutFileOperation[]>> {
  const allNames = await listLayoutFullNames(conn, input.objectApiName);
  const layoutFilter = input.layouts && input.layouts.length > 0 ? input.layouts : undefined;
  const filtered = filterLayoutsByCli(allNames, layoutFilter);
  const plan = new Map<string, LayoutFileOperation[]>();

  if (input.remove) {
    for (const fn of filtered) {
      plan.set(fn, [{ kind: 'remove', fieldApiName: input.fieldApiName }]);
    }
    return plan;
  }

  const op: LayoutFileOperation = {
    kind: 'upsert',
    fieldApiName: input.fieldApiName,
    referenceFieldApiName: input.referenceFieldApiName!,
    at: input.at!,
    readOnly: input.readOnly,
    required: input.required,
  };
  for (const fn of filtered) {
    plan.set(fn, [op]);
  }
  return plan;
}
