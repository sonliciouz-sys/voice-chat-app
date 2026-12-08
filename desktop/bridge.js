'use strict';
/**
 * Voicey desktop bridge: ships its OWN local UI; proxies only authenticated API,
 * build events and WebSocket signaling to the existing Render backend.
 * BrowserWindow never navigates to or loads the remote website.
 * No database or PIN is stored in this desktop process.
 */
const http = require('node:http');
const https = require('node:https');
const net = require('node:net');
const tls = require('node:tls');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const DEFAULT_SERVER = 'https://my-voice-chat-r8ag.onrender.com';
const API_PATHS = new Set(['/api', '/index.php', '/voice_fast.php', '/version', '/events/build', '/healthz']);
const ADMIN_PATHS = new Set(['/admin', '/admin/', '/admin.html', '/admin/index.html']);
const MIME = {
  '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8', '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8', '.png': 'image/png',
  '.jpeg': 'image/jpeg', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.gif': 'image/gif', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.mp4': 'video/mp4'
};
function normalizeCookies(header) {
  const values = Array.isArray(header) ? header : header ? [header] : [];
  return values.map(value => String(value)
    // Secure is appropriate on HTTPS/Render, but the app is bound exclusively
    // to the local loopback HTTP origin (which Chromium treats as trustworthy).
    .replace(/;\s*Secure(?=;|$)/ig, '')
    .replace(/;\s*Domain=[^;]*/ig, ''));
}
function sendError(res, code, description) {
  if (res.headersSent) return res.destroy();
  const message = JSON.stringify({ok: false, error: description});
  res.writeHead(code, {'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'});
  res.end(message);
}
function chooseTransport(target) { return target.protocol === 'https:' ? https : http; }
function sanitizeRemote(remoteValue) {
  const u = new URL(remoteValue || DEFAULT_SERVER);
  // Overrides are intentionally for local integration testing / private servers.
  if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password ||
      (u.protocol === 'http:' && !['localhost','127.0.0.1'].includes(u.hostname))) {
    throw new Error('Voicey server URL must be HTTPS (or a loopback URL for testing).');
  }
  u.pathname = '/'; u.search = ''; u.hash = '';
  return u;
}
function isLocalIp(ip) { return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1'; }

async function startBridge({
  uiDir = path.join(__dirname, 'ui'),
  serverUrl = DEFAULT_SERVER,
  desktopVersion = '1.0.0',
  port = 0
} = {}) {
  const upstream = sanitizeRemote(serverUrl);
  const assets = path.resolve(uiDir);
  if (!fs.existsSync(path.join(assets, 'index.html'))) throw new Error('Desktop UI is missing. Run npm run sync-ui.');
  let localOrigin = '';
  const browserServer = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    if (!isLocalIp(req.socket.remoteAddress)) return sendError(res, 403, 'Local desktop access only.');
    if (req.headers.host !== new URL(localOrigin).host) return sendError(res, 403, 'Invalid local host.');
    let parsed;
    try { parsed = new URL(req.url, localOrigin); } catch { return sendError(res, 400, 'Bad request URL.'); }
    let uri;
    try { uri = decodeURIComponent(parsed.pathname); } catch { return sendError(res, 400, 'Bad URL encoding.'); }
    if (req.method === 'GET' || req.method === 'HEAD') {
      if (uri === '/' || uri === '/index.html' || ADMIN_PATHS.has(uri)) {
        const admin = ADMIN_PATHS.has(uri);
        try {
          const headers = {'Accept':'application/json', 'User-Agent':`Voicey-Desktop/${desktopVersion}`};
          if (req.headers.cookie) headers.Cookie = req.headers.cookie;
          // Obtain the CSRF token and session cookie from the real Voicey backend.
          const answer = await fetch(new URL('/api?api=session', upstream), {
            method:'GET', headers, signal:AbortSignal.timeout(14000), cache:'no-store'
          });
          const data = await answer.json();
          if (!answer.ok || !data.ok || typeof data.csrf !== 'string') throw new Error('Unable to initialize Voicey session');
          const cookie = normalizeCookies(answer.headers.getSetCookie?.() || answer.headers.get('set-cookie'));
          if (cookie.length) res.setHeader('Set-Cookie', cookie);
          if (admin && !data.user?.is_admin) {
            res.writeHead(302, {'Location':'/', 'Cache-Control':'no-store'});return res.end();
          }
          // Display the active remote server build in the bundled UI. New Render
          // deployments can still prompt an in-app reconnect without a browser refresh.
          let serverBuild = 'unavailable';
          try {
            const version = await fetch(new URL('/version', upstream), {
              signal: AbortSignal.timeout(5500), cache:'no-store'
            });
            const result = await version.json();
            if (result.ok && typeof result.build === 'string') serverBuild = result.build;
          } catch { /* Session is enough to let the desktop interface open. */ }
          const nonce = crypto.randomBytes(16).toString('base64');
          const file = path.join(assets, admin ? 'admin.html' : 'index.html');
          const html = fs.readFileSync(file, 'utf8')
            .replaceAll('__CSP_NONCE__', nonce)
            .replaceAll('__SESSION_CSRF__', JSON.stringify(data.csrf))
            .replaceAll('__BUILD_ID__', JSON.stringify(serverBuild))
            .replaceAll('__ASSET_VERSION__', 'desktop-' + desktopVersion.replace(/[^0-9A-Za-z.\-]/g,''));
          res.setHeader('Content-Security-Policy', [
            "default-src 'self'", "base-uri 'self'", "object-src 'none'", "frame-ancestors 'none'",
            "form-action 'self'", `script-src 'self' 'nonce-${nonce}'`, "style-src 'self' 'unsafe-inline'",
            "img-src 'self' https: data: blob:", "connect-src 'self' https: wss:",
            "font-src 'self' data:", "media-src 'self' blob:"
          ].join('; '));
          res.writeHead(200, {'Content-Type':'text/html; charset=utf-8', 'Cache-Control':'no-store'});
          return res.end(req.method === 'HEAD' ? '' : html);
        } catch (e) {
          const message = String(e.message).replace(/[<>&\x00-\x1f]/g, '');
          res.writeHead(503, {'Content-Type':'text/html; charset=utf-8', 'Cache-Control':'no-store'});
          return res.end(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Voicey — Connection</title><style>html,body{height:100%;margin:0}body{font:16px system-ui;color:#eae7ff;background:#0d1020;display:grid;place-items:center}.panel{max-width:450px;background:#1b1c32;border:1px solid #4e446d;padding:32px;border-radius:20px;text-align:center}h1{margin:4px 0 14px}.panel p{color:#b4afc8;line-height:1.6}button{background:#7856dd;color:white;border:0;padding:13px 26px;border-radius:10px;cursor:pointer}</style><div class="panel"><h1>Voicey is offline</h1><p>Could not reach your Voicey server. Check your internet connection and Render service.</p><p>${message}</p><button onclick="location.reload()">Try again</button></div></html>`);
        }
      }
    }
    if (API_PATHS.has(uri)) return proxyApi(req, res, upstream);
    if (!['GET','HEAD'].includes(req.method)) return sendError(res, 405, 'Method not supported.');
    // All app HTML/JS/CSS/images are shipped locally INSIDE the Windows installer.
    if (uri === '/admin.html' || uri.includes('\0')) return sendError(res, 404, 'Not found.');
    const filename = path.resolve(assets, '.' + uri);
    if (!filename.startsWith(assets + path.sep)) return sendError(res, 404, 'Not found.');
    let info;
    try { info = fs.statSync(filename); } catch { return sendError(res, 404, 'Not found.'); }
    if (!info.isFile()) return sendError(res, 404, 'Not found.');
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filename).toLowerCase()] || 'application/octet-stream',
      'Content-Length': info.size,
      'Cache-Control': /\.(css|js|html)$/i.test(filename) ? 'no-cache' : 'public,max-age=3600'
    });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(filename).pipe(res);
  });
  browserServer.on('upgrade', (req, socket, head) => {
    try {
      if (!isLocalIp(socket.remoteAddress)) return socket.destroy();
      const parsed = new URL(req.url, localOrigin);
      if (parsed.pathname !== '/ws/voice' || req.headers.host !== new URL(localOrigin).host ||
          req.headers.origin !== localOrigin) return socket.destroy();
      tunnelWebSocket(req, socket, head, upstream);
    } catch { socket.destroy(); }
  });
  await new Promise((resolve, reject) => {
    browserServer.once('error', reject);
    browserServer.listen(port, '127.0.0.1', resolve);
  });
  localOrigin = `http://127.0.0.1:${browserServer.address().port}`;
  return {
    origin: localOrigin, server: browserServer,
    close: () => new Promise(resolve => browserServer.close(resolve))
  };
}

