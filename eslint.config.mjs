import base from '@codequalitystandards/eslint-config';

export default [
  {
    ignores: [
      'public/vendor/**',
      'spike/**',
      'docs/**',
      'coverage/**',
      '.superpowers/**',
      'node_modules/**',
      'vendor/**',
      '.worktrees/**',
    ],
  },
  ...base,
  { files: ['**/*.js'], languageOptions: { sourceType: 'commonjs' } },
];
