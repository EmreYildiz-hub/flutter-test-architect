# DevOrbit Test bölümü — tasarım notu (3. aşama ve sonrası)

Durum: **tasarım**, henüz uygulanmadı. 1. ve 2. aşama (proje tanıma, test üretimi) bu depoda hazır.

## Hedef akış

```
VS Code (Flutter Test Architect)         GitHub deposu (kullanıcının projesi)            DevOrbit → Test
────────────────────────────────         ───────────────────────────────────            ────────────────
test üret / senaryo kataloğunu yaz  ──►  test/…_test.dart                          ◄── kataloğu oku (Contents API)
                                         integration_test/ veya patrol_test/            senaryoları listele, seç, parametre gir
                                         .devorbit/scenarios.yaml                       "Çalıştır"
                                         .github/workflows/devorbit-test.yml       ◄── workflow_dispatch (scenarios, params, run_id)
                                         Actions çalıştırması → junit.xml + ekran  ──►  çalıştırmayı bul, artifact indir,
                                         görüntüleri (artifact)                         JUnit'i ayrıştır, sonuçları göster
```

Destek taleplerine bağlama hedef değildir.

## 1. Senaryo kataloğu: `.devorbit/scenarios.yaml`

Eklenti üretir ve günceller (komut: *Senaryo kataloğunu güncelle*); kullanıcı elle de düzenleyebilir. Elle eklenen alanlar korunur (eklenti yalnızca `generated: true` kayıtları yeniden yazar).

```yaml
version: 1
project: bloc_clean_app            # pubspec name
flutter: stable                    # veya "3.44.4"; iş akışı bunu kullanır
scenarios:
  - id: todos-cubit-load-success   # kararlı, benzersiz; dosya + test adından türetilir
    title: "TodosCubit: load() succeeds"
    type: unit                     # unit | widget | e2e | api
    tags: [todos, cubit, smoke]
    file: test/features/todos/presentation/cubit/todos_cubit_test.dart
    name: "TodosCubit load() succeeds"   # flutter test --plain-name ile seçilir
    generated: true
  - id: login-flow
    title: Giriş yapıp listeye gitme
    type: e2e
    runner: patrol                 # flutter_test (varsayılan) | patrol | maestro
    tags: [auth, critical]
    file: patrol_test/login_flow_test.dart
    params:
      - name: email
        type: string               # string | int | bool | enum
        default: demo@example.com
        required: true
      - name: password
        type: string
        secret: true               # DevOrbit'te maskeli; repo secret'ına referans verilebilir
    timeoutMinutes: 15
    platforms: [android]           # e2e için: android | ios | web
```

Kurallar:

