import 'package:dio/dio.dart';
import 'package:get_it/get_it.dart';

import '../../features/auth/data/repositories/auth_repository_impl.dart';
import '../../features/auth/domain/auth_repository.dart';
import '../../features/auth/presentation/bloc/auth_bloc.dart';
import '../../features/todos/data/datasources/todo_remote_data_source.dart';
import '../../features/todos/data/repositories/todo_repository_impl.dart';
import '../../features/todos/domain/repositories/todo_repository.dart';
import '../../features/todos/presentation/cubit/todos_cubit.dart';

final getIt = GetIt.instance;

void configureDependencies() {
  getIt
    ..registerLazySingleton<Dio>(() => Dio(BaseOptions(baseUrl: 'https://api.example.com')))
    ..registerLazySingleton<TodoRemoteDataSource>(() => TodoRemoteDataSource(getIt<Dio>()))
    ..registerLazySingleton<TodoRepository>(() => TodoRepositoryImpl(getIt<TodoRemoteDataSource>()))
    ..registerLazySingleton<AuthRepository>(() => AuthRepositoryImpl(dio: getIt<Dio>()))
    ..registerFactory<TodosCubit>(() => TodosCubit(getIt<TodoRepository>()))
    ..registerFactory<AuthBloc>(() => AuthBloc(authRepository: getIt<AuthRepository>()));
}
