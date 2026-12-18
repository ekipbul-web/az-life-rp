# AZ Life RP

Azərbaycan mövzulu mobil multiplayer roleplay oyunu. Aktiv klient Babylon.js + Vite (`web/`), server Node.js + Express + PostgreSQL + WebSocket (`server/`).

## Oyun sistemləri

- Kompakt Bakı məhəlləsi, polis, xəstəxana, market, kafe, servis, yanacaq məntəqəsi və yaşayış binaları.
- Skeletli `man_player.glb` personajı, prosedural animasiyalar, oyunçu/NPC ad lövhələri və çat balonları.
- Mobil joystick, klaviatura (WASD/ox düymələri), gamepad, qaçış və tullanma.
- BMW Sport Sedan, BMW Coupe və Bakı Sedan; BMW modelləri yalnız seçildikdə yüklənir, seçilmiş avtomobil profildə yadda saxlanır.
- Multiplayer avtomobil vəziyyəti və 140 m radiusda oyunçu mövqelərinin sinxronizasiyası.
- Gündüz/gecə, yağış/duman/açıq hava, aşağı poliqonlu trafik və kirayə mənzil interyeri.
- Adaptiv render keyfiyyəti, yüngülləşdirilmiş kölgə yumşaltması, səs effektləri və istəyə bağlı ambient musiqi.
- Azərbaycan, Türk, İngilis və Rus dillərində əsas menyu/idarəetmə etiketləri.

## Missiyalar və iqtisadiyyat

- Polis, həkim, taksi, market işçisi və mexanik peşələri.
- Hər peşə üçün 3 mərhələli missiya marşrutu.
- Missiya tamamlama və yanacaq doldurma yoxlamaları API-dən göndərilən koordinatlara deyil, autentifikasiya olunmuş WebSocket sessiyasının serverdə qəbul etdiyi son mövqeyə əsaslanır.
- Hər missiyaya 100 ₼, hər üçüncü missiyaya əlavə 150 ₼; ilk 10 missiyanı tamamlayana birdəfəlik 500 ₼ nailiyyət bonusu.
- Nağd pul, bank, mənzil, avtomobil, yanacaq və görünüş seçimləri PostgreSQL-də saxlanılır.
- Yanacaq server vaxtı və serverin ölçdüyü hərəkət sürəti əsasında sərf olunur; client yanacaq azaltma endpoint-i yoxdur.

## Sosial və moderasiya

- JWT hesabları, eyni hesab üçün tək aktiv multiplayer sessiyası.
- Şəhər çatı, söyüş filtri, çat sürət limiti və müvəqqəti mute.
- Şəxsi mesaj: `/w istifadəçi mesaj`.
- Şikayət: `/report istifadəçi səbəb`.
- Admin mute: `/mute istifadəçi dəqiqə`.
- Dostluq sorğuları, qəbul, rədd/silmə və onlayn status.
- Admin şikayət siyahısı: `GET /api/moderation/reports`.

### Admin rolunun verilməsi

Admin rolunu etibarlı PostgreSQL idarəçisi verir:

```sql
UPDATE players SET role = 'admin' WHERE lower(username) = lower('ADMIN_USERNAME');
```

Admin yenidən daxil olduqda rol WebSocket sessiyasına yüklənir. Admin əmrləri serverdə rol yoxlamasından keçir.

## Təhlükəsizlik və CI

- Case-insensitive istifadəçi adı unikallığı.
- Giriş cəhdlərinin username və IP üzrə limitlənməsi; ortaq mobil IP-lərdə adi istifadəçiləri bloklamamaq üçün IP limiti yumşaldılıb.
- WebSocket hərəkət sürəti/teleport yoxlaması və yaxın oyunçulara mövqe yayımı.
- PostgreSQL idle connection xətası idarəsi, WebSocket heartbeat və təhlükəsiz shutdown.
- Node.js unit testləri: `cd server && npm test`.
- Tək GitHub Actions workflow server sintaksis/test yoxlaması və Vite production build-i icra edir, npm lock fayllarını yaradır.
- Service worker versiyalı keş istifadə edir; yeni GLB asset yayımlananda `ASSET_VERSION` artırılmalıdır. API və WebSocket sorğuları keşlənmir.

**Anti-cheat məhdudiyyəti:** server WebSocket-dən gələn mövqeləri sürət üzrə yoxlayır və missiya/yanacaq əməliyyatlarını həmin qəbul edilmiş mövqeyə bağlayır. Tam server-authoritative fizika — serverin hərəkəti input-lardan özü simulyasiya etməsi — ayrıca gələcək mərhələdir. Bütün mümkün speed-hack üsullarının aradan qalxdığı iddia edilmir.

## Konfiqurasiya

Server:
- `DATABASE_URL` — PostgreSQL bağlantısı
- `JWT_SECRET` — ən azı 32 simvolluq təsadüfi secret
- `PGSSL=true` — PostgreSQL SSL tələb olunursa
- `PORT` — hosting portu
- `ALLOWED_ORIGINS` — vergüllə ayrılmış frontend origin-ləri

Web:
- `VITE_API_URL` — backend URL; boşdursa Render default API istifadə olunur.

## Lokal işə salma

```sh
cd server
npm install
npm test
npm start
```

```sh
cd web
npm install
npm run build
npm run dev
```

## Test məhdudiyyətləri

Node.js sintaksis yoxlamaları və server domain unit testləri CI-də icra olunur. Real Android cihazında, brauzer multiplayer sessiyasında və canlı PostgreSQL mühitində end-to-end test ayrıca aparılmalıdır. 3D model görünüşü və mobil FPS cihazdan asılıdır.
