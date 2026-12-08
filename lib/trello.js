// Card no Trello com título, descrição e thumbnail (capa). Credenciais em ~/.claude/trello.env (nunca no chat nem na URL).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

function creds() {
  const f = path.join(os.homedir(), '.claude', 'trello.env'); const o = {};
  try { for (const l of fs.readFileSync(f, 'utf8').split('\n')) { const m = /^\s*(TRELLO_KEY|TRELLO_TOKEN)\s*=\s*(.*?)\s*$/.exec(l); if (m) o[m[1]] = m[2].replace(/^["']|["']$/g, ''); } } catch {}
  if (!o.TRELLO_KEY || !o.TRELLO_TOKEN) throw new Error('Trello sem credenciais em ~/.claude/trello.env');
  return o;
}
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
async function call(method, p, { query, form } = {}) {
  const c = creds();
  const url = 'https://api.trello.com/1' + p + (query ? '?' + new URLSearchParams(query) : '');
  const r = await fetch(url, { method, body: form, headers: { Authorization: `OAuth oauth_consumer_key="${c.TRELLO_KEY}", oauth_token="${c.TRELLO_TOKEN}"` } });
  const t = await r.text(); if (!r.ok) throw new Error(`Trello ${r.status}: ${t.slice(0, 200)}`);
  try { return JSON.parse(t); } catch { return t; }
}
const boardId = (b) => (/\/b\/([A-Za-z0-9]+)/.exec(b || '') || [, String(b || '').trim()])[1];

// Cria o card (ou reaproveita um existente com o mesmo título). Devolve { id, url }.
export async function createCard({ board, list, title, desc, thumb }) {
  const bid = boardId(board); if (!bid || !list) throw new Error('Molde sem board/coluna do Trello.');
  const lists = await call('GET', `/boards/${bid}/lists`, { query: { fields: 'name' } });
  const l = lists.find((x) => norm(x.name) === norm(list));
  if (!l) throw new Error(`Coluna "${list}" não existe no board (colunas: ${lists.map((x) => x.name).join(', ')}).`);
  const cards = await call('GET', `/lists/${l.id}/cards`, { query: { fields: 'name,url' } });
  const dup = cards.find((c) => norm(c.name) === norm(title));
  if (dup) return { id: dup.id, url: dup.url, existed: true };
  const f = new URLSearchParams({ idList: l.id, name: title, desc: String(desc || '').slice(0, 16000) });
  const card = await call('POST', '/cards', { form: f });
  if (thumb && fs.existsSync(thumb)) {
    const fm = new FormData(); fm.set('name', title); fm.set('setCover', 'true');
    fm.set('file', new Blob([fs.readFileSync(thumb)], { type: 'image/png' }), path.basename(thumb));
    await call('POST', `/cards/${card.id}/attachments`, { form: fm });
  }
  return { id: card.id, url: card.url };
}

export async function updateDesc(id, desc) { await call('PUT', `/cards/${id}`, { form: new URLSearchParams({ desc: String(desc || '').slice(0, 16000) }) }); }
