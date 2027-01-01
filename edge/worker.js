const ALLOWED_METHODS=new Set(["GET","HEAD","POST","OPTIONS"]);
const ALLOWED_ORIGINS=new Set(["https://supportonikaanime-stack.github.io","https://onika-app.support-onikaanime.workers.dev","https://onika-progress-debug.pages.dev","https://722545fd.onika-progress-debug.pages.dev","https://feature-yummyanime-provider.onika-progress-debug.pages.dev","https://5b2ec022.onika-progress-debug.pages.dev","https://provider.onika-progress-debug.pages.dev","https://d44d7dcb.onika-progress-debug.pages.dev","https://e0a9abd6.onika-progress-debug.pages.dev","https://e44ec684.onika-progress-debug.pages.dev","https://d2a36343.onika-progress-debug.pages.dev","https://93e2aaea.onika-progress-debug.pages.dev","https://test-cvh-aniboom-player.onika-progress-debug.pages.dev"]);
const UPSTREAM_ORIGIN_MAP=new Map([["https://onika-progress-debug.pages.dev","https://supportonikaanime-stack.github.io"],["https://722545fd.onika-progress-debug.pages.dev","https://supportonikaanime-stack.github.io"],["https://5b2ec022.onika-progress-debug.pages.dev","https://supportonikaanime-stack.github.io"],["https://provider.onika-progress-debug.pages.dev","https://supportonikaanime-stack.github.io"],["https://d44d7dcb.onika-progress-debug.pages.dev","https://supportonikaanime-stack.github.io"],["https://e0a9abd6.onika-progress-debug.pages.dev","https://supportonikaanime-stack.github.io"],["https://e44ec684.onika-progress-debug.pages.dev","https://supportonikaanime-stack.github.io"],["https://d2a36343.onika-progress-debug.pages.dev","https://supportonikaanime-stack.github.io"],["https://93e2aaea.onika-progress-debug.pages.dev","https://supportonikaanime-stack.github.io"],["https://test-cvh-aniboom-player.onika-progress-debug.pages.dev","https://supportonikaanime-stack.github.io"],["https://onika-app.support-onikaanime.workers.dev","https://supportonikaanime-stack.github.io"]]);
const ALLOWED_HEADERS=new Set(["accept","authorization","content-type"]);
const HOP_BY_HOP_HEADERS=["connection","keep-alive","proxy-authenticate","proxy-authorization","te","trailer","transfer-encoding","upgrade"];
const SHIKIMORI_API="https://shikimori.io/api";
const TRANSIENT=new Set([408,425,429,500,502,503,504]);
function jsonError(status,error){return new Response(JSON.stringify({error}),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff"}});}
function withCors(response,request){
 const origin=request.headers.get("Origin"),headers=new Headers(response.headers),vary=new Set((headers.get("Vary")||"").split(",").map(v=>v.trim()).filter(Boolean));
 vary.add("Origin");headers.set("Vary",[...vary].join(", "));
 if(origin&&ALLOWED_ORIGINS.has(origin)){headers.set("Access-Control-Allow-Origin",origin);headers.set("Access-Control-Allow-Methods","GET, HEAD, POST, OPTIONS");headers.set("Access-Control-Allow-Headers","Accept, Authorization, Content-Type");headers.set("Access-Control-Expose-Headers","X-Onika-API-Relay, X-Onika-Home-API");}
 else{headers.delete("Access-Control-Allow-Origin");headers.delete("Access-Control-Allow-Credentials");}
 return new Response(response.body,{status:response.status,statusText:response.statusText,headers});
}
function configuredOrigin(value){try{const u=new URL(value);if(u.protocol!=="https:"||u.username||u.password||u.port||u.pathname!=="/"||u.search||u.hash)return null;return u;}catch{return null;}}
function isApiPath(path){return path==="/health"||path.startsWith("/health/")||path.startsWith("/api/");}
function shikimoriUrl(params){
 const u=new URL("/animes",SHIKIMORI_API);for(const [k,v] of Object.entries(params))u.searchParams.set(k,String(v));
 u.searchParams.set("kind","tv,movie,ova,ona,special");u.searchParams.set("rating","!rx");u.searchParams.set("genre","!12");return u;
}
function homeCacheKey(target,request){return new Request(new URL("/__onika_home_cache"+target.pathname+target.search,request.url),{method:"GET"});}
function seasonNow(){const d=new Date();return ["winter","spring","summer","fall"][Math.floor(d.getUTCMonth()/3)]+"_"+d.getUTCFullYear();}
async function cachedShikimoriList(target,request,ctx,redirect="error",timeoutMs=7000){
 const key=homeCacheKey(target,request);let stale=null;try{stale=await caches.default.match(key);}catch{}
 const staleData=async()=>{if(!stale)return null;try{const d=await stale.clone().json();return Array.isArray(d)?d:null;}catch{return null;}};
 let upstream;
 try{upstream=await fetch(target,{method:"GET",headers:{Accept:"application/json","User-Agent":"OnikaAnime/2.0"},redirect,signal:AbortSignal.timeout(timeoutMs)});}
 catch(error){const cached=await staleData();if(cached)return{data:cached,cache:"STALE"};throw error;}
 if(!upstream.ok){const status=upstream.status;await upstream.body?.cancel();if(TRANSIENT.has(status)){const cached=await staleData();if(cached)return{data:cached,cache:"STALE"};}throw new Error("Shikimori HTTP "+status);}
 const data=await upstream.json();if(!Array.isArray(data))throw new Error("Unexpected Shikimori list response");
 const stored=new Response(JSON.stringify(data),{status:200,headers:{"content-type":"application/json; charset=utf-8","cache-control":"public, max-age=604800","x-content-type-options":"nosniff"}});
 try{ctx.waitUntil(caches.default.put(key,stored.clone()));}catch{}
 return{data,cache:"MISS"};
}
function shuffled(items,limit){const a=items.slice();for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]];}return a.slice(0,limit);}
function homeJson(data,status,request,extra={}){
 const h=new Headers({"content-type":"application/json; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff",...extra}),origin=request.headers.get("Origin");
 if(origin&&ALLOWED_ORIGINS.has(origin)){h.set("Access-Control-Allow-Origin",origin);h.set("Access-Control-Allow-Methods","GET, HEAD, OPTIONS");h.set("Access-Control-Allow-Headers","Accept, Content-Type");h.append("Vary","Origin");}
 return new Response(JSON.stringify(data),{status,headers:h});
}

