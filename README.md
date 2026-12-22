# AZ Life RP

Bakı mühitində 3D mobil/web rol-oyunu (Three.js + Vite + Capacitor) və Node.js/PostgreSQL serveri.

## Client
```bash
npm install
npm run dev          # http://localhost:5173
npm run build        # dist/
```
`VITE_RP_API_URL` (məs. `https://api.example.com`) və istəyə görə `VITE_RP_WS_URL` mühit dəyişənləri ilə server ünvanı seçilir.

## Server
```bash
cd server
cp .env.example .env     # JWT_SECRET və AZ_DATABASE_URL doldur
npm install
npm test                 # qaydaların birim testləri
npm start
```
* Sxem (`server/db/schema.sql`) hər açılışda təkrar-təhlükəsiz tətbiq olunur.
* İstehsalda mütləq `ALLOWED_ORIGINS=https://localhost,capacitor://localhost` təyin edin.
* Realtime: `wss://HOST/guest?server=az1&token=JWT` (JWT məcburidir).

## Quruluş
| Yol | Məzmun |
|---|---|
| `src/outfit.js` | Geyim, saç, uniforma (Polis/EMS/News × Kişi/Qadın) |
| `src/character.js` | Skelet, animasiya, `setLook` |
| `src/rp.js` | Market, bank, salon, fraksiya bazaları, telefon |
| `server/src/game-rules.js` | Saf qaydalar (POI-lər, missiyalar, qiymətlər) – testlənir |
| `server/src/realtime.js` | Autentifikasiyalı WebSocket qatı |
| `server/src/routes/*` | REST marşrutları |

Ətraflı dəyişikliklər: `CHANGELOG.md`.
