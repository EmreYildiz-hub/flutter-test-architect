import 'package:flutter/material.dart';

class TemperatureLabel extends StatelessWidget {
  const TemperatureLabel({super.key, required this.value, this.unit = 'C'});

  final double value;
  final String unit;

  @override
  Widget build(BuildContext context) => Text('${value.toStringAsFixed(1)}°$unit');
}
