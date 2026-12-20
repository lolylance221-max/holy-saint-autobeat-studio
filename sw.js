const BASE=self.registration.scope;
const CACHE="holy-saint-autobeat-shell-v10";
const SHELL=[BASE,BASE+"index.html",BASE+"manifest.webmanifest"];
self.addEventListener("install",event=>{
  event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(SHELL)));
  self.skipWaiting();
});
self.addEventListener("activate",event=>{
  event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith("holy-saint-autobeat-shell-")&&key!==CACHE).map(key=>caches.delete(key)))));
  self.clients.claim();
});
self.addEventListener("fetch",event=>{
  if(event.request.method!=="GET")return;
  const url=new URL(event.request.url);
  if(url.origin!==self.location.origin&&url.hostname!=="surikov.github.io")return;
  if(event.request.mode==="navigate"){
    event.respondWith(fetch(event.request).then(response=>{
      if(response.ok){const copy=response.clone();caches.open(CACHE).then(cache=>cache.put(event.request,copy).catch(()=>{}));}
      return response;
    }).catch(()=>caches.match(event.request).then(hit=>hit||caches.match(BASE+"index.html"))));
    return;
  }
  event.respondWith(caches.match(event.request).then(hit=>hit||fetch(event.request).then(response=>{
    if(response.ok||response.type==="opaque"){const copy=response.clone();caches.open(CACHE).then(cache=>cache.put(event.request,copy).catch(()=>{}));}
    return response;
  })));
});
