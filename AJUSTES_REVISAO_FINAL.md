# Analítico Estica — Documento de Ajustes da Revisão Final

Data da revisão: 11/12/2026
Base revisada: `MatheusPrestesFancore/analitico-estica`, commit `72de9b8` (main), idêntico ao zip `analitico-estica-main.zip`.
Projeto Firebase: `analito-estica`.

> Situação: correções aplicadas no código, **não publicadas** no GitHub, Firebase ou Vercel.
> Status geral: **APROVADO PARA HOMOLOGAÇÃO**. Ainda **não aprovado para produção**: faltam a publicação e a execução das regras e a validação real do Google Sheets.

---

## 1. Resumo executivo

### Estado inicial

O projeto compilava (`tsc` e `next build` sem erros), mas tinha falhas que impediam publicar com segurança:

- `.firebaserc` apontava para o projeto antigo `reservas-salas-empresa`.
- As regras do Firestore permitiam criar movimentos duplicados (mesma unidade, data e período) acessando o Firestore direto pelo SDK.
- Um franqueado podia apagar a trava de um rascunho e criar um segundo movimento no mesmo slot.
- Não havia lista de campos permitidos nos movimentos: era possível gravar campos arbitrários e totais incoerentes.
- A restrição de unidades do administrador (`authorized_unidade_ids`) só existia no servidor, não nas regras.
- A edição de um movimento trocava o responsável original por quem editou.
- Alterar a data de um rascunho deixava o slot original bloqueado com falso "duplicado".
- Uma falha da integração depois do envio retornava erro 500, embora o movimento já estivesse salvo.
- O franqueado nunca sincronizava com o Google Sheets; não havia fluxo OAuth.
- A planilha podia receber linhas duplicadas, linhas sobrescritas (concorrência) e fórmulas injetadas.
- "Testar conexão" ativava a integração automaticamente e não testava escrita.
- Restava código legado do sistema de reservas (`functions/`, Cloud Functions do Google Calendar).
- `next` 16.2.0 com vulnerabilidades críticas (npm audit: 9 vulnerabilidades, 2 críticas).
- Não havia nenhum teste automatizado.

### Estado atual

- Regras do Firestore reescritas: movimento e trava são gravados juntos (verificação com `getAfter`), há lista de campos permitidos, isolamento por unidade, bloqueio de inativos e acesso negado por padrão.
- Serviço de movimentos com transação, retentativas e pré-condições de criação.
- Identidade de serviço (`sync_service`) que permite a sincronização disparada pelo franqueado **sem chave privada do Admin SDK** e sem expor credenciais.
- Fluxo OAuth 2.0 completo, com refresh token criptografado (AES-256-GCM).
- Sincronização com o Sheets sem duplicar linhas, preservando fórmulas, protegida contra injeção, com logs e reenvio manual e automático.
- 66 testes unitários (simulados), todos passando; 20 testes de regras escritos (emulador).
- Build de produção concluído com sucesso; `next` atualizado para 16.5.1.

---

## 2. Diagnóstico dos problemas

