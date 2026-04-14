# plugin-migrate-permset-perms

[![NPM](https://img.shields.io/npm/v/@salesforce/plugin-migrate-permset-perms.svg?label=@salesforce/plugin-migrate-permset-perms)](https://www.npmjs.com/package/@salesforce/plugin-migrate-permset-perms) [![Downloads/week](https://img.shields.io/npm/dw/@salesforce/plugin-migrate-permset-perms.svg)](https://npmjs.org/package/@salesforce/plugin-migrate-permset-perms) [![License](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](https://opensource.org/license/apache-2-0)

## Using the template

This repository provides a template for creating a plugin for the Salesforce CLI. To convert this template to a working plugin:

1. Please get in touch with the Platform CLI team. We want to help you develop your plugin.
2. Generate your plugin:

   ```
   sf plugins install dev
   sf dev generate plugin

   git init -b main
   git add . && git commit -m "chore: initial commit"
   ```

3. Create your plugin's repo in the salesforcecli github org
4. When you're ready, replace the contents of this README with the information you want.

## Learn about `sf` plugins

Salesforce CLI plugins are based on the [oclif plugin framework](https://oclif.io/docs/introduction). Read the [plugin developer guide](https://developer.salesforce.com/docs/atlas.en-us.sfdx_cli_plugins.meta/sfdx_cli_plugins/cli_plugins_architecture_sf_cli.htm) to learn about Salesforce CLI plugin development.

This repository contains a lot of additional scripts and tools to help with general Salesforce node development and enforce coding standards. You should familiarize yourself with some of the [node developer packages](#tooling) used by Salesforce. There is also a default circleci config using the [release management orb](https://github.com/forcedotcom/npm-release-management-orb) standards.

Additionally, there are some additional tests that the Salesforce CLI will enforce if this plugin is ever bundled with the CLI. These test are included by default under the `posttest` script and it is required to keep these tests active in your plugin if you plan to have it bundled.

### Tooling

- [@salesforce/core](https://github.com/forcedotcom/sfdx-core)
- [@salesforce/kit](https://github.com/forcedotcom/kit)
- [@salesforce/sf-plugins-core](https://github.com/salesforcecli/sf-plugins-core)
- [@salesforce/ts-types](https://github.com/forcedotcom/ts-types)
- [@salesforce/ts-sinon](https://github.com/forcedotcom/ts-sinon)
- [@salesforce/dev-config](https://github.com/forcedotcom/dev-config)
- [@salesforce/dev-scripts](https://github.com/forcedotcom/dev-scripts)

# Everything past here is only a suggestion as to what should be in your specific plugin's description

This plugin is bundled with the [Salesforce CLI](https://developer.salesforce.com/tools/sfdxcli). For more information on the CLI, read the [getting started guide](https://developer.salesforce.com/docs/atlas.en-us.sfdx_setup.meta/sfdx_setup/sfdx_setup_intro.htm).

We always recommend using the latest version of these commands bundled with the CLI, however, you can install a specific version or tag if needed.

## Install

```bash
sf plugins install @salesforce/plugin-migrate-permset-perms@x.y.z
```

## Issues

Please report any issues at https://github.com/forcedotcom/cli/issues

## Contributing

1. Please read our [Code of Conduct](CODE_OF_CONDUCT.md)
2. Create a new issue before starting your project so that we can keep track of
   what you are trying to add/fix. That way, we can also offer suggestions or
   let you know if there is already an effort in progress.
3. Fork this repository.
4. [Build the plugin locally](#build)
5. Create a _topic_ branch in your fork. Note, this step is recommended but technically not required if contributing using a fork.
6. Edit the code in your fork.
7. Write appropriate tests for your changes. Try to achieve at least 95% code coverage on any new code. No pull request will be accepted without unit tests.
8. Sign CLA (see [CLA](#cla) below).
9. Send us a pull request when you are done. We'll review your code, suggest any needed changes, and merge it in.

### CLA

External contributors will be required to sign a Contributor's License
Agreement. You can do so by going to https://cla.salesforce.com/sign-cla.

### Build

To build the plugin locally, make sure to have yarn installed and run the following commands:

```bash
# Clone the repository
git clone git@github.com:salesforcecli/plugin-migrate-permset-perms

# Install the dependencies and compile
yarn && yarn build
```

To use your plugin, run using the local `./bin/dev` or `./bin/dev.cmd` file.

```bash
# Run using local run file.
./bin/dev migrate permset copy --help
```

There should be no differences when running via the Salesforce CLI or using the local run file. However, it can be useful to link the plugin to do some additional testing or run your commands from anywhere on your machine.

```bash
# Link your plugin to the sf cli
sf plugins link .
# To verify
sf plugins
```

## Commands

<!-- commands -->

- [`sf migrate permset copy`](#sf-migrate-permset-copy)

## `sf migrate permset copy`

Copy FieldPermissions and ObjectPermissions for selected fields from a source org to a target org for matching permission sets.

```
USAGE
  $ sf migrate permset copy -s <value> -t <value> -f <value> [--json] [--flags-dir <value>] [--include-profile-owned]
    [--api-version <value>]

FLAGS
  -f, --fields=<value>         (required) Comma-separated list of field API names as Object.Field or Object:Field.
  -s, --source-org=<value>     (required) Username or alias of the org to read permissions from.
  -t, --target-org=<value>     (required) Username or alias of the org to update.
      --api-version=<value>    Override the api version used for api requests made by this command
      --include-profile-owned  Include permission sets owned by profiles (IsOwnedByProfile = true).

GLOBAL FLAGS
  --flags-dir=<value>  Import flag values from a directory.
  --json               Format output as json.

DESCRIPTION
  Copy FieldPermissions and ObjectPermissions for selected fields from a source org to a target org for matching
  permission sets.

  Queries FieldPermissions and ObjectPermissions on the source and target orgs for the given Object.Field pairs, matches
  permission sets by API name (`PermissionSet.Name`) and NamespacePrefix, computes the diff (source is the source of truth), then applies
  inserts, updates, and deletes on the target.

  By default, only permission sets with IsOwnedByProfile = false are considered. Use --include-profile-owned to include
  profile-owned (shadow) permission sets.

  Object-level permissions are synced for the same permission sets and objects as the selected fields (narrow scope).

EXAMPLES
  Copy FLS for two fields between aliases `org1` and `org2`:

    $ sf migrate permset copy --source-org org1 --target-org org2 --fields \
      "Account.My_Field__c,Custom_Object__c.Other__c"

  Use colon separators and include profile-owned permission sets:

    $ sf migrate permset copy -s org1 -t org2 --fields "Object__c:Field__c" --include-profile-owned
```

_See code: [src/commands/migrate/permset/copy.ts](https://github.com/wisefox/plugin-migrate-permset-perms/blob/v1.0.0/src/commands/migrate/permset/copy.ts)_

<!-- commandsstop -->

## Limitations

- Permission sets are matched across orgs by **API name** (`PermissionSet.Name`) and **NamespacePrefix**. If the same API name exists in different namespaces, resolve collisions by ensuring metadata is unambiguous on both sides.
- Only permission sets that already exist on the **target** are updated. Source-only permission sets are reported in JSON output under `skippedPermissionSets` and are not created on the target.
- Object permissions are synced for the **same permission sets and objects** implied by your `--fields` selection (not every permission set in the org that touches those objects).
- DML order on the target is: insert **ObjectPermissions** then **FieldPermissions**, then updates in the same order, then delete **FieldPermissions** then **ObjectPermissions**, so object rows exist before field rows and revokes remove field rows before object rows.

### Salesforce API references

- [FieldPermissions](https://developer.salesforce.com/docs/atlas.en-us.object_reference.meta/object_reference/sforce_api_objects_fieldpermissions.htm)
- [ObjectPermissions](https://developer.salesforce.com/docs/atlas.en-us.object_reference.meta/object_reference/sforce_api_objects_objectpermissions.htm)
- [PermissionSet](https://developer.salesforce.com/docs/atlas.en-us.object_reference.meta/object_reference/sforce_api_objects_permissionset.htm)
