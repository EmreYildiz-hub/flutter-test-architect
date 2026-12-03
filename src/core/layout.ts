/** Recognises how the `lib/` folder is organised. */

export type Structure =
  | 'feature_first_clean'
  | 'feature_first'
  | 'layered_clean'
  | 'layered'
  | 'flat';

export interface Layout {
  readonly structure: Structure;
  /** Root folders that hold one folder per feature, e.g. `lib/features`. */
  readonly featureRoots: readonly string[];
  readonly features: readonly string[];
}

const FEATURE_ROOTS = ['lib/features', 'lib/feature', 'lib/modules', 'lib/module', 'lib/src/features', 'lib/src/feature', 'lib/src/modules'];
const CLEAN_LAYERS = ['data', 'domain', 'presentation'];
const LAYER_FOLDERS = new Set([
  'models',
  'model',
  'screens',
  'pages',
  'views',
  'widgets',
  'services',
  'repositories',
  'providers',
  'blocs',
  'cubits',
  'controllers',
  'viewmodels',
  'view_models',
  'notifiers',
  'data',
  'domain',
  'presentation',
  'ui',
]);

export function detectLayout(libFiles: readonly string[], configArchitecture?: string): Layout {
  const featureRoots = new Set<string>();
  const features = new Set<string>();
  for (const path of libFiles) {
    for (const root of FEATURE_ROOTS) {
      if (path.startsWith(`${root}/`)) {
        const rest = path.slice(root.length + 1).split('/');
        if (rest.length > 1 && rest[0] !== undefined) {
          featureRoots.add(root);
          features.add(rest[0]);
        }
      }
    }
  }
  const segmentsOf = (path: string): string[] => path.split('/').slice(1, -1);
  const hasCleanLayers = (paths: readonly string[]): boolean => {
    const seen = new Set<string>();
    for (const p of paths) {
      for (const s of segmentsOf(p)) {
        if (CLEAN_LAYERS.includes(s)) {
          seen.add(s);
        }
      }
    }
    return seen.size >= 2;
  };

  if (features.size > 0) {
    const featureFiles = libFiles.filter((p) => [...featureRoots].some((r) => p.startsWith(`${r}/`)));
    const clean = configArchitecture === 'clean' || hasCleanLayers(featureFiles);
    return { structure: clean ? 'feature_first_clean' : 'feature_first', featureRoots: [...featureRoots], features: [...features].sort() };
  }
  const topFolders = new Set(libFiles.map((p) => p.split('/')[1]).filter((s): s is string => s !== undefined && !s.endsWith('.dart')));
  if (CLEAN_LAYERS.filter((l) => topFolders.has(l)).length >= 2) {
    return { structure: 'layered_clean', featureRoots: [], features: [] };
  }
  if ([...topFolders].some((f) => LAYER_FOLDERS.has(f))) {
    return { structure: 'layered', featureRoots: [], features: [] };
  }
  return { structure: 'flat', featureRoots: [], features: [] };
}

/** The feature a file belongs to, e.g. `lib/features/auth/data/x.dart` → `auth`. */
export function featureOf(layout: Layout, path: string): string | undefined {
  for (const root of layout.featureRoots) {
    if (path.startsWith(`${root}/`)) {
      const name = path.slice(root.length + 1).split('/')[0];
      if (name !== undefined && !name.endsWith('.dart')) {
        return name;
      }
    }
  }
  return undefined;
}
