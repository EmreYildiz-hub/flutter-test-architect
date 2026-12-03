class UserModel {
  const UserModel({required this.id, required this.email, required this.name, this.avatarUrl});

  factory UserModel.fromJson(Map<String, dynamic> json) {
    return UserModel(
      id: json['id'] as String,
      email: json['email'] as String,
      name: json['full_name'] as String,
      avatarUrl: json['avatar_url'] as String?,
    );
  }

  final String id;
  final String email;
  final String name;
  final String? avatarUrl;

  Map<String, dynamic> toJson() => {
        'id': id,
        'email': email,
        'full_name': name,
        'avatar_url': avatarUrl,
      };
}
