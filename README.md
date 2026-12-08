# Genie local

App local (Node 22+, sem dependências) que cobre: caçada de ideias/outliers → moldes de canal → produção
(roteiro, título/SEO, thumbnail, vídeo) → upload agendado → painel multicanal.

Requer Node.js 22.5 ou superior, com suporte a `node:sqlite`. Não é necessário executar `npm install`.

```sh
npm start
```

Acesse http://localhost:4317 no navegador. O servidor escuta apenas em `127.0.0.1`.

## Configuração local

- `PORT`: porta HTTP (padrão: `4317`). Ao alterar a porta, atualize também a URI de redirecionamento no Google OAuth.
- `GENIE_DATA`: diretório de dados (padrão: `data/` dentro do projeto). Use um caminho absoluto para armazenar os dados em outro lugar.
- O SQLite `genie.db` e as pastas de trabalho são criados automaticamente. Chaves de API, tokens OAuth, moldes e fila de produção ficam nesse banco local.
- `data/`, arquivos `.env`, configurações pessoais e backups são ignorados pelo Git. Uma nova cópia do repositório começa sem contas conectadas nem vídeos existentes.

## Integrações opcionais

- Claude Code (`claude`) autenticado e skills disponíveis em `~/.claude/skills/` para roteiro, SEO e thumbnail.
- Projeto `brollzero` instalado separadamente, por padrão em `~/Documents/brollzero`; ajuste o caminho em Configurações. O render usa `.venv/bin/brollzero` desse projeto.
- Codex CLI (`codex`) para gerar imagens de thumbnail, com as contas configuradas localmente em `~/.codex-contas/cN`.
- `yt-dlp` no PATH para a busca alternativa sem YouTube Data API.
- Conector Nexlev configurado no Claude Code para o feed de outliers. Os nomes das ferramentas em `lib/feed.js` dependem dessa configuração.
- Trello: credenciais `TRELLO_KEY` e `TRELLO_TOKEN` em `~/.claude/trello.env`, além de board e coluna no molde.
- Gemini: chave opcional em Configurações para o curador do brollzero.

O app foi feito para uso local: não possui autenticação própria e executa os comandos de render configurados pelo usuário. Não exponha a porta por proxy ou túnel sem adicionar controles de acesso. Mantenha cópias de segurança de `data/` fora do Git, pois o banco contém credenciais.

## Primeiro uso
1. **Configurações**: cole a YouTube Data API Key (caçada) e o OAuth Client ID/Secret do Google
   (URI de redirecionamento: `http://localhost:4317/auth/google/callback`).
2. **Moldes**: crie um por canal (nicho, tom, estilo de edição, thumbnail, produto). Em "Skill de roteiro/thumbnail"
   coloque o nome das suas skills (`roteiro-7-things`, `foxhole-thumbnail-generator`); o render padrão é o `brollzero`.
3. **Ideias** → Caçar → Produzir. **Upload** → Conectar canal → Agendar. **Painel** → métricas.

## Como cada etapa roda
- Caçada: YouTube Data API. Multiplicador = views / mediana dos últimos 20 uploads do canal.
- Roteiro/título/SEO/thumbnail: `claude -p` (seu login do Claude Code + suas skills).
- Vídeo: `brollzero run` (ou comando próprio com {script} {out} {dir} {style}).
- Imagem da thumb: comando opcional em Configurações; sem ele salva `thumb_prompt.txt`.
- Upload: API oficial (resumable), agendado como privado + publishAt.
