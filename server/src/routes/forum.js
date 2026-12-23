import { pool, HttpError } from '../db.js';
import { requireAuth, wrap, rateLimit, verifyToken } from '../auth.js';

const ADMIN_ROLES = new Set(['Project Management','Curator of the Project','Deputy Curator of the Project','Technical Administrator','Chief Administrator','Deputy Chief Administrator','Senior Administrator','Server Administrator','Junior Administrator','Admin Assistent']);
const LEADER_ROLES = new Set(['LSPD Leader of the Organization','EMS Leader of the Organization','News Leader of the Organization','LSPD Deputy Leader of the Organization','EMS Deputy Leader of the Organization','News Deputy Leader of the Organization']);
const CATEGORIES = new Set(['general','admin-application','leader-application','player-complaint','admin-complaint','technical']);
const id = (v) => { const n=Number(v); if(!Number.isSafeInteger(n)||n<1) throw new HttpError(400,'ID düzgün deyil.'); return n; };
const str = (v,max=500) => String(v??'').trim().slice(0,max);
const isAdmin = (req) => ADMIN_ROLES.has(req.player.role);
const canModerate = (req, topic) => isAdmin(req) || (LEADER_ROLES.has(req.player.role) && topic.category==='leader-application');
async function audit(req, action, target=null, details={}) {
  await pool.query('INSERT INTO forum_audit(actor_id,action,target,details) VALUES($1,$2,$3,$4::jsonb)',[req.player.sub,action,target,JSON.stringify(details)]);
}
async function sanctionCheck(playerId) {
  const r=await pool.query('SELECT reason,expires_at FROM forum_sanctions WHERE player_id=$1',[playerId]);
  const s=r.rows[0];
  if(s && (!s.expires_at || new Date(s.expires_at)>new Date())) throw new HttpError(403,'Forum istifadən məhdudlaşdırılıb: '+s.reason);
  if(s) await pool.query('DELETE FROM forum_sanctions WHERE player_id=$1',[playerId]);
}
async function topicRows(serverId,where='',params=[]) {
  const clause=where?`AND ${where}`:'';
  const r=await pool.query(`SELECT t.* FROM forum_topics t WHERE t.server_id=$1 ${clause} ORDER BY t.created_at DESC LIMIT 100`,[serverId,...params]);
  return r.rows;
}

// Açıq marşrutlarda tokeni varsa oxuyur (məs. "iştirak edirəm" vəziyyəti üçün).
function viewerId(req){
  try{const p=verifyToken(String(req.headers.authorization||'').replace(/^Bearer /,''));return p.serverId===req.serverId?p.sub:null;}catch{return null;}
}
const writeLimit=rateLimit({windowMs:60_000,max:12,message:'Çox tez-tez yazırsan. Bir dəqiqə gözlə.',key:(req)=>`${req.serverId}|${req.player.sub}`});
async function requireTopic(req,topicId){
  const r=await pool.query('SELECT * FROM forum_topics WHERE id=$1 AND server_id=$2',[topicId,req.serverId]);
  if(!r.rowCount) throw new HttpError(404,'Mövzu tapılmadı.');
  return r.rows[0];
}

