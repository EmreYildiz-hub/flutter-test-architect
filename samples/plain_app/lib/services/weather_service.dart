import 'dart:convert';

import 'package:http/http.dart' as http;

import '../models/weather.dart';

class WeatherService {
  WeatherService({http.Client? client}) : _client = client ?? http.Client();

  final http.Client _client;

  Future<Weather> fetchWeather(String city) async {
    final response = await _client.get(Uri.parse('https://api.example.com/weather?city=$city'));
    if (response.statusCode != 200) {
      throw Exception('Failed to load weather (${response.statusCode})');
    }
    return Weather.fromJson(jsonDecode(response.body) as Map<String, dynamic>);
  }
}
