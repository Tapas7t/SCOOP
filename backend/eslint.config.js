import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default defineConfig([
  globalIgnores(['dist', 'coverage']),
  {
    files: ['**/*.ts'],
    extends: [
      js.configs.recommended,
      tseslint.configs.strictTypeChecked,
      tseslint.configs.stylisticTypeChecked,
    ],
    languageOptions: {
      ecmaVersion: 2023,
      globals: globals.node,
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    // Mongoose types schema options and Date fields as class instances (SchemaTypeOptions,
    // NativeDate), so plain schema definitions and Date values in queries trip this rule.
    // Off only for files that define schemas or query Mongoose models (route handlers and
    // tests that build documents included).
    files: [
      'src/**/*.model.ts',
      'src/**/*.service.ts',
      'src/**/*.routes.ts',
      'src/**/*.test.ts',
      'src/test/**/*.ts',
      'src/db/plugins/**/*.ts',
      'src/jobs/**/*.ts',
    ],
    rules: { '@typescript-eslint/no-unsafe-class-instance-assignment': 'off' },
  },
  {
    files: ['**/*.js'],
    extends: [js.configs.recommended],
    languageOptions: { globals: globals.node },
  },
  prettier,
]);
