// Feed de outliers: Nexlev (via conector MCP do seu Claude Code) + YouTube Data API.
import { get, put, list, settings } from './db.js';
import { runClaude } from './claude.js';
import { hunt } from './youtube.js';
import { ytdlpNiche } from './scrape.js';

const NEXLEV_TOOL = 'mcp__claude_ai_NexLev_2_l__faceless_outliers_videos';
const LAB_TOOL = 'mcp__claude_ai_NexLev_2_l__video_lab_idea_engine';
const daysAgo = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);

// "recent" = vídeos dos últimos dias; "classic" = outliers antigos com score muito alto.
const BUCKETS = {
  recent: { minUploadDate: () => daysAgo(14), minOutlierScore: 3, minViews: 20000 },
  classic: { maxUploadDate: () => daysAgo(15), minOutlierScore: 15, minViews: 150000 },
};

// Busca no Nexlev. Com `niche` usa a busca semântica (por significado) e filtros mais soltos; sem, o ranking geral.
const LANGS = { en: 'english', pt: 'portuguese', es: 'spanish', de: 'german', fr: 'french', it: 'italian' };
async function nexlev(bucket, type, niche, lang = '') {
  const b = BUCKETS[bucket];
  const args = { limit: 30, videoType: type, minOutlierScore: b.minOutlierScore, minViews: b.minViews, excludeSeenVideos: false };
  if (niche) { Object.assign(args, { query: niche, minScore: 0.55, minOutlierScore: bucket === 'recent' ? 2 : 8, minViews: bucket === 'recent' ? 8000 : 100000 }); }
  else Object.assign(args, { sortBy: 'outlierScore', sortDirection: 'desc' });
  if (niche && LANGS[lang]) args.languages = [LANGS[lang]];
  if (b.minUploadDate) args.minUploadDate = b.minUploadDate();
  if (b.maxUploadDate) args.maxUploadDate = b.maxUploadDate();
  const prompt = `Chame UMA vez a ferramenta faceless_outliers_videos do conector NexLev com estes argumentos exatos: ${JSON.stringify(args)}.
Depois responda SOMENTE um array JSON compacto (sem markdown, sem texto extra) com um objeto por vídeo: {"id":videoId,"title":videoTitle,"channel":channelTitle,"channelId":ytChannelId,"subs":channelSubCount,"multiplier":outlierScore,"views":videoViews,"avg":avgViews,"published":videoPublishedAt,"thumb":videoThumbnail,"lang":language,"secs":videoLengthSeconds,"type":videoType}. Copie os valores exatamente, sem inventar nada. Se a ferramenta não achar nada, responda [].`;
  let err;
  for (let t = 0; t < 2; t++) { // o modelo às vezes devolve JSON quebrado: tenta de novo uma vez
    try {
      const out = await runClaude(prompt, { model: 'haiku', allowedTools: NEXLEV_TOOL, timeoutMs: 4 * 60 * 1000 });
      const a = out.indexOf('['), z = out.lastIndexOf(']');
      if (a < 0 || z < 0) throw new Error('resposta sem JSON: ' + out.slice(0, 120).replace(/\s+/g, ' '));
      return JSON.parse(out.slice(a, z + 1)).map((v) => ({ ...v, bucket, source: 'nexlev', niche }));
    } catch (e) { err = e; }
  }
  throw err;
}

