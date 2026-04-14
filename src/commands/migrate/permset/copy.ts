/**
 * CLI: `sf migrate permset copy` — validates orgs and metadata, then delegates to `syncPermissionSets`.
 */

import { Messages, Org, SfError } from '@salesforce/core';
import { SfCommand, Flags } from '@salesforce/sf-plugins-core';
import { expandPermWildcards } from '../../../shared/expandPermWildcards.js';
import { parsePerms } from '../../../shared/fields.js';
import { validatePermMetadata } from '../../../shared/metadata.js';
import type { FieldNameCache } from '../../../shared/toolingSchema.js';
import { syncPermissionSets, type SyncResult } from '../../../shared/syncPermissions.js';

Messages.importMessagesDirectoryFromMetaUrl(import.meta.url);
const messages = Messages.loadMessages('@salesforce/plugin-migrate-permset-perms', 'migrate.permset.copy');

export default class MigratePermsetCopy extends SfCommand<SyncResult> {
  public static readonly summary = messages.getMessage('summary');
  public static readonly description = messages.getMessage('description');
  public static readonly examples = messages.getMessages('examples');

  public static readonly flags = {
    ...SfCommand.baseFlags,
    'source-org': Flags.string({
      char: 's',
      required: true,
      summary: messages.getMessage('flags.source-org.summary'),
    }),
    'target-org': Flags.string({
      char: 't',
      required: true,
      summary: messages.getMessage('flags.target-org.summary'),
    }),
    perms: Flags.string({
      char: 'p',
      required: true,
      summary: messages.getMessage('flags.perms.summary'),
    }),
    'include-profile-owned': Flags.boolean({
      summary: messages.getMessage('flags.include-profile-owned.summary'),
    }),
    strict: Flags.boolean({
      summary: messages.getMessage('flags.strict.summary'),
    }),
    'api-version': Flags.orgApiVersion(),
  };

  public async run(): Promise<SyncResult> {
    const { flags } = await this.parse(MigratePermsetCopy);

    // 1) Parse --perms; 2) resolve orgs; 3) Tooling schema validation; 4) sync on target.
    let specs;
    try {
      specs = parsePerms(flags.perms);
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e));
      throw new SfError(err.message, 'InvalidPerms');
    }

    if (specs.length === 0) {
      throw messages.createError('errors.EmptyPerms');
    }

    const sourceOrg = await Org.create({ aliasOrUsername: flags['source-org'] });
    const targetOrg = await Org.create({ aliasOrUsername: flags['target-org'] });
    const sourceUsername = sourceOrg.getUsername();
    const targetUsername = targetOrg.getUsername();
    if (sourceUsername === targetUsername) {
      throw messages.createError('errors.SameOrg');
    }

    const source = sourceOrg.getConnection(flags['api-version']);
    const target = targetOrg.getConnection(flags['api-version']);

    const sourceFieldCache: FieldNameCache = new Map();
    const targetFieldCache: FieldNameCache = new Map();

    let expanded;
    try {
      expanded = await expandPermWildcards(source, specs, sourceFieldCache);
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e));
      throw new SfError(err.message, 'WildcardExpandError');
    }

    if (expanded.length === 0) {
      throw messages.createError('errors.EmptyPerms');
    }

    const { warnings: metaWarnings, specs: validatedSpecs } = await validatePermMetadata(source, target, expanded, {
      sourceFieldCache,
      targetFieldCache,
      strict: Boolean(flags.strict),
    });

    if (validatedSpecs.length === 0) {
      throw messages.createError('errors.NoSpecsRemain');
    }

    this.log(messages.getMessage('info.start', [String(validatedSpecs.length)]));

    const profileOwned = Boolean(flags['include-profile-owned']);
    const result = await syncPermissionSets(source, target, validatedSpecs, profileOwned, metaWarnings);

    if (result.skippedPermissionSets.length > 0) {
      this.warn(messages.getMessage('info.skippedPs', [String(result.skippedPermissionSets.length)]));
    }

    if (!this.jsonEnabled()) {
      this.logSuccess(
        messages.getMessage('info.done', [
          String(result.fieldPermissions.inserted),
          String(result.fieldPermissions.updated),
          String(result.fieldPermissions.deleted),
          String(result.objectPermissions.inserted),
          String(result.objectPermissions.updated),
          String(result.objectPermissions.deleted),
        ])
      );
    }

    return result;
  }
}
