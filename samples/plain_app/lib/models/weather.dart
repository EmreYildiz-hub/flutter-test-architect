enum WeatherCondition { sunny, cloudy, rainy }

class Weather {
  const Weather({required this.city, required this.temperature, required this.condition, required this.updatedAt});

  factory Weather.fromJson(Map<String, dynamic> json) {
    return Weather(
      city: json['city'] as String,
      temperature: (json['temp'] as num).toDouble(),
      condition: WeatherCondition.values.byName(json['condition'] as String),
      updatedAt: DateTime.parse(json['updated_at'] as String),
    );
  }

  final String city;
  final double temperature;
  final WeatherCondition condition;
  final DateTime updatedAt;

  Map<String, dynamic> toJson() => {
        'city': city,
        'temp': temperature,
        'condition': condition.name,
        'updated_at': updatedAt.toIso8601String(),
      };
}
