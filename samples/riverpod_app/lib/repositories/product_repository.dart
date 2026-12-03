import 'dart:async';
import 'dart:convert';

import 'package:http/http.dart' as http;

import '../models/product.dart';

class ProductRepository {
  ProductRepository(this._client, {this.baseUrl = 'https://api.example.com'});

  final http.Client _client;
  final String baseUrl;

  Future<List<Product>> fetchProducts() async {
    final response = await _client
        .get(Uri.parse('$baseUrl/products'))
        .timeout(const Duration(seconds: 10));
    if (response.statusCode != 200) {
      throw http.ClientException('HTTP ${response.statusCode}');
    }
    final body = jsonDecode(response.body) as Map<String, dynamic>;
    return (body['items'] as List<dynamic>)
        .map((e) => Product.fromJson(e as Map<String, dynamic>))
        .toList();
  }

  Future<Product?> findProduct(String id) async {
    try {
      final response = await _client.get(Uri.parse('$baseUrl/products/$id'));
      if (response.statusCode != 200) {
        return null;
      }
      return Product.fromJson(jsonDecode(response.body) as Map<String, dynamic>);
    } on Exception {
      return null;
    }
  }
}
