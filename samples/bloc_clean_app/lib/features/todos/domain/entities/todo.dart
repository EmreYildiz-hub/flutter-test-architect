import 'package:equatable/equatable.dart';

class Todo extends Equatable {
  const Todo({required this.id, required this.title, this.isDone = false});

  final int id;
  final String title;
  final bool isDone;

  @override
  List<Object?> get props => [id, title, isDone];
}