// Nexlev "Video Lab": busca pelas PALAVRAS DO TÍTULO (precisa e filtrável), em 160M de vídeos, com outlier calculado por canal.
async function videoLab(bucket, type, term, mold) {
  const args = { query: term, format: type === 'shorts' ? 'shorts' : 'long', limit: 30, sortBy: 'outlierScore', sortOrder: 'desc',
    excludeCategory: 'news,music,gaming,politics_commentary,entertainment_commentary', minOutlierScore: bucket === 'recent' ? 3 : 8, minView: bucket === 'recent' ? 15000 : 100000 };
  if (bucket === 'recent') args.startDate = daysAgo(14); else { args.endDate = daysAgo(15); args.source = 'popular'; }
  if (mold.language) args.language = mold.language;
  const ex = excludesOf(mold); if (ex.length) args.excludedKeywords = ex.join(',');
  const prompt = `Chame UMA vez a ferramenta video_lab_idea_engine do conector NexLev com estes argumentos exatos: ${JSON.stringify(args)}.
Depois responda SOMENTE um array JSON compacto (sem markdown, sem texto extra) com um objeto por vídeo: {"id":videoId,"title":title,"channel":channel.title,"channelId":channel.id,"subs":channel.subscribers,"multiplier":outlierScore,"views":views,"avg":channel.avgViewsPerUpload,"published":publishedAt,"thumb":thumbnail,"lang":channel.language,"secs":lengthSeconds,"faceless":channel.faceless}. Copie os valores exatamente, sem inventar nada. Se não houver vídeos, responda [].`;
  let err;
  for (let t = 0; t < 2; t++) {
    try {
      const out = await runClaude(prompt, { model: 'haiku', allowedTools: LAB_TOOL, timeoutMs: 4 * 60 * 1000 });
      const a = out.indexOf('['), z = out.lastIndexOf(']');
      if (a < 0 || z < 0) throw new Error('resposta sem JSON: ' + out.slice(0, 120).replace(/\s+/g, ' '));
      return JSON.parse(out.slice(a, z + 1)).map((v) => ({ ...v, type, bucket, source: 'nexlev', niche: term }));
    } catch (e) { err = e; }
  }
  throw err;
}

const excludesOf = (m) => (m.excludeTerms || '').split(',').map((x) => x.trim()).filter(Boolean);
// Porteiro de relevância: o título precisa citar uma palavra do nicho e nenhuma das excluídas.
const GENERIC = new Set(['driver', 'drivers', 'video', 'videos', 'life', 'story', 'stories', 'with', 'from']);
function relevant(m) {
  const words = [...new Set(termsOf(m).flatMap((t) => t.toLowerCase().split(/\s+/)).filter((w) => w.length >= 4 && !GENERIC.has(w)))];
  const inc = words.length ? new RegExp('\\b(' + words.map((w) => w.replace(/[^a-zà-ú0-9]/g, '')).join('|') + ')', 'i') : null;
  const ex = excludesOf(m); const exr = ex.length ? new RegExp('\\b(' + ex.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')', 'i') : null;
  return (v) => (!inc || inc.test(v.title)) && (!exr || !exr.test(v.title));
}

