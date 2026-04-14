---
name: YAML permset assign command
overview: Add `sf migrate permset assign --file spec.yaml` that parses `PermsetGroups`, an `Upsert` block (create/update FLS grants), and a `Remove` block (revoke FLS and delete rows when both bits clear)—with nested `Objects` / `Fields` lists under each block—then applies the net effect on one or more target orgs using existing Tooling validation, PS queries, and DML patterns.
todos:
  - id: deps-yaml
    content: Add YAML dependency and wire types/build
    status: completed
  - id: parse-assign-spec
    content: Implement assignSpec parse + PermsetGroups + Upsert/Remove + flatten Objects/Fields + group resolution
    status: completed
  - id: validate-target-only
    content: Add validateAssignMetadata (target-only) reusing tooling helpers
    status: completed
  - id: apply-upsert-remove-dml
    content: Implement applyAssignSpec (Upsert OR-merge, Remove revoke, deletes when row empty) + reuse field DML
    status: pending
  - id: cli-assign
    content: Add migrate permset assign command, messages, schema, README
    status: completed
  - id: tests-snapshot
    content: Unit/command tests, coverage, command-snapshot update
    status: completed
isProject: false
---

# YAML-driven permission assign command

## Behavior

### Top-level sections

- **`PermsetGroups`**: Same as before — `name` (unique) + `permsets` (PermissionSet developer `Name` values; see [`queryPermissionSetsByDeveloperNames`](src/shared/queries.ts)).

- **`Upsert`**: Permissions to **create or update** — expressed as a **sequence of entries**, each entry being either an `Objects` list or a `Fields` list (same nested shape for both `Upsert` and `Remove`):

  ```yaml
  Upsert:
    - Objects:
        - name: 'Object'
          fields:
            - name: 'Field'
              perms: [...]
    - Fields:
        - name: 'Object.Field'
          perms: [...]
  ```

- **`Remove`**: Permissions to **revoke** — same structural pattern (`Objects` / `Fields` entries in a list, each with `perms` referencing groups).

### Normalization

- Under each of **`Upsert`** and **`Remove`**, normalize `Objects` + `Fields` into a single internal list of `(canonicalField, perms[])`.
- **`Objects`**: `name` = object API name; each `fields[].name` = field API name → `canonicalField` = `Object.Field`.
- **`Fields`**: `name` = full `Object.Field` (same convention as [`parsePerms`](src/shared/fields.ts)).
- Duplicate field definitions across `Objects` vs `Fields` or across multiple entries in the same section: **merge** `perms` (union of operations) within that section before applying section logic.

### `perms` rows

- `{ type: read | edit, permsets: ["Group 1", ...] }` — `permsets` are **group names** referencing `PermsetGroups[].name`.

### Upsert semantics (grants)

- Expand groups → permission sets; for each `(psKey, canonicalField)` in **Upsert**, compute grant flags `grantRead` / `grantEdit` from listed `type`s.
- Merge with **current** org state: `read' = existing.read || grantRead`, `edit' = existing.edit || grantEdit`.
- **Edit implies read on grant**: if `grantEdit`, force `read'` true when applying upsert (same as prior plan).

### Remove semantics (revokes)

- For each `(psKey, canonicalField)` in **Remove**, compute revoke flags `revokeRead` / `revokeEdit`.
- Apply **after** Upsert merge (see below): `read'' = read' && !revokeRead`, `edit'' = edit' && !revokeEdit`.
- **Read removal implies edit removal**: if `revokeRead`, also set `edit''` false (FLS consistency / API expectations).
- If `read''` and `edit''` are both false and a `FieldPermissions` row exists → **delete** that row (reuse existing delete path from [`syncPermissions`](src/shared/syncPermissions.ts) / tooling). If at least one bit remains true → **update** the row.

### Conflict between Upsert and Remove (same file)

- **Order of evaluation**: Compute intermediate state from **Upsert** (OR-merge into desired grants), then apply **Remove** subtractively on that result so **Remove wins** for overlapping `(psKey, field)` — i.e. user can both mention a field in Upsert and strip bits in Remove in one run; the remove step has final say.

### Multi-org

- Repeatable `--target-org` (`-t`): same file applied sequentially per org; JSON aggregates per-target results.

### v1 scope

- **Field-level** `read` / `edit` only on `FieldPermissions` (no `ObjectPermissions` in YAML yet).

## Reference spec (full example)

Illustrates `PermsetGroups`, `Upsert` (list of `Objects` / `Fields` entries), and `Remove` with the same shape. Placeholder names (`Object`, `Field`, `set1`, …) should be replaced with real API names and permission set developer names.

