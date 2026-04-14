/**
 * CLI: `sf migrate permset assign` — YAML-driven FieldPermissions upsert/remove on one or more orgs.
 */

import { readFile } from 'node:fs/promises';

import { Messages, Org, SfError } from '@salesforce/core';
import { SfCommand, Flags } from '@salesforce/sf-plugins-core';
import { parseAssignSpecYaml } from '../../../shared/assignSpec.js';
import { applyAssignSpec } from '../../../shared/applyAssignSpec.js';
import { validateAssignMetadata } from '../../../shared/metadata.js';
import type { FieldNameCache } from '../../../shared/toolingSchema.js';
import type { SyncResult } from '../../../shared/syncPermissions.js';

Messages.importMessagesDirectoryFromMetaUrl(import.meta.url);
const messages = Messages.loadMessages('@salesforce/plugin-migrate-permset-perms', 'migrate.permset.assign');

/** JSON aggregate when one or more `--target-org` values are used. */
export type MigratePermsetAssignResult = {
  results: Array<{ targetOrg: string; username: string; result: SyncResult }>;
  warnings: string[];
};

export default class MigratePermsetAssign extends SfCommand<MigratePermsetAssignResult> {
  public static readonly summary = messages.getMessage('summary');
  public static readonly description = messages.getMessage('description');
  public static readonly examples = messages.getMessages('examples');

  public static readonly flags = {
    ...SfCommand.baseFlags,
    file: Flags.string({
      char: 'f',
      required: true,
      summary: messages.getMessage('flags.file.summary'),
    }),
    'target-org': Flags.string({
      char: 't',
      required: true,
      multiple: true,
      summary: messages.getMessage('flags.target-org.summary'),
    }),
    'include-profile-owned': Flags.boolean({
      summary: messages.getMessage('flags.include-profile-owned.summary'),
    }),
    strict: Flags.boolean({
      summary: messages.getMessage('flags.strict.summary'),
    }),
    'api-version': Flags.orgApiVersion(),
  };

  public async run(): Promise<MigratePermsetAssignResult> {
    const { flags } = await this.parse(MigratePermsetAssign);

    let yamlText: string;
    try {
      yamlText = await readFile(flags.file, 'utf8');
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e));
      throw new SfError(`Could not read file "${flags.file}": ${err.message}`, 'AssignFileReadError');
    }

    let parsed;
    try {
      parsed = parseAssignSpecYaml(yamlText);
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e));
      throw new SfError(err.message, 'InvalidAssignYaml');
    }

    if (parsed.upsert.size === 0 && parsed.remove.size === 0) {
      throw messages.createError('errors.EmptySpec');
    }

    const targets = flags['target-org'];
    if (!Array.isArray(targets) || targets.length === 0) {
      throw new SfError('Provide at least one --target-org.', 'AssignTargetsRequired');
    }
    this.log(messages.getMessage('info.start', [String(targets.length)]));

    const results: MigratePermsetAssignResult['results'] = [];
    const allWarnings: string[] = [];
    const targetFieldCache: FieldNameCache = new Map();

    /* Sequential: each target may run heavy Tooling + DML; avoids overlapping API limits. */
    /* eslint-disable no-await-in-loop -- per-org apply */
    for (const alias of targets) {
      const org = await Org.create({ aliasOrUsername: alias });
      const username = org.getUsername() ?? alias;
      const conn = org.getConnection(flags['api-version']);

      const { warnings: metaWarnings, validCanonicalFields } = await validateAssignMetadata(
        conn,
        parsed.canonicalFields,
        { strict: Boolean(flags.strict), targetFieldCache }
      );

      allWarnings.push(...metaWarnings);

      const profileOwned = Boolean(flags['include-profile-owned']);
      const result = await applyAssignSpec(conn, parsed, validCanonicalFields, profileOwned, metaWarnings);

      allWarnings.push(...result.warnings);
      results.push({ targetOrg: alias, username, result });

      if (result.skippedPermissionSets.length > 0) {
        this.warn(messages.getMessage('info.skippedPs', [username, String(result.skippedPermissionSets.length)]));
      }

      if (!this.jsonEnabled()) {
        this.logSuccess(
          messages.getMessage('info.done', [
            username,
            String(result.fieldPermissions.inserted),
            String(result.fieldPermissions.updated),
            String(result.fieldPermissions.deleted),
            String(result.objectPermissions.inserted),
            String(result.objectPermissions.updated),
            String(result.objectPermissions.deleted),
          ])
        );
      }
    }
    /* eslint-enable no-await-in-loop */

    return { results, warnings: allWarnings };
  }
}
