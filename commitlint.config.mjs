/** @type {import('@commitlint/types').UserConfig} */
export default {
  extends: ['@commitlint/config-conventional'],
  rules: {
    // Scope ammessi: workspace e aree trasversali del monorepo.
    'scope-enum': [2, 'always', ['web', 'sources', 'spark-dialect', 'pipeline', 'tsconfig', 'deps', 'release', 'ci', 'repo']],
  },
};
