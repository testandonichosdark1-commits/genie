// Fila de produção: roteiro → título/SEO → thumbnail → voz+edição (render).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { settings, get, put, list, uid, DATA } from './db.js';
import { runClaude, runCmd } from './claude.js';
import { STYLES } from './presets.js';
import { transcript } from './youtube.js';
import { createCard, updateDesc } from './trello.js';

const slug = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'video';
const STEPS = ['roteiro', 'thumbnail', 'video'];

// Juiz grátis do Gemini: passa a chave/modelo/ritmo ao brollzero (sem chave, o brollzero usa só o Codex).
function geminiEnv() {
  const st = settings(); if (!st.geminiKey) return {};
  return { GEMINI_API_KEY: st.geminiKey, GEMINI_MODEL: st.geminiModel || 'gemini-2.5-flash', GEMINI_RPM: String(st.geminiRpm || 10) };
}

// Limita o brollzero às contas do codex escolhidas: cria uma pasta só com links para elas
// e aponta CODEX_CONTAS_DIR para lá (o brollzero lê todas as pastas cN dessa raiz).
function codexEnv() {
  const wanted = settings().codexAccounts.split(/[,\s]+/).filter((c) => /^c\d+$/.test(c));
  if (!wanted.length) return {};
  const root = path.join(DATA, 'codex-contas'); fs.mkdirSync(root, { recursive: true });
  const src = path.join(os.homedir(), '.codex-contas');
  for (const n of fs.readdirSync(root)) if (/^c\d+$/.test(n) && !wanted.includes(n)) fs.rmSync(path.join(root, n), { force: true });
  for (const c of wanted) {
    const dst = path.join(root, c);
    if (!fs.existsSync(path.join(src, c))) throw new Error(`Conta ${c} não existe em ${src}`);
    if (!fs.existsSync(dst)) fs.symlinkSync(path.join(src, c), dst);
  }
  return { CODEX_CONTAS_DIR: root };
}

