// YouTube Data API v3 (caçada de outliers) + OAuth + upload + métricas.
import fs from 'node:fs';
import { settings, get, put, list, uid } from './db.js';

const API = 'https://www.googleapis.com/youtube/v3';
const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const chunk = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
const isoSecs = (d) => { const m = /PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/.exec(d || ''); return m ? (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0) : 0; };

async function yt(path, params) {
  const key = settings().ytApiKey;
  if (!key) throw new Error('Configure a YouTube API Key em Configurações.');
  const u = new URL(API + path);
  Object.entries({ ...params, key }).forEach(([k, v]) => v !== undefined && v !== '' && u.searchParams.set(k, v));
  const r = await fetch(u);
  const j = await r.json();
  if (!r.ok) throw new Error(j.error?.message || `YouTube API ${r.status}`);
  return j;
}

/** Caçada: busca vídeos de um nicho e calcula o multiplicador de outlier
 *  = views do vídeo / mediana das views dos últimos uploads do mesmo canal. */
export async function hunt({ query, kind = 'long', days = 90, lang = '', minMultiplier = 3, maxSubs = 0 }) {
  const after = new Date(Date.now() - days * 864e5).toISOString();
  const s = await yt('/search', {
    part: 'snippet', q: query, type: 'video', order: 'viewCount', maxResults: 50,
    publishedAfter: after, relevanceLanguage: lang, videoDuration: kind === 'short' ? 'short' : 'any',
  });
  const ids = s.items.map((i) => i.id.videoId);
  const vids = [];
  for (const c of chunk(ids, 50)) vids.push(...(await yt('/videos', { part: 'snippet,statistics,contentDetails', id: c.join(',') })).items);
  let items = vids.map((v) => ({
    id: v.id, title: v.snippet.title, channelId: v.snippet.channelId, channel: v.snippet.channelTitle,
    published: v.snippet.publishedAt, views: +v.statistics.viewCount || 0, secs: isoSecs(v.contentDetails.duration),
    thumb: v.snippet.thumbnails?.medium?.url || v.snippet.thumbnails?.default?.url,
  }));
  items = items.filter((v) => (kind === 'short' ? v.secs <= 60 : v.secs > 60));

  const chIds = [...new Set(items.map((v) => v.channelId))];
  const chInfo = {};
  for (const c of chunk(chIds, 50)) {
    for (const ch of (await yt('/channels', { part: 'statistics,contentDetails,snippet', id: c.join(',') })).items)
      chInfo[ch.id] = { subs: +ch.statistics.subscriberCount || 0, uploads: ch.contentDetails.relatedPlaylists.uploads, created: ch.snippet.publishedAt };
  }
  // mediana dos últimos 20 uploads por canal (1 unidade de cota por canal + 1 por lote)
  const base = {};
  await Promise.all(chIds.slice(0, 25).map(async (id) => {
    try {
      const pl = await yt('/playlistItems', { part: 'contentDetails', playlistId: chInfo[id].uploads, maxResults: 20 });
      const vs = await yt('/videos', { part: 'statistics', id: pl.items.map((i) => i.contentDetails.videoId).join(',') });
      base[id] = vs.items.map((v) => ({ id: v.id, views: +v.statistics.viewCount || 0 }));
    } catch { /* canal sem uploads públicos */ }
  }));
  items = items.map((v) => {
    const others = (base[v.channelId] || []).filter((x) => x.id !== v.id).map((x) => x.views);
    const ref = median(others) || chInfo[v.channelId]?.subs || 1;
    return { ...v, subs: chInfo[v.channelId]?.subs ?? 0, baseline: Math.round(ref), multiplier: +(v.views / Math.max(ref, 1)).toFixed(1) };
  }).filter((v) => v.multiplier >= minMultiplier && (!maxSubs || v.subs <= maxSubs))
    .sort((a, b) => b.multiplier - a.multiplier);
  return items;
}

/** Canais em alta: agrupa os outliers por canal. */
export function channelsFromHunt(items) {
  const m = new Map();
  for (const v of items) {
    const c = m.get(v.channelId) || { channelId: v.channelId, channel: v.channel, subs: v.subs, hits: 0, best: 0, titles: [] };
    c.hits++; c.best = Math.max(c.best, v.multiplier); c.titles.push(v.title); m.set(v.channelId, c);
  }
  return [...m.values()].sort((a, b) => b.hits - a.hits || b.best - a.best);
}

