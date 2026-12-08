// Fallback final: raspagem com yt-dlp (sem cota da API). Mais lento; usado só quando a YouTube API não está disponível.
import { spawn } from 'node:child_process';

const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

function ytdlp(args, timeoutMs = 90000) {
  return new Promise((resolve, reject) => {
    const p = spawn('/bin/zsh', ['-lc', `yt-dlp --no-update ${args}`], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = ''; p.stdout.on('data', (d) => (out += d));
    const t = setTimeout(() => { p.kill('SIGKILL'); reject(new Error('yt-dlp: timeout')); }, timeoutMs);
    p.on('close', () => { clearTimeout(t); resolve(out); });
    p.on('error', (e) => { clearTimeout(t); reject(e); });
  });
}
const q = (s) => JSON.stringify(s);
async function pool(items, n, fn) { const out = []; let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const x = items[i++]; try { out.push(await fn(x)); } catch { /* ignora */ } } })); return out; }

export async function ytdlpNiche(terms) {
  const cand = new Map();
  await pool(terms, 3, async (term) => {
    const j = JSON.parse(await ytdlp(`${q('ytsearch40:' + term)} --flat-playlist -J`));
    for (const e of j.entries || []) if (e.id && e.view_count && e.channel_id) cand.set(e.id, { id: e.id, title: e.title, channelId: e.channel_id, channel: e.channel, views: e.view_count, secs: e.duration || 0, niche: term });
  });
  const byCh = new Map();
  for (const v of cand.values()) (byCh.get(v.channelId) || byCh.set(v.channelId, []).get(v.channelId)).push(v);
  const chans = [...byCh.entries()].sort((a, b) => Math.max(...b[1].map((v) => v.views)) - Math.max(...a[1].map((v) => v.views))).slice(0, 16);
  const found = [];
  await pool(chans, 4, async ([cid, vids]) => {
    const j = JSON.parse(await ytdlp(`${q('https://www.youtube.com/channel/' + cid + '/videos')} --flat-playlist --playlist-end 20 -J`));
    const subs = j.channel_follower_count || 0;
    const all = (j.entries || []).filter((e) => e.view_count != null);
    for (const v of vids) {
      const others = all.filter((e) => e.id !== v.id).map((e) => e.view_count);
      if (others.length < 5) continue;
      const base = median(others), mult = +(v.views / Math.max(base, 1)).toFixed(1);
      if (mult >= 3) found.push({ ...v, subs, avg: Math.round(base), multiplier: mult });
    }
  });
  found.sort((a, b) => b.multiplier - a.multiplier);
  const top = found.slice(0, 25);
  await pool(top, 5, async (v) => { const d = (await ytdlp(`--skip-download --print upload_date ${q('https://www.youtube.com/watch?v=' + v.id)}`, 45000)).trim(); if (/^\d{8}$/.test(d)) v.published = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}T12:00:00Z`; });
  return top.filter((v) => v.published).map((v) => ({ id: v.id, title: v.title, channel: v.channel, channelId: v.channelId, subs: v.subs, multiplier: v.multiplier, views: v.views, avg: v.avg, published: v.published,
    thumb: `https://i.ytimg.com/vi/${v.id}/mqdefault.jpg`, secs: v.secs, type: v.secs <= 60 ? 'shorts' : 'long', source: 'yt-dlp', niche: v.niche }));
}
