# summary

Create, update, or remove FieldPermissions (FLS read/edit) on one or more target orgs from a YAML specification.

# description

Reads a YAML file that defines **PermsetGroups** (named groups of permission set API names), an **Upsert** section (grant read/edit via group references), and a **Remove** section (revoke read/edit). Each of Upsert and Remove is a list of entries; each entry is either **Objects** (nested object and field names) or **Fields** (full `Object.Field` API names).

Preflight validation uses the Tooling API (`EntityDefinition`, `FieldDefinition`) on each target org. By default, objects or fields missing on a target are skipped with warnings. Use **--strict** to fail instead.

**Upsert** merges grants onto the current org state (OR for read/edit). Granting edit forces read on for that row. **Remove** is applied after Upsert on the merged state: revoking read also clears edit. If both read and edit end up false, the FieldPermissions row is deleted.

By default, only permission sets with `IsOwnedByProfile = false` are considered. Use **--include-profile-owned** to include profile-owned (shadow) permission sets.

# examples

- Apply `spec.yaml` to two orgs:

  <%= config.bin %> <%= command.id %> --file spec.yaml -t sandbox -t prod

- Strict validation and include profile-owned permission sets:

  <%= config.bin %> <%= command.id %> -f ./perms/spec.yaml -t myorg --strict --include-profile-owned

# flags.file.summary

Path to the YAML assign specification file.

# flags.target-org.summary

Username or alias of an org to update (repeat for multiple targets).

# flags.include-profile-owned.summary

Include permission sets owned by profiles (IsOwnedByProfile = true).

# flags.strict.summary

Fail if any object or field from the YAML is missing on the target org. When omitted, missing target fields/objects are skipped with warnings.

# errors.EmptySpec

Nothing to apply: Upsert and Remove are empty or omit all field grants/removals after parsing.

# info.start

Applying assign spec to %s target org(s)...

# info.done

[%s] Field permissions: %s inserted, %s updated, %s deleted. Object permissions: %s inserted, %s updated, %s deleted.

# info.skippedPs

[%s] Skipped %s permission set(s) not present on the target (see JSON for details).
