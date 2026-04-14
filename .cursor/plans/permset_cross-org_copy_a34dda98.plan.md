---
name: Permset cross-org copy
overview: Implement a new `sf` command (under a `migrate permset` topic) that reads FieldPermissions and ObjectPermissions from a source org for user-specified `Object.Field` pairs, diffs them against a target org for matching Permission Sets (by DeveloperName + NamespacePrefix, excluding profile-owned sets by default), then applies inserts/updates/deletes on the target in a safe order—with metadata validation, unit-tested diff/parsing logic, and plugin housekeeping (messages, schemas, snapshots).
todos:
  - id: cli-command
    content: Add `migrate permset copy` command with org/fields flags, Messages, schema, wire org connections
    status: completed
  - id: shared-logic
    content: Implement field parsing, describe validation, SOQL queries with Parent filters, PS key matching
    status: completed
  - id: diff-apply
    content: Implement diff + ordered bulk insert/update/delete for FieldPermissions and ObjectPermissions
    status: completed
  - id: tests
    content: Unit tests for parse/diff/apply edge cases; maintain coverage >80%; update/remove hello-world tests
    status: completed
  - id: housekeeping
    content: Update command-snapshot.json, package.json oclif topics, README commands section; remove obsolete hello artifacts if dropped
    status: completed
isProject: false
---

# Cross-org Permission Set FLS/Object permission sync

## Scope and CLI contract

