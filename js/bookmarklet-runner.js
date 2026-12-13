(() => {
  const MAX_BOOKMARKLET_HTML_BYTES = 5 * 1024 * 1024;
  const MAX_HASH_ENCODED_LEN = 24000;

  function runPullTabBookmarklet(cfg) {
    if (!cfg || cfg.r) return;
    cfg.r = 1;

    const A = typeof cfg.a === 'string' ? cfg.a : '';
    const O = typeof cfg.o === 'string' ? cfg.o : '';
    if (!A || !O) return;

    const autoSameTab = Boolean(cfg.m);
    const D = document;
    const L = location.href;

    const prevBar = D.getElementById('pulltab-bm-bar');
    if (prevBar) prevBar.remove();
    const prevLoader = D.getElementById('pulltab-bm-loader');
    if (prevLoader) prevLoader.remove();

    let full = D.documentElement ? D.documentElement.outerHTML : '';

    function E(s) {
      return String(s || '')
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
    }

    function X(t) {
      try {
        const a = D.createElement('textarea');
        a.value = t;
        a.setAttribute('readonly', '');
        a.style.cssText = 'position:fixed;top:-9999px;left:-9999px;width:1px;height:1px;opacity:0';
        (D.body || D.documentElement).appendChild(a);
        a.focus();
        a.select();
        if (a.setSelectionRange) a.setSelectionRange(0, t.length);
        const ok = D.execCommand('copy');
        a.remove();
        return !!ok;
      } catch {
        return false;
      }
    }

    function C(t, cb) {
      const done = (ok) => {
        if (cb) cb(!!ok);
      };
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(t).then(
            () => done(true),
            () => done(X(t)),
          );
          return;
        }
      } catch {
        // Ignore clipboard API failure
      }
      done(X(t));
    }

    let M = 0;
    const seenU = {};
    const rtParts = [];
    const rtPerf = [];
    const scUrls = [];
    const seenPerf = {};

    function badU(u) {
      return !u || /^(blob|data|javascript|about):/i.test(String(u).trim());
    }

    function absU(u, b) {
      const s = String(u || '').trim();
      if (!s || badU(s)) return '';
      try {
        return new URL(s, b || L).href;
      } catch {
        return s;
      }
    }

    function addSeen(u, b) {
      const r = absU(u, b);
      if (!r || badU(r) || seenU[r]) return false;
      seenU[r] = 1;
      return true;
    }

    function U(s) {
      return String(s || '')
        .replace(/\\u002[fF]|\\x2[fF]|\\+\//g, '/')
        .replace(/\\u0026/g, '&')
        .replace(/\\u003[dD]/g, '=')
        .replace(/\\u003[fF]/g, '?');
    }

    function scanTextUrls(txt, base, dest, cap) {
      if (!txt || dest.length >= cap || !/\.(?:mp4|webm|m3u8|mpd|mov|m4v|ogv)/i.test(txt)) return;
      const un = U(txt);
      const qr = /["'\x60]([^"'\x60\s<>]{1,1000})["'\x60]/g;
      let qm;
      while ((qm = qr.exec(un)) !== null && dest.length < cap) {
        const tk = qm[1];
        if (!/\.(?:mp4|webm|m3u8|mpd|mov|m4v|ogv)\/?(?:\?|\x23|$)/i.test(tk)) continue;
        const sc = tk.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/);
        if (sc && !/^https?$/i.test(sc[1])) continue;
        if (addSeen(tk, base)) {
          dest.push(absU(tk, base) || tk);
          M = 1;
        }
      }
      const ar =
        /https?:\/\/[^\s"'\x60<>\\)}\]\x23]+\.(?:mp4|webm|m3u8|mpd|mov|m4v|ogv)\/?(?:\?[^\s"'\x60<>\\)}\]\x23]*)?/gi;
      let am;
      while ((am = ar.exec(un)) !== null && dest.length < cap) {
        const au = am[0];
        if (addSeen(au, base)) {
          dest.push(absU(au, base) || au);
          M = 1;
        }
      }
    }

    const roots = [];
    const wins = [];
    const seenR = [];
    let nodeCnt = 0;
    let srCnt = 0;

    function addRoot(d, w, b, sub) {
      if (!d || seenR.indexOf(d) !== -1) return;
      seenR.push(d);
      roots.push({ doc: d, win: w, base: b || L, sub });
      if (w && wins.indexOf(w) === -1) wins.push(w);
      try {
        const all = d.querySelectorAll('*');
        for (let i = 0; i < all.length && nodeCnt < 5000 && srCnt < 40; i += 1) {
          nodeCnt += 1;
          const sr = all[i].shadowRoot;
          if (sr) {
            srCnt += 1;
            addRoot(sr, null, b, 1);
          }
        }
      } catch {
        // Ignore shadow DOM access issues
      }
      try {
        if (roots.length < 20) {
          d.querySelectorAll('iframe').forEach((f) => {
            try {
              const fd = f.contentDocument;
              if (fd) addRoot(fd, f.contentWindow, fd.baseURI || f.src || b || L, 1);
            } catch {
              // Ignore cross-origin iframe
            }
          });
        }
      } catch {
        // Ignore iframe traversal errors
      }
    }

    addRoot(D, window, D.baseURI || L, 0);

    function S() {
      const q = ['<!DOCTYPE html><html><head><meta charset="utf-8"><title>' + E(D.title) + '</title>'];
      D.querySelectorAll('meta[property^="og:"],meta[property^="twitter:"],meta[name^="twitter:"]').forEach(
        (m) => {
          const k = m.getAttribute('property') || m.getAttribute('name');
          const v = m.getAttribute('content');
          if (k && v) {
            q.push('<meta property="' + E(k) + '" content="' + E(v) + '">');
            if (/^(og:video|twitter:player)/i.test(k) && !badU(v)) M = 1;
          }
        },
      );
      q.push('</head><body>');

      roots.forEach((rt) => {
        const doc = rt.doc;
        const base = rt.base;
        const isSub = rt.sub;

        doc.querySelectorAll('video').forEach((v) => {
          const p = v.getAttribute('poster') || v.poster || '';
          const rp = isSub ? absU(p, base) || p : p;
          const vt = v.getAttribute('title') || v.getAttribute('aria-label') || v.getAttribute('data-title') || '';
          q.push('<video' + (rp ? ' poster="' + E(rp) + '"' : '') + (vt ? ' title="' + E(vt) + '"' : '') + '>');

          const staticSrc = absU(v.getAttribute('src') || '', base);
          const childSet = {};
          v.querySelectorAll('source').forEach((s) => {
            const cs = absU(s.getAttribute('src') || '', base);
            if (cs) childSet[cs] = 1;
          });

          const seen = {};
          const add = (u, tp, lb, isRt) => {
            const ru = absU(u, base);
            if (!ru || badU(ru) || seen[ru]) return;
            seen[ru] = 1;
            seenU[ru] = 1;
            M = 1;
            const outU = isSub ? ru : u;
            const tag =
              '<source src="' +
              E(outU) +
              '"' +
              (tp ? ' type="' + E(tp) + '"' : '') +
              (lb ? ' label="' + E(lb) + '"' : '') +
              '>';
            q.push(tag);
            if (isSub || (isRt && ru !== staticSrc && !childSet[ru])) {
              rtParts.push(
                '<video' +
                  (rp ? ' poster="' + E(rp) + '"' : '') +
                  (vt ? ' title="' + E(vt) + '"' : '') +
                  '>' +
                  tag +
                  '</video>',
              );
            }
          };

          add(v.currentSrc, '', '', 1);
          add(v.getAttribute('src') || '', '', '', 0);
          add(v.src, '', '', 1);

          ['data-src', 'data-video-url', 'data-mp4', 'data-hls', 'data-dash', 'data-mpd'].forEach((k) => {
            const tp =
              k === 'data-hls'
                ? 'application/vnd.apple.mpegurl'
                : k === 'data-dash' || k === 'data-mpd'
                  ? 'application/dash+xml'
                  : k === 'data-mp4'
                    ? 'video/mp4'
                    : '';
            add(v.getAttribute(k), tp, '', 0);
          });

          v.querySelectorAll('source').forEach((s) => {
            const tp = s.getAttribute('type') || '';
            const lb = s.getAttribute('label') || s.getAttribute('data-quality') || s.getAttribute('res') || '';
            add(s.getAttribute('src') || s.src, tp, lb, 0);
            ['data-src', 'data-video-url', 'data-mp4', 'data-hls', 'data-dash', 'data-mpd'].forEach((k) => {
              const ktp =
                tp ||
                (k === 'data-hls'
                  ? 'application/vnd.apple.mpegurl'
                  : k === 'data-dash' || k === 'data-mpd'
                    ? 'application/dash+xml'
                    : k === 'data-mp4'
                      ? 'video/mp4'
                      : '');
              add(s.getAttribute(k), ktp, lb, 0);
            });
          });
          q.push('</video>');
        });

        doc.querySelectorAll('[data-video-url],[data-mp4],[data-hls],[data-dash],[data-mpd]').forEach((el) => {
          const tn = (el.tagName || '').toLowerCase();
          if (tn === 'video' || tn === 'source') return;
          let at = '';
          let has = 0;
          ['data-video-url', 'data-mp4', 'data-hls', 'data-dash', 'data-mpd'].forEach((k) => {
            const val = el.getAttribute(k);
            const rv = absU(val, base);
            if (rv && !badU(rv)) {
              at += ' ' + k + '="' + E(isSub ? rv : val) + '"';
              has = 1;
              seenU[rv] = 1;
            }
          });
          if (has) {
            const et = el.getAttribute('title') || el.getAttribute('data-title') || '';
            if (et) at += ' title="' + E(et) + '"';
            M = 1;
            const dv = '<div' + at + '></div>';
            q.push(dv);
            if (isSub) rtParts.push(dv);
          }
        });

        const cfAttrs = [
          'data-setup',
          'data-config',
          'data-sources',
          'data-playlist',
          'data-video',
          'data-jwplayer',
          'data-player-config',
        ];
        doc.querySelectorAll(cfAttrs.map((a) => '[' + a + ']').join(',')).forEach((el) => {
          cfAttrs.forEach((a) => {
            const val = el.getAttribute(a);
            if (val) scanTextUrls(val, base, isSub ? rtPerf : scUrls, 40);
          });
        });

        doc.querySelectorAll('script[type*="ld+json"]').forEach((s) => {
          const txt = (s.textContent || '').replace(/<\//gi, '<\\/');
          if (txt) {
            if (/VideoObject|contentUrl|embedUrl/i.test(txt)) M = 1;
            const ld = '<script type="application/ld+json">' + txt + '</scr' + 'ipt>';
            q.push(ld);
            if (isSub) rtParts.push(ld);
          }
        });

        doc.querySelectorAll('iframe').forEach((f) => {
          const u = f.getAttribute('src') || f.getAttribute('data-src') || f.src || '';
          const ru = absU(u, base);
          if (ru && !badU(ru)) {
            M = 1;
            const ft = f.getAttribute('title') || f.getAttribute('aria-label') || '';
            const al = f.getAttribute('allow') || '';
            const cl = f.getAttribute('class') || '';
            const id = f.getAttribute('id') || '';
            const af = f.hasAttribute('allowfullscreen') ? ' allowfullscreen' : '';
            const fr =
              '<iframe src="' +
              E(isSub ? ru : u) +
              '"' +
              (ft ? ' title="' + E(ft) + '"' : '') +
              (al ? ' allow="' + E(al) + '"' : '') +
              (cl ? ' class="' + E(cl) + '"' : '') +
              (id ? ' id="' + E(id) + '"' : '') +
              af +
              '></iframe>';
            q.push(fr);
            if (isSub) rtParts.push(fr);
          }
        });

        doc.querySelectorAll('a[href]').forEach((a) => {
          const u = a.getAttribute('href') || a.href || '';
          if (/\.(mp4|webm|m3u8|mpd|mov|m4v|ogv)\/?(\?|\x23|$)/i.test(u) && addSeen(u, base)) {
            M = 1;
            const lk = '<a href="' + E(isSub ? absU(u, base) || u : u) + '">' + E(a.textContent) + '</a>';
            q.push(lk);
            if (isSub) rtParts.push(lk);
          }
        });

        doc.querySelectorAll('script').forEach((s) => {
          const dest = isSub ? rtPerf : scUrls;
          if (dest.length >= 40) return;
          const tp = (s.getAttribute('type') || '').toLowerCase();
          if (tp.indexOf('ld+json') !== -1) return;
          scanTextUrls(s.textContent || '', base, dest, 40);
        });
      });

      const perfMan = [];
      const perfVid = [];
      const perfExt = [];
      wins.forEach((wn) => {
        try {
          if (wn.performance && wn.performance.getEntriesByType) {
            wn.performance.getEntriesByType('resource').forEach((en) => {
              const u = en && en.name ? en.name : '';
              if (!u || badU(u) || seenPerf[u]) return;
              seenPerf[u] = 1;
              if (/\.(?:m3u8|mpd)\/?(?:\?|\x23|$)/i.test(u)) {
                if (addSeen(u, L)) perfMan.push(u);
              } else if (/\.(?:mp4|webm|mov|m4v|ogv)\/?(?:\?|\x23|$)/i.test(u)) {
                if (addSeen(u, L)) perfVid.push(u);
              } else if (
                (en.initiatorType === 'video' || en.initiatorType === 'audio') &&
                !/\.(?:png|jpe?g|gif|webp|avif|svg|ico|bmp|tiff?|css|js|mjs|vtt|srt|ttml|dfxp|ass|ssa|woff2?|ttf|otf|eot)\/?(?:\?|\x23|$)/i.test(
                  u,
                ) &&
                addSeen(u, L)
              ) {
                perfExt.push(u);
              }
            });
          }
        } catch {
          // Ignore performance API errors
        }
      });

      perfMan
        .concat(perfVid)
        .slice(0, 40)
        .forEach((u) => {
          rtPerf.push(u);
          M = 1;
        });
      perfExt.slice(0, 10).forEach((u) => {
        rtParts.push('<video><source src="' + E(u) + '"></video>');
        M = 1;
      });
      if (scUrls.length) {
        q.push('<script>var _p=' + JSON.stringify(scUrls).replace(/<\//gi, '<\\/') + ';</scr' + 'ipt>');
      }
      let rtHtml = rtParts.join('');
      if (rtPerf.length) {
        rtHtml +=
          '<script data-pulltab-runtime="1">var _pr=' +
          JSON.stringify(rtPerf.slice(0, 50)).replace(/<\//gi, '<\\/') +
          ';</scr' +
          'ipt>';
      }
      if (rtHtml) q.push(rtHtml);
      q.push('</body></html>');
      return { snap: q.join(''), rtHtml };
    }

    function B(s) {
      const b = new TextEncoder().encode(s);
      let c = '';
      for (let i = 0; i < b.length; i += 8192) {
        c += String.fromCharCode.apply(null, b.subarray(i, i + 8192));
      }
      return btoa(c).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    }

    const resS = S();
    const snap = resS.snap;
    const rtHtml = resS.rtHtml;
    if (!full) {
      full = snap;
    } else if (rtHtml) {
      const bi = full.search(/<\/body>/i);
      full = bi !== -1 ? full.slice(0, bi) + rtHtml + full.slice(bi) : full + rtHtml;
    }

    function copyHtml(cb) {
      const primary = full && full.length <= MAX_BOOKMARKLET_HTML_BYTES ? full : snap;
      C(primary, (ok) => {
        if (!ok && primary !== snap && snap) {
          C(snap, (ok2) => cb(ok2, true));
        } else {
          cb(ok, primary === snap);
        }
      });
    }

    let enc = '';
    try {
      enc = B(JSON.stringify({ u: L, h: snap }));
    } catch {
      enc = '';
    }
    const hasHash = Boolean(enc && enc.length <= MAX_HASH_ENCODED_LEN);
    const openUrl = A + (hasHash ? '#bookmarklet-data=' + enc : '#bookmarklet');

    let sent = false;
    let tm = 0;
    let w = null;
    let wOk = false;

    function cleanup() {
      window.removeEventListener('message', onMsg);
      clearTimeout(tm);
    }

    function onMsg(e) {
      if (sent) return;
      const srcOk = wOk ? e.source === w : !!e.source;
      if (srcOk && e.origin === O && e.data && e.data.type === 'pulltab:ready') {
        sent = true;
        const pl = full && full.length <= MAX_BOOKMARKLET_HTML_BYTES ? full : snap;
        try {
          e.source.postMessage({ type: 'pulltab:html', url: L, html: pl }, O);
        } catch {
          // Ignore postMessage failure
        }
        const b = D.getElementById('pulltab-bm-bar');
        if (b) b.remove();
        cleanup();
      }
    }

    window.addEventListener('message', onMsg);
    try {
      w = window.open(openUrl, '_blank');
    } catch {
      w = null;
    }
    try {
      wOk = Boolean(w && !w.closed && typeof w.postMessage === 'function');
    } catch {
      wOk = Boolean(w);
    }

    if (wOk) {
      tm = setTimeout(cleanup, 15000);
      return;
    }

    if (autoSameTab && hasHash && M) {
      cleanup();
      location.href = openUrl;
      return;
    }

    tm = setTimeout(cleanup, 120000);
    const bar = D.createElement('div');
    bar.id = 'pulltab-bm-bar';
    bar.setAttribute('role', 'dialog');
    bar.setAttribute('aria-label', 'Pull-Tab');
    bar.style.cssText =
      'position:fixed;left:12px;right:12px;bottom:12px;z-index:2147483647;max-width:560px;margin:0 auto;box-sizing:border-box;display:flex;flex-direction:column;gap:10px;background:rgb(20,22,25);color:rgb(245,246,248);border:1px solid rgba(255,255,255,0.16);border-radius:12px;padding:12px 14px;box-shadow:0 12px 32px rgba(0,0,0,0.45);font:500 13px/1.4 system-ui,-apple-system,sans-serif;text-align:left;';

    const topRow = D.createElement('div');
    topRow.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;';

    const titleWrap = D.createElement('div');
    titleWrap.style.cssText = 'display:flex;align-items:baseline;flex-wrap:wrap;gap:8px;';
    const ttl = D.createElement('strong');
    ttl.textContent = 'Pull-Tab';
    ttl.style.cssText = 'font-size:14px;font-weight:700;color:rgb(255,255,255);';
    const sub = D.createElement('span');
    sub.textContent = 'Popup blocked';
    sub.style.cssText = 'font-size:12px;color:rgb(168,175,186);';
    titleWrap.appendChild(ttl);
    titleWrap.appendChild(sub);

    const clsBtn = D.createElement('button');
    clsBtn.id = 'pulltab-bm-close';
    clsBtn.type = 'button';
    clsBtn.textContent = '\u00d7';
    clsBtn.setAttribute('aria-label', 'Close');
    clsBtn.style.cssText =
      'appearance:none;border:0;background:transparent;color:rgb(168,175,186);font-size:20px;line-height:1;padding:2px 6px;cursor:pointer;';
    clsBtn.addEventListener('click', () => {
      bar.remove();
      cleanup();
    });
    topRow.appendChild(titleWrap);
    topRow.appendChild(clsBtn);

    const actRow = D.createElement('div');
    actRow.style.cssText = 'display:flex;flex-wrap:wrap;align-items:center;gap:8px;';
    const btnCss =
      'display:inline-flex;align-items:center;justify-content:center;padding:8px 12px;border-radius:8px;font:600 13px/1.2 system-ui,-apple-system,sans-serif;text-decoration:none;cursor:pointer;border:1px solid rgba(255,255,255,0.16);background:rgb(38,42,49);color:rgb(245,246,248);';

    const newTab = D.createElement('a');
    newTab.id = 'pulltab-bm-newtab';
    newTab.href = openUrl;
    newTab.target = '_blank';
    newTab.rel = 'opener';
    newTab.textContent = 'Open New Tab';
    newTab.style.cssText =
      'display:inline-flex;align-items:center;justify-content:center;padding:8px 12px;border-radius:8px;font:600 13px/1.2 system-ui,-apple-system,sans-serif;text-decoration:none;cursor:pointer;border:1px solid rgb(229,72,46);background:rgb(229,72,46);color:rgb(255,255,255);';
    actRow.appendChild(newTab);

    if (hasHash) {
      const sameTab = D.createElement('a');
      sameTab.id = 'pulltab-bm-sametab';
      sameTab.href = openUrl;
      sameTab.textContent = 'Same Tab';
      sameTab.style.cssText = btnCss;
      actRow.appendChild(sameTab);
    }

    const cpBtn = D.createElement('button');
    cpBtn.id = 'pulltab-bm-copy';
    cpBtn.type = 'button';
    cpBtn.textContent = 'Copy HTML';
    cpBtn.style.cssText = btnCss;
    let copyTm = 0;
    cpBtn.addEventListener('click', () => {
      copyHtml((ok, usedSnap) => {
        clearTimeout(copyTm);
        if (ok) {
          cpBtn.textContent = usedSnap ? 'Copied Snapshot!' : 'Copied!';
          copyTm = setTimeout(() => {
            cpBtn.textContent = 'Copy HTML';
          }, 2500);
        } else {
          cpBtn.textContent = 'Copy Failed';
          if (!D.getElementById('pulltab-bm-manual')) {
            const ta = D.createElement('textarea');
            ta.id = 'pulltab-bm-manual';
            ta.readOnly = true;
            ta.rows = 3;
            ta.value = snap || full;
            ta.style.cssText =
              'display:block;box-sizing:border-box;padding:8px;border-radius:6px;border:1px solid rgba(255,255,255,0.2);background:rgb(12,13,15);color:rgb(245,246,248);font:12px/1.3 monospace;';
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
    (D.body || D.documentElement).appendChild(bar);
  }

  window.__ptbmRun = runPullTabBookmarklet;
  if (window.__ptbm && !window.__ptbm.r) {
    runPullTabBookmarklet(window.__ptbm);
  }
})();
