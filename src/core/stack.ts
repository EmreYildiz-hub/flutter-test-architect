/**
 * Detects the libraries a Flutter project is built with: from `pubspec.yaml`
 * and, when present, from Flutter Architect's `.flutter_architect/config.json`.
 */
import { majorVersion, type Pubspec } from './pubspec';

export type StateLibrary = 'bloc' | 'riverpod' | 'provider' | 'getx' | 'mobx';
export type DiLibrary = 'get_it' | 'injectable' | 'riverpod' | 'provider' | 'getx' | 'manual';
export type NetworkLibrary = 'dio' | 'http' | 'retrofit' | 'chopper';
export type RoutingLibrary = 'go_router' | 'auto_route' | 'getx' | 'navigator';
export type ModelStyle = 'freezed' | 'json_serializable' | 'manual';

export interface TestingTools {
  readonly flutterTest: boolean;
  readonly blocTest: boolean;
  readonly mocktail: boolean;
  readonly mockito: boolean;
  readonly patrol: boolean;
  readonly integrationTest: boolean;
}

export interface ProjectStack {
  readonly packageName: string;
  readonly state: readonly StateLibrary[];
  readonly di: DiLibrary;
  readonly network: readonly NetworkLibrary[];
  readonly routing: RoutingLibrary;
  readonly models: readonly ModelStyle[];
  readonly testing: TestingTools;
  readonly riverpodMajor?: number;
  readonly equatable: boolean;
  /** True when `.flutter_architect/config.json` contributed to the result. */
  readonly fromFlutterArchitect: boolean;
}

/** The subset of Flutter Architect's config this extension reads. */
export interface FlutterArchitectConfig {
  readonly architecture?: string;
  readonly stateManagement?: string;
  readonly dependencyInjection?: string;
  readonly network?: string;
  readonly routing?: string;
  readonly modelGeneration?: string;
}

export function parseFlutterArchitectConfig(text: string): FlutterArchitectConfig | undefined {
  try {
    const raw: unknown = JSON.parse(text);
    if (typeof raw !== 'object' || raw === null) {
      return undefined;
    }
    const r = raw as Record<string, unknown>;
    const pick = (key: string): string | undefined => (typeof r[key] === 'string' ? (r[key] as string) : undefined);
    const config: Record<string, string> = {};
    for (const key of ['architecture', 'stateManagement', 'dependencyInjection', 'network', 'routing', 'modelGeneration']) {
      const value = pick(key);
      if (value !== undefined) {
        config[key] = value;
      }
    }
    return config;
  } catch {
    return undefined;
  }
}

export function detectStack(
  pubspec: Pubspec,
  options: { lockVersions?: ReadonlyMap<string, string>; config?: FlutterArchitectConfig } = {},
): ProjectStack {
  const all = new Map<string, string>([...pubspec.dependencies, ...pubspec.devDependencies]);
  const has = (name: string): boolean => all.has(name);
  const config = options.config;

  const state: StateLibrary[] = [];
  if (has('flutter_bloc') || has('bloc') || has('hydrated_bloc')) {
    state.push('bloc');
  }
  if (has('flutter_riverpod') || has('hooks_riverpod') || has('riverpod')) {
    state.push('riverpod');
  }
  if (has('provider')) {
    state.push('provider');
  }
  if (has('get')) {
    state.push('getx');
  }
  if (has('mobx') || has('flutter_mobx')) {
    state.push('mobx');
  }
  if (config?.stateManagement !== undefined && ['cubit', 'bloc', 'both'].includes(config.stateManagement) && !state.includes('bloc')) {
    state.unshift('bloc');
  }

  let di: DiLibrary = 'manual';
  if (has('injectable')) {
    di = 'injectable';
  } else if (has('get_it')) {
    di = 'get_it';
  } else if (state.includes('riverpod')) {
    di = 'riverpod';
  } else if (state.includes('getx')) {
    di = 'getx';
  } else if (state.includes('provider')) {
    di = 'provider';
  }
  if (config?.dependencyInjection === 'get_it_injectable') {
    di = 'injectable';
  } else if (config?.dependencyInjection === 'get_it') {
    di = 'get_it';
  }

  const network: NetworkLibrary[] = [];
  if (has('dio') || config?.network === 'dio') {
    network.push('dio');
  }
  if (has('http') || config?.network === 'http') {
    network.push('http');
  }
  if (has('retrofit')) {
    network.push('retrofit');
  }
  if (has('chopper')) {
    network.push('chopper');
  }

  let routing: RoutingLibrary = 'navigator';
  if (has('go_router') || config?.routing === 'go_router') {
    routing = 'go_router';
  } else if (has('auto_route') || config?.routing === 'auto_route') {
    routing = 'auto_route';
  } else if (has('get')) {
    routing = 'getx';
  }

  const models: ModelStyle[] = [];
  if (has('freezed') || has('freezed_annotation') || config?.modelGeneration === 'freezed') {
    models.push('freezed');
  }
  if (has('json_serializable') || has('json_annotation') || config?.modelGeneration === 'json_serializable') {
    models.push('json_serializable');
  }
  models.push('manual');

  const riverpodVersion =
    options.lockVersions?.get('riverpod') ??
    options.lockVersions?.get('flutter_riverpod') ??
    all.get('flutter_riverpod') ??
    all.get('hooks_riverpod') ??
    all.get('riverpod');
  const riverpodMajor = state.includes('riverpod') ? majorVersion(riverpodVersion) : undefined;

  return {
    packageName: pubspec.name,
    state,
    di,
    network,
    routing,
    models,
    testing: {
      flutterTest: has('flutter_test'),
      blocTest: has('bloc_test'),
      mocktail: has('mocktail'),
      mockito: has('mockito'),
      patrol: has('patrol'),
      integrationTest: has('integration_test'),
    },
    ...(riverpodMajor === undefined ? {} : { riverpodMajor }),
    equatable: has('equatable'),
    fromFlutterArchitect: config !== undefined,
  };
}
