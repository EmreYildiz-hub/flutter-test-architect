import * as assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findFlutterSdk } from '../../src/helper/analyzerHelper';

describe('Flutter SDK lookup', () => {
  it('prefers the configured folder, then FLUTTER_ROOT', () => {
    const root = mkdtempSync(join(tmpdir(), 'fta-sdk-'));
    mkdirSync(join(root, 'bin'), { recursive: true });
    const exe = process.platform === 'win32' ? 'flutter.bat' : 'flutter';
    writeFileSync(join(root, 'bin', exe), '');
    assert.equal(findFlutterSdk(root, {})?.root, root);
    assert.equal(findFlutterSdk('', { FLUTTER_ROOT: root })?.root, root);
    assert.match(findFlutterSdk(root, {})?.dart ?? '', /dart(\.bat)?$/);
  });
});
