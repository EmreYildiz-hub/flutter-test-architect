import 'package:json_annotation/json_annotation.dart';

import '../../domain/entities/todo.dart';

part 'todo_model.g.dart';

@JsonSerializable(fieldRename: FieldRename.snake)
class TodoModel {
  const TodoModel({
    required this.id,
    required this.title,
    this.isDone = false,
    required this.createdAt,
    this.tags = const [],
    this.priority = TodoPriority.normal,
    this.note,
  });

  factory TodoModel.fromJson(Map<String, dynamic> json) => _$TodoModelFromJson(json);

  final int id;
  final String title;
  final bool isDone;
  final DateTime createdAt;
  final List<String> tags;
  final TodoPriority priority;
  @JsonKey(name: 'description')
  final String? note;

  Map<String, dynamic> toJson() => _$TodoModelToJson(this);

  Todo toEntity() => Todo(id: id, title: title, isDone: isDone);
}

enum TodoPriority {
  @JsonValue('low')
  low,
  @JsonValue('normal')
  normal,
  @JsonValue('high')
  high,
}
