import assert from "node:assert/strict";
import test from "node:test";
import worker from "./worker.js";
const env={API_ORIGIN:"https://onika-api.relaxdev.ru"},ctx={waitUntil(){}};

test("rejects paths outside the API surface",async()=>{const r=await worker.fetch(new Request("https://edge.example/private"),env,ctx);assert.equal(r.status,404);assert.deepEqual(await r.json(),{error:"not_found"});});
test("rejects unsupported HTTP methods",async()=>{const r=await worker.fetch(new Request("https://edge.example/health",{method:"DELETE"}),env,ctx);assert.equal(r.status,405);});
test("forwards API path, authorization and browser origin",async t=>{
 const old=globalThis.fetch;let got;globalThis.fetch=async req=>{got={url:req.url,authorization:req.headers.get("authorization"),origin:req.headers.get("origin"),body:await req.text()};return Response.json({ok:true});};t.after(()=>globalThis.fetch=old);
 const req=new Request("https://edge.example/api/personal/player-progress?limit=20",{method:"POST",headers:{Authorization:"Bearer test-access-token","Content-Type":"application/json",Origin:"https://supportonikaanime-stack.github.io"},body:JSON.stringify({items:[]})});
 const r=await worker.fetch(req,env,ctx);assert.equal(r.status,200);assert.equal(got.url,"https://onika-api.relaxdev.ru/api/personal/player-progress?limit=20");assert.equal(got.authorization,"Bearer test-access-token");assert.equal(got.origin,"https://supportonikaanime-stack.github.io");assert.deepEqual(JSON.parse(got.body),{items:[]});
});
test("serves home catalog from Shikimori",async t=>{
 const oldFetch=globalThis.fetch,oldCaches=globalThis.caches,seen=[];globalThis.caches={default:{async match(){return null;},async put(){}}};globalThis.fetch=async url=>{seen.push(new URL(url));return Response.json([{id:String(seen.length),name:"Test anime"}]);};t.after(()=>{globalThis.fetch=oldFetch;globalThis.caches=oldCaches;});
 const r=await worker.fetch(new Request("https://edge.example/api/home",{headers:{Origin:"https://supportonikaanime-stack.github.io"}}),env,ctx),body=await r.json();
 assert.equal(r.status,200);assert.equal(r.headers.get("x-onika-home-api"),"1");assert.equal(r.headers.get("access-control-allow-origin"),"https://supportonikaanime-stack.github.io");assert.equal(seen.length,4);assert.ok(seen.every(u=>u.origin==="https://shikimori.io"));assert.deepEqual(Object.keys(body).filter(k=>["hero","seasonal","popular","upcoming"].includes(k)).sort(),["hero","popular","seasonal","upcoming"]);assert.equal(body.hero.length,1);
});
test("keeps a valid empty result instead of substituting stale data",async t=>{
 const oldFetch=globalThis.fetch,oldCaches=globalThis.caches;let writes=0;
 globalThis.caches={default:{async match(){return Response.json([{id:"old",name:"Old result"}]);},async put(){writes++;}}};
 globalThis.fetch=async()=>Response.json([]);
 t.after(()=>{globalThis.fetch=oldFetch;globalThis.caches=oldCaches;});
 const r=await worker.fetch(new Request("https://edge.example/api/home"),env,ctx),body=await r.json();
 assert.equal(r.status,200);assert.equal(body.hero.length,0);assert.equal(body.seasonal.length,0);
 assert.equal(body.popular.length,0);assert.equal(body.upcoming.length,0);
 assert.ok(Object.values(body.cache).every(value=>value==="MISS"));assert.equal(writes,4);
});
test("uses last successful exact-query data after transient upstream failure",async t=>{
 const oldFetch=globalThis.fetch,oldCaches=globalThis.caches;let keyUrl="";globalThis.caches={default:{async match(req){keyUrl=req.url;return Response.json([{id:"cached",name:"Cached anime"}]);},async put(){}}};globalThis.fetch=async()=>new Response("unavailable",{status:503});t.after(()=>{globalThis.fetch=oldFetch;globalThis.caches=oldCaches;});
 const r=await worker.fetch(new Request("https://edge.example/api/home"),env,ctx),body=await r.json();assert.equal(r.status,200);assert.ok(keyUrl.includes("/__onika_home_cache/animes"));assert.ok(Object.values(body.cache).every(v=>v==="STALE"));assert.equal(body.hero[0].id,"cached");
});
test("blocks redirects to another upstream host",async t=>{const old=globalThis.fetch;globalThis.fetch=async()=>new Response(null,{status:302,headers:{Location:"https://example.net/redirect"}});t.after(()=>globalThis.fetch=old);const r=await worker.fetch(new Request("https://edge.example/health"),env,ctx);assert.equal(r.status,502);assert.deepEqual(await r.json(),{error:"upstream_redirect_disallowed"});});
test("rejects invalid upstream configuration",async()=>{const r=await worker.fetch(new Request("https://edge.example/health"),{API_ORIGIN:"http://127.0.0.1:8080"},ctx);assert.equal(r.status,503);assert.deepEqual(await r.json(),{error:"edge_origin_not_configured"});});

