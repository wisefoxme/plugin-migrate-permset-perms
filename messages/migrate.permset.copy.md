# summary

Copy FieldPermissions and/or ObjectPermissions from a source org to a target org for matching permission sets.

# description

Provide one or more permission targets with `--perms`:

- **Object only** (e.g. `Account`) — syncs **ObjectPermissions** for that object (create/read/edit/delete, etc.). Does not read FieldPermissions for that token.
- **Field** (`Object.Field` or `Object:Field`, e.g. `Account.Name`) — syncs **FieldPermissions** for that field. Object-level permissions for that object are also synced for permission sets that have source field rows (narrow scope).

You may mix tokens in one command (e.g. `Account,Contact.Email`).

Queries FieldPermissions and ObjectPermissions on the source and target orgs as needed, matches permission sets by API name (PermissionSet.Name) and NamespacePrefix, computes the diff (source is the source of truth), then applies inserts, updates, and deletes on the target.

By default, only permission sets with IsOwnedByProfile = false are considered. Use --include-profile-owned to include profile-owned (shadow) permission sets.

# examples

- Copy FLS for two fields between aliases `org1` and `org2`:

  <%= config.bin %> <%= command.id %> --source-org org1 --target-org org2 --perms "Account.My_Field**c,Custom_Object**c.Other\_\_c"

- Object-level permissions for Account only, plus one field on Contact:

  <%= config.bin %> <%= command.id %> -s org1 -t org2 --perms "Account,Contact:Email\_\_c"

- Use colon separators and include profile-owned permission sets:

  <%= config.bin %> <%= command.id %> -s org1 -t org2 --perms "Object**c:Field**c" --include-profile-owned

# flags.source-org.summary

Username or alias of the org to read permissions from.

# flags.target-org.summary

Username or alias of the org to update.

# flags.perms.summary

Comma-separated list: object API name for object-level permissions only, or Object.Field / Object:Field for field-level (FLS) permissions only.

# flags.include-profile-owned.summary

Include permission sets owned by profiles (IsOwnedByProfile = true).

# errors.SourceOrgRequired

You must provide a source org username or alias with --source-org.

# errors.TargetOrgRequired

You must provide a target org username or alias with --target-org.

# errors.SameOrg

Source and target org must be different usernames.

# errors.EmptyPerms

Provide at least one object or field in --perms.

# info.start

Syncing permission sets for %s permission target(s)...

# info.done

Field permissions: %s inserted, %s updated, %s deleted. Object permissions: %s inserted, %s updated, %s deleted.

# info.skippedPs

Skipped %s permission set(s) not present on the target (see JSON for details).
