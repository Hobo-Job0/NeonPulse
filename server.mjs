import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SONGS_DIR = path.join(__dirname, 'songs');
const PORT = Number(process.env.PORT || 3000);
const MAX_UPLOAD_BYTES = 100 * 1024 * 1024; // 100 MB safety cap per uploaded stem/audio file

// Explicit allowlist of public files/folders served over HTTP (blocks .git, .agents, scripts, bridge, etc.)
const PUBLIC_ROOT_FILES = new Set(['index.html', 'styles.css', 'manifest.webmanifest', 'sw.js']);
const PUBLIC_ROOT_DIRS = new Set(['src', 'assets', 'songs']);

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.m4a': 'audio/mp4',
};

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-cache',
  });
  res.end(body);
}

function isPathInside(parentDir, targetPath) {
  const rel = path.relative(parentDir, targetPath);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function sanitizeId(raw) {
  const cleaned = String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return cleaned || `track-${Date.now()}`;
}

function sanitizeFilename(raw) {
  const base = path.basename(String(raw || 'audio.mp3'));
  const ext = path.extname(base).toLowerCase().replace(/[^.a-z0-9]/g, '') || '.mp3';
  const stem = path
    .basename(base, path.extname(base))
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64) || 'stem';
  return `${stem}${ext}`;
}

function readJsonBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(new Error('Invalid JSON payload'));
      }
    });
    req.on('error', reject);
  });
}

async function listSavedSongs() {
  try {
    await fsp.mkdir(SONGS_DIR, { recursive: true });
    const entries = await fsp.readdir(SONGS_DIR, { withFileTypes: true });
    const songs = [];

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const metaPath = path.join(SONGS_DIR, entry.name, 'meta.json');
      try {
        const raw = await fsp.readFile(metaPath, 'utf8');
        const meta = JSON.parse(raw);
        if (meta && meta.id) {
          songs.push(meta);
        }
      } catch {
        // Skip incomplete or non-track directories
      }
    }

    songs.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    return songs;
  } catch {
    return [];
  }
}

async function handleApiRequest(req, res, urlPath) {
  // GET /api/songs -> list all saved custom tracks in songs/
  if (req.method === 'GET' && urlPath === '/api/songs') {
    const songs = await listSavedSongs();
    sendJson(res, 200, { songs });
    return true;
  }

  // POST /api/songs -> create folder & save track metadata
  if (req.method === 'POST' && urlPath === '/api/songs') {
    try {
      const body = await readJsonBody(req);
      const safeId = sanitizeId(body.id || body.title);
      const songDir = path.join(SONGS_DIR, safeId);
      if (!isPathInside(SONGS_DIR, songDir)) {
        sendJson(res, 403, { ok: false, error: 'Forbidden' });
        return true;
      }
      await fsp.mkdir(songDir, { recursive: true });

      const files = Array.isArray(body.files)
        ? body.files.slice(0, 4).map((f) => (f ? sanitizeFilename(f) : null))
        : [null, null, null, null];

      const meta = {
        id: safeId,
        title: String(body.title || 'CUSTOM TRACK').slice(0, 48),
        artist: String(body.artist || 'CUSTOM 4-STEM MIX').slice(0, 48),
        bpm: Number(body.bpm) || 120,
        duration: Number(body.duration) || 0,
        isSingleMix: Boolean(body.isSingleMix),
        slotNames: Array.isArray(body.slotNames) ? body.slotNames.slice(0, 4) : ['—', '—', '—', '—'],
        files,
        createdAt: Date.now(),
      };

      await fsp.writeFile(path.join(songDir, 'meta.json'), JSON.stringify(meta, null, 2), 'utf8');
      sendJson(res, 200, { ok: true, id: safeId, meta });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err.message });
    }
    return true;
  }

  // PUT /api/songs/:id/file/:filename -> stream raw audio stem/track file to disk (with size cap)
  const putMatch = urlPath.match(/^\/api\/songs\/([^/]+)\/file\/([^/]+)$/);
  if (req.method === 'PUT' && putMatch) {
    let destPath = null;
    try {
      const safeId = sanitizeId(decodeURIComponent(putMatch[1]));
      const safeFile = sanitizeFilename(decodeURIComponent(putMatch[2]));
      const songDir = path.join(SONGS_DIR, safeId);
      if (!isPathInside(SONGS_DIR, songDir)) {
        sendJson(res, 403, { ok: false, error: 'Forbidden' });
        return true;
      }
      await fsp.mkdir(songDir, { recursive: true });
      destPath = path.join(songDir, safeFile);
      if (!isPathInside(songDir, destPath)) {
        sendJson(res, 403, { ok: false, error: 'Forbidden' });
        return true;
      }

      await new Promise((resolve, reject) => {
        const ws = fs.createWriteStream(destPath);
        let received = 0;
        let failed = false;

        const fail = (err) => {
          if (failed) return;
          failed = true;
          ws.destroy();
          reject(err);
        };

        req.on('data', (chunk) => {
          received += chunk.length;
          if (received > MAX_UPLOAD_BYTES) {
            req.destroy();
            fail(new Error('Uploaded audio file exceeds 100 MB limit'));
            return;
          }
          if (!ws.write(chunk)) {
            req.pause();
            ws.once('drain', () => req.resume());
          }
        });
        req.on('end', () => {
          if (!failed) ws.end();
        });
        ws.on('finish', () => {
          if (!failed) resolve();
        });
        ws.on('error', fail);
        req.on('error', fail);
      });

      sendJson(res, 200, { ok: true, file: safeFile, url: `/songs/${safeId}/${encodeURIComponent(safeFile)}` });
    } catch (err) {
      if (destPath) {
        await fsp.rm(destPath, { force: true }).catch(() => {});
      }
      const status = err.message.includes('100 MB') ? 413 : 500;
      sendJson(res, status, { ok: false, error: err.message });
    }
    return true;
  }

  // DELETE /api/songs/:id -> remove saved song folder from songs/
  const delMatch = urlPath.match(/^\/api\/songs\/([^/]+)$/);
  if (req.method === 'DELETE' && delMatch) {
    try {
      const safeId = sanitizeId(decodeURIComponent(delMatch[1]));
      const songDir = path.join(SONGS_DIR, safeId);
      if (!isPathInside(SONGS_DIR, songDir)) {
        sendJson(res, 403, { ok: false, error: 'Forbidden' });
        return true;
      }
      await fsp.rm(songDir, { recursive: true, force: true });
      sendJson(res, 200, { ok: true, id: safeId });
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err.message });
    }
    return true;
  }

  return false;
}