test("searches Kinopoisk through the secret and caches normalized results",async t=>{
 const oldFetch=globalThis.fetch,oldCaches=globalThis.caches;let requested;
 globalThis.caches={default:{async match(){return null;},async put(){}}};
 globalThis.fetch=async(url,init)=>{requested={url:String(url),key:new Headers(init.headers).get("X-API-KEY")};return Response.json({total:1,docs:[{id:12345,name:"Класс убийц",alternativeName:"Ansatsu Kyoshitsu",year:2015,type:"anime",isSeries:true,rating:{kp:7.4}}]});};
 t.after(()=>{globalThis.fetch=oldFetch;globalThis.caches=oldCaches;});
 const r=await worker.fetch(new Request("https://edge.example/api/kinopoisk/search?title=%D0%9A%D0%BB%D0%B0%D1%81%D1%81%20%D1%83%D0%B1%D0%B8%D0%B9%D1%86&year=2015",{headers:{Origin:"https://supportonikaanime-stack.github.io"}}),{...env,KINOPOISK_API_KEY:"test-secret"},ctx);
 const body=await r.json();assert.equal(r.status,200);assert.equal(r.headers.get("access-control-allow-origin"),"https://supportonikaanime-stack.github.io");
 assert.equal(requested.key,"test-secret");assert.ok(requested.url.includes("query="));assert.equal(body.results[0].id,12345);assert.equal(body.results[0].isSeries,true);
});
test("rejects invalid Kinopoisk search input without calling upstream",async t=>{
 const old=globalThis.fetch;let called=false;globalThis.fetch=async()=>{called=true;return Response.json({});};t.after(()=>globalThis.fetch=old);
 const r=await worker.fetch(new Request("https://edge.example/api/kinopoisk/search?title=x"),{...env,KINOPOISK_API_KEY:"test-secret"},ctx);
 assert.equal(r.status,400);assert.equal(called,false);
});

test("uses AniList airing schedules as the primary calendar source",async t=>{
 const oldFetch=globalThis.fetch,oldCaches=globalThis.caches;let requested;
 globalThis.caches={default:{async match(){return null;},async put(){}}};
 globalThis.fetch=async(url,init)=>{
  requested={url:String(url),method:init?.method,body:JSON.parse(init?.body||"{}")};
  return Response.json({data:{Page:{airingSchedules:[
   {airingAt:Math.floor(Date.now()/1000)+3600,episode:7,media:{id:1234,idMal:5678,format:"TV",isAdult:false,genres:["Action"],title:{english:"Calendar Anime",romaji:"Calendar Anime"},coverImage:{large:"https://img.example/poster.jpg"}}},
   {airingAt:Math.floor(Date.now()/1000)+7200,episode:2,media:{id:1235,idMal:5679,format:"TV",isAdult:true,genres:["Hentai"],title:{english:"Adult Anime",romaji:"Adult Anime"},coverImage:{large:""}}}
  ]}}});
 };
 t.after(()=>{globalThis.fetch=oldFetch;globalThis.caches=oldCaches;});
 const r=await worker.fetch(new Request("https://edge.example/api/calendar",{headers:{Origin:"https://supportonikaanime-stack.github.io"}}),env,ctx);
 const body=await r.json();
 assert.equal(r.status,200);assert.equal(body.source,"anilist");assert.equal(body.items.length,2);
 assert.equal(requested.url,"https://graphql.anilist.co");assert.equal(requested.method,"POST");
 assert.equal(body.items[0].anime.id,"anilist_1234");assert.equal(body.items[0].anime.mal_id,5678);
 assert.equal(body.items[0].next_episode,7);assert.equal(body.items[0].anime.name,"Calendar Anime");
 assert.equal(body.items[1].anime.rating,"rx");
});