| Prioridade | Problema identificado | Arquivo afetado | Impacto | Situação |
|---|---|---|---|---|
| CRÍTICO | `.firebaserc` apontava para `reservas-salas-empresa` | `.firebaserc` | Deploy das regras no projeto errado | Corrigido |
| CRÍTICO | Criação de movimento não exigia trava; duplicidade possível pelo SDK direto | `firestore.rules` | Movimentos duplicados | Corrigido |
| CRÍTICO | Franqueado podia apagar a trava do rascunho e criar outro movimento no slot | `firestore.rules` | Movimentos duplicados | Corrigido |
| CRÍTICO | Sem lista de campos permitidos; campos arbitrários e totais incoerentes aceitos | `firestore.rules` | Indicadores adulterados | Corrigido |
| ALTO | `authorized_unidade_ids` só aplicado no servidor | `firestore.rules`, `firebaseServerAuth.ts` | Admin restrito via outras unidades | Corrigido |
| ALTO | ID determinístico do movimento gerava falso "duplicado" após troca de data | `firestoreMovementService.ts` | Bloqueio indevido de lançamento | Corrigido |
| ALTO | Edição sobrescrevia o `responsavel_uid` | `firestoreMovementService.ts`, regras | Perda de autoria | Corrigido |
| ALTO | Erro de sincronização após o commit retornava 500 | `firestoreMovementService.ts` | Usuário reenviava e recebia "duplicado" | Corrigido |
| ALTO | Franqueado não sincronizava com o Sheets | serviços de integração | Planilha não recebia os envios | Corrigido (identidade de serviço) |
| ALTO | Sem fluxo OAuth (apenas refresh token fixo em variável) | `googleSheetsApiClient.ts` | Integração frágil/inoperante | Corrigido no código; falta validar de verdade |
| ALTO | Linha nova calculada como `rows.length+1` (corrida) e duplicação sem `movimento_id` | `googleSheetsApiClient.ts` | Linhas sobrescritas/duplicadas | Corrigido |
| ALTO | Texto do usuário gravado como `USER_ENTERED` (injeção de fórmula) | `googleSheetsIntegrationService.ts` | Execução de fórmulas maliciosas | Corrigido |
| ALTO | `next` 16.2.0 com vulnerabilidades críticas | `package.json` | Segurança do runtime | Corrigido (16.5.1) |
| MÉDIO | Caminhos de documento REST sem validação (`..`) | `firestoreRestClient.ts` | Acesso a caminho inesperado | Corrigido |
| MÉDIO | "Testar conexão" ativava a integração e não testava escrita | `firestoreIntegrationService.ts` | Integração ativada sem validação | Corrigido |
| MÉDIO | Mapeamento aceitava chaves desconhecidas, colunas repetidas, sem `movimento_id` | `firestoreIntegrationService.ts` | Planilha corrompida | Corrigido |
| MÉDIO | Campo vazio preenchido com valor de exemplo do catálogo | `googleSheetsIntegrationService.ts` | Dado falso na planilha | Corrigido |
| MÉDIO | IDs de log de sincronização colidiam no mesmo milissegundo | `googleSheetsApiClient.ts` | Logs perdidos | Corrigido (achado pelos testes) |
| MÉDIO | Sem proteção síncrona contra duplo clique | `MovimentoDiarioView.tsx` | Requisições duplicadas | Corrigido |
| MÉDIO | Código legado de reservas (Google Calendar, `CALENDAR_ID` fixo) | `functions/` | Risco de deploy errado | Removido |
| MÉDIO | Sem índices compostos | `firestore.indexes.json` | Erro `FAILED_PRECONDITION` em produção | Corrigido |
| BAIXO | Sem cabeçalhos de segurança e sem `no-store` nas APIs | `next.config.ts` | Clickjacking, cache de dados | Corrigido |
| BAIXO | 4 vulnerabilidades altas em `@grpc/grpc-js` via `firebase@12` | `package.json` | SDK do Firestore do cliente não é usado | Pendente (exige `firebase@13`) |
| BAIXO | `FIREBASE_SETUP.md` e `RELATORIO_FINAL_ANALITICO_ESTICA.md` desatualizados | documentação | Documentação divergente | Pendente (este documento os substitui) |

---

## 3. Correções realizadas

### 3.1 Projeto Firebase correto
- **Problema:** `.firebaserc` com `reservas-salas-empresa`.
- **Alteração:** `.firebaserc` passa a ter `analito-estica` como padrão. `firebase.json` ganhou a configuração dos emuladores (auth 9099, firestore 8080, `singleProjectMode`).
- **Validação:** leitura dos arquivos; `.env.local` já usava `analito-estica`.

### 3.2 Duplicidade e vínculo entre movimento e trava (`firestore.rules`)
- **Causa:** as regras validavam o movimento isoladamente, sem relação obrigatória com `movement_locks`.
- **Alteração:**
  - Criar `movements/{id}` exige `!exists(trava)` e `lockBoundAfter()`: a trava `unidade__data__periodo` precisa existir **na mesma gravação**, com o mesmo `movement_id` e o mesmo status (verificação com `getAfter`).
  - Criar a trava exige `movementBoundAfter()` (verificação inversa).
  - A trava só pode ser apagada se for de rascunho **e** se o movimento, após a gravação, estiver em outro slot.
  - Trocar de slot exige liberar a trava antiga na mesma gravação (`!existsAfter`).
  - Movimento e trava com status `Enviado` não podem ser alterados nem apagados (`delete: if false`).
