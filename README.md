# AZ Life RP

Azərbaycan mövzulu, kiçik sosial şəhər məhəlləsində keçən mobil multiplayer roleplay prototipi.

## Cari vəziyyət

**Mərhələ:** erkən PlayCanvas 3D prototipi — hələ tam oyun və ya APK buraxılışı deyil.

### Web klienti (`web/`)
- PlayCanvas Engine 2.7 və Vite.
- Üçüncü şəxs kamera, toxunma ilə kamera döndərmə və yaxınlaşdırma.
- Mobil joystick, qaçış və tullanma düymələri.
- Sadə insanabənzər prototip personaj və animasiya.
- İlkin sedan avtomobili: minmə/düşmə, sürmə, əyləc, sürət göstəricisi.
- Kompakt sosial məhəllə: polis bölməsi, xəstəxana, market, kafe, yaşayış binaları və mərkəzi meydan.
- İlkin peşə seçimi (polis, həkim, taksi, market işçisi, mexanik), lokal tapşırıq irəliləyişi və oyun daxili pul göstəricisi.
- Hesab girişi/qeydiyyatı, WebSocket oyunçu mövqeləri və şəhər çatı.

### Server (`server/`)
- Node.js + Express.
- PostgreSQL (Neon ilə istifadə oluna bilər).
- JWT autentifikasiyası, bcrypt parol hash-i.
- WebSocket mövqe və çat mesajlarının ötürülməsi.
- Bakı OSM xəritə məlumatı üçün server keşləməsi.

### Köhnə prototip
- `game/` qovluğundakı Godot layihəsi saxlanılır; cari aktiv klient PlayCanvas-dır.

## Lokal build

```sh
cd web
npm install
npm run build
```

Build nəticəsi `web/dist/` qovluğuna yazılır. GitHub Actions hər `web/**` dəyişikliyində istehsal build-i yoxlayır və artifact yaradır.

## Server mühiti

Server üçün aşağıdakı mühit dəyişənləri tələb olunur:

- `DATABASE_URL` — PostgreSQL bağlantısı
- `JWT_SECRET` — ən azı 32 simvolluq təsadüfi gizli açar
- `PGSSL=true` — PostgreSQL SSL tələb olunursa
- `PORT` — platformanın təyin etdiyi port

Render konfiqurasiyası `render.yaml` faylındadır. API sağlamlıq yoxlaması `/health`, xəritə endpoint-i `/api/map/baku` ünvanındadır.

## Məhdudiyyətlər

- Şəhər hazırda kompakt 3D blok modelidir; binaların interyerləri, peşələr üzrə real server tapşırıqları və tam 3D assetlər hələ hazırlanmalıdır.
- Avtomobil sadə prototip geometriyası və arcade idarəetməsidir; real fizika sistemi deyil.
- Peşə seçimi və pul göstəricisi hazırda klient prototipidir; serverdə saxlanmır. Multiplayer mövqe sinxronizasiyası ilkin səviyyədədir; server-authoritative fizika, lag compensation və davamlı dünya hələ yoxdur.
- Səsli söhbət hazır deyil; serverdə yalnız siqnal ötürməsi üçün ilkin yer saxlanılıb.
- Android APK paketlənməsi, imzalanma və real cihaz testləri ayrıca mərhələdir.
- GitHub Actions build artifact-i özü ictimai veb-hostinq deyil.

## Təhlükəsizlik

Heç vaxt parol, JWT secret, Neon bağlantı sirri, imza keystore-u və ya token-i Git-ə əlavə etməyin. Bu dəyərlər hosting platformasının environment variables və GitHub Actions secrets bölməsində saxlanmalıdır.
