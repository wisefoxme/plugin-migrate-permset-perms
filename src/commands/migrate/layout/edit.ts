/**
 * CLI: `sf migrate layout edit` — YAML or flags to add/remove fields on page layouts.
 */

import { Messages, Org } from '@salesforce/core';
import { SfCommand, Flags } from '@salesforce/sf-plugins-core';

import {
  buildLayoutPlanFromCli,
  buildLayoutPlanFromYaml,
  splitCanonicalField,
} from '../../../shared/layoutCommandPlan.js';
import { runLayoutMetadataEdit } from '../../../shared/layoutEditRun.js';

Messages.importMessagesDirectoryFromMetaUrl(import.meta.url);
const messages = Messages.loadMessages('@salesforce/plugin-migrate-permset-perms', 'migrate.layout.edit');

export type MigrateLayoutEditResult = {
  targetOrg: string;
  username: string;
  layoutsProcessed: number;
  layoutsModified: number;
  layoutsSkipped: number;
  warnings: string[];
  deployId?: string;
};

type LayoutEditMode =
  | { kind: 'yaml'; path: string }
  | {
      kind: 'cli';
      field: string;
      remove: boolean;
      atTopOf: string | undefined;
      atBottomOf: string | undefined;
      layouts: string[] | undefined;
      readOnly: boolean;
      required: boolean;
    };

function resolveLayoutEditMode(flags: {
  file?: string;
  field?: string;
  remove?: boolean;
  'at-top-of'?: string;
  'at-bottom-of'?: string;
  layouts?: string[];
  'read-only'?: boolean;
  required?: boolean;
}): LayoutEditMode {
  const hasFile = Boolean(flags.file);
  const hasSingleOp =
    Boolean(flags.field) ||
    Boolean(flags.remove) ||
    Boolean(flags['at-top-of']) ||
    Boolean(flags['at-bottom-of']) ||
    flags['read-only'] !== undefined ||
    flags.required !== undefined;

  if (hasFile && hasSingleOp) {
    throw messages.createError('errors.FlagsConflict');
  }
  if (!hasFile && !flags.field) {
    throw messages.createError('errors.FieldRequired');
  }

  if (!hasFile) {
    const posCount = [flags.remove, flags['at-top-of'], flags['at-bottom-of']].filter(Boolean).length;
    if (posCount !== 1) {
      throw messages.createError('errors.PositionRequired');
    }
  }

  if (hasFile && flags.file) {
    return { kind: 'yaml', path: flags.file };
  }

  return {
    kind: 'cli',
    field: flags.field!,
    remove: Boolean(flags.remove),
    atTopOf: flags['at-top-of'],
    atBottomOf: flags['at-bottom-of'],
    layouts: flags.layouts,
    readOnly: flags['read-only'] === true,
    required: flags.required === true,
  };
}

export default class MigrateLayoutEdit extends SfCommand<MigrateLayoutEditResult> {
  public static readonly summary = messages.getMessage('summary');
  public static readonly description = messages.getMessage('description');
  public static readonly examples = messages.getMessages('examples');

  public static readonly flags = {
    ...SfCommand.baseFlags,
    file: Flags.string({
      char: 'f',
      summary: messages.getMessage('flags.file.summary'),
    }),
    'target-org': Flags.string({
      char: 't',
      required: true,
      summary: messages.getMessage('flags.target-org.summary'),
    }),
    field: Flags.string({
      summary: messages.getMessage('flags.field.summary'),
    }),
    remove: Flags.boolean({
      summary: messages.getMessage('flags.remove.summary'),
    }),
    'at-top-of': Flags.string({
      summary: messages.getMessage('flags.at-top-of.summary'),
    }),
    'at-bottom-of': Flags.string({
      summary: messages.getMessage('flags.at-bottom-of.summary'),
    }),
    layouts: Flags.string({
      multiple: true,
      summary: messages.getMessage('flags.layouts.summary'),
    }),
    'read-only': Flags.boolean({
      allowNo: true,
      summary: messages.getMessage('flags.read-only.summary'),
    }),
    required: Flags.boolean({
      allowNo: true,
      summary: messages.getMessage('flags.required.summary'),
    }),
    'api-version': Flags.orgApiVersion(),
  };

  public async run(): Promise<MigrateLayoutEditResult> {
    const { flags } = await this.parse(MigrateLayoutEdit);
    const mode = resolveLayoutEditMode(flags);

    const org = await Org.create({ aliasOrUsername: flags['target-org'] });
    const username = org.getUsername() ?? flags['target-org'];
    const conn = org.getConnection(flags['api-version']);

    let plan;
    if (mode.kind === 'yaml') {
      plan = await buildLayoutPlanFromYaml(conn, mode.path);
    } else {
      const fieldSpec = splitCanonicalField(mode.field);
      let referenceFieldApiName: string | undefined;
      let at: 'topOf' | 'bottomOf' | undefined;
      if (!mode.remove) {
        const refRaw = mode.atTopOf ?? mode.atBottomOf;
        const refSpec = splitCanonicalField(refRaw!);
        if (refSpec.objectApiName !== fieldSpec.objectApiName) {
          throw messages.createError('errors.ObjectMismatch');
        }
        referenceFieldApiName = refSpec.fieldApiName;
        at = mode.atTopOf ? 'topOf' : 'bottomOf';
      }
      plan = await buildLayoutPlanFromCli(conn, {
        objectApiName: fieldSpec.objectApiName,
        fieldApiName: fieldSpec.fieldApiName,
        remove: mode.remove,
        referenceFieldApiName,
        at,
        layouts: mode.layouts,
        readOnly: mode.readOnly,
        required: mode.required,
      });
    }

    if (plan.size === 0) {
      throw messages.createError('errors.EmptyPlan');
    }

    const stats = await runLayoutMetadataEdit({
      username,
      plan,
      apiVersion: flags['api-version'],
    });

    for (const w of stats.warnings) {
      this.warn(w);
    }

    if (!this.jsonEnabled()) {
      this.logSuccess(
        `Layouts processed: ${stats.layoutsProcessed}, modified: ${stats.layoutsModified}, skipped: ${stats.layoutsSkipped}.` +
          (stats.deployId ? ` Deploy Id: ${stats.deployId}` : ' No deploy (no XML changes).')
      );
    }

    return {
      targetOrg: flags['target-org'],
      username,
      layoutsProcessed: stats.layoutsProcessed,
      layoutsModified: stats.layoutsModified,
      layoutsSkipped: stats.layoutsSkipped,
      warnings: stats.warnings,
      deployId: stats.deployId,
    };
  }
}
