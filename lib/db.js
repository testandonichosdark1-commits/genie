// Armazenamento de documentos JSON em SQLite (node:sqlite, sem dependências).
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const DATA = process.env.GENIE_DATA || path.join(ROOT, 'data');
fs.mkdirSync(DATA, { recursive: true });
const db = new DatabaseSync(path.join(DATA, 'genie.db'));
db.exec(`create table if not exists docs(
  col text not null, id text not null, body text not null, created integer not null,
  primary key(col, id))`);

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
export function put(col, id, obj) {
  db.prepare(`insert into docs(col,id,body,created) values(?,?,?,?)
    on conflict(col,id) do update set body=excluded.body`)
    .run(col, id, JSON.stringify(obj), Date.now());
  return obj;
}
export const get = (col, id) => {
  const r = db.prepare('select body from docs where col=? and id=?').get(col, id);
  return r ? JSON.parse(r.body) : null;
};
export const list = (col) =>
  db.prepare('select body from docs where col=? order by created desc').all(col).map((r) => JSON.parse(r.body));
export const del = (col, id) => db.prepare('delete from docs where col=? and id=?').run(col, id);

const DEFAULTS = {
  ytApiKey: '', googleClientId: '', googleClientSecret: '',
  brollzeroDir: path.join(process.env.HOME || '', 'Documents/brollzero'),
  workDir: path.join(DATA, 'videos'),
  claudeModel: '', uploadsPerDay: 6,
  prepParalelo: 2, curadorTurbo: true, curadorParalelo: 6, curadorCandidatos: 4, // Curador mais rápido: 6 chamadas ao mesmo tempo, 4 candidatos por cena
  geminiKey: '', geminiModel: 'gemini-2.5-flash', geminiRpm: 10, // juiz grátis do Google AI Studio (cai para o Codex se faltar chave/cota)
  codexAccounts: 'c1', // contas do codex que o brollzero pode usar (vazio = todas em ~/.codex-contas)
  ytdlpFallback: true, // raspagem com yt-dlp quando a API do YouTube falha/acabou a cota
  thumbCodex: true, // gera a imagem da thumb com GPT Image via Codex (se thumbCmd estiver vazio)
  thumbCmd: '', // ex.: python gerar_thumb.py --prompt-file {prompt} --out {out}
};
export const settings = () => ({ ...DEFAULTS, ...(get('settings', 'main') || {}) });
export const saveSettings = (s) => put('settings', 'main', { ...settings(), ...s });
