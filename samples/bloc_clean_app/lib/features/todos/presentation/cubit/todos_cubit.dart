import 'package:equatable/equatable.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import '../../domain/entities/todo.dart';
import '../../domain/repositories/todo_repository.dart';

part 'todos_state.dart';

class TodosCubit extends Cubit<TodosState> {
  TodosCubit(this._repository) : super(const TodosState());

  final TodoRepository _repository;

  Future<void> load() async {
    emit(state.copyWith(status: TodosStatus.loading));
    try {
      final todos = await _repository.getTodos();
      emit(state.copyWith(status: TodosStatus.success, todos: todos));
    } catch (e) {
      emit(state.copyWith(status: TodosStatus.failure, error: e.toString()));
    }
  }

  Future<void> add(String title) async {
    final todo = await _repository.addTodo(title);
    emit(state.copyWith(todos: [...state.todos, todo]));
  }

  Future<void> remove(int id) async {
    await _repository.deleteTodo(id);
    emit(state.copyWith(todos: state.todos.where((t) => t.id != id).toList()));
  }
}
