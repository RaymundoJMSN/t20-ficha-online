# T20 Ficha Online

Módulo de **Foundry VTT** (v13, sistema [Tormenta20](https://foundryvtt.com/packages/tormenta20)) + serviço **Node.js** que dá aos jogadores acesso **somente-leitura** às fichas de personagem por site/celular — mesmo com o mundo do Foundry fechado.

- **Ficha fiel:** o módulo captura o HTML renderizado da ficha (com a tipografia computada congelada inline) e o serviço a exibe idêntica à do Foundry.
- **PWA instalável:** no celular vira app — ícone = token do personagem, nome = primeiro nome. Funciona **offline** (service worker cacheia a última ficha).
- **Tempo real:** mudou no Foundry → a página do jogador atualiza sozinha (SSE).
- **Link mágico:** 1 link por jogador, sem senha. Cada um vê só a própria ficha.
- **Mobile:** layout refluido e legível em telas pequenas.

## Arquitetura

```
[Foundry + módulo] --push (HTTP + segredo)--> [serviço Node + SQLite] <--lê/SSE-- [PWA do jogador]
```

- `scripts/` — módulo Foundry: painel do GM (publicar/revogar/re-sincronizar), botão ☁️ no header da ficha (publica + copia link / re-sincroniza), captura segura via `getData()` + `renderTemplate()` (zero efeito colateral no ator), sync automático ao fechar a ficha.
- `server/` — serviço Express + `node:sqlite`: recebe snapshots (`/api/sync`, autenticado por segredo), serve a ficha por token (`/api/sheet`), manifest/ícone PWA dinâmicos (`/api/manifest`, `/api/icon`), realtime (`/api/stream` SSE) e o viewer estático (`server/public/`).

## Requisitos

- **Foundry VTT v13** com o sistema **tormenta20**.
- **Node.js 24+** (usa `node:sqlite` embutido — sem dependência nativa).
- Um domínio com **HTTPS** apontando pro PC que roda o Foundry (PWA exige HTTPS). Exemplo abaixo usa [Caddy](https://caddyserver.com/).

## Instalação

### 1. Módulo (Foundry)

Copie esta pasta para `Data/modules/t20-ficha-online` e ative o módulo no mundo.

### 2. Serviço

```bash
cd server
cp .env.example .env   # edite: SYNC_SECRET (64 hex aleatórios), PORT etc.
node src/index.js
```

Para rodar como serviço do Windows (auto-start), use [NSSM](https://nssm.cc/):

```powershell
nssm install T20Ficha "C:\Program Files\nodejs\node.exe" "src\index.js"
nssm set T20Ficha AppDirectory "<repo>\server"
nssm start T20Ficha
```

### 3. Proxy reverso (Caddy)

Veja [server/deploy/Caddyfile.snippet](server/deploy/Caddyfile.snippet): expõe o serviço por HTTPS e proxia os assets do Foundry (`/systems`, `/css`, `/fonts`, `/icons`, `/ui`, `/tokenizer`, ...) que a ficha capturada referencia. Inclui `flush_interval -1` (necessário pro SSE).

### 4. Configuração no Foundry

Em *Configurações do módulo*: URL do serviço (ex.: `https://t20.seudominio.com`) e o mesmo `SYNC_SECRET` do `.env`.

## Uso

1. GM abre a ficha do personagem → clica no botão **☁️** no header (ou usa o painel em *Configurações → Fichas publicadas*).
2. Primeira vez: publica + copia o **link mágico** → manda pro jogador.
3. Jogador abre o link → ficha completa; no celular, "Adicionar à tela inicial" instala o app.
4. Mudanças no Foundry sincronizam ao fechar a ficha (ou pelo botão ☁️) e aparecem ao vivo na página do jogador.
5. Revogar acesso: painel → despublicar (o link morre na hora).

## Desenvolvimento

```bash
npx vitest run   # testes (raiz do repo)
```

Decisões de design e planos por fase: [docs/superpowers/](docs/superpowers/).

## Segurança

- O serviço só aceita escrita (`/api/sync`, `/api/players`) com o `SYNC_SECRET` (comparação em tempo constante). O segredo nunca sai do PC do GM.
- Leitura exige o token do jogador (Bearer/query); cada token lê apenas a própria ficha; revogação é imediata e atômica.
- O HTML capturado é sanitizado (scripts, handlers `on*`, links e blocos `.secret` removidos) e renderizado num iframe **sem** `allow-scripts`.
