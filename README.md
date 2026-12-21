# Aze Rp Life

Android üçün 3D RP oyunu (three.js + Capacitor). APK GitHub Actions ilə qurulur.

## Telefondan APK necə alınır
1. GitHub-da yeni repo aç (github.com → New repository).
2. `project.zip` faylını repoya yüklə (Add file → Upload files).
3. Repoda `.github/workflows/build-apk.yml` faylını yarat (Add file → Create new file, adı tam belə yazılsın) və verilən mətni yapışdır.
4. Actions sekməsi → "Build Android APK" → Run workflow. ~8-12 dəq sonra "AzeRpLife-apk" artifact-ı yüklə, zip-dən çıxarıb `app-debug.apk`-ı qur.

## Oyun
Sol tərəf: joystick · Sağ tərəf: kamera · 🏃 qaçış · 🚗 maşına min/düş · ✋ əlaqə · 📱 telefon · 💬 çat (/me /do /try /b).


## Son böyük yeniləmə
- Serverdə təsdiqlənən market və çayxana alışları, xəstəxana müalicəsi və sürücülük vəsiqəsi.
- Yanacaq doldurma və mənzil kirayəsi server balansı ilə işləyir.
- Telefon menyusunda gündəlik mükafat, 7 günlük seriya, oyun statistikası və nailiyyətlər.
- Oyunçunun pul, bank, missiya və nailiyyət məlumatları seçilmiş AZ#1/TR#1 serverində saxlanılır.