const KINOPOISK_API="https://eu-api.poiskkino.dev/v1.4/movie/search";
function kinopoiskCacheKey(title,year,request){
 const u=new URL("/__onika_kp_cache",request.url);u.searchParams.set("title",title);if(year)u.searchParams.set("year",year);
 return new Request(u.toString(),{method:"GET"});
}
async function kinopoiskSearch(request,env,ctx){
 if(request.method!=="GET"&&request.method!=="HEAD")return jsonError(405,"method_not_allowed");
 if(!env.KINOPOISK_API_KEY)return jsonError(503,"kinopoisk_not_configured");
 const incoming=new URL(request.url),title=(incoming.searchParams.get("title")||"").trim(),year=(incoming.searchParams.get("year")||"").trim();
 if(title.length<2||title.length>120)return jsonError(400,"invalid_title");
 if(year&&!/^\d{4}$/.test(year))return jsonError(400,"invalid_year");
 const key=kinopoiskCacheKey(title,year,request);
 try{const cached=await caches.default.match(key);if(cached)return cached;}catch{}
 const target=new URL(KINOPOISK_API);target.searchParams.set("query",title);target.searchParams.set("page","1");target.searchParams.set("limit","10");
 let upstream;
 try{upstream=await fetch(target,{headers:{Accept:"application/json","X-API-KEY":env.KINOPOISK_API_KEY},redirect:"error",signal:AbortSignal.timeout(8000)});}
 catch{return jsonError(502,"kinopoisk_unavailable");}
 if(!upstream.ok){const status=upstream.status;await upstream.body?.cancel();return jsonError(status===401||status===403?502:status===429?429:502,"kinopoisk_upstream_error");}
 let payload;try{payload=await upstream.json();}catch{return jsonError(502,"kinopoisk_invalid_response");}
 const docs=Array.isArray(payload?.docs)?payload.docs:[];
 const results=docs.slice(0,10).map(item=>({
  id:Number(item?.id),name:item?.name||"",alternativeName:item?.alternativeName||"",enName:item?.enName||"",
  year:item?.year??null,type:item?.type||"",typeNumber:item?.typeNumber??null,isSeries:item?.isSeries??null,
  rating:item?.rating?.kp??null
 })).filter(item=>Number.isSafeInteger(item.id)&&item.id>0);
 const body={results, total:Number(payload?.total)||results.length};
 const response=new Response(JSON.stringify(body),{status:200,headers:{"content-type":"application/json; charset=utf-8","cache-control":"public, max-age=86400","x-content-type-options":"nosniff"}});
 try{ctx.waitUntil(caches.default.put(key,response.clone()));}catch{}
 return response;
}

