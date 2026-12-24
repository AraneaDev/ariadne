import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import jsdoc from 'eslint-plugin-jsdoc'

export default tseslint.config(
  { ignores: ['node_modules/**', 'website/.vitepress/dist/**', 'website/.vitepress/cache/**', 'bin/**', 'coverage/**', '.claude-plugin/types/**', 'hooks/kit/**', 'scripts/check-ui-kit.mjs'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  jsdoc.configs['flat/recommended-typescript'],
  {
    rules: {
      'jsdoc/require-jsdoc': ['warn', { publicOnly: true, require: { FunctionDeclaration: true } }],
      '@typescript-eslint/no-explicit-any': 'error',
    },
  },
  {
    // The mod documents its components in prose, as the other Aranea mods do.
    files: ['hooks/**/*.ts', 'hooks/**/*.tsx'],
    rules: { 'jsdoc/require-jsdoc': 'off', 'jsdoc/require-param': 'off', 'jsdoc/require-returns': 'off' },
  },
)
