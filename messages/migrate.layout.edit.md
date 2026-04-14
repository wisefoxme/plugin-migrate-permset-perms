# summary

Add, move, or remove fields on page layouts using a YAML file or single-operation flags.

# description

Lists layouts **only** via the **Tooling API** (no Metadata `listMetadata` fallback). First resolve **`Layout.TableEnumOrId`** with `SELECT DurableId FROM EntityDefinition WHERE QualifiedApiName = '<ObjectApiName>'` — for **standard** objects `DurableId` is the same as the API name (e.g. `Account`); for **custom** objects it is the entity id (e.g. `01I…`). Then `SELECT Id, Name FROM Layout WHERE TableEnumOrId = '<DurableId>'`. Layout metadata **FullName** values are built as `<ObjectApiName>-<Name>` (Tooling cannot return `FullName` when multiple layout rows match in one query). Failures: unknown object (`UnknownObjectApiName`), Tooling errors (`LayoutListError`), or no layouts (`NoLayoutsForObject`). Retrieves **Layout** metadata with `@salesforce/source-deploy-retrieve` into a temporary directory, edits `layoutSections` XML, then deploys when something changed.

If a **reference field** for placement is not on a layout, that layout is skipped with a **warning** (no deploy for that file).

Detail **layoutSections** only; related lists and other regions are not searched for the reference.

# examples

- YAML specification:

  <%= config.bin %> <%= command.id %> -f layouts.yaml -t myorg

- Place `Contact.Custom__c` immediately below `Contact.Email` on all Contact layouts:

  <%= config.bin %> <%= command.id %> -t myorg --field Contact.Custom\_\_c --at-bottom-of Contact.Email

- Remove a field from named layouts only:

  <%= config.bin %> <%= command.id %> -t myorg --field Contact.Custom\_\_c --remove --layouts "Contact-Contact Layout"

# flags.file.summary

Path to a YAML layout edit specification (`upsert` / `remove`).

# flags.target-org.summary

Username or alias of the org to retrieve from and deploy to.

# flags.field.summary

Field API name as `Object.Field` (single-operation mode; not used with `--file`).

# flags.remove.summary

Remove this field from the selected layouts (single-operation mode). Cannot be combined with `--at-top-of` / `--at-bottom-of`.

# flags.at-top-of.summary

Place the field immediately above this existing `Object.Field` (single-operation mode).

# flags.at-bottom-of.summary

Place the field immediately below this existing `Object.Field` (single-operation mode).

# flags.layouts.summary

Limit to these layout FullName values (repeat flag or use multiple times). Default: all layouts for the object.

# flags.read-only.summary

Set layout item behavior to Readonly (upsert / single-operation upsert only).

# flags.required.summary

Set layout item behavior to Required (upsert / single-operation upsert only).

# errors.FlagsConflict

Invalid flag combination. Use either `--file` or single-operation flags (`--field` with `--remove` or `--at-top-of` / `--at-bottom-of`), not both.

# errors.FieldRequired

`--field` is required when `--file` is not set.

# errors.PositionRequired

Specify exactly one of `--remove`, `--at-top-of`, or `--at-bottom-of` when using single-operation mode.

# errors.EmptyPlan

Nothing to do: no layouts matched the specification.

# errors.ObjectMismatch

The reference field must use the same object as `--field`.
