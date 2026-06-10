# T20 Ficha Online — Documento de Design

**Data:** 2026-06-10
**Status:** Aprovado para planejamento
**Sistema alvo:** Foundry VTT v13 + sistema `tormenta20`

## 1. Objetivo

Permitir que jogadores de uma mesa de Tormenta 20 vejam suas fichas de
personagem em **modo somente-leitura**, por site ou celular, **mesmo com o
mundo do Foundry fechado**. As fichas sincronizam automaticamente quando o
mundo está aberto e o GM faz alterações. Jogador nunca edita; apenas consulta.

### Requisitos confirmados

- **Somente leitura.** Jogador nunca altera a ficha.
- **Disponível com mundo fechado.** Dados vivem fora do processo do Foundry.
- **Cada jogador vê só a própria ficha.** Isolamento garantido no servidor.
- **Acesso por link mágico.** Sem senha pra decorar; 1 link por jogador.
- **Site + celular com uma base de código.** PWA instalável, funciona offline.
- **Ficha completa.** Toda a ficha do Foundry, não um resumo.
- **Controle centralizado no módulo do Foundry.** GM marca atores como
  visíveis, gera links, revoga, tudo de dentro do Foundry.

### Fora de escopo (por ora)

- Edição da ficha pelo app.
- Apps nativos (APK/IPA) — coberto por PWA.
- Rolagem de dados, chat, ou qualquer interação de jogo no app.
- Visibilidade cruzada (ver ficha de aliados) — pode virar fase futura.

## 2. Contexto de infraestrutura

O GM já roda Foundry no próprio PC, com:

- **IP fixo público.**
- **Domínio próprio** (`raynathus.com.br`).
- **Caddy** como reverse proxy com HTTPS automático.
- Foundry exposto em `foundry.raynathus.com.br`.
- PC sempre ligado (roda como service).

Consequência: **não há custo nem risco novo em expor um serviço adicional** —
o padrão (Caddy + subdomínio + TLS automático) já está estabelecido. Por isso
optamos por **backend próprio no mesmo PC**, sem depender de BaaS de terceiros
(Supabase/Firebase) nem de seus limites de plano gratuito. Os dados ficam no
hardware do GM.

O app ficará em **`t20.raynathus.com.br`**.

## 3. Arquitetura

Três componentes:

```
[Foundry + módulo]  --push ao mudar-->  [Serviço Node + SQLite]  <--lê/SSE--  [PWA]
   (PC do GM)         (localhost, segredo)   (sempre ligado, mesmo PC)      (site + celular)
                                                      |
                                                  [Caddy] t20.raynathus.com.br (HTTPS)
```

### 3.1 Módulo Foundry (`t20-ficha-online`, este repositório)

Centro de controle do GM. Responsabilidades:

- **Painel de atores:** lista todos os atores; toggle "visível externo"
  (publicado) por ator. Estado guardado em flag do ator
  (`actor.flags["t20-ficha-online"].published`).
- **Gerar link mágico (1 clique):** ao publicar um ator, registra um `player`
  no serviço, recebe um token e monta o link
  `https://t20.raynathus.com.br/l/<token>` pra copiar/enviar.
- **Captura da ficha:** serializa o ator e captura o **HTML renderizado** da
  ficha (ver §5) para empurrar ao serviço.
- **Sync ao vivo:** hooks em `updateActor` / `updateItem` (e afins) dos atores
  publicados → push do snapshot atualizado.
- **Re-sync no carregamento:** hook `ready` (mundo abre) → re-sincroniza todos
  os atores publicados. Abrir/fechar o mundo mantém tudo atualizado.
- **Botão "Sincronizar tudo agora"** para forçar manualmente.
- **Remover visibilidade:** desmarcar publicado → revoga o token (link morre),
  para de sincronizar e apaga o snapshot do serviço.
- **Configurações:** URL do serviço (default `http://localhost:<porta>`) e
  `SYNC_SECRET`. O segredo fica só no PC do GM, nunca vai para a PWA.

### 3.2 Serviço de sync (Node, sempre ligado no PC)

Processo independente do Foundry — é o que garante disponibilidade com o mundo
fechado. Roda como service junto do Foundry. Responsabilidades:

- **Receber pushes** do módulo e guardar o **último snapshot** de cada ficha.
- **Gerenciar players e tokens** (criados/revogados pelo módulo).
- **Autenticar** o jogador pelo token e servir **apenas** a ficha dele.
- **Realtime via SSE:** empurra atualização pras PWAs conectadas quando a ficha
  muda.
- **Servir os arquivos estáticos da PWA.**
- **Servir os assets do sistema** (`/systems/*`, `/icons/*`) a partir do
  diretório do Foundry, para que as imagens da ficha funcionem (ver §5). Pode
  ser feito pelo Caddy ou pelo próprio Node.

Atrás do Caddy:

```
t20.raynathus.com.br {
    reverse_proxy localhost:<porta>
}
```

### 3.3 PWA (frontend)

- **Tela de captura do link:** ao abrir `/l/<token>`, guarda o token no
  dispositivo (localStorage) e redireciona pra ficha. Login permanente naquele
  aparelho.
- **Exibição da ficha:** mostra o HTML renderizado, somente leitura, com camada
  de CSS para mobile por cima do CSS do sistema.
- **Offline:** service worker cacheia a última ficha → funciona com Foundry/PC
  desligado.
- **Instalável:** manifest PWA → vira ícone na tela do celular.
- **Realtime:** assina o SSE → atualiza a ficha ao vivo quando muda no Foundry.

## 4. Dados e autenticação

### 4.1 Armazenamento (SQLite no serviço)

- `characters` — `id` (actor id do Foundry), `html` (ficha renderizada),
  `data` (JSON cru do ator, reserva), `updated_at`.