function proxyApi(req, res, target) {
  const transport = chooseTransport(target);
  const headers = {...req.headers, host: target.host, origin: target.origin,
    referer: target.origin + '/', 'x-forwarded-proto': 'https'};
  delete headers['proxy-connection']; delete headers['connection'];
  delete headers['sec-fetch-site']; delete headers['sec-fetch-mode'];
  const options = {
    protocol: target.protocol, hostname: target.hostname, port: target.port || undefined,
    method: req.method, path: req.url, headers, timeout: req.url.startsWith('/events/build') ? 0 : 30000
  };
  const request = transport.request(options, upstream => {
    const responseHeaders = {...upstream.headers};
    if (responseHeaders['set-cookie']) responseHeaders['set-cookie'] = normalizeCookies(responseHeaders['set-cookie']);
    delete responseHeaders['strict-transport-security'];
    delete responseHeaders['content-security-policy'];
    delete responseHeaders['content-security-policy-report-only'];
    if (res.destroyed) return upstream.destroy();
    res.writeHead(upstream.statusCode || 502, responseHeaders);
    upstream.pipe(res);
    upstream.on('error', () => res.destroy());
  });
  request.on('timeout', () => request.destroy(new Error('Voicey service timed out.')));
  request.on('error', () => sendError(res, 502, 'Cannot connect to your Voicey server.'));
  req.on('aborted', () => request.destroy());
  req.pipe(request);
}