- **Resultado:** nem o servidor nem um cliente com o SDK direto conseguem criar dois movimentos no mesmo slot.

### 3.3 Integridade do payload (`firestore.rules`)
- `validMovementPayload` permite só os 24 campos previstos (`hasOnly`) e exige os obrigatórios.
- Data `AAAA-MM-DD`; período e status dentro dos valores aceitos; números inteiros de 0 a 100000.
- `total_atendimentos == sessoes_25 + sessoes_50 + sessoes_experimentais`.
- Observações com até 2000 caracteres; `updated_by_uid == auth.uid`.
- `Enviado` exige `enviado_by_uid == auth.uid` e `enviado_at`.
- Na edição: `unidade_id`, `responsavel_uid`, `responsavel_email` e `created_at` não podem mudar; `revisao` deve ser a anterior + 1.

### 3.4 Perfis e permissões (`firestore.rules`, `src/services/auth/firebaseServerAuth.ts`)
- `users`, `units` e `system_config` não aceitam nenhuma gravação de cliente: ninguém altera `role`, `active` ou `unidade_id`.
- Usuários e unidades inativos bloqueados (`isActiveUser`, `unitActive`).
- Administrador com `authorized_unidade_ids` só acessa essas unidades (`adminCanAccessUnit`); só o administrador completo lista todos os documentos.
- Servidor: unidades do admin restrito lidas por `get` individual; sessão expõe `admin_restricted`; nova função `requireAdminSession`; ID da unidade vem do ID do documento.
- Token Firebase validado com `jose` e as chaves públicas do Google (sem chave privada); erros de configuração do serviço e do OAuth retornam 503.

### 3.5 Serviço de movimentos (`src/services/movements/firestoreMovementService.ts`)
- ID: `MOV-{unidade}-{aaaammdd}-{M|V}-{8 hex aleatórios}`. O slot é controlado só pela trava (resolve o falso "duplicado").
- Transação REST com pré-condição `exists=false` em movimento e trava novos; até 3 retentativas em conflito (`ABORTED`).
- `ALREADY_EXISTS` → HTTP 409 `DUPLICATE_MOVEMENT` com mensagem clara; permissão negada → 403 com mensagem amigável.
- Edição preserva unidade (`UNIT_CHANGE_NOT_ALLOWED`), responsável e `created_at`; registra `updated_by_uid`/`updated_by_email`.
- Sincronização com o Sheets roda **depois** do commit, em `try/catch`: se falhar, a resposta continua `ok:true` com o resumo da falha; o movimento não se perde.
- Validação numérica recusa booleano, nulo, vazio, negativos e fracionários.
- Listagem do Histórico: filtros de status e datas enviados ao Firestore; consulta por unidade para admin restrito e franqueado; `IN` em lotes para admin completo; segundo filtro em memória.
- IDs inseguros recusados na busca por ID.

### 3.6 Indicadores (`src/services/movements/movementRepository.ts`)
Nova função `calculateIndicadores`:
- Considera apenas movimentos `Enviado` (rascunhos não entram).
- Recalcula os totais a partir dos campos, sem confiar no valor gravado.
- No-show = faltas experimentais ÷ (sessões experimentais + faltas experimentais).
- Comparecimento experimental = sessões experimentais ÷ (sessões experimentais + faltas experimentais).
- Taxa de comparecimento = (s25 + s50) ÷ (s25 + s50 + faltas de clientes).
- Uma casa decimal; `null` quando o denominador é 0.

### 3.7 Cliente REST do Firestore (`src/services/firebase/firestoreRestClient.ts`)
- Segmentos do caminho validados (recusa `.`, `..`, `__x__`, caracteres de controle) e codificados com `encodeURIComponent`.
- Operações `create` (pré-condição `exists=false`) e `update` (`updateMask` + `exists=true`).
- Mapeamento de erros: 401 → sessão expirada; 403 → permissão negada; índice ausente → 503; `ALREADY_EXISTS`/conflito → 409.
- Nova função `commitWrites` para gravações em lote.

