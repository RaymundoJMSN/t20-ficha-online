# CLAUDE.md — t20-ficha-online

Módulo Foundry VTT (v13, sistema `tormenta20`) + serviço Node/SQLite que dá aos
jogadores acesso **somente-leitura** às fichas por site/celular, com sincronização
a partir do Foundry. Visão geral, decisões e roadmap: `docs/superpowers/specs/` e
`docs/superpowers/plans/`.

## Preferências de fluxo (padrão — não perguntar)

- **Finalizar branch:** ao concluir uma branch de desenvolvimento
  (skill `superpowers:finishing-a-development-branch`), faça **sempre o merge na
  `master` local + apague a branch** (Opção 1), sem perguntar. Só mudar se eu pedir
  explicitamente outra coisa (PR, manter, descartar).
- Verifique os testes antes do merge (`npx vitest run` da raiz). Não faça merge com
  teste vermelho.

## Comandos

- Testes (da raiz do repo): `npx vitest run`
- `/api/criador/personagens` (GET lista `?jogador=`, GET/PUT/DELETE `/:id`):
  personagens do Criador de Ficha (site `/criar`, código em
  `E:\rayna\Documents\Claude\Projects\Modulo Foundry Ficha`, `npm run
  deploy:site` copia para `server/public/criar`). Tabela `criador` no SQLite.
- Serviço local (dev): `cd server; node src/index.js`
- Serviço em produção: roda como service Windows **T20Ficha** (NSSM, auto-start).
  Recarregar após mudar código do servidor: `nssm restart T20Ficha` (precisa Admin).

## Notas de ambiente

- Banco usa `node:sqlite` (embutido no Node 24) — **não** usar better-sqlite3.
- Servidor escuta em `127.0.0.1:8731`; o Caddy (`C:\Caddy\Caddyfile`) expõe
  `t20.raynathus.com.br` por HTTPS.
- As ferramentas de terminal aqui rodam **sem Admin** — instalar/reiniciar service
  Windows é passo manual do usuário em PowerShell elevado.