- **Command**: e.g. `sf migrate permset copy` (exact path: [`src/commands/migrate/permset/copy.ts`](src/commands/migrate/permset/copy.ts) with oclif id `migrate:permset:copy`), aligned with package name and [`package.json`](package.json) `oclif.topics`.
- **Flags**:
  - `--source-org` / `--target-org`: required org aliases (use [`Flags.requiredOrg`](https://github.com/salesforcecli/sf-plugins-core) twice with distinct `name` / `char` options so both resolve to `Org` instances via `this.orgGroups` / `SfCommand` patterns).
  - `--fields`: required string (comma-separated). Accept both `Object.Field` and `Object:Field` and normalize to API names (trim, validate non-empty).
  - `--include-profile-owned`: boolean, default `false`. When `false`, all SOQL and Permission Set resolution must filter `PermissionSet.IsOwnedByProfile = false` (see [PermissionSet](https://developer.salesforce.com/docs/atlas.en-us.object_reference.meta/object_reference/sforce_api_objects_permissionset.htm)).
- **JSON**: return a structured result type (counts of inserted/updated/deleted FieldPermissions and ObjectPermissions; lists of skipped permission sets or warnings) suitable for [`schemas/`](schemas/) and `--json` consumers.

## Salesforce data model and queries

- **FieldPermissions** ([ref](https://developer.salesforce.com/docs/atlas.en-us.object_reference.meta/object_reference/sforce_api_objects_fieldpermissions.htm)): key rows by `(ParentId, SobjectType, Field)`; compare `PermissionsRead`, `PermissionsEdit`.
- **ObjectPermissions** ([ref](https://developer.salesforce.com/docs/atlas.en-us.object_reference.meta/object_reference/sforce_api_objects_objectpermissions.htm)): key rows by `(ParentId, SobjectType)`; compare all relevant boolean `Permissions*` columns returned by the describe or a fixed allowlist (read/edit/create/delete/viewAll/modifyAll, etc.) so “read → read/write” and revokes work for object-level settings too.

**Query strategy (both orgs, same shape):**

1. **Metadata guard (step 1 in your workflow):** For each distinct object from `--fields`, call `describeSObject` on **source and target** connections ([`Connection.describe`](https://developer.salesforce.com/docs/atlas.en-us.api_meta.meta/api_meta/meta_describesobject.htm) via `@salesforce/core`). Fail fast with a clear error if the object or field is missing on the **target** (and optionally warn if missing on source). This satisfies “target org should have the objects and fields mentioned.”

2. **Discover relevant permission sets from source:** SOQL `FieldPermissions` filtered by:

   - `Field IN (...)` (full names like `MyObject__c.Field__c`)
   - `Parent.IsOwnedByProfile = false` unless `--include-profile-owned`
   - Optionally `SobjectType IN (...)` for tighter filters
     Include subquery or relationship fields: `ParentId`, `Parent.DeveloperName`, `Parent.NamespacePrefix` (and `Id`, `SobjectType`, `Field`, `PermissionsRead`, `PermissionsEdit`).

3. **Object permissions for the same objects:** For the set of `ParentId` values found on the source for those field rows **and** for each `SobjectType` implied by `--fields`, query `ObjectPermissions` with the same `ParentId` scope and `SobjectType IN (...)`. If the source has no field rows but you still need object-only sync, the minimal interpretation is: still sync **ObjectPermissions** for every `SobjectType` appearing in `--fields`, scoped to permission sets that had at least one matching **FieldPermission** on the source; document that object-level rows are only synced for PS that already grant FLS on those fields in the source (avoids touching unrelated PS). _Alternative_ (broader): sync object perms for all PS that have any ObjectPermission on that SobjectType—much noisier; the plan assumes the narrower, field-driven PS discovery unless you prefer otherwise.

4. **Permission set matching (step 3):** Build a composite key `namespacePrefix|developerName` (normalize null/undefined namespace). Load target `PermissionSet` records for those keys with the same `IsOwnedByProfile` filter. **Source-only PS**: no target row → **skip** all operations for that PS (log + JSON warning; do not fail the whole run). **Target-only PS** are irrelevant because source is the truth for keys we care about.

## Diff and apply (steps 4–5)

- **Normalize** query results into maps:
  - Field: key = `(psKey, SobjectType, Field)` → booleans + source/target `Id` when present.
  - Object: key = `(psKey, SobjectType)` → all compared booleans + `Id`.
- **Compute operations** (source is truth):
  - **Insert**: key present in source, absent in target, and target has matching `PermissionSet`.
  - **Update**: key in both, any compared field differs.
  - **Delete**: key in target, absent in source (for PS keys that exist in both orgs only).
- **Apply order** (important Salesforce constraint: field security generally expects object permissions to exist before field permissions; revokes are the inverse):
  1. Inserts: **ObjectPermissions** first, then **FieldPermissions**.
  2. Updates: same order (object then field) or field-only/object-only as needed per row type.
  3. Deletes: **FieldPermissions** first, then **ObjectPermissions**.

Use bulk-friendly APIs: `connection.sobject('FieldPermissions').create/update/destroy` in batches (Composite Collections or parallel chunks with reasonable batch size) to stay within limits; handle `MULTIPLE_ERRORS` and surface partial failures in JSON.

## Code layout (new files)

| Area                     | Location                                                                                                                 |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| CLI entry                | [`src/commands/migrate/permset/copy.ts`](src/commands/migrate/permset/copy.ts)                                           |
| Parse/normalize fields   | `src/shared/fields.ts`                                                                                                   |
| Describe validation      | `src/shared/metadata.ts`                                                                                                 |
| SOQL + queryMore helpers | `src/shared/queries.ts`                                                                                                  |
| Diff + apply             | `src/shared/syncPermissions.ts` (or split `diff.ts` / `apply.ts`)                                                        |
| Messages                 | [`messages/migrate.permset.copy.md`](messages/migrate.permset.copy.md) (or similar) per [README](README.md) i18n pattern |
| JSON schema              | [`schemas/migrate-permset-copy.json`](schemas/migrate-permset-copy.json)                                                 |

## Tests and quality gates

- **Unit tests** (no live org): `parseFields`, `buildPermissionSetKey`, diff logic (insert/update/delete matrices), and skip-when-no-target-PS—using fixtures. Target **&gt;80%** coverage on new code per your rule; the template README suggests **95%** for upstream PRs—aim high on `src/shared/*`.
- **Remove or repurpose** [`src/commands/hello/world.ts`](src/commands/hello/world.ts) and its tests/snapshot/schema: either delete the hello command entirely and clean `command-snapshot.json`, `oclif` topics, and README “commands” section, or keep it temporarily—prefer **removing** to avoid duplicate maintenance, updating [`command-snapshot.json`](command-snapshot.json) and [`test/deprecation-policy` inputs](package.json) accordingly.
- **NUT** ([`test/commands/hello/world.nut.ts`](test/commands/hello/world.nut.ts)): replace with an optional stub or org-dependent NUT only if you have scratch org auth in CI; otherwise rely on unit tests + manual verification (`sf plugins link .`).

## Documentation

- Update [`README.md`](README.md) “Commands” section (replace hello-world content): usage, examples matching your `--fields` format, `--include-profile-owned`, and a short **Limitations** note (matching PS by DeveloperName/namespace; dependency order object vs field; governor limits).
- Document any Salesforce quirk discovered during implementation (e.g. object vs field ordering) in README per your project rule.

## Mermaid: high-level flow

```mermaid
flowchart LR
  parse[Parse fields]
  meta[Describe objects source and target]
  srcQ[Query source Field and Object perms]
  match[Resolve PermissionSet keys on target]
  diff[Diff maps]
  apply[Apply insert update delete]
  parse --> meta --> srcQ --> match --> diff --> apply
```
