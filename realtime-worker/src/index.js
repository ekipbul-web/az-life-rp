const MAX_PLAYERS = 80;
const STATE_INTERVAL_MS = 70;
const CHAT_INTERVAL_MS = 900;
const MAP = { minX: -140, maxX: 140, minZ: -152, maxZ: 140 };
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const clamp = (v, min, max) => Math.max(min, Math.min(max, Number.isFinite(Number(v)) ? Number(v) : min));
const clean = (v, max = 160) => String(v ?? "").replace(/[<>\u0000-\u001f]/g, "").trim().slice(0, max);
const publicPlayer = p => ({ id:p.id, name:p.name, x:p.x, z:p.z, h:p.h, car:p.car, user:p.username, look:p.look, emote:p.emote });
function claims(token) {
  try { const part = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"); return JSON.parse(atob(part.padEnd(Math.ceil(part.length / 4) * 4, "="))); }
  catch { return null; }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/health") return json({ ok:true, service:"AZ Life RP Realtime Gateway", runtime:"cloudflare-durable-objects" });
    if (url.pathname === "/stats") {
      const serverId=String(url.searchParams.get("server")||"az1").toLowerCase();
      if(!["az1","tr1"].includes(serverId)) return json({error:"Invalid server"},400);
      const room=env.ROOM.get(env.ROOM.idFromName(serverId+":baku-1"));
      const headers=new Headers({"x-rp-server":serverId});
      const origin=request.headers.get("Origin")||"";
      if(["https://azerplife.cc.cd","https://www.azerplife.cc.cd","https://forum.azerplife.cc.cd","capacitor://localhost","https://localhost","http://localhost"].includes(origin))headers.set("access-control-allow-origin",origin);
      const response=await room.fetch(new Request("https://room.internal/stats",{headers}));
      const out=new Headers(response.headers);out.set("access-control-allow-methods","GET,OPTIONS");out.set("vary","Origin");
      return new Response(response.body,{status:response.status,headers:out});
    }
    if (url.pathname !== "/guest" && url.pathname !== "/ws") return json({ error:"Not found" },404);
    const origin = request.headers.get("Origin") || "";
    // Capacitor Android WebView uses https://localhost as its origin.
    const allowedOrigins = ["https://azerplife.cc.cd","https://www.azerplife.cc.cd","https://forum.azerplife.cc.cd","capacitor://localhost","https://localhost","http://localhost"];
    if (origin && !allowedOrigins.includes(origin)) return json({ error:"Origin is not allowed" },403);
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return json({ error:"WebSocket upgrade required" },426);
    const serverId = String(url.searchParams.get("server") || "az1").toLowerCase();
    if (!["az1","tr1"].includes(serverId)) return json({ error:"Server selection is invalid" },400);
    const token = url.searchParams.get("token") || "";
    if (!token || token.length > 4096) return json({ error:"Authentication required" },401);
    const apiBase = serverId === "tr1" ? env.TR_API_URL : env.AZ_API_URL;
    if (!apiBase) return json({ error:"Game API is not configured" },503);
    let profile, admin, game;
    try {
      const headers = { Authorization:"Bearer " + token, "X-Game-Server":serverId };
      const [p,a,g] = await Promise.all([
        fetch(apiBase + "/api/profile",{headers}),
        fetch(apiBase + "/api/admin/me",{headers}),
        fetch(apiBase + "/api/profile/game-state",{headers})
      ]);
      if (!p.ok) {
        const failure=await p.json().catch(()=>({}));
        if(p.status===403 && failure.ban) return json({error:failure.error,ban:failure.ban},403);
        return json({ error:"Session is invalid or expired" },p.status === 403 ? 403 : 401);
      }
      profile = await p.json();
      admin = a.ok ? await a.json() : {isAdmin:false};
      game = g.ok ? await g.json() : {state:null};
    } catch { return json({ error:"Game API is temporarily unavailable" },503); }
    const payload = claims(token);
    if (!payload?.sub || payload.serverId !== serverId || payload.iss !== "az-life-rp") return json({error:"Invalid game session"},401);
    const room = env.ROOM.get(env.ROOM.idFromName(serverId + ":baku-1"));
    const headers = new Headers(request.headers);
    headers.set("x-rp-server",serverId);
    headers.set("x-rp-user-id",String(payload.sub));
    headers.set("x-rp-username",String(payload.username || ""));
    headers.set("x-rp-admin",admin.isAdmin ? "1" : "0");
    headers.set("x-rp-admin-role",String(admin.role||"player"));
    headers.set("x-rp-permissions",JSON.stringify(admin.permissions || []));
    headers.set("x-rp-token",token);
    headers.set("x-rp-profile",JSON.stringify(profile.profile || {}));
    headers.set("x-rp-identity",JSON.stringify(profile.identity || game.identity || {}));
    headers.set("x-rp-state",JSON.stringify(game.state || {}));
    return room.fetch(new Request(request,{headers}));
  }
};

