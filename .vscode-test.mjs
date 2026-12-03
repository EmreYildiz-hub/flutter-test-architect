import { defineConfig } from '@vscode/test-cli';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export default defineConfig({
  files: 'out/test/integration/**/*.test.js',
  workspaceFolder: './samples',
  version: 'stable',
  launchArgs: ['--user-data-dir', join(tmpdir(), 'flutter-test-architect-test-data'), '--disable-extensions'],
  mocha: { ui: 'bdd', timeout: 240000 },
});
