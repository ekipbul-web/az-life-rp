# AZ Life RP

Azərbaycan mövzulu, kiçik sosial şəhər məhəlləsində keçən mobil multiplayer roleplay oyunu.

## Aktiv layihə

**Aktiv klient:** Babylon.js + Vite (`web/`).
**Server:** Node.js, Express, PostgreSQL və WebSocket (`server/`).
**Platforma hədəfi:** mobil brauzer və Android cihazlar; kompakt xəritə və zəif cihazlara uyğun optimizasiya.

## AZ Life RP 2.0 sistemləri

### Oyun və vizual
- Kompakt Bakı məhəlləsi: polis bölməsi, xəstəxana, market, kafe, yaşayış binaları və avtoservis.
- Üçüncü şəxs kamera, toxunma joystick-i, qaçış və tullanma.
- Gündüz/gecə işıq dövrü, duman, kölgələr, yol nişanları, səki və küçə dekorasiyası.
- Minimap və mobil ölçülərə uyğun şüşə HUD.
- Personaj üçün saç rəngi və geyim seçimi.
- Skeletli GLB personajı, prosedural yeriş/qaçış və rəqs/salam animasiyaları; emote-lar digər oyunçulara WebSocket ilə ötürülür.
- Sedan prototipi, ön təkər sükanı, dönmə zamanı təkər hərəkəti, əyləc stop işıqları və sürət göstəricisi.
- Polis, xəstəxana, market, kafe, avtoservis və yanacaqdoldurma məntəqəsində hərəkət edən NPC-lər; yaxınlaşaraq mobil düymə ilə dialoq açmaq və NPC-ləri minimapda görmək.
- Polis, həkim, market işçisi və mexanik peşələrinə uyğun NPC-lərlə danışaraq birbaşa işə qəbul olunmaq.

### Sosial və multiplayer
- Hesab qeydiyyatı/girişi, JWT sessiyası və real vaxt oyunçu mövqeləri.
- Şəhər çat sistemi.
- Dostluq sorğusu göndərmə, qəbul etmə və dost siyahısı.
- Multiplayer emote sinxronizasiyası.

### İqtisadiyyat və rol sistemləri
- PostgreSQL-də saxlanılan nağd pul, bank balansı, peşə və tapşırıq irəliləyişi.
- Polis, həkim, taksi, market işçisi və mexanik peşələri.
- Tapşırıq irəliləyişi yalnız uyğun iş yerinə yaxın olduqda artır; hər 3 tapşırıq üçün 250 ₼ mükafat.
- Banka pul yatırma və bankdan pul çıxarma.
- 3,500 ₼-ə Bakı Sedan almaq, yanacağın sərfiyyatı və 300 ₼-ə yanacaqdoldurma məntəqəsində doldurmaq; 1,200 ₼-ə mərkəz mənzili kirayələmək.
- Saç və geyim seçimlərinin profilə yazılması.

## Konfiqurasiya

| Dəyişən | Harada | Təsvir |
|---|---|---|
| `VITE_API_URL` | `web/.env` | Backend ünvanı; boş olduqda standart Render API-si istifadə edilir. |
| `ALLOWED_ORIGINS` | Server mühiti | İcazəli veb origin-ləri vergüllə ayırın; boş olduqda bütün origin-lər açıqdır. |
| `DATABASE_URL`, `JWT_SECRET`, `PGSSL`, `PORT` | Server mühiti | PostgreSQL bağlantısı, JWT açarı, SSL seçimi və server portu. |

Serverdə `JWT_SECRET` ən azı 32 simvol olmalıdır. İstehsal mühitində `ALLOWED_ORIGINS` üçün oyunun domenini açıq şəkildə təyin edin.

## Lokal web build

```sh
cd web
npm install
npm run build
npm run dev
```

İstehsal build-i `web/dist/` qovluğuna yazılır. GitHub Actions hər web dəyişikliyində Vite build yoxlamasını işə salır.

## Server mühiti

```sh
cd server
npm install
npm start
```

Tələb olunan mühit dəyişənləri:
- `DATABASE_URL` — PostgreSQL bağlantısı
- `JWT_SECRET` — ən azı 32 simvolluq təsadüfi gizli açar
- `PGSSL=true` — PostgreSQL SSL tələb olunursa
- `PORT` — platformanın təyin etdiyi port

Render konfiqurasiyası `render.yaml` faylındadır. Sağlamlıq yoxlaması `/health` ünvanındadır.

## Hələ tamamlanmalı mərhələlər

- Skelet animasiyalarının daha təbii blend/interpolasiyası və real cihazlarda model/rig optimizasiyası.
- Peşələr üçün fərqli, mərhələli missiyalar və NPC-lərlə qarşılıqlı əlaqə.
- Ev interyerləri, qaraj ekranı və avtomobil parkı.
- Dostlarla şəxsi mesajlaşma, tədbirlər və səsli söhbət.
- Server-authoritative avtomobil fizikası və daha güclü multiplayer anti-cheat.
- Real Android cihazlarda performans, toxunma və APK testləri.

## Təhlükəsizlik

Parol, JWT secret, PostgreSQL bağlantı sirri, imza keystore-u və token-ləri Git-ə əlavə etməyin. Bu dəyərlər hosting mühitinin secret/environment variables bölməsində saxlanmalıdır.
