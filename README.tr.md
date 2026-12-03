# Flutter Test Architect

[English](README.md)

Herhangi bir Flutter projesini açın (Flutter Architect ile kurulmuş olması gerekmez) ve bir **proje haritası** görün: kullanılan mimari, feature'lar ve katmanlar, her Bloc/Cubit, notifier, repository, model, sayfa ve route, ve hangilerinin zaten testi olduğu. Bir sınıfa sağ tıklayıp **projeye uygun test üretin**: Bloc'lar için `bloc_test` + `mocktail`, repository'ler için başarılı/hatalı/zaman aşımı senaryoları, modeller için JSON gidiş-dönüş, sayfalar için sahte Cubit'li widget testi.

Üretilen testlerin ilk `flutter test`'te geçmesi hedeflenir. Deponun CI'ı dört örnek projenin (bloc + clean architecture, Riverpod + freezed, provider, düz `setState`) her sınıfı için test üretip çalıştırır.

## Projenizi nasıl okur

| Kaynak | Verdiği bilgi |
| --- | --- |
| `pubspec.yaml` (+ `pubspec.lock`) | Durum yönetimi (flutter_bloc, riverpod, provider, get), DI (get_it, injectable), ağ (dio, http), yönlendirme (go_router, auto_route), modeller (freezed, json_serializable), mevcut test paketleri (bloc_test, mocktail, mockito, patrol) |
| Klasör yapısı | Feature-first (`lib/features/*`, `lib/modules/*`), clean architecture katmanları (`data` / `domain` / `presentation`), türe göre katmanlı (`models`, `screens`, …) veya düz |
| **Dart analyzer** | Sınıflar, constructor'lar ve bağımlılıkları, metot gövdeleri (hangi bağımlılık metotları çağrılıyor, `emit(...)` çağrıları ve `try` mi `catch` içinde mi oldukları), `fromJson`'da okunan JSON anahtarları, provider'lar, `GoRoute` / `MaterialApp.routes` / `@RoutePage` |
| `.flutter_architect/config.json` | Varsa kullanılır (mimari, durum yönetimi, ağ, yönlendirme, model üretimi) |

Sınıflar düzenli ifadelerle değil, `package:analyzer` ile okunur: eklentiyle gelen küçük bir Dart yardımcı aracı **sizin Flutter SDK'nız** üzerinde çalışır. Yalnızca sözdizimini ayrıştırdığı için haritayı çıkarmak için `pub get` ya da kod üretimi gerekmez. İlk çalıştırmada yardımcı bir kez hazırlanır (`dart pub get` + VS Code'un genel depolamasında kernel snapshot); sonraki analizler yaklaşık bir saniye sürer.

## Proje haritası

**Flutter Test Architect** etkinlik çubuğu görünümünde:

- **Mimari** — klasör yapısı, durum yönetimi, DI, ağ, yönlendirme, model biçimi ve test paketleri.
- **Feature'lar** (feature'sız projelerde katmanlar) → **Durum / Veri / Modeller / Arayüz** → sınıflar. Yeşil onay: testi var. Boş daire: henüz test yok.
- **Rotalar** — yol → sayfa, sayfanın test durumuyla.

Sınıfa tıklayınca dosyası açılır. Satır içi eylemler: **Test üret**, **Testi aç**, **Testi çalıştır**. Feature ya da katmana sağ tık: **Eksik testleri üret**. Bir Dart dosyası, `pubspec.yaml` veya Flutter Architect yapılandırması kaydedilince harita yenilenir.

## Test üretimi

`lib/` altındaki bir Dart dosyasına (düzenleyicide ya da gezginde) sağ tıklayın, ağacı kullanın ya da **Flutter Test Architect: Test Üret** komutunu çalıştırın. Dosyada birden çok sınıf varsa birini seçersiniz (imlecin olduğu sınıf önceden seçilidir). Test, `lib/` yapısını yansıtarak `test/` altına, sınıfın adıyla yazılır (`test/features/todos/presentation/cubit/todos_cubit_test.dart`).

