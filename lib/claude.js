// Roda o Claude Code em modo headless (usa o login/assinatura e as skills do usuário).
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { settings } from './db.js';

export function runClaude(prompt, { cwd, onLog, timeoutMs = 20 * 60 * 1000, model, allowedTools } = {}) {
  return new Promise((resolve, reject) => {
    const args = ['-p', prompt, '--permission-mode', 'acceptEdits', '--output-format', 'text'];
    // As skills guardam o brief do canal em skills/<nome>/references/, fora da pasta do vídeo: sem isto o Claude
    // headless recebe "permissão de leitura negada" e escreve sem o brief.
    const skills = path.join(os.homedir(), '.claude', 'skills');
    if (fs.existsSync(skills)) args.push('--add-dir', skills);
    const m = model || settings().claudeModel; if (m) args.push('--model', m);
    if (allowedTools) args.push('--allowedTools', allowedTools);
    const p = spawn('claude', args, { cwd, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    const t = setTimeout(() => { p.kill('SIGTERM'); reject(new Error('claude: timeout')); }, timeoutMs);
    p.stdout.on('data', (d) => { out += d; onLog?.(d.toString()); });
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', reject);
    p.on('close', (c) => { clearTimeout(t); c === 0 ? resolve(out) : reject(new Error(`claude saiu com código ${c}: ${err.slice(-400)}`)); });
  });
}

export function runCmd(cmd, { cwd, onLog, timeoutMs = 3 * 3600 * 1000, env } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn('/bin/zsh', ['-lc', cmd], { cwd, env: { ...process.env, ...env } });
    const t = setTimeout(() => { p.kill('SIGTERM'); reject(new Error('comando: timeout')); }, timeoutMs);
    p.stdout.on('data', (d) => onLog?.(d.toString()));
    p.stderr.on('data', (d) => onLog?.(d.toString()));
    p.on('error', reject);
    p.on('close', (c) => { clearTimeout(t); c === 0 ? resolve() : reject(new Error(`comando falhou (código ${c})`)); });
  });
}
