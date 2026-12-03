class Book {
  Book({required this.isbn, required this.title, required this.authors, required this.price, this.publishedAt});

  factory Book.fromJson(Map<String, dynamic> json) => Book(
        isbn: json['isbn'] as String,
        title: json['title'] as String,
        authors: (json['authors'] as List<dynamic>).cast<String>(),
        price: (json['price'] as num).toDouble(),
        publishedAt: json['published_at'] == null ? null : DateTime.parse(json['published_at'] as String),
      );

  final String isbn;
  final String title;
  final List<String> authors;
  final double price;
  final DateTime? publishedAt;

  Map<String, dynamic> toJson() => {
        'isbn': isbn,
        'title': title,
        'authors': authors,
        'price': price,
        'published_at': publishedAt?.toIso8601String(),
      };
}
