// DISCORD_WEBHOOK_URL təyin olunubsa, server elanlarını Discord-a göndərir.
export function sendDiscord(serverId, text) {
  const url = process.env.DISCORD_WEBHOOK_URL;
  if (!url) return;
  fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(5000),
    body: JSON.stringify({ content: `[${serverId}] ${text}`.slice(0, 1900), allowed_mentions: { parse: [] } })
  }).catch((error) => console.error('discord webhook failed', error.message));
}
