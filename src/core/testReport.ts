/** Reads the event stream of `flutter test --machine`. */

export interface TestFailure {
  readonly name: string;
  /** Test file as Flutter reports it (absolute path). */
  readonly file: string;
  readonly message: string;
}

export interface TestReport {
  /** True only when the run finished and every test passed. */
  readonly ok: boolean;
  /** False when the stream ended early (crash, time limit). */
  readonly finished: boolean;
  readonly passed: number;
  readonly failed: number;
  readonly skipped: number;
  readonly failures: readonly TestFailure[];
}

interface MachineEvent {
  readonly type?: unknown;
  readonly suite?: { readonly id: number; readonly path?: string | null };
  readonly test?: { readonly id: number; readonly name: string; readonly suiteID: number };
  readonly testID?: number;
  readonly error?: string;
  readonly result?: string;
  readonly hidden?: boolean;
  readonly skipped?: boolean;
  readonly success?: boolean | null;
}

export function parseTestReport(output: string): TestReport {
  const suites = new Map<number, string>();
  const tests = new Map<number, { readonly name: string; readonly file: string }>();
  const errors = new Map<number, string>();
  const failures: TestFailure[] = [];
  let passed = 0;
  let skipped = 0;
  let success: boolean | undefined;
  for (const line of output.split('\n')) {
    const event = parseLine(line);
    if (event === undefined) {
      continue;
    }
    switch (event.type) {
      case 'suite':
        if (event.suite !== undefined) {
          suites.set(event.suite.id, event.suite.path ?? '');
        }
        break;
      case 'testStart':
        if (event.test !== undefined) {
          tests.set(event.test.id, { name: event.test.name, file: suites.get(event.test.suiteID) ?? '' });
        }
        break;
      case 'error':
        // The first error is the cause; later ones usually follow from it.
        if (event.testID !== undefined && !errors.has(event.testID)) {
          errors.set(event.testID, event.error ?? '');
        }
        break;
      case 'testDone': {
        const id = event.testID ?? -1;
        if (event.result !== 'success') {
          // Hidden "loading …" tests count when they fail: the file did not compile.
          failures.push({ ...(tests.get(id) ?? { name: '', file: '' }), message: errors.get(id) ?? '' });
        } else if (event.skipped === true) {
          skipped++;
        } else if (event.hidden !== true) {
          passed++;
        }
        break;
      }
      case 'done':
        success = event.success === true;
        break;
    }
  }
  return { ok: success === true && failures.length === 0, finished: success !== undefined, passed, failed: failures.length, skipped, failures };
}

function parseLine(line: string): MachineEvent | undefined {
  if (!line.startsWith('{')) {
    return undefined;
  }
  try {
    return JSON.parse(line) as MachineEvent;
  } catch {
    return undefined;
  }
}
