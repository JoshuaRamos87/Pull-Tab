import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { once } from 'node:events';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');
const FIXTURE_PATH = path.join(REPO_ROOT, 'tests', 'fixtures', 'sample.webm');

const STATIC_MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.webm': 'video/webm',
};

function listenEphemeral(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject);
      const addr = server.address();
      resolve(`http://127.0.0.1:${addr.port}`);
    });
  });
}

function closeServer(server) {
  return new Promise((resolve) => {
    if (!server) return resolve();
    server.closeAllConnections?.();
    server.close(() => resolve());
  });
}

function createStaticAppServer({ defaultWorkerUrl = '' } = {}) {
  return http.createServer((req, res) => {
    try {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
      let relPath = decodeURIComponent(reqUrl.pathname);
      if (relPath === '/') relPath = '/index.html';

      if (relPath === '/config.js') {
        const body = Buffer.from(
          `window.PULL_TAB_CONFIG = { workerUrl: ${JSON.stringify(defaultWorkerUrl)} };\n`,
          'utf8',
        );
        res.writeHead(200, {
          'Content-Type': 'application/javascript; charset=utf-8',
          'Content-Length': String(body.length),
          'Cache-Control': 'no-store',
        });
        if (req.method === 'HEAD') {
          res.end();
          return;
        }
        res.end(body);
        return;
      }

      const targetPath = path.resolve(REPO_ROOT, '.' + relPath);
      if (!targetPath.startsWith(REPO_ROOT + path.sep) && targetPath !== REPO_ROOT) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden');
        return;
      }

      if (!fs.existsSync(targetPath) || fs.statSync(targetPath).isDirectory()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }

      const ext = path.extname(targetPath).toLowerCase();
      const contentType = STATIC_MIME_TYPES[ext] || 'application/octet-stream';
      const data = fs.readFileSync(targetPath);

      res.writeHead(200, {
        'Content-Type': contentType,
        'Content-Length': String(data.length),
        'Cache-Control': 'no-store',
      });
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      res.end(data);
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(err.message);
    }
  });
}

async function createWorkerBridgeServer(env = {}) {
  const workerModuleUrl = pathToFileURL(path.join(REPO_ROOT, 'worker.js')).href;
  const workerMod = await import(workerModuleUrl);
  const worker = workerMod.default;
  const ctx = {
    waitUntil() {},
    passThroughOnException() {},
  };

  return http.createServer(async (req, res) => {
    const controller = new AbortController();
    req.on('close', () => {
      if (!res.writableFinished) {
        controller.abort();
      }
    });

    try {
      const host = req.headers.host || '127.0.0.1';
      const fullUrl = new URL(req.url || '/', `http://${host}`);

      const headers = new Headers();
      for (const [key, val] of Object.entries(req.headers)) {
        if (val === undefined) continue;
        if (Array.isArray(val)) {
          for (const item of val) headers.append(key, item);
        } else {
          headers.set(key, val);
        }
      }

      let body;
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        const chunks = [];
        for await (const chunk of req) {
          chunks.push(chunk);
        }
        if (chunks.length > 0) {
          body = Buffer.concat(chunks);
        }
      }

      const webReq = new Request(fullUrl.href, {
        method: req.method || 'GET',
        headers,
        body,
        signal: controller.signal,
      });

      const webRes = await worker.fetch(webReq, env, ctx);

      res.statusCode = webRes.status;
      for (const [key, value] of webRes.headers.entries()) {
        res.setHeader(key, value);
      }

      if (req.method === 'HEAD' || !webRes.body) {
        res.end();
        return;
      }

      const reader = webRes.body.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (res.destroyed || res.writableEnded) {
            await reader.cancel();
            break;
          }
          const ok = res.write(value);
          if (!ok) {
            await once(res, 'drain');
          }
        }
      } finally {
        reader.releaseLock();
      }
      if (!res.writableEnded) {
        res.end();
      }
    } catch (err) {
      if (err?.name === 'AbortError') return;
      if (!res.headersSent) {
        res.writeHead(500, {
          'Content-Type': 'application/json; charset=utf-8',
          'Access-Control-Allow-Origin': '*',
        });
        res.end(JSON.stringify({ error: err?.message || 'Worker bridge error' }));
      } else if (!res.writableEnded) {
        res.end();
      }
    }
  });
}

