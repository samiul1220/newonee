// NovaCart server: serves the store + a secure AI try-on endpoint.
// The API key stays here on the server and is never sent to the browser.
const express = require('express'), fs = require('fs'), path = require('path');

// tiny .env loader (no extra dependency)
try { for (const l of fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\r?\n/)) {
  const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/); if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
} } catch (e) {}

const PORT = +process.env.PORT || 3000;
const KEY = process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'paste_your_key_here' ? process.env.GEMINI_API_KEY : '';
const MODEL = process.env.GEMINI_MODEL || 'gemini-3.1-flash-image';
const BASE = process.env.GEMINI_BASE || 'https://generativelanguage.googleapis.com/v1beta';
const LIMIT = +process.env.TRYON_LIMIT_PER_HOUR || 10;
const MIME_EXT = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };
const ALLOWED_HOSTS = ['images.unsplash.com'];

const app = express();
app.disable('x-powered-by');
// allow Live Server / localhost pages to call this API during development
app.use((req, res, next) => {
  const o = req.headers.origin;
  if (o && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o)) {
    res.setHeader('Access-Control-Allow-Origin', o);
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
app.use(express.json({ limit: '12mb' }));

const fail = (status, error) => Object.assign(new Error(error), { status });
const hits = new Map();
function limited(ip) {
  const now = Date.now(), list = (hits.get(ip) || []).filter(t => now - t < 3600e3);
  if (list.length >= LIMIT) { hits.set(ip, list); return true; }
  list.push(now); hits.set(ip, list); return false;
}
function parseDataUrl(s) {
  const m = typeof s === 'string' && s.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!m) throw fail(400, 'Invalid image.');
  return { mime: m[1], data: m[2] };
}
async function loadGarment(src) {
  if (typeof src !== 'string') throw fail(400, 'Missing item image.');
  if (src.startsWith('data:')) return parseDataUrl(src);
  if (/^https:\/\//i.test(src)) {
    let u; try { u = new URL(src); } catch (e) { throw fail(400, 'Bad item image URL.'); }
    if (!ALLOWED_HOSTS.includes(u.hostname)) throw fail(400, 'Item image host is not allowed.');
    const r = await fetch(u); if (!r.ok) throw fail(502, 'Could not load the item image.');
    const buf = Buffer.from(await r.arrayBuffer()); if (buf.length > 8e6) throw fail(400, 'Item image too large.');
    const mime = (r.headers.get('content-type') || 'image/jpeg').split(';')[0];
    if (!/^image\/(png|jpeg|webp)$/.test(mime)) throw fail(400, 'Unsupported item image type.');
    return { mime, data: buf.toString('base64') };
  }
  const full = path.resolve(__dirname, src.replace(/^\/+/, '')), root = path.join(__dirname, 'assets') + path.sep;
  if (!full.startsWith(root) || !MIME_EXT[path.extname(full).toLowerCase()] || !fs.existsSync(full)) throw fail(400, 'Item image not found.');
  return { mime: MIME_EXT[path.extname(full).toLowerCase()], data: fs.readFileSync(full).toString('base64') };
}
const clean = s => String(s || 'clothing').replace(/[^\w &'-]/g, '').slice(0, 60) || 'clothing';

app.get('/api/health', (req, res) => res.json({ ok: true, ai: !!KEY, model: MODEL }));

app.post('/api/tryon', async (req, res) => {
  try {
    if (!KEY) throw fail(503, 'AI is not set up yet. Add GEMINI_API_KEY to the .env file and restart the server.');
    if (limited(req.ip)) throw fail(429, 'Try-on limit reached for now. Please try again in an hour.');
    const person = parseDataUrl(req.body.person);
    const items = Array.isArray(req.body.items) ? req.body.items.slice(0, 3) : [];
    if (!items.length) throw fail(400, 'Pick at least one item.');
    const garments = []; for (const it of items) garments.push({ ...(await loadGarment(it.src)), name: clean(it.name), cat: clean(it.cat) });

    const list = garments.map((g, i) => `Image ${i + 2}: ${g.name} (${g.cat})`).join('; ');
    const prompt = `You are a virtual try-on system. Image 1 is a photo of a customer. ${list}. ` +
      `Create ONE photorealistic photo of the SAME person from image 1 wearing ALL of the listed items. ` +
      `Keep the person's face, skin tone, hair, body shape, pose, framing and background exactly the same. ` +
      `Change only the clothing or accessories: match each item's color, pattern, cut and length, with realistic fit, fabric drape, folds, shadows and lighting. ` +
      `If an item image shows a model or mannequin, copy only the item, not the model. Output only the final image.`;
    const parts = [{ text: prompt }, { inlineData: { mimeType: person.mime, data: person.data } },
      ...garments.map(g => ({ inlineData: { mimeType: g.mime, data: g.data } }))];

    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 120000);
    let r, j;
    try {
      r = await fetch(`${BASE}/models/${encodeURIComponent(MODEL)}:generateContent`, {
        method: 'POST', signal: ctl.signal,
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': KEY },
        body: JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig: { responseModalities: ['TEXT', 'IMAGE'] } })
      });
      j = await r.json().catch(() => ({}));
    } catch (e) { throw fail(504, e.name === 'AbortError' ? 'The AI took too long. Please try again.' : 'Could not reach the AI service.'); }
    finally { clearTimeout(timer); }

    if (!r.ok) {
      console.error('Gemini error', r.status, JSON.stringify(j.error || j).slice(0, 400));
      if (r.status === 429) throw fail(429, 'AI quota reached. Image models usually need a billing-enabled Google key.');
      if (r.status === 400 || r.status === 403) throw fail(502, 'The AI service rejected the request. Check your API key and model name.');
      throw fail(502, 'The AI service had a problem. Please try again.');
    }
    const outParts = (j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts) || [];
    const img = outParts.map(p => p.inlineData || p.inline_data).find(Boolean);
    if (!img) {
      const txt = outParts.map(p => p.text).filter(Boolean).join(' ').slice(0, 160);
      throw fail(422, j.promptFeedback && j.promptFeedback.blockReason ? 'The AI could not use this photo. Try a different one.' : `The AI did not return an image.${txt ? ' ' + txt : ''}`);
    }
    res.json({ image: `data:${img.mimeType || img.mime_type || 'image/png'};base64,${img.data}` });
  } catch (e) {
    res.status(e.status || 500).json({ error: e.status ? e.message : 'Something went wrong.' });
    if (!e.status) console.error(e);
  }
});

// serve only the public site files (never server.js, .env, package.json)
const serve = express.static(__dirname, { extensions: ['html'], dotfiles: 'deny' });
app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  let p; try { p = decodeURIComponent(req.path); } catch (e) { return next(); }
  const ok = p === '/' || /^\/[a-z0-9-]+\.html$/.test(p) || (/^\/assets\/[\w\-./]+$/.test(p) && !p.includes('..'));
  return ok ? serve(req, res, next) : next();
});
app.use((req, res) => res.status(404).send('Not found'));

app.listen(PORT, () => console.log(`NovaCart running at http://localhost:${PORT}  (AI try-on: ${KEY ? 'ON, model ' + MODEL : 'OFF - add GEMINI_API_KEY to .env'})`));
