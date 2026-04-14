/** ESLint configuration for this repository. */
module.exports = {
  extends: ['eslint-config-salesforce-typescript', 'eslint-config-salesforce-license', 'plugin:sf-plugin/recommended'],
  root: true,
  rules: {
    // This project is not maintained by Salesforce; per-file license headers are not required.
    'header/header': 'off',
  },
};