### 3.8 Identidade de serviço sem chave privada (`src/services/auth/serviceIdentity.ts`, novo)
- Usuário Firebase Auth dedicado com `role: 'sync_service'`, que faz login via REST do Identity Toolkit com `SYNC_SERVICE_EMAIL`/`SYNC_SERVICE_PASSWORD` (variáveis só do backend da Vercel).
- Token em cache, renovado 5 minutos antes de expirar.
- Nas regras, essa identidade **lê** movimentos e integrações e **grava** apenas estado e logs de sincronização (na integração, só `last_sync_*`). **Não** cria nem altera movimentos.
- Permite que o envio do franqueado dispare a sincronização sem dar a ele acesso a credenciais ou configurações.

### 3.9 OAuth 2.0 do Google (novo `src/services/integrations/googleOAuthService.ts`)
- Rotas: `POST /api/integrations/google/oauth/start`, `GET /api/integrations/google/oauth/callback`, `GET /api/integrations/google/status`, `POST /api/integrations/google/disconnect`.
- Consentimento `offline` com `prompt=consent`; escopos `spreadsheets`, `openid`, `email`.
- `state` assinado com HMAC, válido por 10 minutos, e nonce em cookie httpOnly (proteção contra CSRF).
- Refresh token criptografado com AES-256-GCM (`GOOGLE_TOKEN_ENCRYPTION_KEY`), salvo em `system_config/google_oauth`, legível só pelo `sync_service`.
- Desconectar revoga o token; apenas administrador completo.
- Fallback opcional: `GOOGLE_OAUTH_REFRESH_TOKEN` em variável de ambiente.
- Página de integrações: botões "Conectar/Reconectar conta Google" e "Reenviar pendentes" no cabeçalho existente, sem mudança de layout.

### 3.10 Sincronização com o Google Sheets (`googleSheetsApiClient.ts`, novo `integrationSyncService.ts`)
- Procura o `movement_id` na coluna-chave: se encontrar, atualiza a linha; senão, faz `append` **só na coluna-chave** (operação serializada pelo Google, sem corrida) e depois preenche as células mapeadas.
- Células com fórmula preservadas (`batchGet` em modo `FORMULA`).
- Textos iniciados por `= + - @` recebem prefixo `'` (proteção contra injeção de fórmula).
- Reserva em `integration_sync_state/{integracao}__{movimento}` com lease de 2 minutos: evita sincronização dupla e não repete o que já deu certo.
- Cada tentativa gera log em `integration_sync_logs` (ID com sufixo aleatório).
- Reenvio manual: `POST /api/integrations/sync/retry` (admin, limitado às unidades autorizadas).
- Reenvio automático: `GET /api/cron/sync-retry` (Vercel Cron diário, protegido por `CRON_SECRET` com comparação `timingSafeEqual`).
- Só reenvia movimentos enviados após a ativação da integração (`active_since`).
- Mensagens de erro claras (planilha sem permissão de editor, `invalid_grant`).

### 3.11 Ciclo de vida da integração (`src/services/integrations/firestoreIntegrationService.ts`)
- "Testar conexão" faz teste de escrita não destrutivo (lê uma célula da linha 1 e grava o mesmo valor) e **não ativa** a integração.
- Ativação registra `active_since`; reativação só a partir de `desativada`.
- Falha no teste de uma integração ativa/desativada não muda o status.
- Mapeamento validado: chaves conhecidas, colunas únicas, `movimento_id` obrigatório.
- Troca de unidade na edição bloqueada; `integration_id` validado; edição de ID inexistente → 404.
- Admin restrito só lista integrações das unidades autorizadas.

### 3.12 Interface (sem mudança visual)
- `MovimentoDiarioView.tsx`: trava síncrona (`useRef`) contra duplo clique em salvar e enviar; mensagem de sucesso informa o resultado da sincronização.
- `MovimentoConfirmModal.tsx`: botão "Confirmar envio" mostra carregamento durante o envio.

### 3.13 Rotas de API
- Todas com `runtime: 'nodejs'` e `dynamic: 'force-dynamic'`.
- JSON inválido → 400; campos numéricos repassados sem coerção indevida; `movement_id` aceito só como texto.