- `players` — `id`, `name`, `character_id`, `token` (32 bytes aleatórios, hex),
  `created_at`, `revoked` (bool).
- (opcional fase 4) `devices` — token por dispositivo derivado do link.

### 4.2 Fluxo de autenticação (link mágico)

1. GM marca ator como publicado no módulo.
2. Serviço cria `player` com `token` aleatório longo, vinculado ao
   `character_id`.
3. GM recebe `https://t20.raynathus.com.br/l/<token>` e envia ao jogador.
4. Jogador abre o link uma vez → PWA guarda o token.
5. Toda chamada à API manda o token (`Authorization: Bearer <token>`).
6. Servidor acha o `player` pelo token → retorna **só** o `character` vinculado.
   A checagem é no servidor; o jogador não consegue puxar ficha de outro.

### 4.3 Segredo do push (Foundry → serviço)

- Módulo guarda `SYNC_SECRET` nas settings (só no PC do GM).
- `POST /api/sync` exige esse segredo. Como o módulo bate em `localhost`, o
  segredo não trafega pela internet.

### 4.4 Modelo de segurança

- Token do link é credencial **bearer**: token longo aleatório + somente HTTPS +
  revogável pelo GM. Aceitável para ficha somente-leitura.
- **Melhoria opcional (fase 4):** no primeiro acesso, trocar o token-do-link por
  um token-por-dispositivo. Permite revogar o link sem derrubar quem já entrou.
- Endpoints de escrita (`/api/sync`, admin) exigem `SYNC_SECRET`, nunca exposto
  à PWA.

### 4.5 API (esboço)

- `POST /api/sync` — (segredo) recebe `{characterId, html, data}` e guarda.
- `POST /api/players` — (segredo) cria player, retorna `{token}`.
- `DELETE /api/players/:id` — (segredo) revoga token e apaga snapshot.
- `GET /api/sheet` — (token) retorna a ficha do jogador autenticado.
- `GET /api/stream` — (token) SSE com atualizações da ficha do jogador.
- `GET /l/:token` — captura do link → entrega a PWA com o token.

## 5. Renderização da ficha

**Estratégia primária (plano A): capturar o HTML renderizado dentro do Foundry.**

A ficha do `tormenta20` é HTML/Handlebars + CSS, com dados derivados calculados
no runtime do Foundry. Em vez de reconstruir isso fora, o módulo — rodando
dentro do Foundry, onde os derivados existem — captura o HTML interno já
renderizado da ficha do ator (API exata depende da classe de sheet do sistema;
investigar na fase de pesquisa) e empurra esse HTML ao serviço.

Vantagens:

- **Fiel à ficha real** com pouco esforço de UI.
- **Acompanha atualizações do sistema** automaticamente (a ficha re-renderiza
  com o template novo).
- **Read-only de graça:** a PWA não carrega o JS do Foundry; os campos viram
  HTML inerte. Ainda assim neutralizamos `<input>`/botões por garantia.

Assets (imagens/ícones) apontam para `systems/tormenta20/...` e `icons/...` —
arquivos estáticos **no mesmo PC**. Caddy (ou o Node) serve esses caminhos a
partir do diretório do Foundry, então as imagens funcionam sem trabalho extra.

**Mobile:** uma camada de CSS própria por cima (largura máxima, empilhar
colunas, alvos de toque maiores). Não alteramos o CSS do sistema; sobrescrevemos.

**Plano B (fallback):** onde o CSS desktop resistir ao mobile, portar os
templates `.hbs` relevantes para a PWA e renderizá-los com uma data preparada.
Mais controle, mais manutenção. Usar só onde o plano A quebrar.

Guardamos também o JSON cru do ator (`data`) junto do HTML — barato e útil caso
o plano B ou recursos futuros precisem.

## 6. Faseamento

- **Fase 0 — Esqueleto.** Serviço Node + SQLite + bloco Caddy
  `t20.raynathus.com.br` + módulo que faz push de 1 ator (HTML cru na tela).
  Prova o fluxo ponta-a-ponta.
- **Fase 1 — Controle no módulo + auth.** Painel de atores (marcar/desmarcar
  publicado), 1-clique gera link mágico, revogação, hook `ready` re-sync de
  todos, hook ao vivo, `/api/sheet` protegido por token, "sincronizar tudo
  agora".
- **Fase 2 — Captura + exibição da ficha.** Capturar HTML renderizado no
  Foundry, servir assets do sistema, PWA exibe read-only + camada CSS mobile.
- **Fase 3 — PWA + offline + realtime.** Manifest + service worker (instalável,
  cache offline), SSE para atualização ao vivo.
- **Fase 4 — Polimento.** Token por dispositivo, tema/responsivo fino,
  tratamento de erro e estado vazio.

Cada fase vira seu próprio plano de implementação.

## 7. Riscos e questões em aberto

- **API de captura do HTML da sheet no v13.** O `tormenta20` pode usar
  `ActorSheet` (v1) ou `ApplicationV2` (v2); a forma de obter o inner HTML sem
  abrir janela muda entre as duas. Resolver na pesquisa da Fase 2.
- **CSS desktop no mobile.** Risco de a ficha capturada não responsivar bem;
  mitigado pela camada de CSS e pelo plano B localizado.
- **Caminhos de assets.** Confirmar todos os prefixos de path que a ficha usa
  para que o passthrough do Caddy/Node os cubra.
- **Service como Windows service.** Definir como o Node sobe junto do PC
  (nssm / pm2 / Task Scheduler). Operacional, não bloqueia design.
- **Vazamento de link.** Mitigado por revogação; reforçado pelo token por
  dispositivo na Fase 4.