const termsOf = (m) => (m.searchTerms || m.niche || '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 3);
const bucketOf = (iso) => (Date.now() - new Date(iso) <= 14 * 864e5 ? 'recent' : 'classic');

// YouTube Data API: para cada termo do nicho, recentes (14 dias), clássicos (3 anos, outlier ≥ 8x) e shorts recentes.
const NOISE = /simulator|gameplay|\bgame\b|ets ?2|ats\b|mudrunner|spintires|minecraft|roblox|gta|toy|lego|rc truck|#shorts?\b|#ytshorts/i;
const asciiRatio = (t) => [...t].filter((c) => c.charCodeAt(0) < 0x250).length / Math.max(t.length, 1);
async function youtubeNiche(terms, lang = '') {
  const out = [];
  await Promise.all(terms.flatMap((q) => [
    [{ query: q, kind: 'long', days: 14, minMultiplier: 3 }, 'long'],
    [{ query: q, kind: 'long', days: 1095, minMultiplier: 8 }, 'long'],
    [{ query: q, kind: 'short', days: 14, minMultiplier: 3 }, 'shorts'],
  ].map(async ([args, type]) => {
    for (const v of await hunt({ ...args, lang }))
      if (!NOISE.test(v.title) && (!lang || ['en', 'pt', 'es', 'de', 'fr', 'it'].includes(lang) ? asciiRatio(v.title) > 0.85 : true))
        out.push({ id: v.id, title: v.title, channel: v.channel, channelId: v.channelId, subs: v.subs, multiplier: v.multiplier, views: v.views, avg: v.baseline, published: v.published, thumb: v.thumb, secs: v.secs, type, bucket: bucketOf(v.published), source: 'youtube', niche: q, lang });
  })));
  return out;
}

async function youtubeFromMolds() {
  const niches = [...new Set(list('molds').flatMap(termsOf))].slice(0, 4);
  const out = [];
  for (const q of niches) {
    for (const v of await hunt({ query: q, kind: 'long', days: 14, minMultiplier: 3 }))
      out.push({ id: v.id, title: v.title, channel: v.channel, channelId: v.channelId, subs: v.subs, multiplier: v.multiplier, views: v.views, avg: v.baseline, published: v.published, thumb: v.thumb, secs: v.secs, type: 'long', bucket: 'recent', source: 'youtube', niche: q });
  }
  return out;
}

const running = new Set(), errors = {};
const key = (m) => m || 'main';
export const state = (m) => ({ ...(get('feed', key(m)) || { items: [], updated: null, warnings: [], sources: {} }), running: running.has(key(m)), error: errors[key(m)] || null });

/** moldId vazio = feed geral; com moldId = só o nicho daquele canal (Nexlev por significado + YouTube API por termos). */
export async function refresh(moldId = '') {
  const k = key(moldId); if (running.has(k)) return;
  running.add(k); errors[k] = null;
  const warnings = [], sources = {}; let items = [];
  const mold = moldId ? get('molds', moldId) : null;
  const niche = mold ? termsOf(mold).join(', ') : '';
  const jobs = mold
    ? termsOf(mold).slice(0, 2).flatMap((term) => ['recent', 'classic'].flatMap((b) => ['long', 'shorts'].map((t) => [`Nexlev "${term}" ${b}/${t}`, 'Nexlev', () => videoLab(b, t, term, mold)])))
    : ['recent', 'classic'].flatMap((b) => ['long', 'shorts'].map((t) => [`Nexlev ${b}/${t}`, 'Nexlev', () => nexlev(b, t, niche, mold?.language)]));
  if (settings().ytApiKey) jobs.push(['YouTube API', 'YouTube API', () => (mold ? youtubeNiche(termsOf(mold), mold.language || '') : youtubeFromMolds())]);
  else warnings.push('YouTube API: sem chave configurada (Configurações), só Nexlev.');
  let apiOk = !!settings().ytApiKey;
  await Promise.all(jobs.map(async ([name, src, fn]) => { try { const r = await fn(); items.push(...r); sources[src] = (sources[src] || 0) + r.length; } catch (e) { sources[src] ??= 0; if (src === 'YouTube API') apiOk = false; warnings.push(`${name}: ${e.message}`.slice(0, 220)); } }));
  // Fallback final: sem a API do YouTube (sem chave ou sem cota), raspa com yt-dlp.
  if (!apiOk && settings().ytdlpFallback !== false) {
    try { const r = await ytdlpNiche(mold ? termsOf(mold) : [...new Set(list('molds').flatMap(termsOf))].slice(0, 3)); items.push(...r.map((v) => ({ ...v, bucket: bucketOf(v.published) }))); sources['yt-dlp'] = r.length; warnings.push('YouTube API indisponível: usei a raspagem (yt-dlp) como fallback.'); }
    catch (e) { warnings.push(`yt-dlp: ${e.message}`.slice(0, 200)); }
  }
  if (mold) { const ok = relevant(mold); const before = items.length; items = items.filter(ok); if (before - items.length) sources['filtrados (fora do nicho)'] = before - items.length; }
  const seen = new Set(); items = items.filter((v) => v.id && !seen.has(v.id) && seen.add(v.id));
  if (!items.length) errors[k] = warnings.join(' | ') || 'Nenhum resultado.';
  else put('feed', k, { items, updated: Date.now(), warnings, sources });
  running.delete(k);
}
