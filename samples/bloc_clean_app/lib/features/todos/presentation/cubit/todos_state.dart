part of 'todos_cubit.dart';

enum TodosStatus { initial, loading, success, failure }

class TodosState extends Equatable {
  const TodosState({this.status = TodosStatus.initial, this.todos = const [], this.error});

  final TodosStatus status;
  final List<Todo> todos;
  final String? error;

  TodosState copyWith({TodosStatus? status, List<Todo>? todos, String? error}) {
    return TodosState(status: status ?? this.status, todos: todos ?? this.todos, error: error ?? this.error);
  }

  @override
  List<Object?> get props => [status, todos, error];
}