test("retries AniList calendar over GET when POST is rejected",async t=>{
 const oldFetch=globalThis.fetch,oldCaches=globalThis.caches;const methods=[];
 globalThis.caches={default:{async match(){return null;},async put(){}}};
 globalThis.fetch=async(url,init)=>{
  methods.push(init?.method||"GET");
  if(init?.method==="POST")return new Response("method not allowed",{status:405});
  return Response.json({data:{Page:{airingSchedules:[
   {airingAt:Math.floor(Date.now()/1000)+3600,episode:3,media:{id:9876,idMal:6789,format:"TV",isAdult:false,genres:["Drama"],title:{english:"GET fallback anime",romaji:"GET fallback anime"},coverImage:{large:"https://img.example/get-fallback.jpg"}}}
  ]}}});
 };
 t.after(()=>{globalThis.fetch=oldFetch;globalThis.caches=oldCaches;});
 const r=await worker.fetch(new Request("https://edge.example/api/calendar",{headers:{Origin:"https://supportonikaanime-stack.github.io"}}),env,ctx);
 const body=await r.json();
 assert.equal(r.status,200);assert.deepEqual(methods,["POST","GET"]);
 assert.equal(body.source,"anilist");assert.equal(body.items.length,1);
 assert.equal(body.items[0].anime.id,"anilist_9876");assert.equal(body.items[0].next_episode,3);
});

