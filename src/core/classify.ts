/** Decides what kind of test target each class is. */
import { parseType, simpleName } from './dartTypes';
import { baseTypeName, type ClassInfo, type FileOutline, type OutlineIndex } from './outline';

export type ItemKind =
  | 'bloc'
  | 'cubit'
  | 'notifier'
  | 'changeNotifier'
  | 'getxController'
  | 'repository'
  | 'model'
  | 'entity'
  | 'page'
  | 'widget';

export type Layer = 'state' | 'data' | 'models' | 'ui';

export const KIND_LAYER: Readonly<Record<ItemKind, Layer>> = {
  bloc: 'state',
  cubit: 'state',
  notifier: 'state',
  changeNotifier: 'state',
  getxController: 'state',
  repository: 'data',
  model: 'models',
  entity: 'models',
  page: 'ui',
  widget: 'ui',
};

const BLOC_BASES = new Set(['Bloc', 'HydratedBloc', 'ReplayBloc']);
const CUBIT_BASES = new Set(['Cubit', 'HydratedCubit', 'ReplayCubit']);
const NOTIFIER_BASES = new Set([
  'Notifier',
  'AsyncNotifier',
  'StreamNotifier',
  'AutoDisposeNotifier',
  'AutoDisposeAsyncNotifier',
  'AutoDisposeStreamNotifier',
  'FamilyNotifier',
  'FamilyAsyncNotifier',
  'AutoDisposeFamilyNotifier',
  'AutoDisposeFamilyAsyncNotifier',
  'StateNotifier',
]);
const WIDGET_BASES = new Set([
  'StatelessWidget',
  'StatefulWidget',
  'ConsumerWidget',
  'ConsumerStatefulWidget',
  'HookWidget',
  'HookConsumerWidget',
  'StatefulHookWidget',
  'StatefulHookConsumerWidget',
  'GetView',
  'GetWidget',
]);
const SERVICE_NAME = /(Repository|RepositoryImpl|Service|ServiceImpl|DataSource|Datasource|DataSourceImpl|Api|ApiClient|ApiService|Client|Gateway|UseCase|Usecase|Interactor)$/;
const PAGE_NAME = /(Page|Screen|View)$/;
const PAGE_DIR = /\/(pages|screens|views|view|screen|page)\//;
export const HTTP_TYPES = new Set(['Dio', 'Client', 'http.Client', 'BaseClient', 'http.BaseClient']);

export function hasJson(c: ClassInfo): boolean {
  return (
    c.constructors.some((k) => k.name === 'fromJson') ||
    c.methods.some((m) => m.name === 'fromJson' && m.isStatic) ||
    c.annotations.some((a) => /^(freezed|Freezed|JsonSerializable)\b/.test(a))
  );
}

export function isFreezed(c: ClassInfo): boolean {
  return c.annotations.some((a) => /^(freezed|Freezed|unfreezed)\b/.test(a));
}

export function hasValueEquality(c: ClassInfo, index?: OutlineIndex): boolean {
  if (isFreezed(c) || c.methods.some((m) => m.name === '==')) {
    return true;
  }
  if (c.mixins.some((m) => baseTypeName(m) === 'EquatableMixin')) {
    return true;
  }
  if (c.superclass === null) {
    return false;
  }
  const base = baseTypeName(c.superclass);
  if (base === 'Equatable') {
    return true;
  }
  const parent = index?.classes.get(base);
  return parent !== undefined && parent.decl !== c && hasValueEquality(parent.decl, index);
}

/** Types of the constructor parameters and fields (`final Dio _dio`). */
export function dependencyTypes(c: ClassInfo): string[] {
  const types: string[] = [];
  for (const ctor of c.constructors) {
    for (const p of ctor.params) {
      const type = p.type !== '' ? p.type : (c.fields.find((f) => f.name === p.name)?.type ?? '');
      if (type !== '') {
        types.push(type);
      }
    }
  }
  for (const f of c.fields) {
    if (!f.isStatic && f.type !== null) {
      types.push(f.type);
    }
  }
  return types;
}

export function usesHttpClient(c: ClassInfo): boolean {
  return dependencyTypes(c).some((t) => HTTP_TYPES.has(baseTypeName(t)));
}

function isWidget(c: ClassInfo): boolean {
  return c.superclass !== null && WIDGET_BASES.has(baseTypeName(c.superclass));
}

export function classify(c: ClassInfo, file: FileOutline, index: OutlineIndex, routedWidgets: ReadonlySet<string>): ItemKind | undefined {
  if (c.name.startsWith('_') || c.name === '') {
    return undefined;
  }
  const base = c.superclass === null ? '' : baseTypeName(c.superclass);
  if (BLOC_BASES.has(base)) {
    return 'bloc';
  }
  if (CUBIT_BASES.has(base)) {
    return 'cubit';
  }
  if (NOTIFIER_BASES.has(base) || (base === `_$${c.name}` && c.annotations.some((a) => /^[Rr]iverpod\b/.test(a)))) {
    return 'notifier';
  }
  if (base === 'ChangeNotifier' || base === 'ValueNotifier' || c.mixins.some((m) => baseTypeName(m) === 'ChangeNotifier')) {
    return 'changeNotifier';
  }
  if (base === 'GetxController' || base === 'GetxService' || base === 'FullLifeCycleController') {
    return 'getxController';
  }
  if (isWidget(c)) {
    if (routedWidgets.has(c.name) || PAGE_NAME.test(c.name) || PAGE_DIR.test(`/${file.path}`)) {
      return 'page';
    }
    return 'widget';
  }
  if (hasJson(c)) {
    return 'model';
  }
  if (c.isAbstract || c.isSealed) {
    return undefined;
  }
  const publicMethods = c.methods.filter((m) => !m.name.startsWith('_') && !m.isStatic && !m.isGetter && !m.isSetter && m.name !== '==' && m.name !== 'toString');
  if ((SERVICE_NAME.test(c.name) || usesHttpClient(c)) && publicMethods.length > 0) {
    return 'repository';
  }
  if (hasValueEquality(c, index) && !/(State|Event|Failure|Exception|Error)$/.test(c.name)) {
    const parent = base === '' ? undefined : index.classes.get(base);
    if (parent === undefined) {
      return 'entity';
    }
  }
  return undefined;
}

/** For `Cubit<TodosState>` / `Bloc<AuthEvent, AuthState>` / `Notifier<List<X>>`. */
export function stateTypeOf(c: ClassInfo): { event?: string; state: string } | undefined {
  if (c.superclass === null) {
    return undefined;
  }
  const t = parseType(c.superclass);
  if (t.args.length === 0) {
    return undefined;
  }
  if (BLOC_BASES.has(simpleName(t)) && t.args.length >= 2) {
    return { event: t.args[0]?.source ?? 'dynamic', state: t.args[1]?.source ?? 'dynamic' };
  }
  return { state: t.args[t.args.length - 1]?.source ?? 'dynamic' };
}