export class Room {
  constructor(ctx,env) { this.ctx=ctx; this.env=env; }
  async fetch(request) {
    const requestUrl=new URL(request.url);
    if(requestUrl.pathname==="/stats") return json({server:request.headers.get("x-rp-server")||"az1",online:this.members().length,onlineCountAvailable:true});
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return json({error:"WebSocket upgrade required"},426);
    const sockets=this.ctx.getWebSockets();
    if (sockets.length>=MAX_PLAYERS) return json({error:"Server is full"},503);
    const accountId=request.headers.get("x-rp-user-id") || "", username=request.headers.get("x-rp-username") || "";
    if (!accountId || !username) return json({error:"Authenticated player required"},401);
    for (const socket of sockets) { const old=socket.deserializeAttachment() || {}; if(old.accountId===accountId) socket.close(4000,"Signed in elsewhere"); }
    const pair=new WebSocketPair(), client=pair[0], server=pair[1];
    const profile=JSON.parse(request.headers.get("x-rp-profile") || "{}");
    const identity=JSON.parse(request.headers.get("x-rp-identity") || "{}");
    const saved=JSON.parse(request.headers.get("x-rp-state") || "{}");
    const pos=saved.pos || {};
    const p={id:crypto.randomUUID(),accountId,username,serverId:request.headers.get("x-rp-server") || "az1",
      name:username,x:clamp(pos.x,MAP.minX,MAP.maxX),z:clamp(pos.z,MAP.minZ,MAP.maxZ),h:clamp(pos.h,-12.57,12.57),
      car:null,look:saved.look || {},emote:null,joined:false,lastState:0,lastChat:0,
      fuel:clamp(profile.fuel ?? saved.fuelPct ?? 100,0,100),identity,admin:request.headers.get("x-rp-admin")==="1",
      mutedUntil:profile.moderation?.mutedUntil?new Date(profile.moderation.mutedUntil).getTime():0,
      adminRole:request.headers.get("x-rp-admin-role")||"player",
      permissions:JSON.parse(request.headers.get("x-rp-permissions")||"[]"),token:request.headers.get("x-rp-token")||"",lastAuthCheck:Date.now(),
      frozen:false};
    if(Array.isArray(saved.cars) && saved.cars[0]) p.car={...saved.cars[0],speed:0,owned:true};
    server.serializeAttachment(p);
    this.ctx.acceptWebSocket(server);
    return new Response(null,{status:101,webSocket:client});
  }
  peers(){return this.ctx.getWebSockets().map(ws=>({ws,p:ws.deserializeAttachment() || {}}));}
  members(){return this.peers().filter(x=>x.p.joined);}
  send(ws,data){try{ws.send(JSON.stringify(data));}catch{}}
  broadcast(data,except=null){for(const {ws} of this.peers())if(ws!==except)this.send(ws,data);}
  async auditSlash(p,action,payload){
    const base=p.serverId==="tr1"?this.env.TR_API_URL:this.env.AZ_API_URL;
    try{
      const response=await fetch(base+"/api/admin/moderate",{method:"POST",headers:{Authorization:"Bearer "+p.token,"Content-Type":"application/json","X-Game-Server":p.serverId},body:JSON.stringify({action,...payload})});
      const data=await response.json().catch(()=>({}));
      return response.ok?null:(data.error||"Admin əmri API tərəfindən rədd edildi.");
    }catch{return "Admin audit serverinə qoşulmaq mümkün olmadı.";}
  }
  async webSocketMessage(ws,raw){
    const bytes=typeof raw==="string"?raw.length:raw.byteLength;
    if(bytes>8192)return ws.close(1009,"Message too large");
    let msg;try{msg=JSON.parse(typeof raw==="string"?raw:new TextDecoder().decode(raw));}catch{return;}
    if(!msg || typeof msg.type!=="string")return;
    const p=ws.deserializeAttachment() || {};
    if(msg.type==="join"){
      if(p.joined)return;
      p.name=clean(msg.name,28)||p.username;
      if(msg.look && typeof msg.look==="object")p.look=msg.look;
      p.joined=true;ws.serializeAttachment(p);
      this.send(ws,{type:"welcome",id:p.id,fuel:Math.round(p.fuel),identity:p.identity,admin:p.admin,world:null,
        players:this.members().filter(x=>x.ws!==ws).map(x=>publicPlayer(x.p))});
      this.broadcast({type:"join",player:publicPlayer(p)},ws);return;
    }
    if(!p.joined)return;
    if(p.token && Date.now()-Number(p.lastAuthCheck||0)>12000){
      p.lastAuthCheck=Date.now();ws.serializeAttachment(p);
      const apiBase=p.serverId==="tr1"?this.env.TR_API_URL:this.env.AZ_API_URL;
      try{const check=await fetch(apiBase+"/api/profile",{headers:{Authorization:"Bearer "+p.token,"X-Game-Server":p.serverId}});
        if(check.status===403){const d=await check.json().catch(()=>({}));this.send(ws,{type:"ban",ban:d.ban||null});ws.close(4003,"Banned");return;}
        if(!check.ok){ws.close(4003,"Session blocked");return;}
      }catch{return;}
    }
    if(msg.type==="admin_action"){
      if(!p.admin)return this.send(ws,{type:"error",message:"Admin icazəsi tələb olunur."});
      const action=String(msg.action||""), permission={kick:"admin.moderation.kick",freeze:"admin.moderation.freeze",unfreeze:"admin.moderation.freeze",announce:"admin.announce",mute:"admin.moderation.mute",ban:"admin.moderation.ban",unban:"admin.moderation.ban"}[action];
      if(!permission||!(p.permissions.includes("*")||p.permissions.includes(permission)||p.permissions.includes("admin.moderation.*")))return this.send(ws,{type:"error",message:"Bu əməliyyat üçün səlahiyyət yoxdur."});
      if(action==="announce"){const announcement=clean(msg.message,180);if(!announcement)return;this.broadcast({type:"system",text:"📢 "+announcement});return;}
      const targetName=clean(msg.username,24).toLowerCase(),target=this.members().find(x=>x.p.username.toLowerCase()===targetName);
      if(!target)return this.send(ws,{type:"error",message:"Oyunçu hazırda serverdə deyil."});
      if(target.p.accountId===p.accountId)return this.send(ws,{type:"error",message:"Özünə bu əmri tətbiq edə bilməzsən."});
      const ranks=["Project Management","Curator of the Project","Deputy Curator of the Project","Technical Administrator","Chief Administrator","Deputy Chief Administrator","Senior Administrator","Server Administrator","Junior Administrator","Admin Assistent"];
      const actorRank=ranks.indexOf(p.adminRole),targetRank=ranks.indexOf(target.p.adminRole||"player");
      if(targetRank>=0 && (actorRank<0 || actorRank>=targetRank))return this.send(ws,{type:"error",message:"Bu rütbədəki adminə müdaxilə edə bilməzsən."});
      if(action==="kick"){this.send(target.ws,{type:"admin",action:"kick",message:"Administrator tərəfindən serverdən çıxarıldın."});target.ws.close(4001,"Kicked");return;}
      if(action==="freeze"||action==="unfreeze"){target.p.frozen=action==="freeze";target.ws.serializeAttachment(target.p);this.send(target.ws,{type:"admin",action,message:action==="freeze"?"Hərəkətin donduruldu.":"Hərəkət məhdudiyyəti götürüldü."});return;}
      if(action==="mute"){target.p.mutedUntil=Date.now()+Math.max(1,Math.min(1440,Number(msg.minutes)||10))*60000;target.ws.serializeAttachment(target.p);this.send(target.ws,{type:"admin",action,message:"Səsli/çat yazışma məhdudiyyəti tətbiq edildi."});return;}
      if(action==="ban"){this.send(target.ws,{type:"ban",ban:msg.ban||null});target.ws.close(4003,"Banned");return;}
      if(action==="unban")return this.send(ws,{type:"system",text:"Ban ləğv edildi; oyunçu yenidən daxil ola bilər."});
    }
    if(msg.type==="state"){
      const now=Date.now();if(p.frozen){this.send(ws,{type:"reset",x:p.x,z:p.z});return;}if(now-p.lastState<STATE_INTERVAL_MS)return;
      const x=Number(msg.x),z=Number(msg.z),h=Number(msg.h);
      if(!Number.isFinite(x)||!Number.isFinite(z)||!Number.isFinite(h)||x<MAP.minX||x>MAP.maxX||z<MAP.minZ||z>MAP.maxZ||Math.abs(h)>100)return;
      const moved=Math.hypot(x-p.x,z-p.z),dt=p.lastState?Math.max(.05,(now-p.lastState)/1000):0;
      const driving=msg.vehicle && ["modern","wedge","police_lambo","police_shelby","police_gtr"].includes(String(msg.vehicle.id));
      if(dt && moved/dt>(driving?52:9)){this.send(ws,{type:"reset",x:p.x,z:p.z});return;}
      p.x=x;p.z=z;p.h=h;p.lastState=now;
      p.car=driving?{id:String(msg.vehicle.id),x,z,h,speed:clamp(msg.vehicle.speed,-12,45),owned:Boolean(msg.vehicle.owned)}:null;
      ws.serializeAttachment(p);this.broadcast({type:"state",player:{id:p.id,x,z,h,car:p.car}},ws);return;
    }
    if(msg.type==="chat"){
      const now=Date.now();if(now-p.lastChat<CHAT_INTERVAL_MS)return this.send(ws,{type:"error",message:"Çox sürətli yazırsan."});
      p.lastChat=now;ws.serializeAttachment(p);
      const text=clean(msg.text,160);if(!text)return;
      if(Date.now()<Number(p.mutedUntil||0))return this.send(ws,{type:"error",message:"Çat yazışman müvəqqəti məhdudlaşdırılıb."});
      if(text.startsWith("/")){
        const [rawCommand,...args]=text.slice(1).trim().split(/\s+/),command=String(rawCommand||"").toLowerCase();
        const rpText=clean(args.join(" "),140);
        if(["me","do","try","b","s","low","ooc","roll"].includes(command)){
          if(!rpText && command!=="roll")return this.send(ws,{type:"error",message:"RP əmri üçün mətn yaz."});
          const kind=command==="me"?"me":command==="do"?"do":command==="try"?"try":command==="b"?"b":command==="s"?"s":command==="low"?"low":command==="ooc"?"ooc":"roll";
          const ok=kind==="try"?Math.random()<0.5:undefined;
          const roll=kind==="roll"?Math.floor(Math.random()*100)+1:undefined;
          this.broadcast({type:"rp",id:p.id,name:p.name,kind,text:kind==="roll"?String(roll):rpText,ok,roll});
          return;
        }
        const actionMap={kick:"kick",freeze:"freeze",unfreeze:"unfreeze"};
        if(command==="announce"){
          if(!p.admin||!(p.permissions.includes("*")||p.permissions.includes("admin.announce")))return this.send(ws,{type:"error",message:"Elan vermək icazən yoxdur."});
          const announcement=clean(args.join(" "),180);if(!announcement)return this.send(ws,{type:"error",message:"Elan mətnini yaz."});
          const auditError=await this.auditSlash(p,"announce",{message:announcement});if(auditError)return this.send(ws,{type:"error",message:auditError});
          this.broadcast({type:"system",text:"📢 "+announcement});return;
        }
        const action=actionMap[command];
        if(!action)return this.send(ws,{type:"error",message:"Naməlum admin əmri."});
        const permission="admin.moderation."+ (action==="unfreeze"?"freeze":action);
        if(!p.admin||!(p.permissions.includes("*")||p.permissions.includes(permission)||p.permissions.includes("admin.moderation.*")))return this.send(ws,{type:"error",message:"Bu əmri icra etmək icazən yoxdur."});
        const targetName=clean(args[0],24).toLowerCase(),target=this.members().find(x=>x.p.username.toLowerCase()===targetName);
        if(!target)return this.send(ws,{type:"error",message:"Oyunçu hazırda serverdə deyil."});
        if(target.p.accountId===p.accountId)return this.send(ws,{type:"error",message:"Özünə bu əmri tətbiq edə bilməzsən."});
        const ranks=["Project Management","Curator of the Project","Deputy Curator of the Project","Technical Administrator","Chief Administrator","Deputy Chief Administrator","Senior Administrator","Server Administrator","Junior Administrator","Admin Assistent"];
        const actorRank=ranks.indexOf(p.adminRole),targetRank=ranks.indexOf(target.p.adminRole||"player");
        if(targetRank>=0&&(actorRank<0||actorRank>=targetRank))return this.send(ws,{type:"error",message:"Bu rütbədəki adminə müdaxilə edə bilməzsən."});
        const auditError=await this.auditSlash(p,action,{username:target.p.username});if(auditError)return this.send(ws,{type:"error",message:auditError});
        if(action==="kick"){this.send(target.ws,{type:"admin",action,message:"Administrator tərəfindən serverdən çıxarıldın."});target.ws.close(4001,"Kicked");return;}
        target.p.frozen=action==="freeze";target.ws.serializeAttachment(target.p);
        this.send(target.ws,{type:"admin",action,message:action==="freeze"?"Hərəkətin donduruldu.":"Hərəkət məhdudiyyəti götürüldü."});return;
      }
      this.broadcast({type:"chat",id:p.id,name:p.name,text});return;
    }
    if(msg.type==="look"){
      if(msg.look && typeof msg.look==="object")p.look=msg.look;ws.serializeAttachment(p);
      this.broadcast({type:"look",id:p.id,look:p.look});return;
    }
    if(msg.type==="emote"){
      if(!["wave","stop","sit","lie","hands","dance","smoke"].includes(msg.emote)||p.car)return;
      p.emote=["wave","stop"].includes(msg.emote)?null:msg.emote;ws.serializeAttachment(p);
      this.broadcast({type:"emote",id:p.id,emote:msg.emote});return;
    }
    if(msg.type==="voice_signal"){
      if(Date.now()<Number(p.mutedUntil||0))return this.send(ws,{type:"error",message:"Səsli danışığın müvəqqəti məhdudlaşdırılıb."});
      const target=this.members().find(x=>x.p.id===String(msg.to || ""));
      if(!target||Math.hypot(target.p.x-p.x,target.p.z-p.z)>40)return;
      const signal=msg.signal;if(!signal||!["offer","answer","ice"].includes(signal.type)||JSON.stringify(signal).length>6000)return;
      this.send(target.ws,{type:"voice_signal",from:p.id,signal});
    }
  }
  webSocketClose(ws){const p=ws.deserializeAttachment() || {};if(p.joined)this.broadcast({type:"leave",id:p.id},ws);}
  webSocketError(ws){try{ws.close(1011,"Socket error");}catch{}}
}
