import * as assert from 'node:assert/strict';
import { parseTestReport } from '../../src/core/testReport';

const lines = (...events: unknown[]): string => events.map((e) => JSON.stringify(e)).join('\n');
const suite = { type: 'suite', suite: { id: 0, path: '/app/test/a_test.dart' } };
const start = (id: number, name: string) => ({ type: 'testStart', test: { id, name, suiteID: 0 } });
const done = (testID: number, extra = {}) => ({ type: 'testDone', testID, result: 'success', hidden: false, skipped: false, ...extra });

describe('flutter test --machine report', () => {
  it('counts passed and skipped tests and ignores hidden loaders and other lines', () => {
    const report = parseTestReport(
      `Resolving dependencies...\n[{"event":"test.startedProcess"}]\n{broken\n${lines(suite, start(1, 'loading a'), done(1, { hidden: true }), start(2, 'adds'), done(2), start(3, 'later'), done(3, { skipped: true }), { type: 'done', success: true })}\n`,
    );
    assert.deepEqual(report, { ok: true, finished: true, passed: 1, failed: 0, skipped: 1, failures: [] });
  });

  it('reports failures with the first error, including files that do not compile', () => {
    const report = parseTestReport(
      lines(
        suite,
        start(1, 'loading a'),
        { type: 'error', testID: 1, error: 'Compilation failed' },
        done(1, { result: 'error', hidden: true }),
        start(2, 'adds'),
        { type: 'error', testID: 2, error: 'Expected: 2' },
        { type: 'error', testID: 2, error: 'Later' },
        done(2, { result: 'failure' }),
        { type: 'done', success: false },
      ),
    );
    assert.equal(report.ok, false);
    assert.deepEqual(report.failures, [
      { name: 'loading a', file: '/app/test/a_test.dart', message: 'Compilation failed' },
      { name: 'adds', file: '/app/test/a_test.dart', message: 'Expected: 2' },
    ]);
  });

  it('is not ok when the stream ends early or nothing ran', () => {
    const cut = parseTestReport(lines(suite, start(2, 'adds'), done(2)));
    assert.equal(cut.ok, false);
    assert.equal(cut.finished, false);
    assert.equal(parseTestReport('').ok, false);
  });
});
