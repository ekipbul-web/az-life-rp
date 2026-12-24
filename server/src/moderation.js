import { pool, HttpError } from './db.js';
import { POLICE_COMMANDS, CUFFED_BLOCKED, isCuffed, runPoliceCommand } from './police.js';
import { ITEM_COMMANDS, runItemCommand } from './items.js';
import { ADMIN_TOOLS, runAdminTool, payPlayer } from './admin-tools.js';
import { clamp, num, hasPermission, isAdminRole, canModerateRole, sanitizeChatText } from './game-rules.js';

const PERMISSION = {
  mute: 'admin.moderation.mute', kick: 'admin.moderation.kick', freeze: 'admin.moderation.freeze', unfreeze: 'admin.moderation.freeze',
  ban: 'admin.moderation.ban', unban: 'admin.moderation.ban', announce: 'admin.announce'
};
export const MODERATION_ACTIONS = Object.keys(PERMISSION);

export async function getActorRole(accountId) {
  const q = await pool.query('SELECT role FROM players WHERE id=$1', [accountId]);
  return q.rows[0]?.role || 'player';
}

export async function auditAdmin(actor, target, action, details = {}, serverId = 'az1') {
  await pool.query('INSERT INTO admin_action_logs(actor_id,target_id,action,details,server_id) VALUES($1,$2,$3,$4::jsonb,$5)', [actor, target, action, JSON.stringify(details), serverId]);
}

/**
 * Bütün moderasiya əmrlərinin vahid icrası: səlahiyyət, rütbə iyerarxiyası, DB dəyişikliyi,
 * audit jurnalı və canlı oyunçuya təsir (kick/freeze/mute) bir yerdədir.
 */
export async function runModeration(live, { actorId, serverId, action, targetName, minutes, days, reason, message }) {
  const permission = PERMISSION[action];
  if (!permission) throw new HttpError(400, 'Əmr düzgün deyil.');
  const actorRole = await getActorRole(actorId);
  if (!isAdminRole(actorRole) || !hasPermission(actorRole, permission)) throw new HttpError(403, 'Bu əmri icra etmək səlahiyyətin yoxdur.');

  if (action === 'announce') {
    const text = sanitizeChatText(message, 300);
    if (!text) throw new HttpError(400, 'İstifadə: /announce mesaj');
    live.announce(serverId, `[ADMIN] ${text}`);
    await auditAdmin(actorId, null, 'announce', { message: text }, serverId);
    return 'Elan göndərildi.';
  }

  const name = String(targetName || '').trim();
  if (!name) throw new HttpError(400, 'Oyunçu adı yazılmalıdır.');
  const target = (await pool.query('SELECT id,username,role FROM players WHERE lower(username)=lower($1)', [name])).rows[0];
  if (!target) throw new HttpError(404, 'Oyunçu tapılmadı.');
  if (String(target.id) === String(actorId)) throw new HttpError(400, 'Öz hesabına bu əmri tətbiq edə bilməzsən.');
  if (!canModerateRole(actorRole, target.role)) throw new HttpError(403, 'Bu rütbədəki adminə müdaxilə etmək səlahiyyətin yoxdur.');

  const online = live.findByUsername(serverId, target.username);
  let details = {};
  let text;
  switch (action) {
    case 'mute': {
      const mins = clamp(Math.trunc(num(minutes, 10)), 1, 1440);
      await pool.query("UPDATE players SET muted_until=NOW()+make_interval(mins => $2) WHERE id=$1", [target.id, mins]);
      live.setMuted(online, Date.now() + mins * 60_000);
      details = { minutes: mins }; text = `${target.username} ${mins} dəqiqəlik susduruldu.`;
      break;
    }
    case 'kick': {
      if (!online) throw new HttpError(404, 'Oyunçu onlayn deyil.');
      live.disconnect(serverId, target.id, 4001, 'Kicked by administrator');
      text = `${target.username} serverdən çıxarıldı.`;
      break;
    }
    case 'freeze': case 'unfreeze': {
      if (!online) throw new HttpError(404, 'Oyunçu onlayn deyil.');
      live.setFrozen(online, action === 'freeze');
      text = `${target.username} ${action === 'freeze' ? 'donduruldu' : 'azad edildi'}.`;
      break;
    }
    case 'ban': {
      const d = clamp(Math.trunc(num(days, 1)), 1, 30);
      const why = sanitizeChatText(reason, 180);
      await pool.query("UPDATE players SET banned_until=NOW()+make_interval(days => $2),ban_reason=$3 WHERE id=$1", [target.id, d, why || null]);
      live.disconnect(serverId, target.id, 4003, 'Banned by administrator');
      details = { days: d, reason: why }; text = `${target.username} ${d} günlük bloklandı.`;
      break;
    }
    case 'unban': {
      await pool.query('UPDATE players SET banned_until=NULL,ban_reason=NULL WHERE id=$1', [target.id]);
      text = `${target.username} blokdan çıxarıldı.`;
      break;
    }
    default: throw new HttpError(400, 'Əmr düzgün deyil.');
  }
  await auditAdmin(actorId, target.id, action, details, serverId);
  return text;
}

