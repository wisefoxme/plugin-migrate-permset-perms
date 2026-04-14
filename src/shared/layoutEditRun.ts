/**
 * Retrieve Layout metadata, apply field add/remove edits, deploy when needed.
 */

import { readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { SfError } from '@salesforce/core';
import { ComponentSet, ComponentSetBuilder } from '@salesforce/source-deploy-retrieve';

import { layoutMatchesAnyPattern } from './layoutSpec.js';
import type { ParsedLayoutSpec } from './layoutSpec.js';
import type { LayoutFileOperation } from './layoutTypes.js';
import { applyOperationsToLayoutXml } from './layoutXmlApply.js';
import { formatMetadataDeployFailure, formatMetadataRetrieveFailure } from './metadataDeployFormat.js';

export type { LayoutFileOperation } from './layoutTypes.js';

export type LayoutEditStats = {
  layoutsProcessed: number;
  layoutsModified: number;
  layoutsSkipped: number;
  warnings: string[];
  deployId?: string;
};

/** Expand YAML entries into per-layout operation lists (layouts must already match org + filters). */
export function expandYamlToPlan(
  spec: ParsedLayoutSpec,
  layoutsByObject: Map<string, string[]>
): Map<string, LayoutFileOperation[]> {
  const plan = new Map<string, LayoutFileOperation[]>();

  for (const u of spec.upsert) {
    const candidates = layoutsByObject.get(u.objectApiName) ?? [];
    const names = candidates.filter((fn) => layoutMatchesAnyPattern(fn, u.where));
    for (const layoutName of names) {
      const list = plan.get(layoutName) ?? [];
      for (const loc of u.locations) {
        list.push({
          kind: 'upsert',
          fieldApiName: u.fieldApiName,
          referenceFieldApiName: loc.referenceField,
          at: loc.at,
          readOnly: loc.readOnly,
          required: loc.required,
        });
      }
      plan.set(layoutName, list);
    }
  }

  for (const r of spec.remove) {
    const candidates = layoutsByObject.get(r.objectApiName) ?? [];
    const names = candidates.filter((fn) => layoutMatchesAnyPattern(fn, r.where));
    for (const layoutName of names) {
      const list = plan.get(layoutName) ?? [];
      list.push({ kind: 'remove', fieldApiName: r.fieldApiName });
      plan.set(layoutName, list);
    }
  }

  return plan;
}

export function filterLayoutsByCli(layoutNames: string[], cliLayouts: string[] | undefined): string[] {
  if (!cliLayouts || cliLayouts.length === 0) {
    return layoutNames;
  }
  const allowed = new Set(cliLayouts);
  return layoutNames.filter((n) => allowed.has(n));
}

async function collectLayoutXmlPaths(root: string): Promise<string[]> {
  const out: string[] = [];
  async function walk(dir: string): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const ent of entries) {
      const p = join(dir, ent.name);
      if (ent.isDirectory()) {
        /* eslint-disable-next-line no-await-in-loop -- depth-first walk */
        await walk(p);
      } else if (ent.name.endsWith('.layout-meta.xml')) {
        out.push(p);
      }
    }
  }
  await walk(root);
  return out;
}

function layoutFullNameFromPath(filePath: string): string {
  const base = filePath.split(/[/\\]/).pop() ?? '';
  return base.replace(/\.layout-meta\.xml$/i, '');
}

/**
 * Retrieve layouts, apply operations per layout, deploy if anything changed.
 */
export async function runLayoutMetadataEdit(params: {
  username: string;
  plan: Map<string, LayoutFileOperation[]>;
  apiVersion?: string;
}): Promise<LayoutEditStats> {
  const { username, plan, apiVersion } = params;
  const warnings: string[] = [];
  let layoutsProcessed = 0;
  let layoutsModified = 0;
  let layoutsSkipped = 0;
  let deployId: string | undefined;

  const layoutFullNames = [...plan.keys()].sort();
  if (layoutFullNames.length === 0) {
    return { layoutsProcessed: 0, layoutsModified: 0, layoutsSkipped: 0, warnings };
  }

  const workDir = await mkdtemp(join(tmpdir(), 'sf-layout-edit-'));
  try {
    const metadataEntries = layoutFullNames.map((fn) => `Layout:${fn}`);
    const cs = await ComponentSetBuilder.build({
      metadata: {
        metadataEntries,
        directoryPaths: [workDir],
      },
      org: { username, exclude: [] },
      projectDir: workDir,
      apiversion: apiVersion,
    });

    const retrieve = await cs.retrieve({
      usernameOrConnection: username,
      output: workDir,
      merge: false,
    });
    const retrieveResult = await retrieve.pollStatus();
    if (!retrieveResult.response.success) {
      const msg = formatMetadataRetrieveFailure(retrieveResult.response as Record<string, unknown>);
      throw new SfError(`Layout retrieve failed: ${msg}`, 'LayoutRetrieveError');
    }

    const allPaths = await collectLayoutXmlPaths(workDir);
    const pathByFullName = new Map<string, string>();
    for (const p of allPaths) {
      pathByFullName.set(layoutFullNameFromPath(p), p);
    }

    const edits = await Promise.all(
      layoutFullNames.map(async (fullName) => {
        const ops = plan.get(fullName);
        if (!ops || ops.length === 0) {
          return { processed: 0, modified: 0, skipped: 0, warnings: [] as string[], fileModified: false };
        }
        const filePath = pathByFullName.get(fullName);
        if (!filePath) {
          return {
            processed: 1,
            modified: 0,
            skipped: 1,
            warnings: [`Layout file for "${fullName}" was not found in retrieve output; skipped.`],
            fileModified: false,
          };
        }

        const xml = await readFile(filePath, 'utf8');
        const upsertOps = ops.filter((o): o is Extract<LayoutFileOperation, { kind: 'upsert' }> => o.kind === 'upsert');
        const removeOps = ops.filter((o): o is Extract<LayoutFileOperation, { kind: 'remove' }> => o.kind === 'remove');
        const ordered: LayoutFileOperation[] = [...upsertOps, ...removeOps];

        const { xml: nextXml, modified, warnings: w } = applyOperationsToLayoutXml(xml, ordered);
        if (modified) {
          await writeFile(filePath, nextXml, 'utf8');
        }
        return {
          processed: 1,
          modified: modified ? 1 : 0,
          skipped: 0,
          warnings: w,
          fileModified: modified,
        };
      })
    );

    let anyFileModified = false;
    for (const e of edits) {
      layoutsProcessed += e.processed;
      layoutsModified += e.modified;
      layoutsSkipped += e.skipped;
      warnings.push(...e.warnings);
      if (e.fileModified) {
        anyFileModified = true;
      }
    }

    if (!anyFileModified) {
      return { layoutsProcessed, layoutsModified, layoutsSkipped, warnings };
    }

    const deploySet = ComponentSet.fromSource({ fsPaths: [workDir] });
    const deploy = await deploySet.deploy({ usernameOrConnection: username });
    const deployResult = await deploy.pollStatus();
    deployId = deployResult.response.id;
    if (!deployResult.response.success) {
      const msg = formatMetadataDeployFailure(deployResult.response as Record<string, unknown>);
      const idHint =
        deployId !== undefined && deployId !== null && String(deployId).length > 0
          ? ` Deploy Id: ${deployId} (see Setup → Deployment Status).`
          : '';
      throw new SfError(`Layout deploy failed: ${msg}.${idHint}`, 'LayoutDeployError');
    }

    return { layoutsProcessed, layoutsModified, layoutsSkipped, warnings, deployId };
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}
