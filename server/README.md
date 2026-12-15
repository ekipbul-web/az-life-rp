# AZ Life RP server

Node.js authentication API + PostgreSQL + WebSocket realtime text chat, player-position relay and voice-signaling relay.

## Run
1. Copy `.env.example` to `.env`.
2. Set strong unique `POSTGRES_PASSWORD` and `JWT_SECRET` values (32+ random characters).
3. Run `docker compose up --build -d`.
4. Check `http://YOUR_SERVER:8080/health`.

Do not expose port 8080 directly to the public internet in production without HTTPS/WSS reverse proxy, firewall, rate limiting and backups. Configure TLS and set the Android client's API URL before release.

## API
- `POST /api/auth/register` JSON: `{"username":"player_1","password":"at-least-8"}`
- `POST /api/auth/login` same JSON
- `GET /health`

Connect WebSocket at `wss://YOUR_DOMAIN/ws?token=JWT`. Messages: `{"type":"chat","text":"salam"}`, `{"type":"position","position":{"x":0,"y":0,"z":0}}`.

`voice_signal` is only a signaling relay. It does not transmit audio. Actual proximity voice still needs a client-side WebRTC/LiveKit implementation and a deployed TURN/voice service. This repository does not yet include that audio client.
