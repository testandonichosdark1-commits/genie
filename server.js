import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { settings, saveSettings, get, put, list, del, uid } from './lib/db.js';
import * as yt from './lib/youtube.js';
import * as pipe from './lib/pipeline.js';
import { STYLES } from './lib/presets.js';
import * as feed from './lib/feed.js';

const PORT = +process.env.PORT || 4317;
const PUB = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.mp4': 'video/mp4', '.png': 'image/png', '.md': 'text/markdown; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.jpg': 'image/jpeg' };
const mask = (s) => ({ ...s, ytApiKey: s.ytApiKey ? '••••' + s.ytApiKey.slice(-4) : '', googleClientSecret: s.googleClientSecret ? '••••' : '', geminiKey: s.geminiKey ? '••••' + s.geminiKey.slice(-4) : '' });

const routes = {
  'GET /api/boot': () => ({ styles: STYLES, settings: mask(settings()), port: PORT }),
  'POST /api/settings': (b) => { for (const k of ['ytApiKey', 'googleClientSecret', 'geminiKey']) if (String(b[k] ?? '').startsWith('••••')) delete b[k]; saveSettings(b); return mask(settings()); },

  // Caçada
  'POST /api/hunt': async (b) => {
    const items = await yt.hunt(b);
    return { items, channels: yt.channelsFromHunt(items) };
  },
  'GET /api/ideas': () => list('ideas'),
  'POST /api/ideas': (b) => { const id = b.id || uid(); return put('ideas', id, { ...b, id }); },
  'DELETE /api/ideas/:id': (_, p) => del('ideas', p.id),

  'GET /api/feed': (b) => feed.state(b.mold),
  'POST /api/feed/refresh': (b) => { feed.refresh(b.mold || ''); return feed.state(b.mold); },

  // Moldes
  'GET /api/skills': () => { const dir = path.join(os.homedir(), '.claude', 'skills');
    try { return fs.readdirSync(dir).map((n) => { try { const t = fs.readFileSync(path.join(dir, n, 'SKILL.md'), 'utf8'); const d = /^description:\s*(.+)$/m.exec(t)?.[1] || ''; return { name: n, description: d.replace(/^["']|["']$/g, '').slice(0, 140) }; } catch { return null; } }).filter(Boolean); } catch { return []; } },
  'GET /api/estilos': () => { const dir = path.join(settings().brollzeroDir, 'channels');
    try { return fs.readdirSync(dir).filter((f) => f.endsWith('.json') && !f.startsWith('_')).map((f) => { let sobre = ''; try { sobre = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))._sobre || ''; } catch {} return { id: f.slice(0, -5), sobre }; }); } catch { return []; } },
  'GET /api/molds': () => list('molds'),
  'POST /api/molds': (b) => { const id = b.id || uid(); return put('molds', id, { ...b, id }); },
  'DELETE /api/molds/:id': (_, p) => del('molds', p.id),

  // Produção
  'GET /api/jobs': () => list('jobs').map(({ log, ...j }) => ({ ...j, logTail: (log || '').slice(-600), progress: pipe.progressOf(j) })),
  'POST /api/jobs': (b) => (b.ideas || [b.idea]).map((idea) => pipe.enqueue(b.moldId, idea)).map((j) => j.id),
  'POST /api/jobs/:id/start': (_, p) => { const j = get('jobs', p.id); if (j.status === 'ready') { j.status = 'queued'; put('jobs', j.id, j); pipe.tick(); } return { id: j.id }; },
  'POST /api/jobs/start-all': () => { for (const j of list('jobs')) if (j.status === 'ready') { j.status = 'queued'; put('jobs', j.id, j); } pipe.tick(); return { ok: true }; },
  'POST /api/jobs/:id/posted': (b, p) => { const j = get('jobs', p.id); j.posted = b.done === false ? null : { manual: true, at: Date.now(), ...(j.posted || {}) }; return put('jobs', j.id, j); },
  'POST /api/jobs/:id/cleanup': (_, p) => ({ freed: pipe.cleanup(get('jobs', p.id)) }),
  'GET /api/jobs/:id/detail': (_, p) => { const j = get('jobs', p.id); const rd = (f) => { try { return fs.readFileSync(path.join(j.dir, f), 'utf8'); } catch { return ''; } };
    return { id: j.id, title: j.title, description: j.meta?.description || '', tags: j.meta?.tags || [], thumbPrompt: rd('thumb_prompt.txt'), thumbMd: rd('thumbnail.md'), hasThumb: !!(j.thumb && fs.existsSync(j.thumb)), hasVideo: !!(j.video && fs.existsSync(j.video)), cleaned: j.cleaned || null, posted: !!j.posted }; },
  'POST /api/jobs/:id/thumb': async (_, p) => { const j = get('jobs', p.id); await pipe.genThumb(j); return { ok: true }; },
  'POST /api/jobs/:id/retry': (_, p) => { const j = get('jobs', p.id); j.status = 'queued'; j.error = null; put('jobs', j.id, j); pipe.tick(); return { id: j.id }; },
  'DELETE /api/jobs/:id': (_, p) => del('jobs', p.id),
  'GET /api/jobs/:id': (_, p) => get('jobs', p.id),

  // Upload
  'GET /api/channels': () => list('channels').map(({ access, refresh, exp, ...c }) => c),
  'GET /api/auth/start': () => ({ url: yt.authUrl(PORT) }),
  'DELETE /api/channels/:id': (_, p) => del('channels', p.id),
  'GET /api/uploads': () => list('uploads'),
  'POST /api/uploads/schedule': (b) => {
    // Distribui os vídeos: perDay por dia, a partir de startDate, nas horas informadas.
    const hours = (b.hours || '10,15,20').split(',').map((h) => +h.trim()).filter((h) => h >= 0 && h < 24);
    const per = Math.max(1, +b.perDay || hours.length || 1);
    const day0 = new Date(b.startDate + 'T00:00:00');
    return b.jobIds.map((jobId, i) => {
      const d = new Date(day0); d.setDate(d.getDate() + Math.floor(i / per));
      d.setHours(hours[i % per % hours.length] ?? 12, 0, 0, 0);
      const id = uid(); return put('uploads', id, { id, jobId, channelId: b.channelId, publishAt: d.toISOString(), status: 'scheduled' });
    });
  },
  'DELETE /api/uploads/:id': (_, p) => del('uploads', p.id),
  'POST /api/uploads/:id/send': async (_, p) => {
    const u = get('uploads', p.id), job = get('jobs', u.jobId), ch = get('channels', u.channelId);
    if (!ch) throw new Error('Canal não conectado.');
    const sent = list('uploads').filter((x) => x.channelId === u.channelId && x.status === 'sent' && x.sentAt > Date.now() - 864e5).length;
    if (sent >= settings().uploadsPerDay) throw new Error(`Limite de ${settings().uploadsPerDay} uploads/24h atingido (ajuste em Configurações).`);
    u.status = 'sending'; put('uploads', u.id, u);
    try {
      const v = await yt.upload(ch, { file: job.video, title: job.title, description: job.meta?.description || '', tags: job.meta?.tags || [], publishAt: u.publishAt, thumb: job.thumb });
      Object.assign(u, { status: 'sent', sentAt: Date.now(), url: `https://youtu.be/${v.id}`, error: v.thumbError || null });
    } catch (e) { Object.assign(u, { status: 'error', error: e.message }); }
    return put('uploads', u.id, u);
  },

  // Rede de canais
  'GET /api/network': () => networkList(),
  'POST /api/network/refresh': () => refreshNetwork(),
  'POST /api/watch': async (b) => { const c = await yt.resolveChannel(b.url); put('watch', c.id, { id: c.id, title: c.snippet.title, thumb: c.snippet.thumbnails?.default?.url, added: Date.now() }); return refreshNetwork(); },
  'DELETE /api/watch/:id': (_, p) => { del('watch', p.id); del('network', p.id); return { ok: true }; },

  // Painel
  'GET /api/dashboard': async () => {
    const rows = [];
    for (const ch of list('channels')) {
      let s = {}; try { s = await yt.channelStats(ch); } catch (e) { s = { err: e.message }; }
      const rev = list('revenue').filter((r) => r.channelId === ch.id);
      const sum = (k) => rev.filter((r) => r.kind === k).reduce((a, r) => a + r.amount, 0);
      rows.push({ id: ch.id, title: ch.title, thumb: ch.thumb, ...s, sales: sum('venda'), deals: sum('parceria') });
    }
    return { rows, revenue: list('revenue') };
  },
  'POST /api/revenue': (b) => { const id = uid(); return put('revenue', id, { id, date: new Date().toISOString().slice(0, 10), ...b, amount: +b.amount }); },
  'DELETE /api/revenue/:id': (_, p) => del('revenue', p.id),
};

const networkList = () => [
  ...list('channels').map((c) => get('network', c.id) || { id: c.id, title: c.title, thumb: c.thumb, videos: [], updated: null }),
  ...list('watch').map((c) => get('network', c.id) || { id: c.id, title: c.title, thumb: c.thumb, videos: [], updated: null, watched: true }),
];
const norm = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9à-ú]+/g, ' ').trim();
/** Marca como "Postado" os vídeos prontos cujo título aparece num canal da rede (e atualiza as views). */
function matchPosted() {
  const all = list('network').flatMap((n) => (n.videos || []).map((v) => ({ ...v, channelId: n.id, channel: n.title })));
  for (const j of list('jobs')) {
    if (j.status !== 'done') continue;
    const a = norm(j.title); if (!a) continue;
    const v = all.find((x) => !x.scheduled && (norm(x.title) === a || (a.length > 25 && (norm(x.title).startsWith(a) || a.startsWith(norm(x.title))))));
    if (v) { j.posted = { ...(j.posted || {}), videoId: v.id, channelId: v.channelId, channel: v.channel, publishedAt: v.published, views: v.views, thumb: v.thumb, url: 'https://youtu.be/' + v.id, checked: Date.now() }; put('jobs', j.id, j); }
  }
}
let refreshing = null;
function refreshNetwork() {
  return refreshing ||= (async () => {
    try {
      const out = [];
      for (const ch of list('channels')) {
        try { out.push(put('network', ch.id, await yt.channelVideos(ch))); }
        catch (e) { out.push({ ...(get('network', ch.id) || { id: ch.id, title: ch.title, thumb: ch.thumb, videos: [] }), error: e.message }); }
      }
      for (const w of list('watch')) {
        try { out.push(put('network', w.id, await yt.publicChannelVideos(w.id))); }
        catch (e) { out.push({ ...(get('network', w.id) || { id: w.id, title: w.title, thumb: w.thumb, videos: [], watched: true }), error: e.message }); }
      }
      matchPosted();
      return out;
    } finally { refreshing = null; }
  })();
}
setInterval(() => { if (settings().ytApiKey && (list('watch').length || list('channels').length)) refreshNetwork().catch(() => {}); }, 30 * 60e3);

function match(method, url) {
  for (const key of Object.keys(routes)) {
    const [m, pat] = key.split(' '); if (m !== method) continue;
    const a = pat.split('/'), b = url.split('/'); if (a.length !== b.length) continue;
    const params = {}; if (a.every((s, i) => s.startsWith(':') ? (params[s.slice(1)] = decodeURIComponent(b[i]), true) : s === b[i])) return [routes[key], params];
  }
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x'); const send = (c, body, type = 'application/json') => { res.writeHead(c, { 'content-type': type, 'cache-control': 'no-store' }); res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)); };
  try {
    if (url.pathname === '/auth/google/callback') {
      if (url.searchParams.get('error')) return send(400, 'Login cancelado: ' + url.searchParams.get('error'), 'text/plain; charset=utf-8');
      const ch = await yt.finishAuth(url.searchParams.get('code'), PORT);
      return send(200, `<meta charset=utf-8><body style="font:16px system-ui;background:#0b0b10;color:#eee;padding:40px">Canal <b>${ch.title}</b> conectado. Pode fechar esta janela.<script>setTimeout(()=>close(),1500)</script>`, 'text/html; charset=utf-8');
    }
    if (url.pathname.startsWith('/api/')) {
      let body = ''; for await (const c of req) body += c;
      const m = match(req.method, url.pathname);
      if (!m) return send(404, { error: 'rota não encontrada' });
      const data = body ? JSON.parse(body) : (req.method === 'GET' ? Object.fromEntries(url.searchParams) : {});
      return send(200, (await m[0](data, m[1])) ?? { ok: true });
    }
    if (url.pathname.startsWith('/media/')) { // serve vídeo/thumb de um job
      const [, , id, kind] = url.pathname.split('/'); const j = get('jobs', id); const f = j && ({ video: j.video, thumb: j.thumb, thumbmd: path.join(j.dir, 'thumbnail.md'), prompt: path.join(j.dir, 'thumb_prompt.txt'), roteiro: path.join(j.dir, 'roteiro.txt') }[kind]);
      if (url.searchParams.get('dl')) res.setHeader('content-disposition', `attachment; filename="${path.basename(f || 'arquivo')}"`);
      if (!f || !fs.existsSync(f)) return send(404, 'sem arquivo', 'text/plain');
      const size = fs.statSync(f).size, range = req.headers.range;
      if (range) { const [s, e] = range.replace('bytes=', '').split('-'); const start = +s, end = e ? +e : size - 1;
        res.writeHead(206, { 'content-range': `bytes ${start}-${end}/${size}`, 'accept-ranges': 'bytes', 'content-length': end - start + 1, 'content-type': MIME[path.extname(f)] });
        return fs.createReadStream(f, { start, end }).pipe(res); }
      res.writeHead(200, { 'content-length': size, 'accept-ranges': 'bytes', 'content-type': MIME[path.extname(f)] }); return fs.createReadStream(f).pipe(res);
    }
    const f = path.join(PUB, url.pathname === '/' ? 'index.html' : url.pathname);
    if (!f.startsWith(PUB) || !fs.existsSync(f)) return send(404, 'not found', 'text/plain');
    send(200, fs.readFileSync(f), MIME[path.extname(f)] || 'application/octet-stream');
  } catch (e) { send(500, { error: e.message }); }
}).listen(PORT, '127.0.0.1', () => { console.log(`Genie local rodando em http://localhost:${PORT}`); pipe.recover(); });
