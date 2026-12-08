import { normalizeHttpUrl } from './extractor.js';

export const MAX_BOOKMARKLET_HTML_BYTES = 5 * 1024 * 1024;
const MAX_HASH_ENCODED_LEN = 12000;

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
  return {
    appUrl: `${parsed.origin}${parsed.pathname}`,
    targetOrigin: parsed.origin,
  };
}

/**
 * Build a self-contained bookmarklet URL with zero raw '#' or '%' characters
 * so mobile and desktop bookmark editors preserve it without corruption.
 */
export function buildBookmarkletCode(appHref = '') {
  const target = resolveCleanAppTarget(appHref);
  if (!target) {
    return '';
  }

  const appUrlLiteral = JSON.stringify(target.appUrl);
  const originLiteral = JSON.stringify(target.targetOrigin);

  const fnBody = `(()=>{
var A=${appUrlLiteral},O=${originLiteral},D=document,L=location.href;
function E(s){return String(s||'').replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;').replace(/>/g,'&gt;')}
function C(t){
  try{if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(t).catch(function(){});return true}}catch(x){}
  try{var a=D.createElement('textarea');a.value=t;a.style.cssText='position:fixed;opacity:0';D.body.appendChild(a);a.select();var ok=D.execCommand('copy');D.body.removeChild(a);return ok}catch(x){return false}
}
function S(){
  var q=['<!DOCTYPE html><html><head><meta charset="utf-8"><title>'+E(D.title)+'</title>'];
  D.querySelectorAll('meta[property^="og:"],meta[property^="twitter:"],meta[name^="twitter:"]').forEach(function(m){
    var k=m.getAttribute('property')||m.getAttribute('name'),v=m.getAttribute('content');
    if(k&&v)q.push('<meta property="'+E(k)+'" content="'+E(v)+'">');
  });
  q.push('</head><body>');
  D.querySelectorAll('video').forEach(function(v){
    var p=v.getAttribute('poster')||v.poster||'';
    q.push('<video'+(p?' poster="'+E(p)+'"':'')+'>');
    var seen={},add=function(u,tp){if(u&&!seen[u]){seen[u]=1;q.push('<source src="'+E(u)+'"'+(tp?' type="'+E(tp)+'"':'')+'>')}};
    add(v.currentSrc, '');
    add(v.getAttribute('src')||v.src, '');
    v.querySelectorAll('source').forEach(function(s){add(s.getAttribute('src')||s.src,s.getAttribute('type')||'')});
    q.push('</video>');
  });
  D.querySelectorAll('script[type="application/ld+json"]').forEach(function(s){
    var txt=(s.textContent||'').replace(/<\\//gi,'<\\\\/');
    if(txt)q.push('<script type="application/ld+json">'+txt+'<\\/script>');
  });
  D.querySelectorAll('iframe').forEach(function(f){
    var u=f.getAttribute('src')||f.src;
    if(u)q.push('<iframe src="'+E(u)+'" title="'+E(f.getAttribute('title')||'')+'"></iframe>');
  });
  D.querySelectorAll('a[href]').forEach(function(a){
    var u=a.getAttribute('href')||a.href;
    if(/\\.(mp4|webm|m3u8|mov|m4v|ogv)(\\?|$)/i.test(u))q.push('<a href="'+E(u)+'">'+E(a.textContent)+'</a>');
  });
  q.push('</body></html>');
  return q.join('');
}
function B(s){
  var b=new TextEncoder().encode(s),c='',i;
  for(i=0;i<b.length;i+=8192)c+=String.fromCharCode.apply(null,b.subarray(i,i+8192));
  return btoa(c).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'');
}
var snap=S(),enc='';
try{enc=B(JSON.stringify({u:L,h:snap}))}catch(x){enc=''}
var openUrl=A+(enc&&enc.length<=${MAX_HASH_ENCODED_LEN}?'\\x23bookmarklet-data='+enc:'\\x23bookmarklet');
var sent=false,tm=0;
function onMsg(e){
  if(sent)return;
  if(e.source===w&&e.origin===O&&e.data&&e.data.type==='pulltab:ready'){
    sent=true;
    var full=D.documentElement?D.documentElement.outerHTML:snap;
    if(full.length>${MAX_BOOKMARKLET_HTML_BYTES})full=snap;
    w.postMessage({type:'pulltab:html',url:L,html:full},O);
    window.removeEventListener('message',onMsg);
    clearTimeout(tm);
  }
}
window.addEventListener('message',onMsg);
var w=window.open(openUrl,'_blank');
if(!w){
  window.removeEventListener('message',onMsg);
  var full=D.documentElement?D.documentElement.outerHTML:snap;
  C(full);
  alert('Popup blocked — HTML copied! Open Pull-Tab and paste into Paste HTML Source.');
  return;
}
tm=setTimeout(function(){window.removeEventListener('message',onMsg)},15000);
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