const server = http.createServer(async (req, res) => {
  const urlPath = (req.url || '/').split('?')[0];

  if (urlPath.startsWith('/api/')) {
    const handled = await handleApiRequest(req, res, urlPath);
    if (!handled) {
      sendJson(res, 404, { ok: false, error: 'Unknown API endpoint' });
    }
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain' });
    res.end('Method Not Allowed');
    return;
  }

  let relativePath;
  try {
    relativePath = decodeURIComponent(urlPath === '/' ? '/index.html' : urlPath);
  } catch {
    res.writeHead(400, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain' });
    res.end('Bad request');
    return;
  }

  // Prevent directory traversal, hidden dotfiles (.git, .agents, .venv), and non-public root files
  const safePath = path.normalize(relativePath).replace(/^(\.\.(\/|\\|$))+/, '').replace(/^[/\\]+/, '');
  const segments = safePath.split(/[/\\]+/).filter(Boolean);
  const hasHiddenSegment = segments.some((seg) => seg.startsWith('.'));
  const isAllowedRoot =
    (segments.length === 1 && PUBLIC_ROOT_FILES.has(segments[0])) ||
    (segments.length >= 2 && PUBLIC_ROOT_DIRS.has(segments[0]));

  const fullPath = path.join(__dirname, safePath);
  if (hasHiddenSegment || !isAllowedRoot || !isPathInside(__dirname, fullPath)) {
    res.writeHead(403, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain' });
    res.end('Forbidden');
    return;
  }

  fs.stat(fullPath, (err, stats) => {
    if (err || !stats.isFile()) {
      res.writeHead(404, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain' });
      res.end('Not found');
      return;
    }

    const ext = path.extname(fullPath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'Content-Type': contentType,
      'Cache-Control': 'no-cache',
    });

    if (req.method === 'HEAD') {
      res.end();
      return;
    }

    const stream = fs.createReadStream(fullPath);
    stream.on('error', () => {
      if (!res.headersSent) {
        res.writeHead(500, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain' });
      }
      res.end();
    });
    stream.pipe(res);
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`\n  ⚡ NEONPULSE 2 running at:`);
  console.log(`     http://localhost:${PORT}\n`);
  console.log(`  Saved custom songs folder: ${SONGS_DIR}`);
  console.log(`  Press Ctrl+C to stop.\n`);
});