function tunnelWebSocket(req, localSocket, head, target) {
  const secured = target.protocol === 'https:';
  const port = Number(target.port || (secured ? 443 : 80));
  const upstream = secured
    ? tls.connect({host: target.hostname, port, servername: target.hostname, rejectUnauthorized: true})
    : net.connect({host: target.hostname, port});
  let connected = false;
  const connectEvent = secured ? 'secureConnect' : 'connect';
  upstream.once(connectEvent, () => {
    connected = true;
    const headers = {...req.headers, host:target.host, origin:target.origin, connection:'Upgrade',upgrade:'websocket'};
    delete headers['proxy-connection'];delete headers['x-forwarded-for'];
    const lines = [`GET ${req.url} HTTP/1.1`];
    for (const [name, value] of Object.entries(headers)) {
      if (typeof value === 'string') lines.push(`${name}: ${value}`);
      else if (Array.isArray(value)) for (const item of value) lines.push(`${name}: ${item}`);
    }
    upstream.write(lines.join('\r\n') + '\r\n\r\n');
    if (head?.length) upstream.write(head);
    upstream.pipe(localSocket);
    localSocket.pipe(upstream);
  });
  upstream.on('error', () => localSocket.destroy());
  localSocket.on('error', () => upstream.destroy());
  localSocket.on('close', () => upstream.destroy());
  upstream.on('close', () => localSocket.destroy());
  const guard = setTimeout(() => { if (!connected) upstream.destroy(); }, 15000);
  upstream.once(connectEvent, () => clearTimeout(guard));
  upstream.once('close', () => clearTimeout(guard));
}

module.exports = {startBridge, DEFAULT_SERVER};
