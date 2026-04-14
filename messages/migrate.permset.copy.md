# summary

Copy FieldPermissions and ObjectPermissions for selected fields from a source org to a target org for matching permission sets.

# description

Queries FieldPermissions and ObjectPermissions on the source and target orgs for the given Object.Field pairs, matches permission sets by API name (PermissionSet.Name) and NamespacePrefix, computes the diff (source is the source of truth), then applies inserts, updates, and deletes on the target.

By default, only permission sets with IsOwnedByProfile = false are considered. Use --include-profile-owned to include profile-owned (shadow) permission sets.

Object-level permissions are synced for the same permission sets and objects as the selected fields (narrow scope).

# examples

- Copy FLS for two fields between aliases `org1` and `org2`:

  <%= config.bin %> <%= command.id %> --source-org org1 --target-org org2 --fields "Account.My_Field**c,Custom_Object**c.Other\_\_c"

- Use colon separators and include profile-owned permission sets:

  <%= config.bin %> <%= command.id %> -s org1 -t org2 --fields "Object**c:Field**c" --include-profile-owned

# flags.source-org.summary

Username or alias of the org to read permissions from.

# flags.target-org.summary

Username or alias of the org to update.

# flags.fields.summary

Comma-separated list of field API names as Object.Field or Object:Field.

# flags.include-profile-owned.summary

Include permission sets owned by profiles (IsOwnedByProfile = true).

# errors.SourceOrgRequired

You must provide a source org username or alias with --source-org.

# errors.TargetOrgRequired

You must provide a target org username or alias with --target-org.

# errors.SameOrg

Source and target org must be different usernames.

# info.start

Syncing permission sets for %s field(s)...

# info.done

Field permissions: %s inserted, %s updated, %s deleted. Object permissions: %s inserted, %s updated, %s deleted.

# info.skippedPs

Skipped %s permission set(s) not present on the target (see JSON for details).