### 3.14 Vercel e segurança HTTP
- `vercel.json`: região `gru1` (São Paulo) e cron `/api/cron/sync-retry` às 10h UTC (7h de Brasília).
- `next.config.ts`: `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, HSTS, `Cache-Control: no-store` em `/api/*`, sem cabeçalho `X-Powered-By`.
- `.env.example` documenta todas as variáveis.

### 3.15 Índices (`firestore.indexes.json`)
- `movements`: `unidade_id + data_movimento`; `unidade_id + status + data_movimento`.
- `integrations`: `unidade_id + integration_type + integration_status`.

### 3.16 Código legado e dependências
- Pasta `functions/` (Cloud Functions de reservas/Google Calendar) removida.
- `next` 16.2.0 → 16.5.1 (`npm audit fix`).
- Scripts novos no `package.json`: `typecheck`, `test`, `test:rules`; `engines.node >= 20`; devDependencies `vitest` e `@firebase/rules-unit-testing`.

---

## 4. Lista de arquivos alterados

**Modificados**
- `.env.example`
- `.firebaserc`
- `firebase.json`
- `firestore.indexes.json`
- `firestore.rules`
- `next.config.ts`
- `package.json`, `package-lock.json`
- `src/app/api/auth/session/route.ts`
- `src/app/api/indicadores/route.ts`
- `src/app/api/integrations/route.ts`
- `src/app/api/integrations/test-connection/route.ts`
- `src/app/api/movements/route.ts`
- `src/app/configuracoes/integracoes/page.tsx`
- `src/components/estica/MovimentoConfirmModal.tsx`
- `src/components/estica/MovimentoDiarioView.tsx`
- `src/services/auth/firebaseServerAuth.ts`
- `src/services/firebase/firestoreRestClient.ts`
- `src/services/integrations/firestoreIntegrationService.ts`
- `src/services/integrations/googleSheetsApiClient.ts`
- `src/services/integrations/googleSheetsIntegrationService.ts`
- `src/services/movements/firestoreMovementService.ts`
- `src/services/movements/movementRepository.ts`
- `src/types/auth.ts`, `src/types/integrations.ts`, `src/types/movements.ts`

**Criados**
- `src/services/auth/serviceIdentity.ts`
- `src/services/integrations/googleOAuthService.ts`
- `src/services/integrations/integrationSyncService.ts`
- `src/app/api/integrations/google/oauth/start/route.ts`
- `src/app/api/integrations/google/oauth/callback/route.ts`
- `src/app/api/integrations/google/status/route.ts`
- `src/app/api/integrations/google/disconnect/route.ts`
- `src/app/api/integrations/sync/retry/route.ts`
- `src/app/api/cron/sync-retry/route.ts`
- `vercel.json`
- `vitest.config.mts`, `vitest.rules.config.mts`
- `tests/helpers/fakeFirestore.ts`, `tests/helpers/fakeSheets.ts`, `tests/helpers/sessions.ts`
- `tests/movements.test.ts`, `tests/auth.test.ts`, `tests/oauthAndRest.test.ts`, `tests/sheetsSync.test.ts`
- `tests/rules/firestore.rules.test.ts`
- `AJUSTES_REVISAO_FINAL.md` (este documento)

**Removidos**
- `functions/.gitignore`, `functions/index.js`, `functions/package.json`, `functions/package-lock.json`

**Não alterados** (sem problemas encontrados ou fora do escopo): `lib/firebase.js`, páginas de Histórico, Indicadores e Login, layout/sidebar, identidade visual.

---

## 5. Auditoria por funcionalidade

| Funcionalidade | Status | Evidência |
|---|---|---|
| Login | IMPLEMENTADO, NÃO VALIDADO | Validação do token testada de forma simulada; sem login no Firebase real |
| Administrador | IMPLEMENTADO, NÃO VALIDADO | Testes simulados passaram; regras não executadas |
| Franqueado | IMPLEMENTADO, NÃO VALIDADO | Isolamento testado de forma simulada |
| Controle por unidade | IMPLEMENTADO, NÃO VALIDADO | Servidor testado; regras escritas, não executadas |
| Movimento diário | IMPLEMENTADO, NÃO VALIDADO | 28 testes simulados passaram |
| Rascunhos | IMPLEMENTADO, NÃO VALIDADO | Salvar, editar, trocar slot e enviar testados de forma simulada |
| Histórico | IMPLEMENTADO, NÃO VALIDADO | Filtros testados de forma simulada; índices não publicados |
| Indicadores | APROVADO (lógica) / NÃO VALIDADO (dados reais) | Fórmulas conferidas com valores calculados à mão |
| Integrações (cadastro) | IMPLEMENTADO, NÃO VALIDADO | Testes simulados |
| Google Sheets | PENDENTE | Sem OAuth real e sem escrita real em planilha |
| Firestore (regras) | PENDENTE | Regras escritas; não publicadas nem executadas no emulador |
| Vercel | IMPLEMENTADO, NÃO VALIDADO | Build local concluído; sem deploy |

---

## 6. Relatório de testes

Ambiente: execução local (Windows, Node.js). **Nenhum teste rodou no Firebase real nem no Google real.**

| Teste | Cenário | Esperado | Obtido | Status | Ambiente |
|---|---|---|---|---|---|
| `npm ci` | Instalação limpa | Sem erro | OK | Aprovado | Local |
| `npx tsc --noEmit` | Verificação TypeScript | Sem erro | Exit 0 | Aprovado | Local |
| `tests/movements.test.ts` | Movimentos, travas, concorrência, duplicidade, indicadores | 28 passando | 28/28 | Aprovado (SIMULADO) | Firestore em memória |
| `tests/auth.test.ts` | Token, sessão expirada, inativos, admin restrito | 15 passando | 15/15 | Aprovado (SIMULADO) | Chaves locais |
| `tests/oauthAndRest.test.ts` | Criptografia, `state`/nonce OAuth, caminhos REST | 6 passando | 6/6 | Aprovado (SIMULADO) | Local |
| `tests/sheetsSync.test.ts` | Sincronização, duplicidade de linhas, fórmulas, injeção, reenvio, logs | 17 passando | 17/17 (1 bug achado e corrigido) | Aprovado (SIMULADO) | Planilha em memória |
| **Total unitário** | | | **66/66 em 2,2 s** | Aprovado (SIMULADO) | |
| `npm run test:rules` | 20 cenários de segurança das regras | Todos passando | Não executado | Pendente | Falta Java 11+ |
| `npm run build` | Build de produção | Sucesso | Compilado em 15,3 s; TypeScript OK; 10 páginas estáticas; 13 rotas de API | Aprovado | Local (Next 16.5.1) |
| `npm audit --omit=dev` | Vulnerabilidades | 0 | Antes: 9 (2 críticas). Depois: 4 altas (`@grpc/grpc-js` via `firebase@12`) | Parcial | Local |
| Login no Firebase real | — | — | Não executado | Pendente | Exige deploy e usuários |
| OAuth e escrita no Google Sheets real | — | — | Não executado | Pendente | Exige credenciais e planilha |

Cenários cobertos pelos testes de regras (escritos, a executar):
1. Ninguém se promove a admin nem altera `active`/`unidade_id`.
2. Não autenticado não lê nada.
3. Franqueado lê só a própria unidade; admin restrito só as autorizadas.
4. Coleções legadas do sistema de reservas bloqueadas.
5. Cria movimento com trava na mesma gravação.
6. Recusa movimento sem trava.
7. Recusa trava sem movimento correspondente.
8. Recusa segundo movimento no mesmo slot.
9. Franqueado não grava/lê outra unidade; usuário e unidade inativos bloqueados.
10. Valida payload: campos extras, total incoerente, negativos, responsável forjado.
11. Edita rascunho preservando o responsável; admin pode editar.
12. Troca de slot exige liberar a trava antiga na mesma gravação.
13. Não é possível apagar trava de rascunho para burlar a duplicidade.
14. Movimento enviado é imutável e não pode ser apagado (inclusive a trava).
15. Envio de rascunho exige trava com status `Enviado` e autor do envio.
16. Admin restrito não acessa unidade fora da lista.
17. Identidade de serviço lê movimentos, mas não grava.
18. Franqueado não acessa integrações, logs nem credenciais.
19. Admin gerencia integrações, mas não lê o token OAuth.
20. Identidade de serviço só altera campos de status de sincronização.

Como executar: instalar o Java 21 (`winget install EclipseAdoptium.Temurin.21.JDK`), abrir um terminal novo na pasta do projeto e rodar `npm run test:rules`.

---

## 7. Segurança dos dados

| Risco | Situação |
|---|---|
| Franqueado acessar outra unidade | Eliminado no código (servidor e regras). Confirmado no servidor por testes simulados; regras ainda precisam ser executadas e publicadas. |
| Usuário virar administrador | Eliminado: `users` não aceita gravação de cliente; só pelo Console. |
| Movimentos duplicados | Eliminado no código: trava por slot gravada atomicamente com o movimento (`getAfter`), pré-condições e transação. Depende da publicação das regras. |
| Alteração de movimento enviado | Eliminado no código: atualização só de `Rascunho`; exclusão negada. |
| Exposição das credenciais do Google | Reduzido: refresh token criptografado e legível só pelo `sync_service`; segredos só em variáveis de servidor. Permanece: quem acessa as variáveis da Vercel acessa tudo (usar 2FA na Vercel). |
| Acesso direto ao Firestore | Reduzido: negação por padrão, lista de campos permitidos, unidades ativas, coleções legadas bloqueadas. Permanece: a `apiKey` pública é normal no Firebase; App Check é melhoria opcional. |
| APIs da Vercel | Reduzido: toda rota valida o token (assinatura, `aud`, `iss`, expiração) e o perfil; cron com `CRON_SECRET`; cabeçalhos de segurança. Permanece: sem limite de requisições; senha do `sync_service` exige rotação manual. |

---

## 8. Pendências externas (ordem de execução)

### 8.1 Firebase Console / CLI
1. Em **Authentication → Usuários**, criar os administradores, os franqueados e o usuário de serviço (ex.: `sync@seudominio.com.br`, senha forte e exclusiva).
2. No **Firestore**, criar `units/{unidade_id}` (ID do documento igual ao `unidade_id`, sem `__`), com `active: true`, `nome_unidade`, `cidade`, `uf`.
3. Criar `users/{uid}` (UID do Authentication) para cada usuário:
   - Franqueado: `{ role: "franqueado", active: true, unidade_id: "...", email: "...", nome: "..." }`
   - Administrador completo: `{ role: "admin", active: true, email: "...", nome: "..." }`
   - Administrador restrito: igual ao anterior, com `authorized_unidade_ids: ["UNI-A", "UNI-B"]`
   - Serviço: `{ role: "sync_service", active: true, email: "sync@..." }`
4. Publicar regras e índices: `npx firebase-tools deploy --only firestore --project analito-estica`
5. Aguardar os índices ficarem "Ativado" no Console.
6. Em **Authentication → Configurações → Domínios autorizados**, adicionar o domínio da Vercel.

### 8.2 Google Cloud (projeto `analito-estica`)
1. Habilitar a **Google Sheets API**.
2. Configurar a **tela de consentimento OAuth** (escopos `spreadsheets`, `openid`, `email`). Em modo "Teste", adicionar a conta que será conectada como usuário de teste; nesse modo o token expira em 7 dias, então publicar o app para uso contínuo.
3. Criar um **ID do cliente OAuth** do tipo "Aplicativo da Web", com URI de redirecionamento: `https://SEU-DOMINIO/api/integrations/google/oauth/callback`.
4. Compartilhar cada planilha das franquias como **Editor** com a conta Google conectada.

### 8.3 Vercel
1. Importar o repositório (preset Next.js, Node 20+).
2. Cadastrar as variáveis de ambiente:
   - `NEXT_PUBLIC_FIREBASE_API_KEY`
   - `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN`
   - `NEXT_PUBLIC_FIREBASE_PROJECT_ID` = `analito-estica`
   - `NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET`
   - `NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID`
   - `NEXT_PUBLIC_FIREBASE_APP_ID`
   - `SYNC_SERVICE_EMAIL`, `SYNC_SERVICE_PASSWORD`
   - `APP_BASE_URL` (ex.: `https://SEU-DOMINIO`)
   - `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`
   - `GOOGLE_OAUTH_REDIRECT_URI` (mesmo URI do Google Cloud)
   - `GOOGLE_TOKEN_ENCRYPTION_KEY` — gerar com: `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`
   - `CRON_SECRET` — texto aleatório longo
3. Fazer deploy de preview e testar nesta ordem:
   1. Login de admin e de franqueado.
   2. Salvar rascunho, recarregar a página, editar, enviar.
   3. Tentar lançar de novo a mesma unidade/data/período (deve recusar).
   4. Tentar editar o movimento enviado (deve recusar).
   5. Conferir Histórico e Indicadores (rascunho não entra nos indicadores).
   6. Em Configurações → Integrações: "Conectar conta Google".
   7. Cadastrar a integração da unidade, mapear `movimento_id`, testar conexão e ativar.
   8. Enviar um movimento como franqueado e conferir a linha na planilha.
   9. Clicar "Reenviar pendentes" e conferir que não surgiu linha duplicada.
   10. Conferir as fórmulas existentes da planilha (devem permanecer).

---

## 9. Avaliação de produção

1. **Pronto para publicar na Vercel em ambiente de teste?** Sim. O build passa e as variáveis estão documentadas.
2. **Pronto para uso real pelo administrador?** Ainda não. As regras novas precisam ser publicadas e testadas; as publicadas hoje são as antigas, que permitem duplicidade.
3. **Pronto para receber franqueados?** Não, até as regras serem publicadas e validadas.
4. **O Firestore está suficientemente protegido?** As regras novas estão corretas no código, mas não foram executadas nem publicadas: falta evidência.
5. **Os movimentos estão protegidos contra duplicidade?** Sim no servidor (testado de forma simulada, inclusive concorrência); nas regras, falta execução.
6. **O Google Sheets está realmente integrado?** Não. O código está completo, mas sem OAuth real nem escrita real.
7. **Existe falha que impeça a produção?** Nenhuma falha de código conhecida. Os bloqueios são de validação: regras não publicadas/testadas e Sheets não validado.
8. **Riscos que ainda existem:** regras não testadas; `firebase@12` com vulnerabilidade alta transitiva; sem limite de requisições; senha do `sync_service` como segredo crítico; documentação antiga desatualizada.

---

## 10. Checklist final de implantação

### Correções de código concluídas
- [x] Projeto Firebase `analito-estica`
- [x] Regras do Firestore reescritas (trava atômica, campos permitidos, isolamento, inativos, negação padrão)
- [x] Serviço de movimentos (transação, retentativa, pré-condições, preservação de autoria)
- [x] Permissões de admin restrito no servidor e nas regras
- [x] Identidade de serviço sem chave privada
- [x] OAuth 2.0 com token criptografado
- [x] Sincronização Sheets sem duplicar, com fórmulas preservadas, anti-injeção, logs, reenvio e cron
- [x] Índices, cabeçalhos de segurança, `vercel.json`, `.env.example`
- [x] Remoção do código legado de reservas
- [x] Atualização do `next` (vulnerabilidades críticas)
- [x] 66 testes unitários e 20 testes de regras escritos

### Configurações manuais necessárias (prioridade alta)
- [ ] Criar usuários no Authentication (incluindo o `sync_service`)
- [ ] Criar `units/{id}` e `users/{uid}`
- [ ] Publicar regras e índices no `analito-estica`
- [ ] Habilitar Sheets API e configurar OAuth no Google Cloud
- [ ] Cadastrar variáveis na Vercel e domínio autorizado no Firebase
- [ ] Deploy de preview

### Testes ainda pendentes
- [ ] `npm run test:rules` (exige Java)
- [ ] Roteiro de testes em preview (seção 8.3)
- [ ] OAuth e escrita real na planilha
- [ ] Execução do cron de reenvio

### Melhorias opcionais
- [ ] Migrar para `firebase@13` (resolve o `npm audit`)
- [ ] Firebase App Check
- [ ] Limite de requisições nas APIs
- [ ] Atualizar `FIREBASE_SETUP.md` e o relatório antigo
- [ ] Alerta de falhas de sincronização

---

## 11. Conclusão

**STATUS GERAL: APROVADO PARA HOMOLOGAÇÃO** (não aprovado para produção).

O código foi corrigido, compila, passa em 66 testes unitários e o build de produção funciona. Faltam: executar os testes de regras, publicar as regras no `analito-estica` e validar o Google Sheets com OAuth e escrita reais. Concluídos esses passos e o roteiro da seção 8.3 sem falhas, o sistema pode ser aprovado para produção.
