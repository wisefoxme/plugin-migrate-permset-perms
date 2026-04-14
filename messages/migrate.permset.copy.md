# summary

Copy FieldPermissions and/or ObjectPermissions from a source org to a target org for matching permission sets.

# description

Provide one or more permission targets with `--perms`:

- **Object only** (e.g. `Account`) — syncs **ObjectPermissions** for that object (create/read/edit/delete, etc.). Does not read FieldPermissions for that token.
- **Field** (`Object.Field` or `Object:Field`, e.g. `Account.Name`) — syncs **FieldPermissions** for that field. Object-level permissions for that object are also synced for permission sets that have source field rows (narrow scope).
- **All fields on an object** (`Object.*` or `Object:*`) — expands to every field on that object that is **FLS-enabled** in metadata (Tooling **FieldDefinition** / `IsFlsEnabled` on the **source** org), then syncs FieldPermissions like individual field tokens. Wildcard expansion uses the Tooling API so the list does not depend on the user’s field visibility.

You may mix tokens in one command (e.g. `Account,Contact.Email` or `Contact.*`).

Queries FieldPermissions and ObjectPermissions on the source and target orgs as needed, matches permission sets by API name (PermissionSet.Name) and NamespacePrefix, computes the diff (source is the source of truth), then applies inserts, updates, and deletes on the target.

Wildcard expansion and preflight validation use the **Tooling API** (`FieldDefinition`, `EntityDefinition`) so object and field names come from org metadata; the running user must have Tooling access (e.g. View Setup and Configuration), not only FLS on the migrated fields.

By default, only permission sets with IsOwnedByProfile = false are considered. Use --include-profile-owned to include profile-owned (shadow) permission sets.

By default, fields (and objects) that are not present on the **target** org are **skipped** with a warning so the rest of the migration still runs. Use **--strict** to fail the command instead when anything in `--perms` is missing on the target.

# examples

- Copy FLS for two fields between aliases `org1` and `org2`:

  <%= config.bin %> <%= command.id %> --source-org org1 --target-org org2 --perms "Account.My_Field**c,Custom_Object**c.Other\_\_c"

- Object-level permissions for Account only, plus one field on Contact:

  <%= config.bin %> <%= command.id %> -s org1 -t org2 --perms "Account,Contact:Email\_\_c"

- Use colon separators and include profile-owned permission sets:

  <%= config.bin %> <%= command.id %> -s org1 -t org2 --perms "Object**c:Field**c" --include-profile-owned

- Sync all permissionable Contact fields (wildcard):

  <%= config.bin %> <%= command.id %> -s org1 -t org2 --perms "Contact.\*"

# flags.source-org.summary

Username or alias of the org to read permissions from.

# flags.target-org.summary

Username or alias of the org to update.

# flags.perms.summary

Comma-separated list: object API name for object-level permissions only; Object.Field or Object:Field for one field; Object._ or Object:_ for all FLS-enabled fields on that object (expanded using Tooling FieldDefinition on the source org).

# flags.include-profile-owned.summary

Include permission sets owned by profiles (IsOwnedByProfile = true).

# flags.strict.summary

Fail if any object or field from --perms is missing on the target org. When omitted, missing target fields/objects are skipped with warnings.

# errors.SourceOrgRequired

You must provide a source org username or alias with --source-org.

# errors.TargetOrgRequired

You must provide a target org username or alias with --target-org.

# errors.SameOrg

Source and target org must be different usernames.

# errors.EmptyPerms

Provide at least one object or field in --perms.

# errors.NoSpecsRemain

Nothing remains to sync after matching the target org (all targets were missing on the target). Broaden --perms or use a source org that aligns with the target, or use --strict to see the first validation error instead.

# info.start

Syncing permission sets for %s permission target(s)...

# info.done

Field permissions: %s inserted, %s updated, %s deleted. Object permissions: %s inserted, %s updated, %s deleted.

# info.skippedPs

Skipped %s permission set(s) not present on the target (see JSON for details).
