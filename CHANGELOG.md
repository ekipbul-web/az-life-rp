## 2026-12-24
- Fiziki qarşılıqlı əlaqə: oyunçu menyusu, qapılı evlər, iş animasiyası, təklif pəncərəsi, dünyada obyektlər.
- /bail girov, Discord webhook, yedək skripti, yeni oyunçu rəhbəri, `npm run smoke` testi.
- Animasiyalar: otur, uzan, əllər yuxarı, rəqs, siqaret (📋 menyu və ya /anim). Huşsuz oyunçu yerə uzanır.
- SMS, mer seçkisi, fraksiyon maaşı, zənginlər siyahısı, 📋 RP menyusu.
- Ev alqı-satqısı, açar, depo; /pay, /bill, /marry, /loan; tır, avtobus, zibil işləri. Siyahı: /life
- Yeni peşələr: balıqçılıq, mədənçilik, odunçuluq, əkinçilik (səviyyə, gündəlik limit).
- Yaralanma: ölmək əvəzinə huşsuzluq, EMS çağırışı, /aid ad, gözləmə taymeri.
- Can, aclıq, susuzluq və enerji artıq serverdə qorunur; client onları artıra bilməz.
- Yataq: /api/profile/sleep (10 dəqiqəlik fasilə).
- Yeni: /show id və /show license.

## 2026-12-23
- Yeni iş: marşrut taksisi; hər fraksiyaya 3 yeni missiya; 3 yeni yemək; bankda istənilən məbləğ.
- Düzəldildi: patrul maşınına yanacaq doldurmaq oyunçudan pul tuturdu.
- Forum: mövzular yuxarıda, mobil kateqoriya zolağı. Sayt: mobil menyu, başlanğıc bələdçisi, SSS.
- Düzəldildi: multiplayer-də /me /do /try /b; çatda Enter pəncərəni yenidən açırdı; dondurulmuş oyunçunun maşını.
- Forum: köhnə mövzular açılmırdı; redaktə statusu dəyişirdi; "iştirak edirəm" görünmürdü; server dəyişəndə köhnə məlumat qalırdı; axtarış yarışı; spam limiti.
- Yeni: oyunçuların başı üstündə nitq balonu; saytda canlı server statusu; Escape ilə pəncərə bağlama.

# Changelog

## 3.0.0 — Driving & Vehicle Control Update
- Added a dedicated mobile handbrake/drift control for cars.
- Added speed-sensitive rear slip with steering control while the handbrake is held.
- Smoothed drift recovery and reduced residual slip after collisions.
- Clamped vehicle simulation delta time to avoid large physics jumps after mobile frame stalls.


## 2.0.0 — 3D City & Immersion Update
- Improved Three.js rendering with antialiasing, sRGB output, ACES filmic tone mapping and tuned exposure.
- Updated mobile graphics scaling to balance clarity and device performance across Low, Medium and High presets.
- Expanded third-person camera framing and improved the driving camera distance.
- Improved procedural character geometry for smoother silhouettes.
- Added instanced, animated traffic signals across the city intersections with a mobile-friendly draw-call footprint.
- Tuned directional shadow coverage and softness for more consistent outdoor lighting.


## 2.1.0 — Living City & Dynamic Weather
- Added lightweight camera-following rain particles with Android-friendly quality scaling.
- Added clear, cloudy and rainy weather states with atmospheric fog changes.
- Added a gradual weather cycle and in-game weather notifications.
- Increased pedestrian and ambient traffic density on medium/high graphics while retaining a lower-cost preset.
