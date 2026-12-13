import { normalizeHttpUrl } from './extractor.js';

export const MAX_BOOKMARKLET_HTML_BYTES = 5 * 1024 * 1024;
const MAX_HASH_ENCODED_LEN = 24000;

function resolveCleanAppTarget(appHref) {
  let raw = typeof appHref === 'string' ? appHref.trim() : '';
  if (!raw && typeof window !== 'undefined' && window.location?.href) {
    raw = window.location.href;
  }

  const normalized = normalizeHttpUrl(raw);
  if (!normalized) {
    return null;
  }

  const parsed = new URL(normalized);
  const appUrl = `${parsed.origin}${parsed.pathname}`;
  const assetBase =
    parsed.pathname.endsWith('/') || /\.html?$/i.test(parsed.pathname)
      ? appUrl
      : `${appUrl}/`;
  const runnerUrl = new URL('js/bookmarklet-runner.js', assetBase).href;

  return {
    appUrl,
    targetOrigin: parsed.origin,
    runnerUrl,
  };
}

/**
 * Build a compact (<3 KB) mobile-safe hybrid bookmarklet loader with an inline CSP
 * fallback and zero raw '#' or '%' characters so Android Chrome/Brave bookmark editors
 * preserve the full script without truncation or corruption.
 */
export function buildBookmarkletCode(appHref = '', options = {}) {
  const target = resolveCleanAppTarget(appHref);
  if (!target) {
    return '';
  }

  const autoFlag = options?.blockedFallback === 'bar' ? 0 : 1;
  const appUrlLiteral = JSON.stringify(target.appUrl);
  const originLiteral = JSON.stringify(target.targetOrigin);
  const runnerUrlLiteral = JSON.stringify(target.runnerUrl);

  const fnBody = `(()=>{
let W=window,D=document,L=location.href,A=${appUrlLiteral},O=${originLiteral},C={a:A,o:O,m:${autoFlag},r:0},e=t=>D.createElement(t),g=i=>D.getElementById("pulltab-bm-"+i),F=()=>{
if(C.r)return;C.r=1;g("bar")?.remove();g("loader")?.remove();
let M=0,H=D.documentElement?.outerHTML||"",a=(n,k)=>n.getAttribute(k)||"",E=v=>String(v||"").replace(/[&"<>]/g,c=>"&\\x23"+c.charCodeAt(0)+";"),
Z=u=>{try{return/^(blob|data|javascript|about):/i.test(u=String(u||"").trim())||!u?"":new URL(u,L).href}catch{return""}},
K=/\\.(mp4|webm|m3u8|mpd|mov|m4v|ogv)\\/?(\\?|\\x23|$)/i,q=["<title>"+E(D.title)+"</title>"],t=[];
D.querySelectorAll("video,source,iframe,a[href]").forEach(n=>{
let u,T=n.tagName;
if(T=="IFRAME")(u=Z(a(n,"src")||a(n,"data-src")||n.src))&&(M=1,q.push("<iframe src=\\""+E(u)+"\\"></iframe>"));
else if(T=="A")(u=Z(a(n,"href")||n.href))&&K.test(u)&&(M=1,q.push("<a href=\\""+E(u)+"\\">v</a>"));
else[n.currentSrc,n.src,a(n,"src"),..."src,hls,dash,mpd,mp4,video-url".split(",").map(k=>a(n,"data-"+k))].forEach(x=>(x=Z(x))&&(M=1,q.push("<video src=\\""+E(x)+"\\"></video>")))
});
try{performance.getEntriesByType("resource").forEach(r=>K.test(r.name)&&(t.push(r.name),M=1))}catch{}
t.length&&q.push("<script>var _pr="+JSON.stringify(t.slice(0,40)).replace(/<\\//gi,"<\\\\/")+";<\\/script>");
let sp=q.join(""),enc="";try{enc=btoa(unescape(encodeURIComponent(JSON.stringify({u:L,h:sp})))).replace(/\\+/g,"-").replace(/\\//g,"_").replace(/=+$/,"")}catch{}
let hh=!!(enc&&enc.length<=${MAX_HASH_ENCODED_LEN}),ou=A+(hh?"\\x23bookmarklet-data="+enc:"\\x23bookmarklet"),sn=0,w=0,cl=()=>W.removeEventListener("message",om),
om=v=>{if(!sn&&v.origin==O&&v.data?.type=="pulltab:ready"){sn=1;try{v.source.postMessage({type:"pulltab:html",url:L,html:H.length<=${MAX_BOOKMARKLET_HTML_BYTES}&&H||sp},O)}catch{}g("bar")?.remove();cl()}};
W.addEventListener("message",om);try{w=W.open(ou,"_blank")}catch{}if(w&&!w.closed)return;
if(C.m&&hh&&M){cl();location.href=ou;return}
let d=e("div"),k=(t,i,x,b,h)=>{let n=e(t);n.id="pulltab-bm-"+i;n.textContent=x;n.style.cssText="padding:6px 10px;border-radius:6px;text-decoration:none;color:white;border:0;background:"+b;h&&(n.href=h);return n};
d.id="pulltab-bm-bar";d.style.cssText="position:fixed;inset:auto 9px 9px;z-index:2147483647;display:flex;gap:8px;padding:9px;border-radius:9px;background:black;color:white;font:600 13px sans-serif";
let p=k("a","newtab","Open Pull-Tab","crimson",ou);p.target="_blank";p.rel="opener";
let x=k("button","close","\\u00d7","none");x.style.marginLeft="auto";x.onclick=()=>{d.remove();cl()};
d.append(p,...(hh?[k("a","sametab","Same Tab","dimgray",ou)]:[]),x);(D.body||D.documentElement).append(d)};
W.__ptbm=C;if(W.__ptbmRun)return W.__ptbmRun(C);
let t=setTimeout(F,2500),s=e("script");s.id="pulltab-bm-loader";s.src=${runnerUrlLiteral};
s.onerror=()=>{clearTimeout(t);s.remove();F()};s.onload=()=>{clearTimeout(t);s.remove();C.r||F()};
try{(D.head||D.documentElement).append(s)}catch{clearTimeout(t);F()}
})()`;

  const minified = fnBody
    .split('\n')
    .map((line) => line.trim())
    .join('');

  return `javascript:${minified}`;
}

/**
 * Decode a #bookmarklet-data=<base64url> hash payload produced by the bookmarklet.
 */
export function decodeBookmarkletHash(rawHash) {
  if (typeof rawHash !== 'string') return null;
  const prefix = '#bookmarklet-data=';
  if (!rawHash.startsWith(prefix)) return null;

  const encoded = rawHash.slice(prefix.length).trim();
  if (!encoded) return null;

  try {
    let base64 = encoded.replace(/-/g, '+').replace(/_/g, '/');
    const pad = base64.length % 4;
    if (pad === 2) base64 += '==';
    else if (pad === 3) base64 += '=';
    else if (pad !== 0) return null;

    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }

    const jsonText = new TextDecoder().decode(bytes);
    const parsed = JSON.parse(jsonText);
    if (!parsed || typeof parsed !== 'object') return null;

    const url = normalizeHttpUrl(parsed.u);
    const html = typeof parsed.h === 'string' ? parsed.h : '';
    if (!url || !html || html.length > MAX_BOOKMARKLET_HTML_BYTES) {
      return null;
    }

    return { url, html };
  } catch {
    return null;
  }
}