const HELP_ADMIN = 'Admin: /mute ad dəqiqə · /kick ad · /freeze ad · /unfreeze ad · /ban ad gün səbəb · /unban ad · /announce mesaj';
const HELP_PLAYER = 'Əmrlər: /w ad mesaj · /report ad səbəb · /me · /do · /try · /b · /s (qışqır) · /low (pıçıltı) · /ooc · /roll · /pay ad məbləğ · /bag · /buy · /use · /give ad əşya say · /offer repair|heal ad qiymət\nPolis: /cuff /uncuff /drag /frisk /wanted /clear /fine /arrest /mdc /record';

/** Oyun çatındakı `/komanda` mesajlarının işlənməsi. */
export async function handleChatCommand({ player, text, live }) {
  const parts = text.slice(1).trim().split(/\s+/);
  const command = (parts.shift() || '').toLowerCase();

  if (command === 'help') {
    const role = await getActorRole(player.accountId);
    return isAdminRole(role) ? `${HELP_PLAYER}\n${HELP_ADMIN}\nAlətlər: /${Object.keys(ADMIN_TOOLS).join(' /')}` : HELP_PLAYER;
  }
  if (command === 'pay') return payPlayer({ player, args: parts, live });
  if (Object.hasOwn(ADMIN_TOOLS, command)) {
    return runAdminTool({ player, role: await getActorRole(player.accountId), cmd: command, args: parts, live, audit: auditAdmin });
  }
  if (CUFFED_BLOCKED.includes(command) && isCuffed(player)) throw new HttpError(403, 'Qandallı halda mümkün deyil.');
  if (POLICE_COMMANDS.includes(command)) return runPoliceCommand({ player, cmd: command, args: parts, live });
  if (ITEM_COMMANDS.includes(command)) return runItemCommand({ player, cmd: command, args: parts, live });
  if (command === 'w') {
    const name = parts.shift();
    const body = sanitizeChatText(parts.join(' '), 400);
    if (!name || !body) throw new HttpError(400, 'İstifadə: /w istifadəçi mesaj');
    const target = live.findByUsername(player.serverId, name);
    if (!target) throw new HttpError(404, 'Oyunçu onlayn deyil.');
    if (player.mutedUntil > Date.now()) throw new HttpError(403, 'Çatda müvəqqəti susdurulmusan.');
    await pool.query('INSERT INTO private_messages(sender_id,receiver_id,message) VALUES($1,$2,$3)', [player.accountId, target.accountId, body]);
    const payload = { type: 'private_message', from: player.username, to: target.username, text: body };
    live.notify(player, payload); live.notify(target, payload);
    return null;
  }
  if (command === 'report') {
    const name = parts.shift();
    const reason = sanitizeChatText(parts.join(' '), 300);
    if (!name || !reason) throw new HttpError(400, 'İstifadə: /report istifadəçi səbəb');
    const t = await pool.query('SELECT id FROM players WHERE lower(username)=lower($1)', [name]);
    if (!t.rowCount) throw new HttpError(404, 'Oyunçu tapılmadı.');
    await pool.query('INSERT INTO player_reports(reporter_id,reported_id,reason) VALUES($1,$2,$3)', [player.accountId, t.rows[0].id, reason]);
    return 'Şikayət göndərildi.';
  }
  if (MODERATION_ACTIONS.includes(command)) {
    const args = { actorId: player.accountId, serverId: player.serverId, action: command };
    if (command === 'announce') args.message = parts.join(' ');
    else {
      args.targetName = parts.shift();
      if (command === 'mute') args.minutes = parts.shift();
      if (command === 'ban') { args.days = parts.shift(); args.reason = parts.join(' '); }
    }
    return runModeration(live, args);
  }
  throw new HttpError(404, 'Naməlum əmr. /help yaz.');
}
