# Changelog

## [Unreleased]

## [0.2.0] - 2027-01-01

### Added
- Versioned API (`exports.v1`) for companion extensions: project and class lists, test generation and
  test runs with results. It never overwrites files and never opens a dialog.

### Fixed
- Windows: Flutter SDK and test paths with spaces are quoted when Flutter is started.

## [0.1.2] - 2026-12-03

### Changed
- Maintenance release.

## [0.1.1] - 2026-12-03

### Changed
- Maintenance release.

## [0.1.0]

### Added

- Project map view: recognises the architecture (state management, DI, network, routing, models, test packages), the folder structure (feature-first, clean architecture layers, layered, flat), classes, routes and which classes have tests. Uses `.flutter_architect/config.json` when present.
- Classes are read with the Dart analyzer through a bundled helper that runs on the user's Flutter SDK (`package:analyzer` 6.x–13.x).
- Test generation for Cubits/Blocs (bloc_test + mocktail or plain tests), repositories/services (success, server error, timeout with Dio adapter / http MockClient / mocks), models (fromJson/toJson round trip), value objects, Riverpod notifiers, ChangeNotifiers and pages/widgets (MockCubit, fake notifiers, get_it registration).
- Missing dev_dependencies are listed and added with `flutter pub add --dev` only after confirmation; otherwise package-free fakes are generated.
- Turkish and English UI.