test("falls back to Tenrai when AniList returns a valid empty schedule",async t=>{
 const oldFetch=globalThis.fetch,oldCaches=globalThis.caches;const calls=[];
 const days=["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
 const nextDay=days[(new Date().getUTCDay()+1)%7];
 globalThis.caches={default:{async match(){return null;},async put(){}}};
 globalThis.fetch=async(url,init)=>{
  const target=String(url);calls.push({url:target,method:init?.method||"GET"});
  if(target==="https://graphql.anilist.co"||target.startsWith("https://graphql.anilist.co?"))
   return Response.json({data:{Page:{airingSchedules:[]}}});
  if(target.startsWith("https://api.tenrai.org/v1/schedules"))
   return Response.json({data:[{mal_id:12346,title:"Empty fallback anime",title_english:"Empty fallback anime",type:"TV",rating:"PG-13",broadcast:{day:nextDay,time:"23:59"},genres:[{mal_id:1,name:"Action"}],images:{jpg:{large_image_url:"https://img.example/empty-fallback.jpg"}}}]});
  throw new Error("Unexpected request "+target);
 };
 t.after(()=>{globalThis.fetch=oldFetch;globalThis.caches=oldCaches;});
 const r=await worker.fetch(new Request("https://edge.example/api/calendar?timezone=UTC",{headers:{Origin:"https://supportonikaanime-stack.github.io"}}),env,ctx);
 const body=await r.json();
 assert.equal(r.status,200);assert.equal(body.source,"tenrai");assert.equal(body.items.length,1);
 assert.equal(body.items[0].anime.tenrai_id,12346);
 assert.ok(calls.some(x=>x.url.startsWith("https://api.tenrai.org/v1/schedules")));
});

test("falls back to Tenrai weekly schedule when AniList is unavailable",async t=>{
 const oldFetch=globalThis.fetch,oldCaches=globalThis.caches;const calls=[];
 const days=["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
 const nextDay=days[(new Date().getUTCDay()+1)%7];
 globalThis.caches={default:{async match(){return null;},async put(){}}};
 globalThis.fetch=async(url,init)=>{
  const target=String(url);calls.push({url:target,method:init?.method||"GET"});
  if(target==="https://graphql.anilist.co"||target.startsWith("https://graphql.anilist.co?"))
   return new Response("blocked",{status:403});
  if(target.startsWith("https://api.tenrai.org/v1/schedules")){
   assert.ok(target.includes("time_zone=UTC"));
   return Response.json({pagination:{},data:[{
    mal_id:12345,title:"Tenrai weekly anime",title_english:"Tenrai weekly anime",type:"TV",
    status:"Currently Airing",rating:"PG-13",broadcast:{day:nextDay,time:"23:59",timezone:"UTC"},
    genres:[{mal_id:1,name:"Action"}],
    images:{jpg:{large_image_url:"https://img.example/tenrai.jpg"}}
   }]});
  }
  throw new Error("Unexpected request "+target);
 };
 t.after(()=>{globalThis.fetch=oldFetch;globalThis.caches=oldCaches;});
 const r=await worker.fetch(new Request("https://edge.example/api/calendar?timezone=UTC",{headers:{Origin:"https://supportonikaanime-stack.github.io"}}),env,ctx);
 const body=await r.json();
 assert.equal(r.status,200);assert.equal(body.source,"tenrai");assert.equal(body.items.length,1);
 assert.equal(body.items[0].anime.tenrai_id,12345);assert.equal(body.items[0].anime.name,"Tenrai weekly anime");
 assert.ok(Date.parse(body.items[0].next_episode_at)>Date.now());
 assert.ok(calls.some(x=>x.url.startsWith("https://api.tenrai.org/v1/schedules")));
});

test("serves a censored Shikimori episode calendar",async t=>{
 const oldFetch=globalThis.fetch,oldCaches=globalThis.caches;let requested;
 globalThis.caches={default:{async match(){return null;},async put(){}}};
 globalThis.fetch=async url=>{
  requested=new URL(url);
  return Response.json([
   {next_episode:8,next_episode_at:"2026-12-28T15:00:00+03:00",duration:24,anime:{id:123,name:"Calendar title",russian:"Календарное аниме",kind:"tv",rating:"pg_13",genres:[{id:1,name:"Action"}],image:{original:"/poster.jpg"}}},
   {next_episode:2,next_episode_at:"2026-12-28T16:00:00+03:00",anime:{id:124,kind:"tv",rating:"rx",genres:[]}},
   {next_episode:3,next_episode_at:"2026-12-28T17:00:00+03:00",anime:{id:125,kind:"manga",rating:"pg_13",genres:[]}},
   {next_episode:4,next_episode_at:"2026-12-28T18:00:00+03:00",anime:{id:126,kind:"tv",rating:"pg_13",genres:[{id:12,name:"Hentai"}]}}
  ]);
 };
 t.after(()=>{globalThis.fetch=oldFetch;globalThis.caches=oldCaches;});
 const r=await worker.fetch(new Request("https://edge.example/api/calendar",{headers:{Origin:"https://supportonikaanime-stack.github.io"}}),env,ctx);
 const body=await r.json();
 assert.equal(r.status,200);
 assert.equal(r.headers.get("x-onika-calendar-api"),"1");
 assert.equal(r.headers.get("access-control-allow-origin"),"https://supportonikaanime-stack.github.io");
 assert.equal(requested.origin,"https://shikimori.io");
 assert.equal(requested.pathname,"/api/calendar");
 assert.equal(requested.searchParams.get("censored"),"true");
 assert.equal(body.items.length,1);
 assert.equal(body.items[0].anime.id,123);
 assert.equal(body.cache,"MISS");
});
test("keeps a valid empty calendar empty",async t=>{
 const oldFetch=globalThis.fetch,oldCaches=globalThis.caches;let writes=0;
 globalThis.caches={default:{async match(){return Response.json([{anime:{id:999,kind:"tv"}}]);},async put(){writes++;}}};
 globalThis.fetch=async()=>Response.json([]);
 t.after(()=>{globalThis.fetch=oldFetch;globalThis.caches=oldCaches;});
 const r=await worker.fetch(new Request("https://edge.example/api/calendar"),env,ctx),body=await r.json();
 assert.equal(r.status,200);assert.deepEqual(body.items,[]);assert.equal(body.cache,"MISS");assert.equal(writes,1);
});
test("uses the last successful exact calendar response after a transient failure",async t=>{
 const oldFetch=globalThis.fetch,oldCaches=globalThis.caches;let keyUrl="";
 const cached=[{next_episode:5,next_episode_at:"2026-12-29T12:00:00Z",anime:{id:456,kind:"tv",rating:"pg_13",genres:[]}}];
 globalThis.caches={default:{async match(req){keyUrl=req.url;return Response.json(cached);},async put(){}}};
 globalThis.fetch=async()=>new Response("unavailable",{status:503});
 t.after(()=>{globalThis.fetch=oldFetch;globalThis.caches=oldCaches;});
 const r=await worker.fetch(new Request("https://edge.example/api/calendar"),env,ctx),body=await r.json();
 assert.equal(r.status,200);assert.equal(body.cache,"STALE");assert.equal(body.items[0].anime.id,456);
 assert.ok(keyUrl.includes("/__onika_home_cache/api/calendar?censored=true"));
});
test("returns a clear error when the calendar is unavailable and no cache exists",async t=>{
 const oldFetch=globalThis.fetch,oldCaches=globalThis.caches;
 globalThis.caches={default:{async match(){return null;},async put(){}}};
 globalThis.fetch=async()=>new Response("unavailable",{status:503});
 t.after(()=>{globalThis.fetch=oldFetch;globalThis.caches=oldCaches;});
 const r=await worker.fetch(new Request("https://edge.example/api/calendar"),env,ctx);
 assert.equal(r.status,502);assert.deepEqual(await r.json(),{error:"calendar_unavailable"});
});


test("YummyAnime search uses the server-side application secret and fixed upstream", async (t) => {
 const originalFetch=globalThis.fetch;
 let target,headers;
 globalThis.fetch=async (url,options)=>{target=String(url);headers=new Headers(options.headers);return Response.json({response:[{anime_id:339,title:"Test anime"}]});};
 t.after(()=>{globalThis.fetch=originalFetch;});
 const request=new Request("https://edge.example/api/yummy/search?q=monolog",{headers:{Origin:"https://feature-yummyanime-provider.onika-progress-debug.pages.dev"}});
 const response=await worker.fetch(request,{...env,YUMMY_APPLICATION:"test-secret"},ctx);
 assert.equal(response.status,200);
 assert.equal(new URL(target).origin,"https://api.yani.tv");
 assert.equal(new URL(target).pathname,"/search");
 assert.equal(new URL(target).searchParams.get("q"),"monolog");
 assert.equal(headers.get("X-Application"),"test-secret");
 assert.equal(headers.get("Lang"),"ru");
 assert.equal(response.headers.get("Access-Control-Allow-Origin"),"https://feature-yummyanime-provider.onika-progress-debug.pages.dev");
});

test("YummyAnime videos validates ids and returns upstream data", async (t) => {
 const originalFetch=globalThis.fetch;
 let target;
 globalThis.fetch=async url=>{target=String(url);return Response.json({response:[{number:"1",iframe_url:"https://ru.yummyani.me/iframeCVH.html",data:{dubbing:"Test"}}]});};
 t.after(()=>{globalThis.fetch=originalFetch;});
 const invalid=await worker.fetch(new Request("https://edge.example/api/yummy/anime/0/videos"),{...env,YUMMY_APPLICATION:"test-secret"},ctx);
 assert.equal(invalid.status,400);
 const response=await worker.fetch(new Request("https://edge.example/api/yummy/anime/339/videos"),{...env,YUMMY_APPLICATION:"test-secret"},ctx);
 assert.equal(response.status,200);
 assert.equal(new URL(target).pathname,"/anime/339/videos");
 const body=await response.json();
 assert.equal(body.response[0].data.dubbing,"Test");
});

test("YummyAnime reports missing server secret without contacting upstream", async (t) => {
 const originalFetch=globalThis.fetch;
 globalThis.fetch=async()=>{throw new Error("should not be called");};
 t.after(()=>{globalThis.fetch=originalFetch;});
 const response=await worker.fetch(new Request("https://edge.example/api/yummy/search?q=test"),env,ctx);
 assert.equal(response.status,503);
 assert.equal((await response.json()).error,"yummy_not_configured");
});


test("routes AniLiberty search through the primary API and mirror fallback",async t=>{
 const oldFetch=globalThis.fetch;const calls=[];
 globalThis.fetch=async url=>{
  calls.push(String(url));
  if(calls.length===1)throw new Error("primary network unavailable");
  return Response.json([{id:"release-1",name:"Test release"}]);
 };
 t.after(()=>globalThis.fetch=oldFetch);
 const r=await worker.fetch(new Request("https://edge.example/api/aniliberty/search?query=Test",{headers:{Origin:"https://supportonikaanime-stack.github.io"}}),env,ctx);
 const body=await r.json();
 assert.equal(r.status,200);assert.equal(r.headers.get("access-control-allow-origin"),"https://supportonikaanime-stack.github.io");
 assert.equal(calls.length,2);assert.ok(calls[0].startsWith("https://anilibria.top/api/v1/"));
 assert.ok(calls[1].startsWith("https://api.anilibria.app/api/v1/"));
 assert.equal(body[0].id,"release-1");
});
test("routes AniLiberty release details through the edge API",async t=>{
 const oldFetch=globalThis.fetch;let target="";
 globalThis.fetch=async url=>{target=String(url);return Response.json({data:{id:"release-2",episodes:[]}});};
 t.after(()=>globalThis.fetch=oldFetch);
 const r=await worker.fetch(new Request("https://edge.example/api/aniliberty/release/release-2"),env,ctx);
 assert.equal(r.status,200);assert.equal(target,"https://anilibria.top/api/v1/anime/releases/release-2");
});
test("searches DreamersCast with the site's form-encoded POST contract",async t=>{
 const oldFetch=globalThis.fetch;let requested;
 globalThis.fetch=async(url,init)=>{
  requested={url:String(url),method:init.method,body:await new Response(init.body).text(),headers:new Headers(init.headers)};
  return Response.json({releases:[{url:"/home/release/123-test",russian:"Тест",original:"Test",series:12,currentSeries:12}]});
 };
 t.after(()=>globalThis.fetch=oldFetch);
 const r=await worker.fetch(new Request("https://edge.example/api/dreamerscast/search?query=Test"),env,ctx);
 const body=await r.json();
 assert.equal(r.status,200);assert.equal(requested.url,"https://dreamerscast.com/");
 assert.equal(requested.method,"POST");
 assert.equal(requested.headers.get("content-type"),"application/x-www-form-urlencoded; charset=UTF-8");
 assert.equal(requested.headers.get("x-requested-with"),"XMLHttpRequest");
 assert.equal(requested.body,"search=Test&seasons=&type=&dateissue=&agelimits=&genres=&team=&status=&pageSize=16&pageNumber=1");
 assert.equal(body.releases[0].id,"/home/release/123-test");
 assert.equal(body.releases[0].currentSeries,12);
});

test("loads DreamersCast releases using the current /home/release/<slug> route",async t=>{
 const oldFetch=globalThis.fetch;let requested="";
 globalThis.fetch=async url=>{
  requested=String(url);
  const playlist=Buffer.from("https://cdn.example.test/episode-1.m3u8").toString("base64");
  return new Response(`<script>atob("${playlist}").split("||||")</script>`,{status:200,headers:{"content-type":"text/html; charset=utf-8"}});
 };
 t.after(()=>globalThis.fetch=oldFetch);
 const path="/home/release/604-kusuriya-no-hitorigoto-3";
 const r=await worker.fetch(new Request("https://edge.example/api/dreamerscast/episodes?path="+encodeURIComponent(path)),env,ctx);
 const body=await r.json();
 assert.equal(r.status,200);
 assert.equal(requested,"https://dreamerscast.com"+path);
 assert.equal(body.episodes.length,1);
 assert.equal(body.episodes[0].hls_1080,"https://cdn.example.test/episode-1.m3u8");
});
test("routes AnimeVost search and playlist as form-encoded POST requests",async t=>{
 const oldFetch=globalThis.fetch;const calls=[];
 globalThis.fetch=async(url,init)=>{calls.push({url:String(url),method:init.method,body:await new Response(init.body).text(),type:new Headers(init.headers).get("content-type")});return Response.json({data:[{id:7}]});};
 t.after(()=>globalThis.fetch=oldFetch);
 const search=await worker.fetch(new Request("https://edge.example/api/animevost/search?query=Death%20Note"),env,ctx);
 const playlist=await worker.fetch(new Request("https://edge.example/api/animevost/release/7"),env,ctx);
 assert.equal(search.status,200);assert.equal(playlist.status,200);assert.equal(calls.length,2);
 assert.equal(calls[0].url,"https://api.animevost.org/v1/search");assert.equal(calls[0].method,"POST");assert.equal(calls[0].body,"name=Death+Note");
 assert.equal(calls[1].url,"https://api.animevost.org/v1/playlist");assert.equal(calls[1].body,"id=7");
 assert.equal(calls[0].type,"application/x-www-form-urlencoded");
});
test("rejects malformed AnimeVost IDs without an upstream request",async t=>{
 const oldFetch=globalThis.fetch;let called=false;globalThis.fetch=async()=>{called=true;return Response.json({});};t.after(()=>globalThis.fetch=oldFetch);
 const r=await worker.fetch(new Request("https://edge.example/api/animevost/release/not-a-number"),env,ctx);
 assert.notEqual(r.status,200);assert.equal(called,false);
});
