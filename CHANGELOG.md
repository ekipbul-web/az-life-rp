# Dəyişikliklər (v1.1)

## Yeni: Cins sistemi və 6 fraksiya uniforması (hamısı kodla yaradılır)
| Fraksiya | Kişi | Qadın |
|---|---|---|
| Polis | furajka, kəmər/dəstə/rasiya, nişan, "POLİS" arxa yazısı | eyni set, qadın siluetində + saç stili furajka altında |
| **EMS** | açıq rəngli paramedik köynək, **əks etdirən narıncı zolaqlar**, qırmızı xaç yaması, stetoskop, dərman çantası, rasiya, "EMS" arxa yazısı | eyni set, qadın siluetində |
| News | qara blazer, qalstuk, mətbuat nişanı, lanyard, əl mikrofonu, "PRESS" | **qırmızı blazer + qara üst**, uzun saç, lanyard, **əl mikrofonu** |

* Yeni `src/outfit.js` (geyim/saç/uniforma qurucusu) – bütün ölçülər bir yerdə, asan tənzimlənir.
* Qadın karakter: ayrıca siluet (çiyin/omba/sinə), 0.96 boy miqyası, 4 saç stili (uzun, kare, quyruq, topuz).
* Karakter yaradıcıda **Cins** və **Saç stili** seçimi; qarderobda qadın üçün saç stili.
* Uniforma artıq mülki geyimi **üstündən yazmır** (əvvəl fraksiyadan çıxandan sonra polis geyimi qalırdı).
* Yeni xəritə obyektləri: **Polis Bölməsi** və **News Studiya** (EMS postu mövcud xəstəxanadadır).
* Növbə (duty) sistemi: uniforma yalnız bazada serverin təsdiqi ilə geyinilir və bütün oyunçulara görünür.
* Fraksiya missiyaları (Polis patrul, EMS çağırış, News reportaj) – server hədəf yaxınlığını yoxlayır.

## Düzəldilən xətalar
* **Qarderobu/uniformanı dəyişəndə oyunçu xəritənin (0,0) nöqtəsinə atılırdı** (`setLook` root mövqeyini sıfırlayırdı).
* **`renderLoop` içində təyin olunmamış `multiplayer`** → mövqe heç vaxt göndərilmirdi.
* Fuel doldurma və missiyalar heç vaxt işləmirdi: client `/guest` kanalına qoşulurdu, server isə `/ws` oyunçusu axtarırdı; koordinatlar köhnə xəritəyə aiddi.
* `last_task_at` sütunu sxemdə yox idi → `/api/missions/complete` həmişə 500 verirdi.
* Missiya nailiyyəti (`first_10_missions`) heç vaxt verilmirdi (sayğac `RETURNING`də yox idi).
* Taksi/kuryer gəliri yalnız lokal idi və yenidən girişdə itirdi → indi serverdə təsdiqlənir.
* Yeni hesabda client `300/700 ₼` göstərirdi, server `1250/0` idi → giriş sonrası sinxronlaşdırma.
* `purchase`: qida effektləri `game_state`-ə **mütləq dəyər** kimi yazılırdı; lisenziya təkrar alına bilirdi.
* Fraksiya müraciətini rəhbərlər təsdiq edə bilmirdi (yalnız admin) və `db.release()` iki dəfə çağırılırdı.
* Təsdiq zamanı oyunçu başqa fraksiyada olsa belə iş dəyişirdi.
* Gündəlik mükafat seriyası 7-dən sonra əbədi donurdu (bonus bir daha verilmirdi).
* `/api/admin/moderate` kick/freeze/ban canlı oyunçulara təsir etmirdi (boş `clients` xəritəsi).
* Chat əmrləri (`/mute`, `/kick` …) heç vaxt icra olunmurdu; indi serverdə icra olunur.
* `fainting` haqqı yalnız lokal idi; indi serverdə tutulur.
* Maşın qiyməti uyğunsuzluğu (client 6500, server 3500); ikinci model (Klassik Coupe) alına bilmirdi.
* Ana menyudan çıxış/server dəyişikliyində köhnə WebSocket açıq qalırdı; yenidən qoşulma eksponensial geri çəkilməyə keçdi.
* `index.html` ikonu mütləq yola (`/`) bağlı idi (Capacitor-da sınırdı).

## Təhlükəsizlik
* `/guest` WebSocket **anonim idi** → artıq JWT tələb edir (ad saxtakarlığı, ban/mute yan keçidi, spam bağlandı); IP başına bağlantı limiti, `maxPayload`, hərəkət/sürət yoxlaması, çat rate-limit.
* **Üniforma saxtakarlığı**: `look.uniform` artıq clientdən qəbul edilmir, yalnız serverdəki üzvlük + növbədən gəlir.
* `PATCH /api/profile/job` (istənilən oyunçu özünü "Polis" edə bilirdi) silindi; iş yalnız fraksiya üzvlüyündən gəlir.
* Pul, vəsiqə, ev, avtomobil mülkiyyəti, yanacaq – **yalnız server tərəfində** dəyişir; client yanacağı yalnız azalda bilər.
* Taksi/kuryer/missiya gəlirləri: server tərəfində mövqe yaxınlığı, cooldown, gündəlik limit, teleport cəzası (30 san).
* XSS: `toast`, `idCard`, siyahı sətirləri `esc()`/`textContent` ilə; serverdən gələn `look` normallaşdırılır.
* Giriş: IP+istifadəçi, IP, istifadəçi üzrə üç qat limit; mövcud olmayan hesab üçün də bcrypt (timing); JWT `HS256` + issuer məcburidir.
* JSON parse/ölçü xətaları üçün təmiz cavablar, 404 handler, `JWT_SECRET` ≥ 32 simvol, `ALLOWED_ORIGINS` xəbərdarlığı.
* Köhnə, autentifikasiyasız `server/index.js` realtime serveri silindi.

## Məlum məhdudiyyətlər (dürüst qeydlər)
* Fizika client-də işləyir; server **plausibility** yoxlayır (tam authoritative deyil). Mövqe/sürət hack-ləri qismən məhdudlaşdırılıb, tam qarşısı alınmayıb.
* Can/aclıq/susuzluq/enerji client-də hesablanır (yalnız oyunçunun öz ehtiyacıdır, iqtisadiyyata təsir etmir).
* Geyimlər prosedural olduğundan görünüş (ölçü, mövqe) cihazda gözlə yoxlanılmalıdır; sabitlər `src/outfit.js`-in başındadır.
* Yüklədiyin `.glb` modellər (polis K/Q, news reporter) **skeletsiz statik mesh**-dir (animasiya yoxdur), buna görə oyuna birbaşa qoşulmayıb; `assets-src/reference-models/` qovluğunda saxlanılır (APK-ya düşmür).