```yaml
PermsetGroups:
  - name: 'Group 1'
    permsets: [set1, set2, setN]
  - name: 'Group 2'
    permsets: [set1, set2, setN]

# permissions to create or update
Upsert:
  # objects that we will grant permissions to
  - Objects:
      - name: 'Object'
        fields:
          - name: 'Field'
            perms:
              - type: read
                permsets: ['Group 1', 'Group 2']
              - type: edit
                permsets: ['Group 1']

  # fields that we will grant permissions to
  - Fields:
      - name: 'Object.Field'
        perms:
          - type: read
            permsets: ['Group 1', 'Group 2']
          - type: edit
            permsets: ['Group 1']

# permissions to remove
Remove:
  - Objects:
      - name: 'Object'
        fields:
          - name: 'Field'
            perms:
              - type: read
                permsets: ['Group 1', 'Group 2']
              - type: edit
                permsets: ['Group 1']

  - Fields:
      - name: 'Object.Field'
        perms:
          - type: read
            permsets: ['Group 1', 'Group 2']
          - type: edit
            permsets: ['Group 1']
```

## Architecture

```mermaid
flowchart LR
  yamlFile[YAML file]
  parse[parseAssignSpec]
  groups[Resolve PermsetGroups]
  up[Flatten Upsert grants]
  rm[Flatten Remove revokes]
  validate[validateAssignMetadata]
  query[Query PS plus existing FLS]
  net[Upsert OR then Remove AND_NOT]
  dml[Insert update delete FieldPermissions]
  yamlFile --> parse --> groups
  parse --> up --> net
  parse --> rm --> net
  groups --> net
  net --> validate --> query --> dml
```

## Implementation outline

1. **Dependency**: YAML parser (e.g. npm [`yaml`](https://www.npmjs.com/package/yaml)).

2. **Spec parsing** ([`src/shared/assignSpec.ts`](src/shared/assignSpec.ts) or split):

   - Parse `PermsetGroups`, `Upsert`, `Remove`.
   - Validate list-of-`Objects`-or-`Fields` under `Upsert`/`Remove` (each list item is a single-key object: `Objects` or `Fields`).
   - Resolve groups; error on unknown group names; dedupe within Upsert and within Remove.
   - Emit two structures: upsert matrix `(psKey, field) → {grantRead, grantEdit}` and remove matrix `(psKey, field) → {revokeRead, revokeEdit}`.

3. **Target-only metadata validation** ([`src/shared/metadata.ts`](src/shared/metadata.ts)): unchanged intent — all objects/fields referenced in **either** Upsert or Remove (union) must pass Tooling checks (`--strict` vs warn-skip).

4. **Apply engine** ([`src/shared/applyAssignSpec.ts`](src/shared/applyAssignSpec.ts)):

   - Query permission sets + existing `FieldPermissions` for all involved `(ParentId, field)` keys.
   - Build **target** map; compute **desired** map: for each key touched by Upsert or Remove, start from existing booleans, apply Upsert OR, then Remove AND-NOT (with read→edit coercion on revoke).
   - Diff desired vs target → `FieldInsert` / `FieldUpdate` / `FieldDelete` (deletes only when both bits false).
   - Reuse exported field DML from [`syncPermissions.ts`](src/shared/syncPermissions.ts) (create/update/delete batches as already implemented).

5. **CLI**: [`src/commands/migrate/permset/assign.ts`](src/commands/migrate/permset/assign.ts) — `--file`, multiple `--target-org`, `--include-profile-owned`, `--strict`, `--api-version`.

6. **Messages**, **JSON schema** for output, **README** (document Upsert vs Remove and conflict order).

7. **Tests**: Parser for list-shaped `Upsert`/`Remove`; merge/revoke math; delete when both false; Upsert+Remove overlap; command snapshot.

## Files likely touched

| Area       | Files                                                                                                                                                                              |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| New        | `src/commands/migrate/permset/assign.ts`, `src/shared/assignSpec.ts`, `src/shared/applyAssignSpec.ts`, `messages/migrate.permset.assign.md`, `schemas/migrate-permset-assign.json` |
| Extend     | `src/shared/metadata.ts`, `src/shared/syncPermissions.ts` (export field DML + shared diff helpers if useful)                                                                       |
| Docs/tests | `README.md`, `test/shared/*.test.ts`, `test/commands/migrate/permset/assign.test.ts`, `command-snapshot.json`, `package.json`                                                      |

## Follow-ups (out of scope)

- Object-level `ObjectPermissions` in YAML.
- Wildcards (`Object.*`) via [`expandPermWildcards`](src/shared/expandPermWildcards.ts).