// Progresso das etapas do brollzero (projects/<nome>/progress.json), para a aba Escritório.
export function progressOf(job) {
  try {
    const f = path.join(settings().brollzeroDir, 'projects', path.basename(job.dir), 'progress.json');
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch { return null; }
}

export function enqueue(moldId, idea) {
  const mold = get('molds', moldId); if (!mold) throw new Error('Molde não encontrado.');
  const id = uid();
  const dir = path.join(settings().workDir, `${slug(idea.title || 'video')}-${id}`);
  fs.mkdirSync(dir, { recursive: true });
  const own = String(idea.script || '').trim(); // roteiro colado pelo usuário: pula a escrita do roteiro
  if (own) { fs.writeFileSync(path.join(dir, 'roteiro.txt'), own); idea = { ...idea }; delete idea.script; idea.ownScript = true; }
  const job = { id, moldId, moldName: mold.name, idea, title: idea.title || 'Novo vídeo (roteiro próprio)', dir, status: 'ready', step: null,
    steps: STEPS.map((n) => ({ name: n, status: 'pending' })), log: '', created: Date.now() };
  put('jobs', id, job); return job;
}

function save(job) { if (get('jobs', job.id)) put('jobs', job.id, job); } // não ressuscita um card que o usuário apagou durante a execução
const log = (job) => (t) => { job.log = (job.log + t).slice(-8000); save(job); };
const setStep = (job, name, status) => {
  job.step = name; const st = job.steps.find((s) => s.name === name); st.status = status;
  if (status === 'running') { st.t0 = Date.now(); delete st.t1; } else if (status === 'done' || status === 'error') st.t1 = Date.now();
  save(job);
};

// Duas pistas: "prep" (roteiro + thumbnail, leve) e "video" (brollzero: Curador + render, pesado). Enquanto um vídeo espera/roda o Curador,
// outro já escreve roteiro e thumb. Prep roda até `prepParalelo` ao mesmo tempo (padrão 2); vídeo sempre 1 por vez.
const laneOf = (step) => (step === 'video' ? 'video' : 'prep');
const active = { prep: 0, video: 0 };
const busy = new Set();
const nextStep = (job) => STEPS.find((n) => job.steps.find((s) => s.name === n)?.status !== 'done');
const limit = (lane) => (lane === 'video' ? 1 : Math.max(1, Number(settings().prepParalelo) || 2));

export function tick() {
  const queued = list('jobs').filter((j) => j.status === 'queued' && !busy.has(j.id)).sort((a, b) => a.created - b.created);
  for (const job of queued) {
    const step = nextStep(job);
    if (!step) { job.status = 'done'; job.step = null; save(job); continue; }
    const lane = laneOf(step);
    if (active[lane] >= limit(lane)) continue;
    active[lane]++; busy.add(job.id);
    runJob(job, lane).finally(() => { active[lane]--; busy.delete(job.id); setImmediate(tick); });
  }
}

export function recover() {
  for (const j of list('jobs')) if (j.status === 'running') { j.status = 'queued'; j.steps.forEach((s) => s.status === 'running' && (s.status = 'pending')); save(j); }
  setImmediate(tick);
}

async function runJob(job, lane) {
  const mold = get('molds', job.moldId);
  job.status = 'running'; job.error = null; save(job);
  try {
    for (const name of STEPS) {
      if (laneOf(name) !== lane) continue;
      const st = job.steps.find((s) => s.name === name);
      if (st.status === 'done') continue;
      if (!get('jobs', job.id)) return; // card apagado: para aqui
      setStep(job, name, 'running');
      await STEP[name](job, mold);
      setStep(job, name, 'done');
    }
    if (nextStep(job)) { job.status = 'queued'; job.step = null; save(job); } // próxima etapa é de outra pista: espera a vez
    else { job.status = 'done'; job.step = null; save(job); }
  } catch (e) {
    const st = job.steps.find((s) => s.status === 'running'); if (st) st.status = 'error';
    job.status = 'error'; job.error = e.message; save(job);
  }
}

const style = (mold) => STYLES.find((s) => s.id === mold.styleId);

// Apaga os arquivos pesados de um vídeo já postado (mp4 do Genie e do brollzero, narração, temporários). Mantém roteiro, descrição e thumbnail.
export function cleanup(job) {
  if (!job.posted) throw new Error('Marque o vídeo como postado antes de apagar os arquivos.');
  const name = path.basename(job.dir), root = path.resolve(settings().brollzeroDir, 'projects');
  const pd = path.resolve(root, name); if (path.dirname(pd) !== root) throw new Error('Pasta do projeto inválida.');
  const size = (f) => { try { const st = fs.statSync(f); return st.isDirectory() ? fs.readdirSync(f).reduce((a, x) => a + size(path.join(f, x)), 0) : st.size; } catch { return 0; } };
  const targets = [job.video, path.join(job.dir, 'video.mp4'), path.join(pd, `${name}.mp4`), path.join(pd, 'narration.wav'), path.join(pd, '_tts'), path.join(pd, '_judge')].filter(Boolean);
  let freed = 0;
  for (const t of new Set(targets)) { freed += size(t); fs.rmSync(t, { recursive: true, force: true }); }
  job.video = null; job.cleaned = { at: Date.now(), bytes: freed }; save(job);
  return freed;
}

// Gera a imagem da thumbnail com o GPT Image, via Codex (conta do ChatGPT). Usa a 1ª conta de codexAccounts.
export async function genThumb(job) {
  const pf = path.join(job.dir, 'thumb_prompt.txt');
  if (!fs.existsSync(pf)) throw new Error('Sem prompt de thumbnail (thumb_prompt.txt).');
  const acc = settings().codexAccounts.split(/[,\s]+/).find((c) => /^c\d+$/.test(c));
  const home = acc ? path.join(os.homedir(), '.codex-contas', acc) : null;
  const out = path.join(job.dir, 'thumb.png'); try { fs.unlinkSync(out); } catch {}
  const prompt = `Use your image generation tool (GPT Image) to create ONE 16:9 YouTube thumbnail, following this prompt exactly. Render any text in the prompt legibly.\n\n--- PROMPT ---\n${fs.readFileSync(pf, 'utf8')}\n--- END ---\n\nThen copy the generated image file to ${out} and reply "ok".`;
  const q = (x) => JSON.stringify(x);
  await runCmd(`codex exec --skip-git-repo-check -s workspace-write --add-dir ${q(job.dir)} -C ${q(job.dir)} - <<'GENIE_EOF'\n${prompt}\nGENIE_EOF`,
    { cwd: job.dir, onLog: log(job), timeoutMs: 15 * 60e3, env: home ? { CODEX_HOME: home } : {} });
  if (!fs.existsSync(out)) throw new Error('O Codex não gerou a imagem da thumbnail (confira se a conta está logada).');
  job.thumb = out; save(job);
}


// Cria o card no Trello (título, descrição, thumbnail como capa) assim que roteiro/SEO/thumb estão prontos. Falha aqui nunca derruba a produção.
async function trelloCard(job, mold) {
  if (!mold.trelloBoard || !mold.trelloList || job.trello?.id) return;
  try {
    const title = job.meta?.title || job.title;
    job.trello = await createCard({ board: mold.trelloBoard, list: mold.trelloList, title, desc: job.meta?.description || '', thumb: job.thumb });
    save(job); log(job)(`\n[trello] card ${job.trello.existed ? 'já existia' : 'criado'}: ${job.trello.url}\n`);
  } catch (e) { log(job)(`\n[trello] ${e.message}\n`); }
}

// Aviso para formatos "N Things ...": compara o número do título com a quantidade de itens ("Number seven." ... "Number one.") do roteiro.
const NUM_WORDS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
function checkTitleItems(job) {
  try {
    const t = fs.readFileSync(path.join(job.dir, 'roteiro.txt'), 'utf8');
    const labels = [...t.matchAll(new RegExp('^\\s*Number (' + NUM_WORDS.join('|') + ')\\.', 'gim'))].length;
    const titles = [job.idea?.title, job.meta?.title, job.title].filter(Boolean);
    const withNum = titles.map((x) => ({ x, m: /^\s*(\d+)\s+Things\b(.*)$/i.exec(x) })).find((o) => o.m);
    const msgs = [];
    if (withNum && labels > 0 && +withNum.m[1] !== labels) {
      msgs.push(`AVISO: o roteiro tem ${labels} itens, mas o título diz ${withNum.m[1]}. Troque o título para: "${labels} Things${withNum.m[2]}"`);
    } else if (withNum && labels === 0) {
      msgs.push('AVISO: não encontrei os rótulos "Number seven." a "Number one." no roteiro; confira se ele está no formato 7 Things.');
    }
    if (withNum && labels > 0 && labels < 5) msgs.push(`AVISO: só ${labels} itens: o formato "N Things" não se sustenta; considere outro título.`);
    if (withNum && t.length < 16000) msgs.push(`AVISO: o roteiro tem ${t.length} caracteres (mínimo recomendado: 16.000).`);
    job.warning = msgs.join(' | ') || null; save(job);
  } catch { /* sem aviso */ }
}

const STEP = {
  async roteiro(job, mold) {
    if (job.idea.ownScript) { // roteiro já pronto: só gera título/descrição/tags a partir dele
      const prompt = `Trabalhe SOMENTE nesta pasta (cwd). Leia o roteiro.txt (narração de um vídeo de YouTube já escrito; NÃO o altere).
Canal: ${mold.name}. Nicho: ${mold.niche}. Idioma do vídeo: ${mold.language || 'en'}.
${job.idea.title ? 'Título definido pelo usuário (mantenha exatamente): ' + job.idea.title : 'Crie um título de alto CTR (até 100 caracteres).'}
Crie meta.json: {"title": "...", "description": "...", "tags": ["..."]} com descrição otimizada para SEO no idioma do vídeo e 10-15 tags. Responda só "ok".`;
      await runClaude(prompt, { cwd: job.dir, onLog: log(job) });
      try { job.meta = JSON.parse(fs.readFileSync(path.join(job.dir, 'meta.json'), 'utf8')); } catch { job.meta = { title: job.title || 'Vídeo', description: '', tags: [] }; }
      if (job.idea.title) job.meta.title = job.idea.title;
      job.title = job.meta.title || job.title || 'Vídeo'; save(job); checkTitleItems(job); return;
    }
    let parent = '';
    if (job.idea.videoId) { try { parent = await transcript(job.idea.videoId); } catch { /* segue sem transcrição */ } }
    const skill = mold.scriptSkill ? `Use a skill "${mold.scriptSkill}" para escrever o roteiro.` : '';
    const prompt = `Você está produzindo um vídeo para um canal faceless do YouTube. Trabalhe SOMENTE nesta pasta (cwd).
${skill}
CANAL (molde): ${mold.name}
Nicho: ${mold.niche}
${mold.tone ? 'Tom: ' + mold.tone + '\n' : ''}Idioma do vídeo: ${mold.language || 'en'}
Produto/CTA do canal: ${mold.product || '(nenhum)'}
Tamanho do roteiro: ~${mold.scriptChars || 12000} caracteres de narração.
TÍTULO-BASE / IDEIA: ${job.idea.title}
${job.idea.notes ? 'Notas: ' + job.idea.notes : ''}
${parent ? 'TRANSCRIÇÃO DO VÍDEO-PAI (outlier) — use só como referência de estrutura/gancho, NÃO copie frases:\n' + parent.slice(0, 12000) : ''}

Entregue criando estes arquivos na pasta atual:
1. roteiro.txt — apenas o texto da narração, sem marcações, sem títulos de seção, pronto para TTS.
2. meta.json — {"title": "...", "description": "...", "tags": ["..."]} com o título EXATAMENTE como está em TÍTULO-BASE (não reescreva, não encurte, não troque palavras), descrição otimizada para SEO no idioma do vídeo e 10-15 tags.
Não responda com o roteiro no chat; responda só "ok" quando os arquivos estiverem salvos.`;
    await runClaude(prompt, { cwd: job.dir, onLog: log(job) });
    if (!fs.existsSync(path.join(job.dir, 'roteiro.txt'))) throw new Error('O Claude não gerou roteiro.txt');
    try { job.meta = JSON.parse(fs.readFileSync(path.join(job.dir, 'meta.json'), 'utf8')); } catch { job.meta = { title: job.title, description: '', tags: [] }; }
    if (job.idea.title) job.meta.title = job.idea.title; // o título enviado pelo usuário nunca é reescrito
    job.title = job.meta.title || job.title; save(job); checkTitleItems(job);
  },

  async thumbnail(job, mold) {
    const skill = mold.thumbSkill ? `Use a skill "${mold.thumbSkill}".` : '';
    const prompt = `${skill}
Crie o pacote de thumbnail para este vídeo. Trabalhe SOMENTE nesta pasta (cwd), onde está o roteiro.txt.
Título: ${job.title}
Idioma do vídeo e do texto da thumb: ${mold.language || 'en'} (se não for inglês, escreva o texto da thumb direto nesse idioma, com as palavras mais naturais para um nativo, sem traduzir do inglês; o prompt de imagem continua em inglês).
${mold.thumbStyle ? 'Estilo de thumbnail do canal: ' + mold.thumbStyle + '\n' : ''}Salve em thumbnail.md: (1) texto curto da thumb (até 4 palavras, 3 opções), (2) UM prompt de imagem final em inglês, pronto para um gerador de imagem, em um bloco \`\`\`prompt. Responda só "ok".`;
    await runClaude(prompt, { cwd: job.dir, onLog: log(job) });
    const md = path.join(job.dir, 'thumbnail.md');
    if (!fs.existsSync(md)) throw new Error('O Claude não gerou thumbnail.md');
    const m = /```prompt\s*([\s\S]*?)```/.exec(fs.readFileSync(md, 'utf8'));
    if (m) fs.writeFileSync(path.join(job.dir, 'thumb_prompt.txt'), m[1].trim());
    const cmd = settings().thumbCmd;
    if (!cmd && m && settings().thumbCodex !== false) { try { await genThumb(job); } catch (e) { log(job)(`\n[thumb] ${e.message}\n`); } }
    if (cmd && m) {
      const out = path.join(job.dir, 'thumb.png');
      await runCmd(cmd.replaceAll('{prompt}', path.join(job.dir, 'thumb_prompt.txt')).replaceAll('{out}', out).replaceAll('{dir}', job.dir), { cwd: job.dir, onLog: log(job) });
      if (fs.existsSync(out)) job.thumb = out;
    }
    save(job);
    await trelloCard(job, mold);
  },

  async video(job, mold) {
    const script = path.join(job.dir, 'roteiro.txt');
    const out = path.join(job.dir, 'video.mp4');
    if (mold.renderer === 'none') return;
    if (mold.renderer === 'custom') {
      if (!mold.customRenderCmd) throw new Error('Molde sem comando de render.');
      await runCmd(mold.customRenderCmd.replaceAll('{script}', script).replaceAll('{out}', out).replaceAll('{dir}', job.dir).replaceAll('{style}', style(mold)?.desc || ''), { cwd: job.dir, onLog: log(job) });
    } else { // brollzero (padrão do usuário)
      const bz = settings().brollzeroDir; const name = path.basename(job.dir);
      // Curador turbo: configurações só deste projeto (não mexe nos canais do brollzero).
      if (settings().curadorTurbo !== false) {
        const pd = path.join(bz, 'projects', name); fs.mkdirSync(pd, { recursive: true });
        const sf = path.join(pd, 'settings.json');
        let cur = {}; try { cur = JSON.parse(fs.readFileSync(sf, 'utf8')); } catch {}
        const par = Number(settings().curadorParalelo) || 6, k = Number(settings().curadorCandidatos) || 4;
        fs.writeFileSync(sf, JSON.stringify({ ...cur, judge_parallel: par, shortlist_k: k, ...(settings().geminiKey ? { judge_engine: 'gemini' } : {}) }, null, 2));
      }
      const flags = `--name ${JSON.stringify(name)} --script ${JSON.stringify(script)} --channel ${JSON.stringify(mold.brollzeroChannel || 'foxhole')}`;
      await runCmd(`cd ${JSON.stringify(bz)} && .venv/bin/brollzero run ${flags}`, { cwd: bz, onLog: log(job), env: { ...codexEnv(), ...geminiEnv() } });
      const made = path.join(bz, 'projects', name, `${name}.mp4`);
      if (!fs.existsSync(made)) throw new Error('brollzero não gerou o mp4 esperado: ' + made);
      fs.copyFileSync(made, out);
      const cr = path.join(bz, 'projects', name, 'credits.txt');
      if (fs.existsSync(cr) && job.meta) { job.meta.description += '\n\n' + fs.readFileSync(cr, 'utf8'); }
    }
    if (!fs.existsSync(out)) throw new Error('Render não produziu video.mp4');
    job.video = out; save(job);
    if (job.trello?.id && job.meta?.description) { try { await updateDesc(job.trello.id, job.meta.description); } catch {} }
  },
};