- `id` yalnızca `[a-z0-9-]`; yeniden üretimde aynı test için aynı kalır (`GeneratedTest.scenarios` zaten senaryo başlıklarını veriyor; id bunların slug'ı + dosya yolu kısaltması).
- `type: api` = repository/servis senaryoları (sahte adapter ile); gerçek bir ortama karşı API testi istenirse `params.baseUrl` ile `--dart-define` üzerinden verilir.
- Parametreler testlere `--dart-define=DEVORBIT_PARAMS=<json>` ile gider; test içinde okumak için üretilen küçük yardımcı:

  ```dart
  // test/devorbit_params.dart (eklenti üretir)
  import 'dart:convert';
  final devorbitParams = (jsonDecode(const String.fromEnvironment('DEVORBIT_PARAMS', defaultValue: '{}')) as Map).cast<String, Object?>();
  ```

## 2. İş akışı: `.github/workflows/devorbit-test.yml`

Eklenti üretir; DevOrbit bunu `workflow_dispatch` ile tetikler.

```yaml
name: DevOrbit Test
run-name: DevOrbit test ${{ inputs.run_id }}   # DevOrbit çalıştırmayı bu adla bulur

on:
  workflow_dispatch:
    inputs:
      scenarios:
        description: Senaryo id'leri (virgülle) veya "all" / "tag:smoke"
        required: true
        default: all
      params:
        description: JSON, senaryo parametreleri ({"login-flow":{"email":"..."}})
        required: false
        default: '{}'
      run_id:
        description: DevOrbit çalıştırma kimliği
        required: true

permissions:
  contents: read

jobs:
  unit-widget:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: subosito/flutter-action@v2
        with: { channel: stable, cache: true }
      - run: flutter pub get
      - run: dart pub global activate junitreport
      - name: Seçilen senaryoları çalıştır
        run: dart run .devorbit/run_scenarios.dart --scenarios "${{ inputs.scenarios }}" --params '${{ inputs.params }}' --types unit,widget,api --out build/devorbit
      - uses: actions/upload-artifact@v4
        if: always()
        with:
          name: devorbit-results-unit
          path: build/devorbit/   # junit.xml, results.json, screenshots/

  e2e:
    if: contains(inputs.scenarios, 'all') || contains(inputs.scenarios, 'e2e') # ayrıntı: run_scenarios.dart --list e2e
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: subosito/flutter-action@v2
        with: { channel: stable, cache: true }
      - name: Android emülatörde Patrol
        uses: reactivecircus/android-emulator-runner@v2
        with:
          api-level: 34
          script: dart run .devorbit/run_scenarios.dart --scenarios "${{ inputs.scenarios }}" --params '${{ inputs.params }}' --types e2e --out build/devorbit
      - uses: actions/upload-artifact@v4
        if: always()
        with:
          name: devorbit-results-e2e
          path: build/devorbit/
```

`.devorbit/run_scenarios.dart` (eklenti üretir, bağımlılıksız):

1. `scenarios.yaml`'ı okur, `--scenarios` seçimini (`all`, id listesi, `tag:x`, `type:x`) çözer.
2. Senaryoları dosyaya göre gruplar; her dosya için `flutter test <file> --plain-name "<name>" --machine --dart-define=DEVORBIT_PARAMS=…` (e2e: `patrol test -t <file> --dart-define …` veya `maestro test <flow> -e KEY=VAL`).
3. `--machine` çıktısını `tojunit` ile `junit.xml`'e çevirir; her test sonucunu senaryo id'siyle eşleyen `results.json` yazar (`{id, status, durationMs, failure?, screenshots[]}`).
4. Ekran görüntüleri: widget testleri başarısız olunca `matchesGoldenFile` farkları ve üretilen testlerdeki `takeScreenshot` yardımcı çıktıları; Patrol/Maestro'nun kendi ekran görüntüleri `build/devorbit/screenshots/<id>/` altına toplanır.
5. Seçilen herhangi bir senaryo başarısızsa çıkış kodu 1 (Actions'ta kırmızı), ama artifact her durumda yüklenir.

## 3. DevOrbit tarafı (Test bölümü)

- **Entegrasyon**: proje → GitHub deposu bağlantısı (mevcut fine-grained token; gereken izinler: *Contents: read*, *Actions: read & write*, *Metadata: read*).
- **Katalog**: `GET /repos/{o}/{r}/contents/.devorbit/scenarios.yaml?ref=<branch>` → listele; tür/etiket filtresi; parametre formu `params` şemasından.
- **Çalıştır**: `POST /repos/{o}/{r}/actions/workflows/devorbit-test.yml/dispatches` gövdesi `{ref, inputs: {scenarios, params, run_id}}`. API çalıştırma kimliği döndürmediği için DevOrbit `run_id` üretir ve `GET …/actions/workflows/devorbit-test.yml/runs?event=workflow_dispatch` içinde `display_title` = `DevOrbit test <run_id>` olanı bulur.
- **İzleme**: çalıştırma `status`/`conclusion`'ını yoklar (ör. 10 sn), iş ve adım durumlarını gösterir.
- **Sonuçlar**: `GET …/runs/{id}/artifacts` → `devorbit-results-*` zip'lerini indirir; `results.json` (yoksa `junit.xml`) ayrıştırılır; senaryo başına durum, süre, hata mesajı, ekran görüntüleri; geçmiş çalıştırmalarla karşılaştırma (kararsız test işareti).
- **Hatalar**: dispatch 403 → token izni eksik mesajı; 404 → iş akışı dosyası yok, eklentide *DevOrbit iş akışını oluştur* komutunu öner; 422 → girdi adları uyuşmuyor (katalog/iş akışı sürümü).

## 4. Uçtan uca senaryolar (Patrol / Maestro)

- Projede `patrol` varsa Patrol, yoksa kullanıcıya Patrol (Dart, mevcut widget bilgisiyle uyumlu) veya Maestro (YAML, uygulama kodu gerektirmez) seçimi sorulur.
- Proje haritasındaki **rotalardan** başlangıç senaryoları: her rota için "uygulama açılır → rotaya gidilir → sayfa çizilir"; giriş sayfası (adında `login`/`auth`) varsa parametreli giriş akışı (`email`, `password` parametreleri, `secret: true`).
- Sayfa widget'larındaki `TextField`/`ElevatedButton` gibi öğeler için analyzer'dan `Key`/metin bilgisi okunur; anahtar yoksa eklenti `Key` eklemeyi önerir (kod değişikliği onaylı).
- Patrol testleri `patrol_test/` altına, Maestro akışları `.maestro/` altına yazılır; ikisi de kataloğa `type: e2e` olarak girer.

## 5. AI ile senaryo önerisi (isteğe bağlı, açık onaylı)

- Varsayılan **kapalı** (`flutterTestArchitect.ai.enabled: false`). Her istekte, gönderilecek içerik (seçili sınıfın kaynağı + analyzer özeti, hangi dosyalar) bir önizlemede gösterilir ve **"Anthropic'e gönder"** onayı alınır; onaysız hiçbir kod gönderilmez.
- Kullanıcının kendi Anthropic API anahtarı VS Code SecretStorage'da tutulur; model ayarlanabilir (varsayılan güncel Claude modeli). DevOrbit üzerinden ücretli planda anahtarı DevOrbit sağlayabilir — o durumda da aynı onay ekranı.
- Çıktı: önerilen ek senaryolar (sınır değerleri, hata yolları) — eklenti bunları **diff önizlemesi** ile gösterir, kullanıcı seçtiklerini dosyaya ve kataloğa ekler. Önerilen her test yine `flutter test` ile çalıştırılıp geçmeyenler işaretlenir.
- Gönderilmeyecekler: `.env`, `*.jks`, `google-services.json`, `GoogleService-Info.plist`, `secrets` içeren dosyalar ve `params` içindeki `secret: true` değerleri.

## 6. Ürünleştirme notları

- Ücretsiz çekirdek: proje haritası + test üretimi (yerel, ağsız).
- Ücretli olabilecekler: DevOrbit'ten uzaktan çalıştırma ve geçmiş/raporlar, e2e senaryo üretimi, AI önerileri, takım panosu.
- Lisans kontrolü gerekirse yalnızca ücretli komutlarda ve DevOrbit hesabı üzerinden; yerel test üretimi her zaman çevrimdışı çalışmalı.

## 7. Yayın

- Marketplace kimliği: `EmreY.flutter-test-architect`.
- EmreY yayıncısına bu depo için **ayrı bir Trusted Publishing politikası** eklenmeli (repo: `EmreYildiz-hub/flutter-test-architect`, iş akışı: `publish.yml`); sonra repo değişkeni `MARKETPLACE_TRUSTED_PUBLISHING=true`.
- Sürüm, DevOrbit panelindeki "Yeni sürüm yayınla" ile `release-prepare.yml` (`workflow_dispatch`, input `bump`) tetiklenerek çıkarılır; o iş akışı etiketi itip `publish.yml`'ı başlatır.