export async function transcript(videoId) {
  // Usa yt-dlp (já instalado) para legendas automáticas.
  const { execFile } = await import('node:child_process');
  const os = await import('node:os'); const path = await import('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'genie-sub-'));
  await new Promise((res) => execFile('yt-dlp', ['--skip-download', '--write-auto-subs', '--write-subs', '--sub-langs', 'en.*,pt.*', '--sub-format', 'vtt', '-o', path.join(dir, 's'), `https://youtu.be/${videoId}`], () => res()));
  const f = fs.readdirSync(dir).find((n) => n.endsWith('.vtt'));
  if (!f) return '';
  const txt = fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter((l) => l && !/-->|WEBVTT|Kind:|Language:/.test(l)).map((l) => l.replace(/<[^>]+>/g, '')).join(' ');
  return txt.replace(/\s+/g, ' ').split(/(?<=[.!?]) /).filter((x, i, a) => x !== a[i - 1]).join(' ').slice(0, 30000);
}

// ---------- OAuth (um login por canal, em janela do navegador) ----------
const SCOPES = ['https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/youtube',
  'https://www.googleapis.com/auth/yt-analytics.readonly', 'https://www.googleapis.com/auth/yt-analytics-monetary.readonly'];
export const redirectUri = (port) => `http://localhost:${port}/auth/google/callback`;

export function authUrl(port) {
  const { googleClientId } = settings();
  if (!googleClientId) throw new Error('Configure o Google Client ID em Configurações.');
  const u = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  Object.entries({ client_id: googleClientId, redirect_uri: redirectUri(port), response_type: 'code', access_type: 'offline', prompt: 'consent select_account', scope: SCOPES.join(' ') })
    .forEach(([k, v]) => u.searchParams.set(k, v));
  return u.toString();
}
async function tokenReq(body) {
  const { googleClientId, googleClientSecret } = settings();
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: googleClientId, client_secret: googleClientSecret, ...body }),
  });
  const j = await r.json(); if (!r.ok) throw new Error(j.error_description || j.error); return j;
}
export async function finishAuth(code, port) {
  const t = await tokenReq({ code, grant_type: 'authorization_code', redirect_uri: redirectUri(port) });
  const me = await fetch(`${API}/channels?part=snippet,statistics&mine=true`, { headers: { authorization: `Bearer ${t.access_token}` } }).then((r) => r.json());
  const ch = me.items?.[0]; if (!ch) throw new Error('Nenhum canal do YouTube nessa conta.');
  const prev = get('channels', ch.id) || {};
  const rec = { ...prev, id: ch.id, title: ch.snippet.title, thumb: ch.snippet.thumbnails?.default?.url,
    refresh: t.refresh_token || prev.refresh, access: t.access_token, exp: Date.now() + t.expires_in * 1000 - 60000 };
  put('channels', ch.id, rec); return rec;
}
async function token(ch) {
  if (ch.access && ch.exp > Date.now()) return ch.access;
  const t = await tokenReq({ refresh_token: ch.refresh, grant_type: 'refresh_token' });
  put('channels', ch.id, { ...ch, access: t.access_token, exp: Date.now() + t.expires_in * 1000 - 60000 });
  return t.access_token;
}
const authed = async (ch, url, opt = {}) => {
  const r = await fetch(url, { ...opt, headers: { ...(opt.headers || {}), authorization: `Bearer ${await token(ch)}` } });
  if (!r.ok && !opt.raw) { const j = await r.json().catch(() => ({})); throw new Error(j.error?.message || `HTTP ${r.status}`); }
  return r;
};

// ---------- Upload (resumable) ----------
export async function upload(ch, { file, title, description, tags = [], publishAt, thumb, categoryId = '22', madeForKids = false }) {
  const meta = { snippet: { title: title.slice(0, 100), description, tags, categoryId },
    status: { privacyStatus: publishAt ? 'private' : 'public', selfDeclaredMadeForKids: madeForKids, containsSyntheticMedia: true, ...(publishAt ? { publishAt } : {}) } };
  const size = fs.statSync(file).size;
  const init = await authed(ch, 'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', {
    method: 'POST', body: JSON.stringify(meta),
    headers: { 'content-type': 'application/json; charset=UTF-8', 'x-upload-content-length': size, 'x-upload-content-type': 'video/mp4' } });
  const loc = init.headers.get('location');
  const put_ = await authed(ch, loc, { method: 'PUT', body: fs.createReadStream(file), duplex: 'half', headers: { 'content-length': size, 'content-type': 'video/mp4' } });
  const v = await put_.json();
  if (thumb && fs.existsSync(thumb)) {
    try { await authed(ch, `https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${v.id}`, { method: 'POST', body: fs.readFileSync(thumb), headers: { 'content-type': thumb.endsWith('.png') ? 'image/png' : 'image/jpeg' } }); } catch (e) { v.thumbError = e.message; }
  }
  return v;
}

// ---------- Painel ----------
export async function channelStats(ch, days = 28) {
  const me = await authed(ch, `${API}/channels?part=statistics&mine=true`).then((r) => r.json());
  const st = me.items?.[0]?.statistics || {};
  const out = { views: +st.viewCount || 0, subs: +st.subscriberCount || 0, videos: +st.videoCount || 0, views28: null, adsense28: null, subs28: null };
  const end = new Date().toISOString().slice(0, 10), start = new Date(Date.now() - days * 864e5).toISOString().slice(0, 10);
  const q = (metrics) => `https://youtubeanalytics.googleapis.com/v2/reports?ids=channel==MINE&startDate=${start}&endDate=${end}&metrics=${metrics}`;
  try { const r = await authed(ch, q('views,subscribersGained')).then((x) => x.json()); out.views28 = r.rows?.[0]?.[0] ?? 0; out.subs28 = r.rows?.[0]?.[1] ?? 0; } catch (e) { out.err = e.message; }
  try { const r = await authed(ch, q('estimatedRevenue')).then((x) => x.json()); out.adsense28 = r.rows?.[0]?.[0] ?? 0; } catch { /* sem monetização */ }
  return out;
}

