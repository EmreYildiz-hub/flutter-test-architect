/**
 * Finds the user's Flutter SDK and runs the Dart analyzer helper
 * (`analyzer_helper/bin/fta_analyze.dart`) with it. Node only, no vscode
 * import, so scripts and unit tests can use it too.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, promises as fs, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { OUTLINE_VERSION, type ProjectOutline } from '../core/outline';

export interface FlutterSdk {
  readonly root: string;
  readonly flutter: string;
  readonly dart: string;
}

export type Logger = (line: string) => void;

const isWindows = process.platform === 'win32';

function sdkFromRoot(root: string): FlutterSdk | undefined {
  const flutter = join(root, 'bin', isWindows ? 'flutter.bat' : 'flutter');
  if (!existsSync(flutter)) {
    return undefined;
  }
  const bundledDart = join(root, 'bin', 'cache', 'dart-sdk', 'bin', isWindows ? 'dart.exe' : 'dart');
  const dart = existsSync(bundledDart) ? bundledDart : join(root, 'bin', isWindows ? 'dart.bat' : 'dart');
  return { root, flutter, dart };
}

/** Looks in: the setting, FLUTTER_ROOT, PATH, then common install folders. */
export function findFlutterSdk(configured?: string, env: NodeJS.ProcessEnv = process.env): FlutterSdk | undefined {
  const candidates: string[] = [];
  if (configured !== undefined && configured.trim() !== '') {
    candidates.push(configured.replace(/^~(?=$|[\\/])/, homedir()));
  }
  if (env['FLUTTER_ROOT'] !== undefined) {
    candidates.push(env['FLUTTER_ROOT']);
  }
  for (const dir of (env['PATH'] ?? '').split(delimiter)) {
    const exe = join(dir, isWindows ? 'flutter.bat' : 'flutter');
    if (dir !== '' && existsSync(exe)) {
      try {
        candidates.push(dirname(dirname(realpathSync(exe))));
      } catch {
        candidates.push(dirname(dir));
      }
    }
  }
  const home = homedir();
  candidates.push(
    join(home, 'development', 'flutter'),
    join(home, 'flutter'),
    join(home, 'fvm', 'default'),
    join(home, 'sdk', 'flutter'),
    '/opt/flutter',
    '/usr/local/flutter',
    '/opt/homebrew/Caskroom/flutter/latest/flutter',
    'C:\\src\\flutter',
    'C:\\flutter',
  );
  for (const root of candidates) {
    const sdk = sdkFromRoot(root);
    if (sdk !== undefined) {
      return sdk;
    }
  }
  return undefined;
}

export interface RunResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly code: number;
}

export function run(command: string, args: readonly string[], cwd: string, timeoutMs = 300_000): Promise<RunResult> {
  const shell = isWindows && /\.bat$/i.test(command);
  // cmd.exe splits on spaces and runs `&`, so such paths have to be quoted.
  const quote = (text: string): string => (shell && /[\s&()^|<>]/.test(text) ? `"${text}"` : text);
  return new Promise((resolve) => {
    execFile(
      quote(command),
      args.map(quote),
      { cwd, timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024, shell, env: { ...process.env, PUB_SUPPRESS_ANALYTICS: '1' } },
      (error, stdout, stderr) => {
        const code = error === null ? 0 : typeof error.code === 'number' ? error.code : 1;
        resolve({ stdout: String(stdout), stderr: String(stderr) + (error !== null && code !== 0 && stderr === '' ? error.message : ''), code });
      },
    );
  });
}

/**
 * Copies the helper into [storageDir], resolves its dependencies and compiles
 * it to a kernel snapshot for this Dart SDK. Reuses earlier work.
 */
export async function prepareHelper(sourceDir: string, storageDir: string, sdk: FlutterSdk, log: Logger): Promise<string[]> {
  const pubspec = await fs.readFile(join(sourceDir, 'pubspec.yaml'), 'utf8');
  const main = await fs.readFile(join(sourceDir, 'bin', 'fta_analyze.dart'), 'utf8');
  const versionRun = await run(sdk.dart, ['--version'], sourceDir);
  const version = versionRun.stdout + versionRun.stderr;
  const hash = createHash('sha256').update(pubspec).update(main).update(version).digest('hex').slice(0, 12);
  const dir = join(storageDir, `analyzer-helper-${hash}`);
  const snapshot = join(dir, 'fta_analyze.dill');
  if (existsSync(snapshot)) {
    return [snapshot];
  }
  await fs.mkdir(join(dir, 'bin'), { recursive: true });
  await fs.writeFile(join(dir, 'pubspec.yaml'), pubspec);
  await fs.writeFile(join(dir, 'bin', 'fta_analyze.dart'), main);
  log(`Preparing the analyzer helper in ${dir} (${version.trim()})`);
  let get = await run(sdk.dart, ['pub', 'get', '--offline'], dir);
  if (get.code !== 0) {
    get = await run(sdk.dart, ['pub', 'get'], dir);
  }
  if (get.code !== 0) {
    throw new Error(`dart pub get failed for the analyzer helper:\n${get.stderr || get.stdout}`);
  }
  const compile = await run(sdk.dart, ['compile', 'kernel', 'bin/fta_analyze.dart', '-o', 'fta_analyze.dill'], dir);
  if (compile.code === 0 && existsSync(snapshot)) {
    return [snapshot];
  }
  log(`Kernel compile failed, running from source:\n${compile.stderr || compile.stdout}`);
  return ['run', join(dir, 'bin', 'fta_analyze.dart')];
}

export async function runHelper(sdk: FlutterSdk, helperArgs: readonly string[], projectRoot: string, files: readonly string[] = []): Promise<ProjectOutline> {
  const result = await run(sdk.dart, [...helperArgs, projectRoot, ...files], projectRoot, 180_000);
  if (result.code !== 0) {
    throw new Error(`Analyzer helper failed (${result.code}):\n${result.stderr || result.stdout}`);
  }
  const parsed = JSON.parse(result.stdout) as ProjectOutline;
  if (parsed.version !== OUTLINE_VERSION) {
    throw new Error(`Analyzer helper output version ${parsed.version} is not ${OUTLINE_VERSION}`);
  }
  return parsed;
}
