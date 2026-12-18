// Versioned offline shell and 3D asset cache. API and WebSocket traffic is never cached.
const CACHE='azlife-v2';
const ASSET_VERSION='2026-12-18-2';
self.addEventListener('install',event=>self.skipWaiting());
self.addEventListener('activate',event=>event.waitUntil(
 caches.keys().then(keys=>Promise.all(keys.filter(key=>key!==CACHE).map(key=>caches.delete(key)))).then(()=>self.clients.claim())
));
self.addEventListener('fetch',event=>{
 const request=event.request,url=new URL(request.url);
 if(request.method!=='GET'||url.origin!==self.location.origin)return;
 if(url.pathname.startsWith('/api/')||url.pathname==='/ws')return;
 const isModel=url.pathname.toLowerCase().endsWith('.glb'),cacheUrl=new URL(url.href);
 if(isModel)cacheUrl.searchParams.set('asset-version',ASSET_VERSION);
 const cacheRequest=isModel?new Request(cacheUrl.href,{headers:request.headers}):request;
 event.respondWith(caches.open(CACHE).then(async cache=>{
  const cached=await cache.match(cacheRequest);
  if(cached&&isModel)return cached;
  try{const response=await fetch(request);if(response.ok&&response.type!=='opaque')await cache.put(cacheRequest,response.clone());return response;}
  catch(error){if(cached)return cached;throw error;}
 }));
});