// ---------- Rede de canais: todos os vídeos de um canal conectado ----------
export async function channelVideos(ch, max = 300) {
  const me = await authed(ch, `${API}/channels?part=statistics,contentDetails,snippet&mine=true`).then((r) => r.json());
  const c = me.items?.[0]; if (!c) throw new Error('Canal não encontrado nesta conta.');
  const ids = []; let pageToken = '';
  do {
    const u = `${API}/playlistItems?part=contentDetails&maxResults=50&playlistId=${c.contentDetails.relatedPlaylists.uploads}${pageToken ? '&pageToken=' + pageToken : ''}`;
    const r = await authed(ch, u).then((x) => x.json());
    ids.push(...r.items.map((i) => i.contentDetails.videoId)); pageToken = r.nextPageToken || '';
  } while (pageToken && ids.length < max);
  const videos = [];
  for (const part of chunk(ids, 50)) {
    const r = await authed(ch, `${API}/videos?part=snippet,statistics,contentDetails,status&id=${part.join(',')}`).then((x) => x.json());
    for (const v of r.items) videos.push({
      id: v.id, title: v.snippet.title, published: v.status.publishAt || v.snippet.publishedAt,
      views: +v.statistics.viewCount || 0, likes: +v.statistics.likeCount || 0, comments: +v.statistics.commentCount || 0,
      secs: isoSecs(v.contentDetails.duration), privacy: v.status.privacyStatus, scheduled: !!v.status.publishAt && v.status.privacyStatus === 'private',
      thumb: v.snippet.thumbnails?.medium?.url || v.snippet.thumbnails?.default?.url,
    });
  }
  videos.sort((a, b) => new Date(b.published) - new Date(a.published));
  return { id: ch.id, title: c.snippet.title, thumb: c.snippet.thumbnails?.default?.url, subs: +c.statistics.subscriberCount || 0,
    totalViews: +c.statistics.viewCount || 0, videoCount: +c.statistics.videoCount || 0, videos, updated: Date.now() };
}

// ---------- Canais acompanhados SEM ser dono (só chave de API, dados públicos) ----------
export async function resolveChannel(input) {
  const s = String(input || '').trim(); if (!s) throw new Error('Cole o link ou @ do canal.');
  const part = 'snippet,statistics,contentDetails';
  let r;
  const id = /(UC[\w-]{22})/.exec(s)?.[1];
  const handle = /@([\w.\-]+)/.exec(s)?.[1];
  const user = /youtube\.com\/user\/([\w.\-]+)/.exec(s)?.[1];
  if (id) r = await yt('/channels', { part, id });
  else if (handle) r = await yt('/channels', { part, forHandle: '@' + handle });
  else if (user) r = await yt('/channels', { part, forUsername: user });
  else if (/^[\w.\-]+$/.test(s)) r = await yt('/channels', { part, forHandle: '@' + s });
  const c = r?.items?.[0]; if (!c) throw new Error('Canal não encontrado. Use o link do canal (youtube.com/@nome) ou o @.');
  return c;
}

export async function publicChannelVideos(channelId, max = 300) {
  const r0 = await yt('/channels', { part: 'snippet,statistics,contentDetails', id: channelId });
  const c = r0.items?.[0]; if (!c) throw new Error('Canal não encontrado.');
  const ids = []; let pageToken = '';
  do {
    const r = await yt('/playlistItems', { part: 'contentDetails', maxResults: 50, playlistId: c.contentDetails.relatedPlaylists.uploads, pageToken });
    ids.push(...r.items.map((i) => i.contentDetails.videoId)); pageToken = r.nextPageToken || '';
  } while (pageToken && ids.length < max);
  const videos = [];
  for (const part of chunk(ids, 50)) {
    const r = await yt('/videos', { part: 'snippet,statistics,contentDetails,status', id: part.join(',') });
    for (const v of r.items) videos.push({
      id: v.id, title: v.snippet.title, published: v.snippet.publishedAt,
      views: +v.statistics.viewCount || 0, likes: +v.statistics.likeCount || 0, comments: +v.statistics.commentCount || 0,
      secs: isoSecs(v.contentDetails.duration), privacy: v.status.privacyStatus, scheduled: false,
      thumb: v.snippet.thumbnails?.medium?.url || v.snippet.thumbnails?.default?.url,
    });
  }
  videos.sort((a, b) => new Date(b.published) - new Date(a.published));
  return { id: channelId, title: c.snippet.title, thumb: c.snippet.thumbnails?.default?.url, subs: +c.statistics.subscriberCount || 0,
    totalViews: +c.statistics.viewCount || 0, videoCount: +c.statistics.videoCount || 0, videos, updated: Date.now(), watched: true };
}