function createMockTargetServer(fixtureBytes, getCdnUrl = () => '') {
  const posterSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180" viewBox="0 0 320 180"><rect width="320" height="180" fill="#141619"/><rect x="20" y="20" width="280" height="140" fill="#E5482E" rx="8"/></svg>`;

  const masterM3u8 = [
    '#EXTM3U',
    '#EXT-X-VERSION:3',
    '#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1920x1080,CODECS="avc1.640028,mp4a.40.2"',
    '1080p.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=854x480,CODECS="avc1.4d401f,mp4a.40.2"',
    '480p.m3u8',
    '',
  ].join('\n');

  const variantM3u8 = [
    '#EXTM3U',
    '#EXT-X-VERSION:3',
    '#EXT-X-TARGETDURATION:4',
    '#EXTINF:4.0,',
    'segment0.ts',
    '#EXT-X-ENDLIST',
    '',
  ].join('\n');

  return http.createServer((req, res) => {
    const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = urlObj.pathname;
    const cdnUrl = getCdnUrl();

    if (pathname === '/cors-page') {
      const headers = {
        'Content-Type': 'text/html; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
      };
      if (req.method === 'OPTIONS') {
        res.writeHead(204, headers);
        res.end();
        return;
      }
      const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta property="og:title" content="CORS Demo Video">
</head>
<body>
  <video src="/media/clip-720p.webm" controls></video>
</body>
</html>`;
      res.writeHead(200, headers);
      res.end(req.method === 'HEAD' ? undefined : html);
      return;
    }

    if (pathname === '/no-cors-page') {
      const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Multi Video Page</title>
  <meta property="og:video" content="/media/og-clip.webm">
  <script type="application/ld+json">{"@context":"https://schema.org","@type":"VideoObject","name":"JSON-LD Feature","contentUrl":"/media/jsonld-clip.webm","duration":"PT1M30S"}</script>
</head>
<body>
  <video poster="/poster.svg" controls>
    <source src="/media/clip-1080p.webm" type="video/webm">
    <source src="/media/clip-480p.webm" type="video/webm">
  </video>
  <a href="/media/clip-1080p.webm">Download 1080p Duplicate</a>
  <script>var u = "/media/script-clip.webm";</script>
</body>
</html>`;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(req.method === 'HEAD' ? undefined : html);
      return;
    }

    if (pathname === '/poster.svg') {
      res.writeHead(200, { 'Content-Type': 'image/svg+xml' });
      res.end(req.method === 'HEAD' ? undefined : posterSvg);
      return;
    }

    if (pathname === '/hls-page') {
      const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>HLS Stream Page</title>
</head>
<body>
  <video controls>
    <source src="/media/master.m3u8" type="application/vnd.apple.mpegurl">
  </video>
  <a href="/media/master.m3u8">Master Playlist</a>
</body>
</html>`;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(req.method === 'HEAD' ? undefined : html);
      return;
    }

    if (pathname === '/media/master.m3u8') {
      res.writeHead(200, {
        'Content-Type': 'application/vnd.apple.mpegurl',
        'Content-Length': String(Buffer.byteLength(masterM3u8)),
      });
      res.end(req.method === 'HEAD' ? undefined : masterM3u8);
      return;
    }

    if (
      pathname === '/media/1080p.m3u8' ||
      pathname === '/media/480p.m3u8' ||
      pathname === '/play/1080p.m3u8' ||
      pathname === '/play/480p.m3u8'
    ) {
      res.writeHead(200, {
        'Content-Type': 'application/vnd.apple.mpegurl',
        'Content-Length': String(Buffer.byteLength(variantM3u8)),
      });
      res.end(req.method === 'HEAD' ? undefined : variantM3u8);
      return;
    }

    if (pathname === '/dash-page') {
      const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>DASH Sample Stream</title>
</head>
<body>
  <video src="/media/manifest.mpd" poster="/assets/poster.svg"></video>
</body>
</html>`;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(req.method === 'HEAD' ? undefined : html);
      return;
    }

    if (pathname === '/media/manifest.mpd') {
      const mpd = `<?xml version="1.0" encoding="UTF-8"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT2M30S" minBufferTime="PT2S">
  <Period>
    <AdaptationSet mimeType="video/mp4" segmentAlignment="true">
      <SegmentTemplate media="seg-$RepresentationID$-$Number$.m4s" initialization="init-$RepresentationID$.mp4" timescale="1000" duration="4000" startNumber="1"/>
      <Representation id="1080p" bandwidth="4200000" width="1920" height="1080" codecs="avc1.640028"/>
      <Representation id="720p" bandwidth="1800000" width="1280" height="720" codecs="avc1.4d401f"/>
    </AdaptationSet>
    <AdaptationSet mimeType="audio/mp4" segmentAlignment="true">
      <SegmentTemplate media="audio-$RepresentationID$-$Number$.m4s" initialization="init-audio.mp4" timescale="1000" duration="4000" startNumber="1"/>
      <Representation id="audio" bandwidth="128000" codecs="mp4a.40.2"/>
    </AdaptationSet>
  </Period>
</MPD>`;
      res.writeHead(200, {
        'Content-Type': 'application/dash+xml; charset=utf-8',
        'Content-Length': String(Buffer.byteLength(mpd)),
      });
      res.end(req.method === 'HEAD' ? undefined : mpd);
      return;
    }

    if (pathname === '/dash-drm-page') {
      const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>DASH DRM Protected</title>
</head>
<body>
  <video src="/media/drm.mpd"></video>
</body>
</html>`;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(req.method === 'HEAD' ? undefined : html);
      return;
    }

    if (pathname === '/media/drm.mpd') {
      const mpd = `<?xml version="1.0" encoding="UTF-8"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT1M0S" minBufferTime="PT2S">
  <Period>
    <AdaptationSet mimeType="video/mp4" segmentAlignment="true">
      <ContentProtection schemeIdUri="urn:mpeg:dash:mp4protection:2011" value="cenc"/>
      <ContentProtection schemeIdUri="urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed"/>
      <SegmentTemplate media="drm-$RepresentationID$-$Number$.m4s" initialization="init-drm.mp4" timescale="1000" duration="4000" startNumber="1"/>
      <Representation id="720p" bandwidth="2000000" width="1280" height="720" codecs="avc1.64001f"/>
    </AdaptationSet>
  </Period>
</MPD>`;
      res.writeHead(200, {
        'Content-Type': 'application/dash+xml; charset=utf-8',
        'Content-Length': String(Buffer.byteLength(mpd)),
      });
      res.end(req.method === 'HEAD' ? undefined : mpd);
      return;
    }

    if (pathname === '/hls-drm-page') {
      const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>HLS DRM Protected</title>
</head>
<body>
  <video src="/media/drm-master.m3u8"></video>
</body>
</html>`;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(req.method === 'HEAD' ? undefined : html);
      return;
    }

    if (pathname === '/media/drm-master.m3u8') {
      const drmM3u8 = [
        '#EXTM3U',
        '#EXT-X-VERSION:5',
        '#EXT-X-SESSION-KEY:METHOD=SAMPLE-AES,URI="skd://fairplay.example/key",KEYFORMAT="com.apple.streamingkeydelivery"',
        '#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1920x1080,CODECS="avc1.640028,mp4a.40.2"',
        '1080p.m3u8',
        '',
      ].join('\n');
      res.writeHead(200, {
        'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
        'Content-Length': String(Buffer.byteLength(drmM3u8)),
      });
      res.end(req.method === 'HEAD' ? undefined : drmM3u8);
      return;
    }

    if (pathname === '/extensionless-hls-page') {
      const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Extensionless HLS Stream</title>
</head>
<body>
  <video src="/play/stream-123"></video>
</body>
</html>`;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(req.method === 'HEAD' ? undefined : html);
      return;
    }

    if (pathname === '/play/stream-123') {
      res.writeHead(200, {
        'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
        'Content-Length': String(Buffer.byteLength(masterM3u8)),
      });
      res.end(req.method === 'HEAD' ? undefined : masterM3u8);
      return;
    }

    if (pathname === '/ip-locked-page') {
      const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>IP Locked Media</title>
</head>
<body>
  <video src="/media/ip-locked.webm"></video>
</body>
</html>`;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(req.method === 'HEAD' ? undefined : html);
      return;
    }

    if (pathname === '/media/ip-locked.webm') {
      if (req.method === 'HEAD') {
        res.writeHead(200, {
          'Content-Type': 'video/webm',
          'Content-Length': String(fixtureBytes.length),
        });
        res.end();
        return;
      }
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden - IP mismatch');
      return;
    }

    if (pathname === '/ip-locked-410-page') {
      const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>HTTP 410 IP-Locked Media</title>
</head>
<body>
  <video src="/media/ip-locked-410.webm"></video>
</body>
</html>`;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(req.method === 'HEAD' ? undefined : html);
      return;
    }

    if (pathname === '/media/ip-locked-410.webm') {
      res.writeHead(410, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(req.method === 'HEAD' ? undefined : 'Gone');
      return;
    }

    if (pathname === '/ip-locked-410-preview-page') {
      const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>HTTP 410 Preview Bypass Media</title>
</head>
<body>
  <video src="/media/ip-locked-410-preview.webm"></video>
</body>
</html>`;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(req.method === 'HEAD' ? undefined : html);
      return;
    }

    if (pathname === '/ip-locked-410-cors-page') {
      const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>HTTP 410 CORS Bypass Media</title>
</head>
<body>
  <video src="/media/ip-locked-410-cors.webm"></video>
</body>
</html>`;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(req.method === 'HEAD' ? undefined : html);
      return;
    }

    if (
      (pathname === '/media/ip-locked-410-preview.webm' ||
        pathname === '/media/ip-locked-410-cors.webm') &&
      req.headers.referer
    ) {
      res.writeHead(410, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(req.method === 'HEAD' ? undefined : 'Gone - IP or Referer blocked');
      return;
    }

    if (pathname === '/embeds-page') {
      const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Embeds Showcase</title>
</head>
<body>
  <iframe src="https://www.youtube.com/embed/dQw4w9WgXcQ" title="YouTube Embed"></iframe>
  <iframe src="https://player.vimeo.com/video/76979871" title="Vimeo Embed"></iframe>
</body>
</html>`;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(req.method === 'HEAD' ? undefined : html);
      return;
    }

    if (pathname === '/empty-page') {
      const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Empty Page</title>
</head>
<body>
  <h1>No videos on this page</h1>
</body>
</html>`;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(req.method === 'HEAD' ? undefined : html);
      return;
    }

    if (pathname === '/stub-blocked-page') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(req.method === 'HEAD' ? undefined : 'brb.');
      return;
    }

    if (pathname === '/404-page') {
      res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(req.method === 'HEAD' ? undefined : '<html><body>Not Found</body></html>');
      return;
    }

    if (pathname === '/xss-page') {
      const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title><img src=x onerror="window.__xss=1">Evil</title>
  <meta property="og:title" content='<img src=x onerror="window.__xss=1">OG Evil'>
  <script type="application/ld+json">{"@context":"https://schema.org","@type":"VideoObject","name":"<img src=x onerror=window.__xss=1>JSONLD","contentUrl":"/media/clip-480p.webm"}</script>
</head>
<body>
  <video src="/media/clip-720p.webm" title='<img src=x onerror="window.__xss=1">Video Title' poster="javascript:window.__xss=1"></video>
  <a href="javascript:window.__xss=1" download="evil.mp4">Evil Download</a>
  <iframe src="javascript:window.__xss=1" title='<svg onload="window.__xss=1">Bad Frame'></iframe>
</body>
</html>`;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(req.method === 'HEAD' ? undefined : html);
      return;
    }

    if (pathname === '/redirect-to-video') {
      res.writeHead(302, {
        Location: '/no-cors-page',
        'Content-Type': 'text/plain; charset=utf-8',
      });
      res.end('Redirecting');
      return;
    }

    if (pathname.startsWith('/media/') && pathname.endsWith('.webm')) {
      const allowCors =
        pathname === '/media/clip-720p.webm' ||
        pathname === '/media/ip-locked-410-cors.webm' ||
        urlObj.searchParams.get('cors') === '1';
      const corsHeaders = allowCors
        ? {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
            'Access-Control-Allow-Headers': 'Range, Content-Type',
            'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges, Content-Type',
          }
        : {};

      if (req.method === 'OPTIONS' && allowCors) {
        res.writeHead(204, corsHeaders);
        res.end();
        return;
      }

      const total = fixtureBytes.length;
      const rangeHeader = req.headers.range;

      if (rangeHeader) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(String(rangeHeader).trim());
        if (!match || (match[1] === '' && match[2] === '')) {
          res.writeHead(416, {
            'Content-Range': `bytes */${total}`,
            ...corsHeaders,
          });
          res.end();
          return;
        }

        let start = match[1] === '' ? Math.max(0, total - Number(match[2])) : Number(match[1]);
        let end = match[2] === '' || match[1] === '' ? total - 1 : Math.min(Number(match[2]), total - 1);

        if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= total) {
          res.writeHead(416, {
            'Content-Range': `bytes */${total}`,
            ...corsHeaders,
          });
          res.end();
          return;
        }

        const chunk = fixtureBytes.subarray(start, end + 1);
        res.writeHead(206, {
          'Content-Type': 'video/webm',
          'Content-Range': `bytes ${start}-${end}/${total}`,
          'Content-Length': String(chunk.length),
          'Accept-Ranges': 'bytes',
          ...corsHeaders,
        });
        res.end(req.method === 'HEAD' ? undefined : chunk);
        return;
      }

      res.writeHead(200, {
        'Content-Type': 'video/webm',
        'Content-Length': String(total),
        'Accept-Ranges': 'bytes',
        ...corsHeaders,
      });
      res.end(req.method === 'HEAD' ? undefined : fixtureBytes);
      return;
    }

    if (pathname === '/hotlink-hls-page') {
      const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Hotlink Protected HLS</title>
</head>
<body>
  <video controls>
    <source src="${cdnUrl}/hotlink/master.m3u8" type="application/vnd.apple.mpegurl">
  </video>
</body>
</html>`;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(req.method === 'HEAD' ? undefined : html);
      return;
    }

    if (pathname === '/scan-embed-page') {
      const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Embed Host Page</title>
</head>
<body>
  <iframe src="${cdnUrl}/embed/player" allow="fullscreen; autoplay" title="Protected Player"></iframe>
</body>
</html>`;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(req.method === 'HEAD' ? undefined : html);
      return;
    }

    if (pathname === '/mse-blob-page') {
      const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>MSE Blob Player</title>
</head>
<body>
  <video id="mse-video" controls></video>
  <div id="shadow-host"></div>
  <script src="/mse-init.js"></script>
</body>
</html>`;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(req.method === 'HEAD' ? undefined : html);
      return;
    }

    if (pathname === '/mse-init.js') {
      const js = `(function () {
  var v = document.getElementById('mse-video');
  v.src = URL.createObjectURL(new Blob([''], { type: 'video/mp4' }));
  var host = document.getElementById('shadow-host');
  var sr = host.attachShadow({ mode: 'open' });
  var sv = document.createElement('video');
  sv.src = '/media/clip-720p.webm';
  sr.appendChild(sv);
  fetch('/media/master.m3u8').then(function (r) {
    return r.text();
  }).then(function () {
    document.body.dataset.mseReady = '1';
    window.__mseReady = true;
  });
})();`;
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end(req.method === 'HEAD' ? undefined : js);
      return;
    }

    if (pathname === '/tricky-html-page') {
      const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Tricky Formats Page</title>
</head>
<body>
  <a href="/get_file/1/abc/clip-720p.mp4/?br=1200">KVS MP4</a>
  <video data-setup='{"sources":[{"src":"/media/clip-1080p.webm","type":"video/webm","label":"1080p"}]}'></video>
  <iframe src="https://player.vimeo.com/video/76979871" allow="fullscreen; autoplay"></iframe>
  <script>var v = "\\u002fget_file\\u002f2\\u002fxyz\\u002fclip-480p.mp4\\u002f?token=abc";</script>
</body>
</html>`;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(req.method === 'HEAD' ? undefined : html);
      return;
    }

    if (pathname === '/csp-video-page') {
      const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>CSP Protected Video</title>
</head>
<body>
  <video src="/media/clip-720p.webm" controls></video>
</body>
</html>`;
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': "script-src 'self' 'unsafe-eval'",
      });
      res.end(req.method === 'HEAD' ? undefined : html);
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
  });
}

function createMockCdnServer(fixtureBytes, getTargetUrl, getCdnUrl) {
  const hotlinkMaster = [
    '#EXTM3U',
    '#EXT-X-VERSION:3',
    '#EXT-X-STREAM-INF:BANDWIDTH=1800000,RESOLUTION=1280x720,CODECS="avc1.640028,mp4a.40.2"',
    '720p.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=854x480,CODECS="avc1.4d401f,mp4a.40.2"',
    '480p.m3u8',
    '',
  ].join('\n');

  const hotlinkVariant = [
    '#EXTM3U',
    '#EXT-X-VERSION:3',
    '#EXT-X-TARGETDURATION:4',
    '#EXTINF:4.0,',
    'segment0.ts',
    '#EXT-X-ENDLIST',
    '',
  ].join('\n');

  return http.createServer((req, res) => {
    const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = urlObj.pathname;
    const targetUrl = getTargetUrl();
    const cdnUrl = getCdnUrl();
    const targetOrigin = targetUrl ? new URL(targetUrl).origin : '';
    const referer = String(req.headers.referer || '');
    const origin = String(req.headers.origin || '');

    const hasTargetHotlink =
      Boolean(targetUrl) &&
      referer.startsWith(`${targetUrl}/`) &&
      origin === targetOrigin;

    if (
      pathname === '/hotlink/master.m3u8' ||
      pathname === '/hotlink/720p.m3u8' ||
      pathname === '/hotlink/480p.m3u8'
    ) {
      if (!hasTargetHotlink) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden: missing hotlink Referer/Origin');
        return;
      }
      const body = pathname === '/hotlink/master.m3u8' ? hotlinkMaster : hotlinkVariant;
      res.writeHead(200, {
        'Content-Type': 'application/vnd.apple.mpegurl',
        'Content-Length': String(Buffer.byteLength(body)),
      });
      res.end(req.method === 'HEAD' ? undefined : body);
      return;
    }

    if (pathname === '/embed/player') {
      if (!hasTargetHotlink) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden: missing embed parent Referer/Origin');
        return;
      }
      const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Embedded Player</title>
</head>
<body>
  <video src="/embed/clip.webm" controls></video>
</body>
</html>`;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(req.method === 'HEAD' ? undefined : html);
      return;
    }

    if (pathname === '/embed/clip.webm') {
      const isSameOriginReferer = Boolean(cdnUrl) && referer.startsWith(`${cdnUrl}/`) && !origin;
      if (!isSameOriginReferer) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden: invalid same-origin embed video headers');
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'video/webm',
        'Content-Length': String(fixtureBytes.length),
        'Accept-Ranges': 'bytes',
      });
      res.end(req.method === 'HEAD' ? undefined : fixtureBytes);
      return;
    }

    if (pathname === '/hotlink/clip.webm') {
      if (!hasTargetHotlink) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden: missing hotlink Referer/Origin');
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'video/webm',
        'Content-Length': String(fixtureBytes.length),
        'Accept-Ranges': 'bytes',
      });
      res.end(req.method === 'HEAD' ? undefined : fixtureBytes);
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
  });
}