| Sınıf | Üretilen test |
| --- | --- |
| **Cubit / Bloc** | `super(...)` çağrısından başlangıç durumu; her public metot (Cubit) ya da her event (Bloc) için başarılı ve hatalı senaryo. Yayılan durumlar o yoldaki `emit(...)` çağrılarından okunur; `state.copyWith(status: X.loading)` → `isA<State>().having((s) => s.status, 'status', X.loading)`. Bağımlılıklar mock'lanır ve çağrıldıkları doğrulanır. Durumlar çalışma anındaki değerlere bağlıysa test etkileşimi doğrular ve bir `TODO` bırakır. |
| **Repository / servis / data source** | Her public async metot için **başarılı**, **sunucu hatası** ve **zaman aşımı**. Dio: sahte `HttpClientAdapter` (HTTP fiilini de kontrol eder); `package:http`: `MockClient`; diğer bağımlılıklar (data source, API istemcisi): mock. Yanıt JSON'u modelin `fromJson`'ından kurulur; `response.data['user']` gibi sarmalayıcılar dahil. Hatanın fırlatılması mı yakalanması mı gerektiği metodun `try`/`catch` yapısından çıkarılır. |
| **Model** (`fromJson`/`toJson`, json_serializable, freezed) | Örnek JSON ile `fromJson` (`fieldRename`, `@JsonKey(name:)`, `@JsonValue`, `@Default`, enum, tarih, iç içe modeller) ve alan kontrolleri; `toJson → fromJson` gidiş-dönüş; sınıfta değer eşitliği varsa gidiş-dönüş sonrası eşitlik. |
| **Değer nesnesi** (Equatable / `==`) | Aynı değerler eşit ve `hashCode` aynı; bir alan değişince eşit değil. |
| **Riverpod notifier** | Repository provider'ları mock'larla override edilmiş `ProviderContainer` (Riverpod 3'te retry kapalı); `build` başarılı/hatalı, her metot, `AsyncValue.guard` hataları. |
| **ChangeNotifier / GetX controller** | Her metot: dinleyiciler bilgilendirildi mi, bağımlılıklar çağrıldı mı, hata yakalandı mı / iletildi mi. |
| **Sayfa / widget** | `MaterialApp` içinde çizilir. Okuduğu Cubit/Bloc'lar `whenListen` ile `MockCubit`/`MockBloc` olur (sayfa `getIt<X>()` ile alıyorsa `GetIt.instance`'a da kaydedilir); Riverpod notifier'ları örnek veri döndüren sahteleriyle override edilir; provider `ChangeNotifier`'ları gerçek nesne + mock bağımlılıkla verilir. Sealed durumun her alt sınıfı ya da enum `status` alanının her değeri için ek bir test. |

### dev_dependencies

Projede olmayan bir paket (`mocktail`, `bloc_test`) gerektiren testi yazmadan önce eklenti paketleri listeler ve sorar:

- **Ekle ve üret** projede `flutter pub add --dev …` çalıştırır.
- **Paket eklemeden üret** bunun yerine elle yazılmış `noSuchMethod` fake'leri ve düz `flutter_test` testleri üretir (`bloc_test` olmadan).

Hiç mocktail kullanılmasın istiyorsanız `flutterTestArchitect.mockStyle` = `fakes`.

## Ayarlar

| Ayar | Varsayılan | |
| --- | --- | --- |
| `flutterTestArchitect.flutterSdkPath` | `""` | Flutter SDK klasörü. Boşsa: `dart.flutterSdkPath`, `FLUTTER_ROOT`, `PATH`, yaygın kurulum klasörleri. |
| `flutterTestArchitect.mockStyle` | `auto` | `auto` (mocktail, önce sorar), `mocktail`, `fakes`. |
| `flutterTestArchitect.refreshOnSave` | `true` | Kaydedince yeniden analiz et. |

## Gizlilik

Her şey sizin Flutter SDK'nızla yerelde çalışır. Tek ağ erişimi, ilk kullanımda yardımcı aracın `dart pub get`'i ve onayladığınız `flutter pub add`'dir. Kodunuz makinenizden çıkmaz.

## Sınırlamalar

- Beklentiler statik analizden gelir. Durumları çalışma anı değerlerine bağlı metotlar, tahmin edilmiş durumlar yerine etkileşim kontrolü ve bir `TODO` alır — üretilen testleri her kod gibi gözden geçirin.
- Mock'lar mocktail (ya da paketsiz fake) ile yazılır. Yalnızca mockito kullanan projeler mocktail testleri alır.
- `build.yaml`'da global verilen json_serializable seçenekleri (ör. `field_rename`) okunmaz; sınıf düzeyindeki `@JsonSerializable(...)` okunur.
- Riverpod family provider'ları ve `StreamNotifier`'lar yalnızca temel testleri alır.
- Analyzer yardımcı aracı `package:analyzer` 6.x – 13.x'i destekler (Dart 3.0+).

## Yol haritası

Uçtan uca senaryolar (Patrol/Maestro), senaryo kataloğu (`.devorbit/scenarios.yaml`) ve DevOrbit'in **Test** bölümünün seçilen senaryoları uzaktan çalıştırması için `workflow_dispatch` iş akışı: [docs/DEVORBIT-TEST-DESIGN.md](docs/DEVORBIT-TEST-DESIGN.md).

## Geliştirme

```bash
npm install
npm test                 # tip kontrolü, lint, derleme, birim testleri
npm run test:integration # samples/ ile VS Code içinde eklenti
npm run test:flutter     # her örnek sınıf için test üretir ve flutter test çalıştırır
FTA_MODE=fakes npm run test:flutter
npm run outlines         # test/fixtures/outlines dosyalarını samples/'dan yeniler
```

**F5** ile `samples/bloc_clean_app` (ya da tüm örnekler) açık bir Extension Development Host başlar.

`samples/` testlerde kullanılan dört küçük uygulamayı içerir: `bloc_clean_app` (feature-first + clean architecture, flutter_bloc, get_it, Dio, go_router, json_serializable), `riverpod_app` (Riverpod 3, freezed, http), `provider_app` (provider, http, feature klasörleri) ve `plain_app` (setState, http, düz).

## Lisans

MIT
