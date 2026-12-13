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
  return {
    appUrl: `${parsed.origin}${parsed.pathname}`,
    targetOrigin: parsed.origin,
  };
}

/**
 * Build a self-contained bookmarklet URL with zero raw '#' or '%' characters
 * so mobile and desktop bookmark editors preserve it without corruption.
 */
export function buildBookmarkletCode(appHref = '', options = {}) {
  const target = resolveCleanAppTarget(appHref);
  if (!target) {
    return '';
  }

  const blockedFallback = options?.blockedFallback === 'bar' ? 'bar' : 'auto';
  const autoSameTab = blockedFallback === 'auto';

  const appUrlLiteral = JSON.stringify(target.appUrl);
  const originLiteral = JSON.stringify(target.targetOrigin);

  const fnBody = `(()=>{
var A=${appUrlLiteral},O=${originLiteral},D=document,L=location.href;
var prev=D.getElementById('pulltab-bm-bar');if(prev)prev.remove();
var full=D.documentElement?D.documentElement.outerHTML:'';
function E(s){return String(s||'').replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;').replace(/>/g,'&gt;');}
function X(t){
  try{
    var a=D.createElement('textarea');
    a.value=t;
    a.setAttribute('readonly','');
    a.style.cssText='position:fixed;top:-9999px;left:-9999px;width:1px;height:1px;opacity:0';
    (D.body||D.documentElement).appendChild(a);
    a.focus();
    a.select();
    if(a.setSelectionRange)a.setSelectionRange(0,t.length);
    var ok=D.execCommand('copy');
    a.remove();
    return !!ok;
  }catch(x){return false;}
}
function C(t,cb){
  var done=function(ok){if(cb)cb(!!ok);};
  try{
    if(navigator.clipboard&&navigator.clipboard.writeText){
      navigator.clipboard.writeText(t).then(function(){done(true);},function(){done(X(t));});
      return;
    }
  }catch(x){}
  done(X(t));
}
var M=0,seenU={};
function badU(u){return !u||/^(blob|data|javascript|about):/i.test(u);}
function addSeen(u){if(badU(u)||seenU[u])return false;seenU[u]=1;return true;}
function S(){
  var q=['<!DOCTYPE html><html><head><meta charset="utf-8"><title>'+E(D.title)+'</title>'];
  D.querySelectorAll('meta[property^="og:"],meta[property^="twitter:"],meta[name^="twitter:"]').forEach(function(m){
    var k=m.getAttribute('property')||m.getAttribute('name'),v=m.getAttribute('content');
    if(k&&v){
      q.push('<meta property="'+E(k)+'" content="'+E(v)+'">');
      if(/^(og:video|twitter:player)/i.test(k)&&!badU(v))M=1;
    }
  });
  q.push('</head><body>');
  D.querySelectorAll('video').forEach(function(v){
    var p=v.getAttribute('poster')||v.poster||'';
    var vt=v.getAttribute('title')||v.getAttribute('aria-label')||v.getAttribute('data-title')||'';
    q.push('<video'+(p?' poster="'+E(p)+'"':'')+(vt?' title="'+E(vt)+'"':'')+'>');
    var seen={},add=function(u,tp,lb){
      if(!badU(u)&&!seen[u]){
        seen[u]=1;
        seenU[u]=1;
        M=1;
        q.push('<source src="'+E(u)+'"'+(tp?' type="'+E(tp)+'"':'')+(lb?' label="'+E(lb)+'"':'')+'>');
      }
    };
    add(v.currentSrc,'','');
    add(v.getAttribute('src')||v.src,'','');
    ['data-src','data-video-url','data-mp4','data-hls'].forEach(function(k){
      var tp=k==='data-hls'?'application/vnd.apple.mpegurl':(k==='data-mp4'?'video/mp4':'');
      add(v.getAttribute(k),tp,'');
    });
    v.querySelectorAll('source').forEach(function(s){
      var tp=s.getAttribute('type')||'';
      var lb=s.getAttribute('label')||s.getAttribute('data-quality')||s.getAttribute('res')||'';
      add(s.getAttribute('src')||s.src,tp,lb);
      ['data-src','data-video-url','data-mp4','data-hls'].forEach(function(k){
        var ktp=tp||(k==='data-hls'?'application/vnd.apple.mpegurl':(k==='data-mp4'?'video/mp4':''));
        add(s.getAttribute(k),ktp,lb);
      });
    });
    q.push('</video>');
  });
  D.querySelectorAll('[data-video-url],[data-mp4],[data-hls]').forEach(function(el){
    var tn=(el.tagName||'').toLowerCase();
    if(tn==='video'||tn==='source')return;
    var at='',has=0;
    ['data-video-url','data-mp4','data-hls'].forEach(function(k){
      var val=el.getAttribute(k);
      if(!badU(val)){at+=' '+k+'="'+E(val)+'"';has=1;seenU[val]=1;}
    });
    if(has){
      var et=el.getAttribute('title')||el.getAttribute('data-title')||'';
      if(et)at+=' title="'+E(et)+'"';
      M=1;
      q.push('<div'+at+'></div>');
    }
  });
  D.querySelectorAll('script[type*="ld+json"]').forEach(function(s){
    var txt=(s.textContent||'').replace(/<\\//gi,'<\\\\/');
    if(txt){
      if(/VideoObject|contentUrl|embedUrl/i.test(txt))M=1;
      q.push('<script type="application/ld+json">'+txt+'<\\/script>');
    }
  });
  D.querySelectorAll('iframe').forEach(function(f){
    var u=f.getAttribute('src')||f.getAttribute('data-src')||f.src||'';
    if(!badU(u)){
      M=1;
      var ft=f.getAttribute('title')||f.getAttribute('aria-label')||'';
      var af=f.hasAttribute('allowfullscreen')?' allowfullscreen':'';
      q.push('<iframe src="'+E(u)+'" title="'+E(ft)+'"'+af+'></iframe>');
    }
  });
  D.querySelectorAll('a[href]').forEach(function(a){
    var u=a.getAttribute('href')||a.href||'';
    if(/\\.(mp4|webm|m3u8|mov|m4v|ogv)(\\?|\\x23|$)/i.test(u)&&addSeen(u)){
      M=1;
      q.push('<a href="'+E(u)+'">'+E(a.textContent)+'</a>');
    }
  });
  var scUrls=[];
  D.querySelectorAll('script').forEach(function(s){
    if(scUrls.length>=20)return;
    var tp=(s.getAttribute('type')||'').toLowerCase();
    if(tp.indexOf('ld+json')!==-1)return;
    var txt=s.textContent||'';
    if(!txt||!/\\.(?:mp4|webm|m3u8|mov|m4v|ogv)/i.test(txt))return;
    var un=txt.replace(/\\\\\\//g,'/');
    var qr=/["'\\x60]([^"'\\x60\\s<>]{1,1000})["'\\x60]/g,qm;
    while((qm=qr.exec(un))!==null&&scUrls.length<20){
      var tk=qm[1];
      if(!/\\.(?:mp4|webm|m3u8|mov|m4v|ogv)(?:\\?|\\x23|$)/i.test(tk))continue;
      var sc=tk.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/);
      if(sc&&!/^https?$/i.test(sc[1]))continue;
      if(addSeen(tk)){scUrls.push(tk);M=1;}
    }
    var ar=/https?:\\/\\/[^\\s"'\\x60<>\\\\)}\\]\\x23]+\\.(?:mp4|webm|m3u8|mov|m4v|ogv)(?:\\?[^\\s"'\\x60<>\\\\)}\\]\\x23]*)?/gi,am;
    while((am=ar.exec(un))!==null&&scUrls.length<20){
      var au=am[0];
      if(addSeen(au)){scUrls.push(au);M=1;}
    }
  });
  if(scUrls.length){
    q.push('<script>var _p='+JSON.stringify(scUrls).replace(/<\\//gi,'<\\\\/')+';<\\/script>');
  }
  q.push('</body></html>');
  return q.join('');
}
function B(s){
  var b=new TextEncoder().encode(s),c='',i;
  for(i=0;i<b.length;i+=8192)c+=String.fromCharCode.apply(null,b.subarray(i,i+8192));
  return btoa(c).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'');
}
var snap=S();if(!full)full=snap;
function copyHtml(cb){
  var primary=full&&full.length<=${MAX_BOOKMARKLET_HTML_BYTES}?full:snap;
  C(primary,function(ok){
    if(!ok&&primary!==snap&&snap){
      C(snap,function(ok2){cb(ok2,true);});
    }else{
      cb(ok,primary===snap);
    }
  });
}
var enc='';
try{enc=B(JSON.stringify({u:L,h:snap}));}catch(x){enc='';}
var hasHash=!!(enc&&enc.length<=${MAX_HASH_ENCODED_LEN});
var openUrl=A+(hasHash?'\\x23bookmarklet-data='+enc:'\\x23bookmarklet');
var sent=false,tm=0,w=null,wOk=false;
function cleanup(){window.removeEventListener('message',onMsg);clearTimeout(tm);}
function onMsg(e){
  if(sent)return;
  var srcOk=wOk?(e.source===w):!!e.source;
  if(srcOk&&e.origin===O&&e.data&&e.data.type==='pulltab:ready'){
    sent=true;
    var pl=full&&full.length<=${MAX_BOOKMARKLET_HTML_BYTES}?full:snap;
    try{e.source.postMessage({type:'pulltab:html',url:L,html:pl},O);}catch(x){}
    var b=D.getElementById('pulltab-bm-bar');if(b)b.remove();
    cleanup();
  }
}
window.addEventListener('message',onMsg);
try{w=window.open(openUrl,'_blank');}catch(x){w=null;}
try{wOk=!!(w&&!w.closed&&typeof w.postMessage==='function');}catch(x){wOk=!!w;}
if(wOk){
  tm=setTimeout(cleanup,15000);
  return;
}
if(${autoSameTab ? 'true' : 'false'}&&hasHash&&M){
  cleanup();
  location.href=openUrl;
  return;
}
tm=setTimeout(cleanup,120000);
var bar=D.createElement('div');
bar.id='pulltab-bm-bar';
bar.setAttribute('role','dialog');
bar.setAttribute('aria-label','Pull-Tab');
bar.style.cssText='position:fixed;left:12px;right:12px;bottom:12px;z-index:2147483647;max-width:560px;margin:0 auto;box-sizing:border-box;display:flex;flex-direction:column;gap:10px;background:rgb(20,22,25);color:rgb(245,246,248);border:1px solid rgba(255,255,255,0.16);border-radius:12px;padding:12px 14px;box-shadow:0 12px 32px rgba(0,0,0,0.45);font:500 13px/1.4 system-ui,-apple-system,sans-serif;text-align:left;';
var topRow=D.createElement('div');
topRow.style.cssText='display:flex;align-items:center;justify-content:space-between;gap:8px;';
var titleWrap=D.createElement('div');
titleWrap.style.cssText='display:flex;align-items:baseline;flex-wrap:wrap;gap:8px;';
var ttl=D.createElement('strong');
ttl.textContent='Pull-Tab';
ttl.style.cssText='font-size:14px;font-weight:700;color:rgb(255,255,255);';
var sub=D.createElement('span');
sub.textContent='Popup blocked';
sub.style.cssText='font-size:12px;color:rgb(168,175,186);';
titleWrap.appendChild(ttl);
titleWrap.appendChild(sub);
var clsBtn=D.createElement('button');
clsBtn.id='pulltab-bm-close';
clsBtn.type='button';
clsBtn.textContent='\\u00d7';
clsBtn.setAttribute('aria-label','Close');
clsBtn.style.cssText='appearance:none;border:0;background:transparent;color:rgb(168,175,186);font-size:20px;line-height:1;padding:2px 6px;cursor:pointer;';
clsBtn.addEventListener('click',function(){bar.remove();cleanup();});
topRow.appendChild(titleWrap);
topRow.appendChild(clsBtn);
var actRow=D.createElement('div');
actRow.style.cssText='display:flex;flex-wrap:wrap;align-items:center;gap:8px;';
var btnCss='display:inline-flex;align-items:center;justify-content:center;padding:8px 12px;border-radius:8px;font:600 13px/1.2 system-ui,-apple-system,sans-serif;text-decoration:none;cursor:pointer;border:1px solid rgba(255,255,255,0.16);background:rgb(38,42,49);color:rgb(245,246,248);';
var newTab=D.createElement('a');
newTab.id='pulltab-bm-newtab';
newTab.href=openUrl;
newTab.target='_blank';
newTab.rel='opener';
newTab.textContent='Open New Tab';
newTab.style.cssText='display:inline-flex;align-items:center;justify-content:center;padding:8px 12px;border-radius:8px;font:600 13px/1.2 system-ui,-apple-system,sans-serif;text-decoration:none;cursor:pointer;border:1px solid rgb(229,72,46);background:rgb(229,72,46);color:rgb(255,255,255);';
actRow.appendChild(newTab);
if(hasHash){
  var sameTab=D.createElement('a');
  sameTab.id='pulltab-bm-sametab';
  sameTab.href=openUrl;
  sameTab.textContent='Same Tab';
  sameTab.style.cssText=btnCss;
  actRow.appendChild(sameTab);
}
var cpBtn=D.createElement('button');
cpBtn.id='pulltab-bm-copy';
cpBtn.type='button';
cpBtn.textContent='Copy HTML';
cpBtn.style.cssText=btnCss;
var copyTm=0;
cpBtn.addEventListener('click',function(){
  copyHtml(function(ok,usedSnap){
    clearTimeout(copyTm);
    if(ok){
      cpBtn.textContent=usedSnap?'Copied Snapshot!':'Copied!';
      copyTm=setTimeout(function(){cpBtn.textContent='Copy HTML';},2500);
    }else{
      cpBtn.textContent='Copy Failed';
      if(!D.getElementById('pulltab-bm-manual')){
        var ta=D.createElement('textarea');
        ta.id='pulltab-bm-manual';
        ta.readOnly=true;
        ta.rows=3;
        ta.value=snap||full;
        ta.style.cssText='display:block;box-sizing:border-box;padding:8px;border-radius:6px;border:1px solid rgba(255,255,255,0.2);background:rgb(12,13,15);color:rgb(245,246,248);font:12px/1.3 monospace;';
        bar.appendChild(ta);
        ta.focus();
        ta.select();
      }
    }
  });
});
actRow.appendChild(cpBtn);
bar.appendChild(topRow);
bar.appendChild(actRow);
(D.body||D.documentElement).appendChild(bar);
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