const YUMMY_API="https://api.yani.tv";
async function yummyApi(request,env,path){
 if(request.method!=="GET"&&request.method!=="HEAD")return jsonError(405,"method_not_allowed");
 const token=typeof env.YUMMY_APPLICATION==="string"?env.YUMMY_APPLICATION.trim():"";
 if(!token)return jsonError(503,"yummy_not_configured");
 const target=new URL(path,YUMMY_API);
 let upstream;
 try{
  upstream=await fetch(target,{method:"GET",headers:{"Accept":"application/json","X-Application":token,"Lang":"ru"},redirect:"error",signal:AbortSignal.timeout(9000)});
 }catch{return jsonError(502,"yummy_unavailable");}
 if(!upstream.ok){
  const status=upstream.status;await upstream.body?.cancel();
  return jsonError(status===401||status===403?502:status===429?429:502,status===401||status===403?"yummy_auth_failed":"yummy_upstream_error");
 }
 let payload;
 try{payload=await upstream.json();}catch{return jsonError(502,"yummy_invalid_response");}
 if(payload?.error)return jsonError(502,"yummy_upstream_error");
 return new Response(JSON.stringify(payload),{status:200,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff"}});
}
const KODIK_API="https://kodikapi.com";
async function kodikSearch(request,env){
 if(request.method!=="GET"&&request.method!=="HEAD")return jsonError(405,"method_not_allowed");
 const incoming=new URL(request.url);
 const title=(incoming.searchParams.get("query")||"").trim();
 const shikimoriId=(incoming.searchParams.get("shikimori_id")||"").trim();
 if((!title||title.length<2||title.length>160)&&!(/^[1-9]\\d{0,14}$/.test(shikimoriId)))return jsonError(400,"invalid_query");
 const token=typeof env.KODIK_API_TOKEN==="string"?env.KODIK_API_TOKEN.trim():"";
 if(!token)return jsonError(503,"kodik_not_configured");
 const target=new URL("/search",KODIK_API);
 target.searchParams.set("token",token);
 target.searchParams.set("limit","50");
 target.searchParams.set("types","anime,anime-serial");
 if(shikimoriId)target.searchParams.set("shikimori_id",shikimoriId);
 else target.searchParams.set("title",title);
 try{
  const response=await fetch(target,{headers:{Accept:"application/json","User-Agent":"OnikaAnime/2.0"},redirect:"error",signal:AbortSignal.timeout(10000)});
  if(!response.ok){const status=response.status;await response.body?.cancel();console.warn("Kodik upstream HTTP",status);return jsonError(status===429?429:502,"kodik_upstream_error");}
  const raw=await response.text();if(raw.length>4_000_000)return jsonError(502,"kodik_response_too_large");
  let payload;try{payload=JSON.parse(raw);}catch{return jsonError(502,"kodik_invalid_response");}
  const results=(Array.isArray(payload?.results)?payload.results:[]).slice(0,50).map(item=>({
   id:String(item?.id||""),type:String(item?.type||""),title:String(item?.title||""),title_orig:String(item?.title_orig||""),
   other_title:String(item?.other_title||""),shikimori_id:String(item?.shikimori_id||""),
   translation:{id:item?.translation?.id??null,title:String(item?.translation?.title||""),type:String(item?.translation?.type||"")},
   year:Number(item?.year)||null,quality:String(item?.quality||""),link:(String(item?.link||"").startsWith("//")?"https:"+String(item.link):String(item?.link||""))
  })).filter(item=>item.id&&item.link&&/^https?:\\/\\//i.test(item.link));
  return Response.json({total:Number(payload?.total)||results.length,results},{headers:{"cache-control":"no-store","x-content-type-options":"nosniff"}});
 }catch(error){console.warn("Kodik search failed",error?.name||"Error");return jsonError(502,"kodik_unavailable");}
}
async function yummySearch(request,env){
 const q=(new URL(request.url).searchParams.get("q")||"").trim();
 if(q.length<2||q.length>120)return jsonError(400,"invalid_query");
 return yummyApi(request,env,"/search?q="+encodeURIComponent(q)+"&offset=0&limit=20");
}
async function yummyVideos(request,env,id){
 if(!/^[1-9]\d{0,9}$/.test(id))return jsonError(400,"invalid_anime_id");
 return yummyApi(request,env,"/anime/"+id+"/videos");
}


const ANILIBERTY_BASES=["https://anilibria.top/api/v1","https://api.anilibria.app/api/v1"];
async function aniLibertyApi(request,path){
 if(request.method!=="GET"&&request.method!=="HEAD")return jsonError(405,"method_not_allowed");
 let lastError=null;
 for(const base of ANILIBERTY_BASES){
  try{
   const target=new URL("/api/v1"+path,base);
   const response=await fetch(target,{headers:{Accept:"application/json","User-Agent":"OnikaAnime/2.0"},redirect:"follow",signal:AbortSignal.timeout(9000)});
   if(response.ok){
    const raw=await response.text();
    if(raw.length>4_000_000)return jsonError(502,"aniliberty_response_too_large");
    let payload;try{payload=JSON.parse(raw);}catch{return jsonError(502,"aniliberty_invalid_response");}
    return new Response(JSON.stringify(payload),{status:200,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff"}});
   }
   const status=response.status;await response.body?.cancel();
   if(status===404)return jsonError(404,"release_not_found");
   lastError=new Error("AniLiberty HTTP "+status);
   if(!TRANSIENT.has(status)&&status!==403)break;
  }catch(error){lastError=error;}
 }
 console.warn("AniLiberty upstream failed",lastError?.name||"Error");
 return jsonError(502,"aniliberty_unavailable");
}
async function animeVostApi(request,endpoint,fields){
 if(request.method!=="GET"&&request.method!=="HEAD")return jsonError(405,"method_not_allowed");
 const body=new URLSearchParams(fields).toString();
 try{
  const response=await fetch("https://api.animevost.org/v1/"+endpoint,{
   method:"POST",headers:{Accept:"application/json","Content-Type":"application/x-www-form-urlencoded"},
   body,redirect:"follow",signal:AbortSignal.timeout(12000)
  });
  if(!response.ok){const status=response.status;await response.body?.cancel();return jsonError(status===404?404:status===429?429:502,"animevost_upstream_error");}
  const raw=await response.text();
  if(raw.length>2_000_000)return jsonError(502,"animevost_response_too_large");
  let payload;try{payload=JSON.parse(raw);}catch{return jsonError(502,"animevost_invalid_response");}
  return new Response(JSON.stringify(payload),{status:200,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff"}});
 }catch(error){console.warn("AnimeVost upstream failed",error?.name||"Error");return jsonError(502,"animevost_unavailable");}
}
async function animeVostSearch(request){
 const q=(new URL(request.url).searchParams.get("query")||"").trim();
 if(q.length<2||q.length>160)return jsonError(400,"invalid_query");
 return animeVostApi(request,"search",{name:q});
}
async function animeVostPlaylist(request,id){
 if(!/^[1-9]\d{0,9}$/.test(id))return jsonError(400,"invalid_release");
 return animeVostApi(request,"playlist",{id});
}
async function aniLibertySearch(request){
 const q=(new URL(request.url).searchParams.get("query")||"").trim();
 if(!q||q.length>256)return jsonError(400,"invalid_query");
 return aniLibertyApi(request,"/app/search/releases?"+new URLSearchParams({query:q}));
}
async function aniLibertyRelease(request,key){
 if(!/^[a-zA-Z0-9_-]{1,128}$/.test(key))return jsonError(400,"invalid_release");
 return aniLibertyApi(request,"/anime/releases/"+encodeURIComponent(key));
}



const CVH_API_BASE="https://plapi.cdnvideohub.com/api/v1/player/sv";
function safeStreamUrl(value, allowedHosts){
 try{const u=new URL(value);return u.protocol==="https:"&&!u.username&&!u.password&&!u.port&&(!allowedHosts||allowedHosts.some(host=>u.hostname===host||u.hostname.endsWith("."+host)))?u.href:null;}catch{return null;}
}
async function cvhTestApi(request, kind, id){
 if(request.method!=="GET"&&request.method!=="HEAD")return jsonError(405,"method_not_allowed");
 if(!/^[1-9]\d{0,11}$/.test(id))return jsonError(400,"invalid_cvh_id");
 const incoming=new URL(request.url);
 const target=kind==="playlist"?new URL(CVH_API_BASE+"/playlist"):new URL(CVH_API_BASE+"/video/"+id);
 if(kind==="playlist"){
  target.searchParams.set("pub","747");target.searchParams.set("aggr","mali");target.searchParams.set("id",id);
 }
 try{
  const response=await fetch(target,{headers:{Accept:"application/json",Referer:"https://animego.org/"},redirect:"error",signal:AbortSignal.timeout(10000)});
  if(!response.ok){const status=response.status;await response.body?.cancel();return jsonError(status===404?404:502,"cvh_upstream_error");}
  const raw=await response.text();if(raw.length>2_000_000)return jsonError(502,"cvh_response_too_large");
  let payload;try{payload=JSON.parse(raw);}catch{return jsonError(502,"cvh_invalid_response");}
  if(kind==="playlist"){
   const items=Array.isArray(payload?.items)?payload.items:[];
   return new Response(JSON.stringify({items:items.map(x=>({
    cvhId:String(x?.cvhId||id),vkId:String(x?.vkId||""),voiceStudio:String(x?.voiceStudio||""),
    voiceType:String(x?.voiceType||""),season:Number(x?.season)||1,episode:Number(x?.episode)||1
   })).filter(x=>/^\d+$/.test(x.vkId)&&x.voiceStudio)}),{headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff"}});
  }
  const sources=payload?.sources||{};
  const clean={};
  for(const [key,value] of Object.entries(sources))if(typeof value==="string"){const url=safeStreamUrl(value);if(url)clean[key]=url;}
  return new Response(JSON.stringify({sources:clean,thumbUrl:safeStreamUrl(payload?.thumbUrl),duration:Number(payload?.duration)||null}),{headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff"}});
 }catch(error){console.warn("CVH test upstream failed",error?.name||"Error");return jsonError(502,"cvh_unavailable");}
}
function decodeHtmlAttribute(value){
 return value.replace(/&quot;/g,'"').replace(/&#0?39;|&apos;/g,"'").replace(/&amp;/g,"&").replace(/&lt;/g,"<").replace(/&gt;/g,">");
}
async function aniboomTestExtract(request){
 if(request.method!=="GET"&&request.method!=="HEAD")return jsonError(405,"method_not_allowed");
 const incoming=new URL(request.url),embed=(incoming.searchParams.get("url")||"").trim();
 let target;try{target=new URL(embed);}catch{return jsonError(400,"invalid_embed_url");}
 if(target.protocol!=="https:"||!["aniboom.one","aniboom.tv"].includes(target.hostname)||!/^\/embed\/[A-Za-z0-9_-]{4,80}\/?$/.test(target.pathname))return jsonError(400,"invalid_embed_url");
 try{
  const response=await fetch(target,{headers:{Accept:"text/html","Referer":"https://animego.org/"},redirect:"follow",signal:AbortSignal.timeout(10000)});
  if(!response.ok){const status=response.status;await response.body?.cancel();return jsonError(status===404?404:502,"aniboom_upstream_error");}
  const html=await response.text();if(html.length>2_000_000)return jsonError(502,"aniboom_response_too_large");
  const match=html.match(/<video\b[^>]*\bdata-parameters="([^"]+)"/i);
  if(!match)return jsonError(422,/не доступно|video-error/i.test(html)?"aniboom_video_unavailable":"aniboom_player_markup_changed");
  let data;try{data=JSON.parse(decodeHtmlAttribute(match[1]));}catch{return jsonError(502,"aniboom_invalid_player_data");}
  const pick=value=>{if(typeof value==="string"){try{value=JSON.parse(value);}catch{return value.startsWith("https://")?value:null;}}return value&&typeof value==="object"?value.src:null;};
  const hls=safeStreamUrl(pick(data.hls)),dash=safeStreamUrl(pick(data.dash));
  const fallbackHls=safeStreamUrl(pick(data.fallbackHls)),fallbackDash=safeStreamUrl(pick(data.fallbackDash));
  if(!hls&&!dash&&!fallbackHls&&!fallbackDash)return jsonError(422,"aniboom_no_direct_stream");
  return new Response(JSON.stringify({streams:{hls,dash,fallbackHls,fallbackDash},headers:{Referer:"https://aniboom.one/",Origin:"https://aniboom.one"},poster:safeStreamUrl(data.poster),duration:Number(data.duration)||null,quality:Number(data.qualityVideo)||null}),{headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff"}});
 }catch(error){console.warn("Aniboom test extraction failed",error?.name||"Error");return jsonError(502,"aniboom_unavailable");}
}

const DREAMERSCAST_ORIGIN="https://dreamerscast.com";
async function dreamerscastSearch(request){
 if(request.method!=="GET"&&request.method!=="HEAD")return jsonError(405,"method_not_allowed");
 const query=(new URL(request.url).searchParams.get("query")||"").trim();
 if(query.length<2||query.length>160)return jsonError(400,"invalid_query");
 const target=new URL("/",DREAMERSCAST_ORIGIN);
 // DreamersCast's public search endpoint accepts the AJAX POST directly.
 // No preliminary GET/session bootstrap is required.
 const body=new URLSearchParams({
  search:query,
  seasons:"",
  type:"",
  dateissue:"",
  agelimits:"",
  genres:"",
  team:"",
  status:""
 });
 try{
  const response=await fetch(target,{method:"POST",headers:{
   Accept:"application/json, text/javascript, */*; q=0.01",
   "Content-Type":"application/x-www-form-urlencoded; charset=UTF-8",
   "X-Requested-With":"XMLHttpRequest",
   Referer:DREAMERSCAST_ORIGIN+"/",
   Origin:DREAMERSCAST_ORIGIN,
   "User-Agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
  },body,redirect:"follow",signal:AbortSignal.timeout(12000)});
  if(!response.ok){const status=response.status;const contentType=response.headers.get("content-type")||"";await response.body?.cancel();console.warn("DreamersCast search upstream HTTP",status,contentType);return jsonError(502,"dreamerscast_search_upstream_error");}
  const contentType=response.headers.get("content-type")||"";
  const upstreamStatus=response.status;
  const raw=await response.text();
  if(!contentType.toLowerCase().includes("json")){
   console.warn("DreamersCast search returned non-JSON",{upstreamStatus,contentType,bodyPreview:raw.slice(0,800)});
   return jsonError(502,"dreamerscast_non_json_response");
  }
  let payload;
  try{payload=JSON.parse(raw);}catch{
   console.warn("DreamersCast search returned invalid JSON",{upstreamStatus,contentType,bodyPreview:raw.slice(0,800)});
   return jsonError(502,"dreamerscast_invalid_search_response");
  }
  if(!payload||!Array.isArray(payload.releases)){
   console.warn("DreamersCast search unexpected JSON shape",{upstreamStatus,contentType,topLevelKeys:payload&&typeof payload==="object"?Object.keys(payload).slice(0,30):[],bodyPreview:raw.slice(0,1200)});
   return jsonError(502,"dreamerscast_invalid_search_response");
  }
  if(payload.releases.length===0){
   console.warn("DreamersCast search empty upstream result",{upstreamStatus,contentType,topLevelKeys:Object.keys(payload).slice(0,30),bodyPreview:raw.slice(0,1200)});
  }
  const releases=payload.releases.slice(0,40).filter(r=>r&&typeof r.url==="string"&&r.url.startsWith("/")&&!r.url.startsWith("//")).map(r=>({
   id:r.url,
   url:r.url,
   russian:String(r.russian||"").slice(0,300),
   original:String(r.original||"").slice(0,300),
   season:String(r.season||"").slice(0,100),
   dateissue:String(r.dateissue||"").slice(0,40),
   series:Number(r.series)||0,
   currentSeries:Number(r.currentSeries)||0
  }));
  console.info("DreamersCast search parsed",{
   query,
   upstreamCount:payload.releases.length,
   acceptedCount:releases.length,
   sample:releases.slice(0,5).map(r=>({russian:r.russian,original:r.original,season:r.season,url:r.url}))
  });
  return Response.json({releases},{headers:{"cache-control":"public, max-age=60","x-content-type-options":"nosniff"}});
 }catch(error){console.warn("DreamersCast search failed",{name:error?.name||"Error",message:String(error?.message||error).slice(0,500)});return jsonError(502,"dreamerscast_unavailable");}
}
async function dreamerscastEpisodes(request,releasePath){
 if(request.method!=="GET"&&request.method!=="HEAD")return jsonError(405,"method_not_allowed");
 if(typeof releasePath!=="string"||!/^\/(?:home\/release\/[a-zA-Z0-9_-]{1,220}|[a-zA-Z0-9/_-]{1,240}\.html)$/.test(releasePath))return jsonError(400,"invalid_release_path");
 const target=new URL(releasePath,DREAMERSCAST_ORIGIN);
 if(target.origin!==DREAMERSCAST_ORIGIN)return jsonError(400,"invalid_release_path");
 try{
  const response=await fetch(target,{headers:{Accept:"text/html,application/xhtml+xml","User-Agent":"Mozilla/5.0 OnikaAnime/1.0"},redirect:"follow",signal:AbortSignal.timeout(12000)});
  if(!response.ok){await response.body?.cancel();return jsonError(502,"dreamerscast_release_upstream_error");}
  const html=await response.text();
  if(html.length>3_000_000)return jsonError(502,"dreamerscast_release_too_large");
  const match=html.match(/atob\(\s*["']([A-Za-z0-9+/=]{8,2000000})["']\s*\)\s*\.split\(\s*["']\|\|\|\|["']\s*\)/);
  if(!match)return jsonError(404,"dreamerscast_playlist_not_found");
  let decoded;
  try{const binary=atob(match[1]);const bytes=Uint8Array.from(binary,c=>c.charCodeAt(0));decoded=new TextDecoder().decode(bytes);}catch{return jsonError(502,"dreamerscast_playlist_decode_failed");}
  const episodes=decoded.split("||||").map((raw,index)=>{
   const value=raw.trim();if(!value)return null;
   let url;try{url=new URL(value,DREAMERSCAST_ORIGIN);}catch{return null;}
   if(url.protocol!=="https:"||url.username||url.password)return null;
   const isHls=/\.m3u8(?:[?#]|$)/i.test(url.href);
   const isMp4=/\.mp4(?:[?#]|$)/i.test(url.href);
   if(!isHls&&!isMp4)return null;
   return {ordinal:index+1,title:"Серия "+(index+1),...(isHls?{hls_1080:url.href}:{mp4_720:url.href})};
  }).filter(Boolean);
  if(!episodes.length)return jsonError(404,"dreamerscast_no_playable_episodes");
  return Response.json({episodes},{headers:{"cache-control":"public, max-age=60","x-content-type-options":"nosniff"}});
 }catch(error){console.warn("DreamersCast release failed",error?.name||"Error");return jsonError(502,"dreamerscast_unavailable");}
}

async function homeApi(request,ctx){
 if(request.method!=="GET"&&request.method!=="HEAD")return homeJson({error:"method_not_allowed"},405,request,{allow:"GET, HEAD, OPTIONS"});
 const targets={
  hero:shikimoriUrl({limit:30,page:1,order:"popularity"}),
  // The seasonal shelf is for shows currently airing, not titles merely announced for the season.
  seasonal:shikimoriUrl({season:seasonNow(),status:"ongoing",limit:6,page:1,order:"popularity"}),
  // Fetch extra ranked entries so removing announcements still leaves a full popular shelf.
  popular:shikimoriUrl({limit:18,page:1,order:"ranked"}),
  // Announced titles belong only in the dedicated upcoming shelf.
  upcoming:shikimoriUrl({status:"anons",limit:6,page:1,order:"popularity"})
 };
 const names=Object.keys(targets),settled=await Promise.allSettled(names.map(n=>cachedShikimoriList(targets[n],request,ctx)));
 const lists={},errors=[],cache={};
 settled.forEach((r,i)=>{const n=names[i];if(r.status==="fulfilled"){lists[n]=r.value.data;cache[n]=r.value.cache;}else{lists[n]=[];errors.push(n);}});
 if(errors.length===names.length)return homeJson({error:"home_catalog_unavailable",sections:errors},502,request);
 const popular=lists.popular.filter(anime=>String(anime?.status||"").toLowerCase()!=="anons").slice(0,6);
 return homeJson({hero:shuffled(lists.hero,5),seasonal:lists.seasonal,popular,upcoming:lists.upcoming,errors,cache,source:"shikimori"},200,request,{"X-Onika-Home-API":"1"});
}
async function anilistCalendar(request,ctx){
 const from=Math.floor(Date.now()/60000)*60;
 const to=from+8*86400;
 const key=new Request(new URL("/__onika_anilist_calendar?from="+from+"&to="+to,request.url),{method:"GET"});
 let stale=null;
 try{stale=await caches.default.match(key);}catch{}
 const staleItems=async()=>{if(!stale)return null;try{const body=await stale.clone().json();return Array.isArray(body?.items)?body.items:null;}catch{return null;}};
 try{
  const query=`query ($from: Int!, $to: Int!) {
   Page(page: 1, perPage: 50) {
    airingSchedules(airingAt_greater: $from, airingAt_lesser: $to, notYetAired: true, sort: TIME) {
     airingAt episode
     media {
      id idMal format isAdult genres
      title { romaji english }
      coverImage { large }
     }
    }
   }
  }`;
  const variables={from,to};
  const endpoint="https://graphql.anilist.co";
  let response=await fetch(endpoint,{
   method:"POST",
   headers:{"Accept":"application/json","Content-Type":"application/json","User-Agent":"OnikaAnime/2.0"},
   body:JSON.stringify({query,variables}),
   signal:AbortSignal.timeout(10000)
  });
  let payload=null;
  if(response.ok){
   payload=await response.json();
   if(payload.errors?.length)payload=null;
  }else{
   const status=response.status;await response.body?.cancel();
   if(TRANSIENT.has(status)){const cached=await staleItems();if(cached)return{items:cached,cache:"STALE"};}
  }
  // Некоторые сетевые фильтры режут POST GraphQL, поэтому повторяем тот же запрос методом GET.
  if(!payload){
   const getUrl=new URL(endpoint);
   getUrl.searchParams.set("query",query);
   getUrl.searchParams.set("variables",JSON.stringify(variables));
   response=await fetch(getUrl.toString(),{
    method:"GET",
    headers:{"Accept":"application/json","User-Agent":"OnikaAnime/2.0"},
    signal:AbortSignal.timeout(10000)
   });
   if(!response.ok){
    const status=response.status;await response.body?.cancel();
    if(TRANSIENT.has(status)){const cached=await staleItems();if(cached)return{items:cached,cache:"STALE"};}
    throw new Error("AniList HTTP "+status+" (POST/GET)");
   }
   payload=await response.json();
   if(payload.errors?.length)throw new Error("AniList GraphQL: "+payload.errors[0].message);
  }
  const rows=payload.data?.Page?.airingSchedules;
  if(!Array.isArray(rows))throw new Error("AniList returned an invalid airing schedule");
  const items=rows.map(row=>{
   const media=row.media||{},format=String(media.format||"").toUpperCase();
   const kind=format==="MOVIE"?"movie":format==="ONA"?"ona":"tv";
   const title=media.title?.english||media.title?.romaji||"";
   return {
    next_episode:Number(row.episode)||null,
    next_episode_at:new Date(Number(row.airingAt)*1000).toISOString(),
    anime:{
     id:"anilist_"+String(media.id||""),
     anilist_id:Number(media.id)||null,
     mal_id:Number(media.idMal)||null,
     kind,
     name:title,
     russian:title,
     rating:media.isAdult?"rx":"pg_13",
     genres:Array.isArray(media.genres)?media.genres:[],
     image:{original:media.coverImage?.large||""}
    }
   };
  }).filter(row=>row.anime.anilist_id&&row.anime.name);
  const stored=new Response(JSON.stringify({items}),{status:200,headers:{"content-type":"application/json; charset=utf-8","cache-control":"public, max-age=300","x-content-type-options":"nosniff"}});
  try{ctx.waitUntil(caches.default.put(key,stored.clone()));}catch{}
  return{items,cache:"MISS"};
 }catch(error){
  const cached=await staleItems();
  if(cached)return{items:cached,cache:"STALE"};
  throw error;
 }
}

function oaTimezone(value){
 const tz=String(value||"UTC").slice(0,64);
 try{new Intl.DateTimeFormat("en-US",{timeZone:tz}).format(new Date());return tz;}catch{return "UTC";}
}
function oaZonedParts(date,timeZone){
 const parts=new Intl.DateTimeFormat("en-US",{timeZone,year:"numeric",month:"2-digit",day:"2-digit",weekday:"short",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(date);
 return Object.fromEntries(parts.filter(p=>p.type!=="literal").map(p=>[p.type,p.value]));
}
function oaLocalDateTimeToUtc(year,month,day,hour,minute,timeZone){
 const target=Date.UTC(year,month-1,day,hour,minute,0);
 let guess=target;
 for(let i=0;i<3;i++){
  const p=oaZonedParts(new Date(guess),timeZone);
  const observed=Date.UTC(Number(p.year),Number(p.month)-1,Number(p.day),Number(p.hour),Number(p.minute),0);
  guess+=target-observed;
 }
 return new Date(guess);
}
async function tenraiCalendar(request,ctx){
 const timezone=oaTimezone(new URL(request.url).searchParams.get("timezone"));
 const key=new Request(new URL("/__onika_tenrai_schedule?timezone="+encodeURIComponent(timezone),request.url),{method:"GET"});
 let stale=null;try{stale=await caches.default.match(key);}catch{}
 const staleItems=async()=>{if(!stale)return null;try{const body=await stale.clone().json();return Array.isArray(body?.items)?body.items:null;}catch{return null;}};
 const url=new URL("https://api.tenrai.org/v1/schedules");
 url.searchParams.set("time_zone",timezone);
 url.searchParams.set("sfw-strict","true");
 url.searchParams.set("status","airing");
 url.searchParams.set("type","tv,ona,ova,special");
 url.searchParams.set("limit","100");
 try{
  const response=await fetch(url.toString(),{headers:{Accept:"application/json","User-Agent":"OnikaAnime/1.0 (OnikaAnime schedule)"},signal:AbortSignal.timeout(10000)});
  if(!response.ok){
   const status=response.status;await response.body?.cancel();
   if(TRANSIENT.has(status)){const cached=await staleItems();if(cached)return{items:cached,cache:"STALE"};}
   throw new Error("Tenrai HTTP "+status);
  }
  const payload=await response.json(),rows=payload?.data;
  if(!Array.isArray(rows))throw new Error("Tenrai returned an invalid schedule");
  const now=new Date(),today=oaZonedParts(now,timezone);
  const dayIndex={Sun:0,Mon:1,Tue:2,Wed:3,Thu:4,Fri:5,Sat:6};
  const items=rows.map(anime=>{
   const broadcast=anime?.broadcast||{};
   const day=dayIndex[String(broadcast.day||"").slice(0,3)];
   const match=String(broadcast.time||"").match(/^([01]\d|2[0-3]):([0-5]\d)$/);
   const malId=Number(anime?.mal_id);
   if(!Number.isSafeInteger(malId)||malId<=0||day===undefined||!match)return null;
   let delta=(day-dayIndex[today.weekday]+7)%7;
   let date=new Date(Date.UTC(Number(today.year),Number(today.month)-1,Number(today.day)+delta));
   let airingAt=oaLocalDateTimeToUtc(date.getUTCFullYear(),date.getUTCMonth()+1,date.getUTCDate(),Number(match[1]),Number(match[2]),timezone);
   if(airingAt.getTime()<=now.getTime()){
    date=new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth(),date.getUTCDate()+7));
    airingAt=oaLocalDateTimeToUtc(date.getUTCFullYear(),date.getUTCMonth()+1,date.getUTCDate(),Number(match[1]),Number(match[2]),timezone);
   }
   if(airingAt.getTime()>now.getTime()+8*86400000)return null;
   const title=anime.title_english||anime.title||anime.title_japanese||"";
   if(!title)return null;
   const type=String(anime.type||"TV").toLowerCase();
   const genres=Array.isArray(anime.genres)?anime.genres:[];
   if(genres.some(g=>Number(g?.mal_id)===12||String(g?.name||"").toLowerCase()==="hentai"))return null;
   const image=anime.images?.webp?.large_image_url||anime.images?.jpg?.large_image_url||anime.images?.jpg?.image_url||"";
   return {
    next_episode:null,
    next_episode_at:airingAt.toISOString(),
    anime:{
     id:"tenrai_"+malId,tenrai_id:malId,mal_id:malId,kind:type,
     name:title,russian:title,rating:String(anime.rating||"").toLowerCase().includes("hentai")?"rx":"pg_13",
     genres:genres.map(g=>({id:g.mal_id,name:g.name})),
     image:{original:image}
    }
   };
  }).filter(Boolean).sort((a,b)=>Date.parse(a.next_episode_at)-Date.parse(b.next_episode_at));
  const stored=new Response(JSON.stringify({items}),{status:200,headers:{"content-type":"application/json; charset=utf-8","cache-control":"public, max-age=300","x-content-type-options":"nosniff"}});
  try{ctx.waitUntil(caches.default.put(key,stored.clone()));}catch{}
  return{items,cache:"MISS"};
 }catch(error){
  const cached=await staleItems();if(cached)return{items:cached,cache:"STALE"};
  throw error;
 }
}

async function calendarApi(request,ctx){
 if(request.method!=="GET"&&request.method!=="HEAD")return homeJson({error:"method_not_allowed"},405,request,{allow:"GET, HEAD, OPTIONS"});
 try{
  const result=await anilistCalendar(request,ctx);
  if(result.items.length){
   return homeJson({items:result.items,source:"anilist",cache:result.cache},200,request,{"X-Onika-Calendar-API":"1"});
  }
  console.info("AniList calendar returned no upcoming entries; trying Tenrai");
 }catch(anilistError){
  console.warn("AniList calendar failed; trying Tenrai",anilistError?.message||String(anilistError));
 }
 try{
  const result=await tenraiCalendar(request,ctx);
  return homeJson({items:result.items,source:"tenrai",cache:result.cache},200,request,{"X-Onika-Calendar-API":"1"});
 }catch(tenraiError){
  console.warn("Tenrai calendar failed; trying Shikimori",tenraiError?.message||String(tenraiError));
 }
 const target=new URL(SHIKIMORI_API + "/calendar");
 target.searchParams.set("censored","true");
 try{
  const result=await cachedShikimoriList(target,request,ctx,"follow",12000);
  const allowedKinds=new Set(["tv","movie","ova","ona","special"]);
  const items=result.data.filter(row=>{
   const anime=row?.anime;
   if(!anime||!Number.isSafeInteger(Number(anime.id))||Number(anime.id)<=0)return false;
   if(!allowedKinds.has(String(anime.kind||"").toLowerCase()))return false;
   if(String(anime.rating||"").toLowerCase()==="rx")return false;
   return !(Array.isArray(anime.genres)&&anime.genres.some(g=>String(g?.id??g).toLowerCase()==="12"));
  });
  return homeJson({items,cache:result.cache,source:"shikimori"},200,request,{"X-Onika-Calendar-API":"1"});
 }catch(error){
  console.warn("Shikimori calendar request failed",error?.message||String(error));
  return homeJson({error:"calendar_unavailable"},502,request);
 }
}

export default{async fetch(request,env,ctx){
 const incoming=new URL(request.url);if(!isApiPath(incoming.pathname))return withCors(jsonError(404,"not_found"),request);
 const method=request.method.toUpperCase(),preflight=method==="OPTIONS"&&request.headers.has("Access-Control-Request-Method");
 if(preflight){
  const origin=request.headers.get("Origin");if(!origin||!ALLOWED_ORIGINS.has(origin))return withCors(jsonError(403,"cors_origin_not_allowed"),request);
  const requested=(request.headers.get("Access-Control-Request-Method")||"").toUpperCase();if(!ALLOWED_METHODS.has(requested)||requested==="OPTIONS")return withCors(jsonError(405,"cors_method_not_allowed"),request);
  const hs=(request.headers.get("Access-Control-Request-Headers")||"").split(",").map(v=>v.trim().toLowerCase()).filter(Boolean);if(hs.some(h=>!ALLOWED_HEADERS.has(h)))return withCors(jsonError(403,"cors_header_not_allowed"),request);
  return new Response(null,{status:204,headers:{"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Methods":"GET, HEAD, POST, OPTIONS","Access-Control-Allow-Headers":"Accept, Authorization, Content-Type","Access-Control-Max-Age":"86400","Cache-Control":"no-store","Vary":"Origin, Access-Control-Request-Method, Access-Control-Request-Headers"}});
 }
 if(!ALLOWED_METHODS.has(method))return withCors(jsonError(405,"method_not_allowed"),request);

 if(incoming.pathname==="/api/test/cvh/playlist"){const id=incoming.searchParams.get("id")||"";const r=await cvhTestApi(request,"playlist",id);return method==="HEAD"?new Response(null,{status:r.status,headers:r.headers}):withCors(r,request);}
 if(incoming.pathname.startsWith("/api/test/cvh/video/")){const id=incoming.pathname.slice("/api/test/cvh/video/".length);const r=await cvhTestApi(request,"video",id);return method==="HEAD"?new Response(null,{status:r.status,headers:r.headers}):withCors(r,request);}
 if(incoming.pathname==="/api/test/aniboom/extract"){const r=await aniboomTestExtract(request);return method==="HEAD"?new Response(null,{status:r.status,headers:r.headers}):withCors(r,request);}
 if(incoming.pathname==="/api/aniliberty/search"){const r=await aniLibertySearch(request);return method==="HEAD"?new Response(null,{status:r.status,headers:r.headers}):withCors(r,request);}
 if(incoming.pathname.startsWith("/api/aniliberty/release/")){
  const key=incoming.pathname.slice("/api/aniliberty/release/".length);
  const r=await aniLibertyRelease(request,key);return method==="HEAD"?new Response(null,{status:r.status,headers:r.headers}):withCors(r,request);
 }
 if(incoming.pathname==="/api/animevost/search"){const r=await animeVostSearch(request);return method==="HEAD"?new Response(null,{status:r.status,headers:r.headers}):withCors(r,request);}
 if(incoming.pathname.startsWith("/api/animevost/release/")){
  const id=incoming.pathname.slice("/api/animevost/release/".length);
  const r=await animeVostPlaylist(request,id);return method==="HEAD"?new Response(null,{status:r.status,headers:r.headers}):withCors(r,request);
 }

 if(incoming.pathname==="/api/dreamerscast/search"){const r=await dreamerscastSearch(request);return method==="HEAD"?new Response(null,{status:r.status,headers:r.headers}):withCors(r,request);}
 if(incoming.pathname==="/api/dreamerscast/episodes"){
  const releasePath=incoming.searchParams.get("path")||"";
  const r=await dreamerscastEpisodes(request,releasePath);return method==="HEAD"?new Response(null,{status:r.status,headers:r.headers}):withCors(r,request);
 }
 if(incoming.pathname==="/api/kodik/search"){const r=await kodikSearch(request,env);return method==="HEAD"?new Response(null,{status:r.status,headers:r.headers}):withCors(r,request);}
 if(incoming.pathname==="/api/yummy/search"){const r=await yummySearch(request,env);return method==="HEAD"?new Response(null,{status:r.status,headers:r.headers}):withCors(r,request);}
 if(incoming.pathname.startsWith("/api/yummy/anime/")){
  const yummyVideosMatch=/^\/api\/yummy\/anime\/([1-9]\d{0,9})\/videos$/.exec(incoming.pathname);
  const r=yummyVideosMatch?await yummyVideos(request,env,yummyVideosMatch[1]):jsonError(400,"invalid_anime_id");
  return method==="HEAD"?new Response(null,{status:r.status,headers:r.headers}):withCors(r,request);
 }
 if(incoming.pathname==="/api/home"){const r=await homeApi(request,ctx);return method==="HEAD"?new Response(null,{status:r.status,headers:r.headers}):r;}
 if(incoming.pathname==="/api/calendar"){const r=await calendarApi(request,ctx);return method==="HEAD"?new Response(null,{status:r.status,headers:r.headers}):r;}
 if(incoming.pathname==="/api/kinopoisk/search"){const r=await kinopoiskSearch(request,env,ctx);return method==="HEAD"?new Response(null,{status:r.status,headers:r.headers}):withCors(r,request);}
 const origin=configuredOrigin(env.API_ORIGIN);if(!origin)return withCors(jsonError(503,"edge_origin_not_configured"),request);
 const target=new URL(incoming.pathname+incoming.search,origin);if(target.origin!==origin.origin)return withCors(jsonError(400,"invalid_upstream"),request);
 try{
  const req=new Request(target,request);for(const n of HOP_BY_HOP_HEADERS)req.headers.delete(n);
  for(const n of ["host","x-forwarded-for","x-forwarded-host","x-real-ip","forwarded"])req.headers.delete(n);
  const mapped=UPSTREAM_ORIGIN_MAP.get(request.headers.get("Origin"));if(mapped)req.headers.set("Origin",mapped);
  const upstream=await fetch(new Request(req,{redirect:"manual"}));
  if(upstream.status>=300&&upstream.status<400&&upstream.status!==304){await upstream.body?.cancel();return withCors(jsonError(502,"upstream_redirect_disallowed"),request);}
  const h=new Headers(upstream.headers);for(const n of HOP_BY_HOP_HEADERS)h.delete(n);h.set("x-onika-api-relay","edge");h.set("x-content-type-options","nosniff");
  return withCors(new Response(upstream.body,{status:upstream.status,statusText:upstream.statusText,headers:h}),request);
 }catch{return withCors(jsonError(502,"upstream_unavailable"),request);}
}};