export function registerForumRoutes(app,{live}) {
  app.get('/api/forum/topics/:id',wrap(async(req,res)=>res.json({topic:await requireTopic(req,id(req.params.id))})));
  app.get('/api/forum/topics',wrap(async(req,res)=>{
    const category=str(req.query.category,32);
    const rows=await topicRows(req.serverId,category&&category!=='all'?'t.category=$2':'',category&&category!=='all'?[category]:[]);
    res.json({topics:rows});
  }));
  app.get('/api/forum/search',wrap(async(req,res)=>{
    const q=str(req.query.q,100);
    if(q.length<2) return res.json({topics:[]});
    const rows=await topicRows(req.serverId,'(t.title ILIKE $2 OR t.body ILIKE $2) AND ($3::text IS NULL OR t.category=$3)',[`%${q}%`,str(req.query.category,32)||null]);
    res.json({topics:rows});
  }));
  app.post('/api/forum/topics',requireAuth,writeLimit,wrap(async(req,res)=>{
    await sanctionCheck(req.player.sub);
    const category=str(req.body?.category,32),title=str(req.body?.title,120),body=str(req.body?.body,5000);
    if(!CATEGORIES.has(category)||title.length<5||body.length<10) throw new HttpError(400,'Kateqoriya, başlıq və açıqlama düzgün doldurulmalıdır.');
    const evidence=str(req.body?.evidence_url,1000);
    if(evidence && !/^https:\/\//i.test(evidence)) throw new HttpError(400,'Sübut linki HTTPS olmalıdır.');
    const status=['admin-application','leader-application'].includes(category)?'pending_review':'open';
    const r=await pool.query(`INSERT INTO forum_topics(server_id,author_id,author_name,category,title,body,status,target_username,evidence_url,application_type)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,[req.serverId,req.player.sub,req.player.username,category,title,body,status,str(req.body?.target_username,24)||null,evidence||null,str(req.body?.application_type,32)||null]);
    await audit(req,'topic_created',String(r.rows[0].id),{category,title});
    res.status(201).json({topic:r.rows[0]});
  }));
  app.get('/api/forum/topics/:id/replies',wrap(async(req,res)=>{
    const topicId=id(req.params.id); await requireTopic(req,topicId);
    const r=await pool.query('SELECT r.* FROM forum_replies r WHERE r.topic_id=$1 ORDER BY r.created_at',[topicId]);
    res.json({replies:r.rows});
  }));
  app.post('/api/forum/topics/:id/replies',requireAuth,writeLimit,wrap(async(req,res)=>{
    await sanctionCheck(req.player.sub);
    const topicId=id(req.params.id),body=str(req.body?.body,3000);
    if(body.length<1) throw new HttpError(400,'Cavab boş ola bilməz.');
    const t=await pool.query('SELECT is_locked FROM forum_topics WHERE id=$1 AND server_id=$2',[topicId,req.serverId]);
    if(!t.rowCount) throw new HttpError(404,'Konu tapılmadı.');
    if(t.rows[0].is_locked) throw new HttpError(423,'Bu mövzu kilidlənib.');
    const r=await pool.query('INSERT INTO forum_replies(topic_id,author_id,author_name,body) VALUES($1,$2,$3,$4) RETURNING *',[topicId,req.player.sub,req.player.username,body]);
    const owner=await pool.query('SELECT author_id FROM forum_topics WHERE id=$1 AND server_id=$2',[topicId,req.serverId]);
    if(String(owner.rows[0].author_id)!==String(req.player.sub)) await pool.query('INSERT INTO forum_notifications(server_id,player_id,actor_id,topic_id,kind,message) VALUES($1,$2,$3,$4,$5,$6)',[req.serverId,owner.rows[0].author_id,req.player.sub,topicId,'reply',req.player.username+' mövzuna cavab yazdı.']);
    res.status(201).json({reply:r.rows[0]});
  }));
  app.patch('/api/forum/topics/:id',requireAuth,wrap(async(req,res)=>{
    const topicId=id(req.params.id),q=await pool.query('SELECT * FROM forum_topics WHERE id=$1 AND server_id=$2',[topicId,req.serverId]);
    if(!q.rowCount) throw new HttpError(404,'Konu tapılmadı.');
    const t=q.rows[0]; if(!canModerate(req,t)) throw new HttpError(403,'Bu mövzunu idarə etməyə icazən yoxdur.');
    const status=str(req.body?.status,32)||t.status;
    const title=str(req.body?.title,120)||t.title,body=str(req.body?.body,5000)||t.body;
    if(!['open','pending_review','on_consideration','approved','rejected','important','interesting'].includes(status)) throw new HttpError(400,'Status düzgün deyil.');
    const locked=typeof req.body?.is_locked==='boolean'?req.body.is_locked:t.is_locked;
    const note=req.body?.decision_note===undefined?t.decision_note:str(req.body.decision_note,1000);
    const r=await pool.query('UPDATE forum_topics SET status=$2,title=$3,body=$4,is_locked=$5,decision_note=$6,updated_at=NOW() WHERE id=$1 AND server_id=$7 RETURNING *',[topicId,status,title,body,locked,note,req.serverId]);
    await audit(req,'topic_moderated',String(topicId),{status,is_locked:locked});
    res.json({topic:r.rows[0]});
  }));
  app.delete('/api/forum/topics/:id',requireAuth,wrap(async(req,res)=>{
    if(!isAdmin(req)) throw new HttpError(403,'Yalnız forum administratorları mövzunu silə bilər.');
    const topicId=id(req.params.id); await pool.query('DELETE FROM forum_topics WHERE id=$1 AND server_id=$2',[topicId,req.serverId]); await audit(req,'topic_deleted',String(topicId)); res.json({ok:true});
  }));
  app.get('/api/forum/topics/:id/reactions',wrap(async(req,res)=>{
    const topicId=id(req.params.id);
    const r=await pool.query('SELECT reaction,COUNT(*)::int AS count FROM forum_reactions WHERE topic_id=$1 GROUP BY reaction',[topicId]);
    const counts={helpful:0,like:0}; for(const x of r.rows) counts[x.reaction]=x.count; res.json(counts);
  }));
  app.post('/api/forum/topics/:id/reactions',requireAuth,wrap(async(req,res)=>{
    const topicId=id(req.params.id),reaction=str(req.body?.reaction,16);
    if(!['helpful','like'].includes(reaction)) throw new HttpError(400,'Reaksiya düzgün deyil.');
    await pool.query('INSERT INTO forum_reactions(topic_id,player_id,reaction) SELECT $1,$2,$3 WHERE EXISTS(SELECT 1 FROM forum_topics WHERE id=$1 AND server_id=$4) ON CONFLICT DO NOTHING',[topicId,req.player.sub,reaction,req.serverId]);
    res.json({ok:true});
  }));

  app.get('/api/forum/me',requireAuth,wrap(async(req,res)=>res.json({role:req.player.role||'player'})));
  app.get('/api/forum/stats',wrap(async(req,res)=>{
    const [p,t,e]=await Promise.all([pool.query('SELECT COUNT(*)::int AS n FROM players'),pool.query('SELECT COUNT(*)::int AS n FROM forum_topics WHERE server_id=$1',[req.serverId]),pool.query('SELECT COUNT(*)::int AS n FROM forum_events WHERE server_id=$1 AND starts_at>NOW()',[req.serverId])]);
    res.json({online:live?.count?.(req.serverId)||0,players:p.rows[0].n,topics:t.rows[0].n,upcomingEvents:e.rows[0].n});
  }));
  app.get('/api/forum/events',wrap(async(req,res)=>{
    const r=await pool.query(`SELECT e.*,p.username AS author_name,COUNT(r.player_id)::int AS attendees,
      BOOL_OR(r.player_id=$1) AS attending FROM forum_events e LEFT JOIN players p ON p.id=e.created_by
      LEFT JOIN forum_event_rsvps r ON r.event_id=e.id WHERE e.server_id=$2 AND e.starts_at>NOW()-INTERVAL '1 day'
      GROUP BY e.id,p.username ORDER BY e.starts_at LIMIT 30`,[viewerId(req),req.serverId]);
    res.json({events:r.rows.map(x=>({...x,attending:Boolean(x.attending)}))});
  }));
  app.post('/api/forum/events',requireAuth,wrap(async(req,res)=>{
    if(!isAdmin(req)) throw new HttpError(403,'Tədbir yaratmaq üçün admin səlahiyyəti lazımdır.');
    const title=str(req.body?.title,120),description=str(req.body?.description,3000),location=str(req.body?.location,160),starts=new Date(req.body?.starts_at);
    if(title.length<3||!Number.isFinite(starts.getTime())) throw new HttpError(400,'Tədbir məlumatları düzgün deyil.');
    const r=await pool.query('INSERT INTO forum_events(server_id,created_by,title,description,starts_at,location) VALUES($1,$2,$3,$4,$5,$6) RETURNING *',[req.serverId,req.player.sub,title,description,starts.toISOString(),location]); await audit(req,'event_created',String(r.rows[0].id)); res.status(201).json({event:r.rows[0]});
  }));
  app.post('/api/forum/events/:id/rsvp',requireAuth,wrap(async(req,res)=>{
    const eventId=id(req.params.id);
    if(!(await pool.query('SELECT 1 FROM forum_events WHERE id=$1 AND server_id=$2',[eventId,req.serverId])).rowCount) throw new HttpError(404,'Tədbir tapılmadı.');
    const exists=await pool.query('SELECT 1 FROM forum_event_rsvps WHERE event_id=$1 AND player_id=$2',[eventId,req.player.sub]);
    if(exists.rowCount) await pool.query('DELETE FROM forum_event_rsvps WHERE event_id=$1 AND player_id=$2',[eventId,req.player.sub]);
    else await pool.query('INSERT INTO forum_event_rsvps(event_id,player_id) VALUES($1,$2)',[eventId,req.player.sub]);
    res.json({attending:!exists.rowCount});
  }));
  app.get('/api/forum/announcements',wrap(async(req,res)=>{
    const r=await pool.query('SELECT a.* FROM forum_announcements a WHERE a.server_id=$1 ORDER BY a.is_pinned DESC,a.created_at DESC LIMIT 30',[req.serverId]);
    res.json({announcements:r.rows});
  }));
  app.post('/api/forum/announcements',requireAuth,wrap(async(req,res)=>{
    if(!isAdmin(req)) throw new HttpError(403,'Rəsmi elan paylaşmaq üçün admin səlahiyyəti lazımdır.');
    const title=str(req.body?.title,120),body=str(req.body?.body,3000);
    if(title.length<3||body.length<3) throw new HttpError(400,'Elan başlığı və mətni tələb olunur.');
    const r=await pool.query('INSERT INTO forum_announcements(server_id,author_id,author_name,title,body,is_pinned) VALUES($1,$2,$3,$4,$5,$6) RETURNING *',[req.serverId,req.player.sub,req.player.username,title,body,Boolean(req.body?.is_pinned)]);
    await audit(req,'announcement_created',String(r.rows[0].id));res.status(201).json({announcement:r.rows[0]});
  }));
  app.get('/api/forum/notifications',requireAuth,wrap(async(req,res)=>{
    const r=await pool.query('SELECT * FROM forum_notifications WHERE server_id=$1 AND player_id=$2 ORDER BY created_at DESC LIMIT 50',[req.serverId,req.player.sub]);
    const unread=r.rows.filter(x=>!x.is_read).length;res.json({notifications:r.rows,unread});
  }));
  app.patch('/api/forum/notifications/read',requireAuth,wrap(async(req,res)=>{
    await pool.query('UPDATE forum_notifications SET is_read=TRUE WHERE server_id=$1 AND player_id=$2',[req.serverId,req.player.sub]);res.json({ok:true});
  }));
  app.post('/api/forum/reports',requireAuth,wrap(async(req,res)=>{
    const reason=str(req.body?.reason,2000),evidence=str(req.body?.evidence_url,1000);
    if(reason.length<10) throw new HttpError(400,'Şikayət səbəbi ən azı 10 simvol olmalıdır.');
    if(evidence&&!/^https:\/\//i.test(evidence)) throw new HttpError(400,'Sübut linki HTTPS olmalıdır.');
    const reported= str(req.body?.username,24) ? await pool.query('SELECT id FROM players WHERE lower(username)=lower($1)',[str(req.body?.username,24)]) : null;
    if(req.body?.topic_id) await requireTopic(req,id(req.body.topic_id));
    const r=await pool.query('INSERT INTO forum_reports(server_id,reporter_id,reported_player_id,topic_id,reason,evidence_url) VALUES($1,$2,$3,$4,$5,$6) RETURNING *',[req.serverId,req.player.sub,reported?.rows[0]?.id||null,req.body?.topic_id?id(req.body.topic_id):null,reason,evidence||null]);
    await audit(req,'report_created',String(r.rows[0].id));res.status(201).json({report:r.rows[0]});
  }));
  app.get('/api/forum/reports',requireAuth,wrap(async(req,res)=>{
    if(!isAdmin(req)) throw new HttpError(403,'İcazə yoxdur.');
    const r=await pool.query(`SELECT r.*,p.username AS reporter,u.username AS reported_username,t.title AS topic FROM forum_reports r JOIN players p ON p.id=r.reporter_id LEFT JOIN players u ON u.id=r.reported_player_id LEFT JOIN forum_topics t ON t.id=r.topic_id WHERE r.server_id=$1 ORDER BY r.created_at DESC LIMIT 100`,[req.serverId]);
    res.json({reports:r.rows});
  }));
  app.patch('/api/forum/reports/:id',requireAuth,wrap(async(req,res)=>{
    if(!isAdmin(req)) throw new HttpError(403,'İcazə yoxdur.');
    const status=str(req.body?.status,24);if(!['open','in_review','resolved','rejected'].includes(status)) throw new HttpError(400,'Status düzgün deyil.');
    await pool.query('UPDATE forum_reports SET status=$2 WHERE id=$1 AND server_id=$3',[id(req.params.id),status,req.serverId]);await audit(req,'report_updated',req.params.id,{status});res.json({ok:true});
  }));
  app.get('/api/forum/staff/overview',requireAuth,wrap(async(req,res)=>{
    if(!isAdmin(req)) throw new HttpError(403,'İcazə yoxdur.');
    const [staff,queue]=await Promise.all([pool.query("SELECT id,username,role FROM players WHERE role<>'player' ORDER BY username"),pool.query("SELECT t.id,t.title,t.category,t.status,t.assigned_to,t.author_name FROM forum_topics t WHERE t.server_id=$1 AND t.status IN ('pending_review','open') ORDER BY t.created_at LIMIT 50",[req.serverId])]);
    res.json({server:req.serverId,staff:staff.rows,queue:queue.rows});
  }));
  app.get('/api/forum/staff/audit',requireAuth,wrap(async(req,res)=>{
    if(!isAdmin(req)) throw new HttpError(403,'İcazə yoxdur.');
    const r=await pool.query('SELECT a.*,p.username AS actor FROM forum_audit a LEFT JOIN players p ON p.id=a.actor_id ORDER BY a.created_at DESC LIMIT 100');res.json({entries:r.rows});
  }));
  app.patch('/api/forum/topics/:id/assign',requireAuth,wrap(async(req,res)=>{
    if(!isAdmin(req)) throw new HttpError(403,'İcazə yoxdur.');
    const topicId=id(req.params.id),assignee=id(req.body?.assigned_to);
    const r=await pool.query('UPDATE forum_topics SET assigned_to=$2 WHERE id=$1 AND server_id=$3 RETURNING id',[topicId,assignee,req.serverId]);if(!r.rowCount)throw new HttpError(404,'Mövzu tapılmadı.');await audit(req,'topic_assigned',String(topicId),{assigned_to:assignee});res.json({ok:true});
  }));

  app.get('/api/forum/users/:username',wrap(async(req,res)=>{
    const name=str(req.params.username,24),r=await pool.query(`SELECT p.id,p.username,p.role,p.created_at,
      (SELECT COUNT(*)::int FROM forum_topics t WHERE t.author_id=p.id AND t.server_id=$2) AS topics,
      (SELECT COUNT(*)::int FROM forum_replies x WHERE x.author_id=p.id) AS replies,
      (SELECT COUNT(*)::int FROM forum_reactions x WHERE x.player_id=p.id) AS reactions,
      f.faction_key AS faction FROM players p LEFT JOIN faction_members f ON f.player_id=p.id WHERE lower(p.username)=lower($1) LIMIT 1`,[name,req.serverId]);
    if(!r.rowCount)throw new HttpError(404,'Oyunçu tapılmadı.');
    const badges=await pool.query('SELECT badge_key,label FROM forum_badges WHERE player_id=$1',[r.rows[0].id]);
    res.json({profile:{...r.rows[0],badges:badges.rows}});
  }));
  app.get('/api/forum/users/:username/block',requireAuth,wrap(async(req,res)=>{
    const target=await pool.query('SELECT id FROM players WHERE lower(username)=lower($1)',[str(req.params.username,24)]);if(!target.rowCount)throw new HttpError(404,'Oyunçu tapılmadı.');
    const r=await pool.query('SELECT 1 FROM forum_blocks WHERE blocker_id=$1 AND blocked_id=$2',[req.player.sub,target.rows[0].id]);res.json({blocked:!!r.rowCount});
  }));
  app.post('/api/forum/users/:username/block',requireAuth,wrap(async(req,res)=>{
    const target=await pool.query('SELECT id FROM players WHERE lower(username)=lower($1)',[str(req.params.username,24)]);if(!target.rowCount)throw new HttpError(404,'Oyunçu tapılmadı.');
    if(String(target.rows[0].id)===String(req.player.sub))throw new HttpError(400,'Özünü bloklaya bilməzsən.');
    await pool.query('INSERT INTO forum_blocks(blocker_id,blocked_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[req.player.sub,target.rows[0].id]);res.json({blocked:true});
  }));
  app.delete('/api/forum/users/:username/block',requireAuth,wrap(async(req,res)=>{
    const target=await pool.query('SELECT id FROM players WHERE lower(username)=lower($1)',[str(req.params.username,24)]);if(!target.rowCount)throw new HttpError(404,'Oyunçu tapılmadı.');
    await pool.query('DELETE FROM forum_blocks WHERE blocker_id=$1 AND blocked_id=$2',[req.player.sub,target.rows[0].id]);res.json({blocked:false});
  }));
  app.post('/api/forum/users/:username/sanctions',requireAuth,wrap(async(req,res)=>{
    if(!isAdmin(req))throw new HttpError(403,'İcazə yoxdur.');
    const target=await pool.query('SELECT id FROM players WHERE lower(username)=lower($1)',[str(req.params.username,24)]);if(!target.rowCount)throw new HttpError(404,'Oyunçu tapılmadı.');
    const hours=req.body?.hours===null?null:Number(req.body?.hours);const reason=str(req.body?.reason,500);if(reason.length<3|| (hours!==null&&(!Number.isFinite(hours)||hours<1||hours>8760)))throw new HttpError(400,'Məhdudiyyət məlumatı yanlışdır.');
    await pool.query('INSERT INTO forum_sanctions(player_id,reason,expires_at,created_by) VALUES($1,$2,$3,$4) ON CONFLICT(player_id) DO UPDATE SET reason=EXCLUDED.reason,expires_at=EXCLUDED.expires_at,created_by=EXCLUDED.created_by,created_at=NOW()',[target.rows[0].id,reason,hours===null?null:new Date(Date.now()+hours*3600000),req.player.sub]);await audit(req,'user_sanctioned',req.params.username,{hours,reason});res.json({ok:true});
  }));
  app.delete('/api/forum/users/:username/sanctions',requireAuth,wrap(async(req,res)=>{
    if(!isAdmin(req))throw new HttpError(403,'İcazə yoxdur.');
    const target=await pool.query('SELECT id FROM players WHERE lower(username)=lower($1)',[str(req.params.username,24)]);if(!target.rowCount)throw new HttpError(404,'Oyunçu tapılmadı.');
    await pool.query('DELETE FROM forum_sanctions WHERE player_id=$1',[target.rows[0].id]);await audit(req,'user_unsanctioned',req.params.username);res.json({ok:true});
  }));
  app.post('/api/forum/users/:username/badges',requireAuth,wrap(async(req,res)=>{
    if(!isAdmin(req))throw new HttpError(403,'İcazə yoxdur.');
    const target=await pool.query('SELECT id FROM players WHERE lower(username)=lower($1)',[str(req.params.username,24)]);if(!target.rowCount)throw new HttpError(404,'Oyunçu tapılmadı.');
    const key=str(req.body?.badge_key,40),label=str(req.body?.label,48);if(!/^[a-z_]+$/.test(key)||!label)throw new HttpError(400,'Badge məlumatı yanlışdır.');
    await pool.query('INSERT INTO forum_badges(player_id,badge_key,label) VALUES($1,$2,$3) ON CONFLICT(player_id,badge_key) DO UPDATE SET label=EXCLUDED.label',[target.rows[0].id,key,label]);await audit(req,'badge_granted',req.params.username,{key,label});res.json({ok:true});
  }));
  app.get('/api/forum/messages',requireAuth,wrap(async(req,res)=>{
    const target=await pool.query('SELECT id FROM players WHERE lower(username)=lower($1)',[str(req.query.with,24)]);if(!target.rowCount)throw new HttpError(404,'İstifadəçi tapılmadı.');
    const r=await pool.query(`SELECT m.*,s.username AS sender_name FROM forum_messages m JOIN players s ON s.id=m.sender_id
      WHERE (m.sender_id=$1 AND m.receiver_id=$2) OR (m.sender_id=$2 AND m.receiver_id=$1) ORDER BY m.created_at LIMIT 100`,[req.player.sub,target.rows[0].id]);res.json({messages:r.rows});
  }));
  app.post('/api/forum/messages',requireAuth,wrap(async(req,res)=>{
    await sanctionCheck(req.player.sub);const target=await pool.query('SELECT id FROM players WHERE lower(username)=lower($1)',[str(req.body?.to,24)]);
    const message=str(req.body?.message,500);if(!target.rowCount||!message)throw new HttpError(400,'Mesaj və alıcı düzgün deyil.');
    const blocked=await pool.query('SELECT 1 FROM forum_blocks WHERE blocker_id=$1 AND blocked_id=$2',[target.rows[0].id,req.player.sub]);if(blocked.rowCount)throw new HttpError(403,'Bu istifadəçi mesaj qəbul etmir.');
    await pool.query('INSERT INTO forum_messages(sender_id,receiver_id,message) VALUES($1,$2,$3)',[req.player.sub,target.rows[0].id,message]);res.json({ok:true});
  }));
}
