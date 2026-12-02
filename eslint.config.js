// ESLint flat config for Veilspire (roadmap step 1).
// TypeScript files get the recommended typescript-eslint rules; the existing JavaScript keeps a lighter rule set
// while it is converted module by module.
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';

export default tseslint.config(
  { ignores: ['dist/**', 'node_modules/**', 'public/**', 'assets_src/**', 'tools/**'] },
  {
    files: ['src/**/*.{js,ts,tsx}', 'server/**/*.js', '*.js'],
    languageOptions: { ecmaVersion: 2022, sourceType: 'module', globals: { ...globals.browser, ...globals.node } },
    rules: { ...js.configs.recommended.rules, 'no-unused-vars': 'warn', 'no-empty': ['error', { allowEmptyCatch: true }] },
  },
  ...tseslint.configs.recommended.map(c => ({ ...c, files: ['src/**/*.{ts,tsx}'] })),
  {
    files: ['src/**/*.{ts,tsx}'],
    rules: { '@typescript-eslint/no-explicit-any': 'off', '@typescript-eslint/no-unused-expressions': ['error', { allowTernary: true, allowShortCircuit: true }], '@typescript-eslint/no-unused-vars': 'warn', 'no-unused-vars': 'off', 'no-undef': 'off' },
  },
);