export async function startTestEnvironment({ defaultWorkerUrl = '' } = {}) {
  const fixtureBytes = fs.readFileSync(FIXTURE_PATH);

  let targetUrl = '';
  let cdnUrl = '';

  const staticServer = createStaticAppServer({ defaultWorkerUrl });
  const workerTestServer = await createWorkerBridgeServer({ ALLOW_LOCAL_TARGETS: 'true' });
  const workerProdServer = await createWorkerBridgeServer({});
  const workerLockedServer = await createWorkerBridgeServer({
    ALLOWED_ORIGIN: 'https://joshuaramos87.github.io',
    ALLOW_LOCAL_TARGETS: 'true',
  });
  const targetServer = createMockTargetServer(fixtureBytes, () => cdnUrl);
  const cdnServer = createMockCdnServer(fixtureBytes, () => targetUrl, () => cdnUrl);

  let appUrl;
  let workerUrl;
  let prodWorkerUrl;
  let lockedWorkerUrl;

  [appUrl, workerUrl, prodWorkerUrl, lockedWorkerUrl, targetUrl, cdnUrl] = await Promise.all([
    listenEphemeral(staticServer),
    listenEphemeral(workerTestServer),
    listenEphemeral(workerProdServer),
    listenEphemeral(workerLockedServer),
    listenEphemeral(targetServer),
    listenEphemeral(cdnServer),
  ]);

  return {
    appUrl,
    workerUrl,
    prodWorkerUrl,
    lockedWorkerUrl,
    targetUrl,
    cdnUrl,
    fixturePath: FIXTURE_PATH,
    fixtureBytes,
    async close() {
      await Promise.all([
        closeServer(staticServer),
        closeServer(workerTestServer),
        closeServer(workerProdServer),
        closeServer(workerLockedServer),
        closeServer(targetServer),
        closeServer(cdnServer),
      ]);
    },
  };
}
