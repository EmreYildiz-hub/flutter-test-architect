import 'dart:convert';

import 'package:http/http.dart' as http;

class ApiException implements Exception {
  ApiException(this.statusCode);

  final int statusCode;
}

class ApiClient {
  ApiClient(this.client, {this.baseUrl = 'https://api.example.com'});

  final http.Client client;
  final String baseUrl;

  Future<dynamic> getJson(String path) async {
    final response = await client.get(Uri.parse('$baseUrl$path'));
    if (response.statusCode >= 400) {
      throw ApiException(response.statusCode);
    }
    return jsonDecode(response.body);
  }
}
