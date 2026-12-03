import 'package:flutter/material.dart';

import '../models/weather.dart';
import '../services/weather_service.dart';
import '../widgets/temperature_label.dart';

class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key, this.service});

  final WeatherService? service;

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  late final WeatherService _service = widget.service ?? WeatherService();
  Weather? _weather;
  String? _error;

  Future<void> _load() async {
    try {
      final weather = await _service.fetchWeather('Istanbul');
      setState(() => _weather = weather);
    } catch (e) {
      setState(() => _error = e.toString());
    }
  }

  @override
  Widget build(BuildContext context) {
    final weather = _weather;
    return Scaffold(
      appBar: AppBar(title: const Text('Weather')),
      body: Center(
        child: weather != null
            ? TemperatureLabel(value: weather.temperature)
            : Text(_error ?? 'Tap refresh'),
      ),
      floatingActionButton: FloatingActionButton(onPressed: _load, child: const Icon(Icons.refresh)),
    );
  }
}
