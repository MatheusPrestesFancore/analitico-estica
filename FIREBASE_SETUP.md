# Guia de Configuração — Firebase (sem chave privada), Firestore Rules, Vercel e Google OAuth 2.0

Este projeto opera **sem chave privada do Firebase Admin SDK** (compatível com a política organizacional `iam.disableServiceAccountKeyCreation`). Toda autenticação utiliza Firebase Authentication (`signInWithEmailAndPassword` + `idToken`) validado no backend via chaves públicas oficiais (`jose` + JWKS Google), e todo acesso ao Cloud Firestore ocorre em nome do usuário autenticado respeitando as regras de segurança (`firestore.rules`).

---

## 1. Configuração no Firebase Console (`analito-estica`)

1. **Firebase Authentication:**
   - Acesse **Authentication → Sign-in method** e confirme que **E-mail/senha** está ativado.
   - Não há cadastro público no sistema: crie cada usuário em **Authentication → Users → Add user** e anote o **UID**.

2. **Cloud Firestore — Regras de Segurança (`firestore.rules`):**
   - Acesse **Firestore Database → Rules**.
   - Cole e publique o conteúdo integral de `firestore.rules` (ou execute `firebase deploy --only firestore` se usar Firebase CLI).
   - Essas regras garantem isolamento por unidade, bloqueio de auto-promoção de `role`/`unidade_id`/`active` em `users/{uid}`, bloqueio de edição após status `Enviado` e bloqueio de exclusão.

3. **Cadastro das unidades (`units/{unidade_id}`):**
   Crie um documento por unidade na coleção `units` com o ID igual a `unidade_id` (ex.: `UNI-SANTOS`):
   ```json
   {
     "unidade_id": "UNI-SANTOS",
     "nome_unidade": "Estica Santos",
     "cidade": "Santos",
     "uf": "SP",
     "active": true,
     "created_at": "2026-12-08T00:00:00.000Z",
     "updated_at": "2026-12-08T00:00:00.000Z"
   }
   ```

4. **Vínculo de usuários e definição inicial do Administrador (`users/{uid}`):**
   Crie um documento na coleção `users` com ID exato igual ao **UID** do usuário no Firebase Authentication:
   - **Administrador (`admin`):**
     ```json
     {
       "user_id": "<UID_DO_ADMIN>",
       "email": "admin@estica.com.br",
       "nome": "Administradora Franqueadora",
       "role": "admin",
       "unidade_id": null,
       "authorized_unidade_ids": [],
       "active": true,
       "created_at": "2026-12-08T00:00:00.000Z",
       "updated_at": "2026-12-08T00:00:00.000Z"
     }
     ```
     *(Com `authorized_unidade_ids` vazio `[]` ou omitido, o administrador acessa todas as unidades com `active: true`.)*
   - **Franqueado (`franqueado`):**
     ```json
     {
       "user_id": "<UID_DO_FRANQUEADO>",
       "email": "santos@estica.com.br",
       "nome": "Gestor Santos",
       "role": "franqueado",
       "unidade_id": "UNI-SANTOS",
       "active": true,
       "created_at": "2026-12-08T00:00:00.000Z",
       "updated_at": "2026-12-08T00:00:00.000Z"
     }
     ```

---

## 2. Publicação na Vercel

1. Conecte o repositório na Vercel definindo o **Root Directory** como `sistema-analitico-estica` (caso o repositório contenha a pasta pai).
2. Configure **Environment Variables** (Development / Preview / Production):
   - `NEXT_PUBLIC_FIREBASE_API_KEY`
   - `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN`
   - `NEXT_PUBLIC_FIREBASE_PROJECT_ID` (`analito-estica`)
   - `NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET`
   - `NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID`
   - `NEXT_PUBLIC_FIREBASE_APP_ID`
   - *(Opcional para build com `googleapis`)* `NODE_OPTIONS=--max-old-space-size=4096`
3. Não configure `FIREBASE_PRIVATE_KEY`, `FIREBASE_CLIENT_EMAIL` ou `FIREBASE_SERVICE_ACCOUNT_JSON` (não são utilizados).
4. Execute o deploy de Preview, valide o login real de `admin` e `franqueado` no domínio da Vercel e promova para Produção.

---

## 3. Etapa 2 — Google Sheets API via OAuth 2.0 (sem `GOOGLE_PRIVATE_KEY`)

Quando for ativar a sincronização real com planilhas:
1. Crie credenciais **OAuth 2.0 Client ID (Web application)** no Google Cloud Console com escopo `https://www.googleapis.com/auth/spreadsheets`.
2. Defina no servidor da Vercel (sem prefixo `NEXT_PUBLIC_`):
   - `GOOGLE_OAUTH_CLIENT_ID`
   - `GOOGLE_OAUTH_CLIENT_SECRET`
   - `GOOGLE_OAUTH_REDIRECT_URI`
3. Implemente o callback OAuth administrativo no backend para obter e armazenar o `refresh_token` de forma segura no servidor (nunca acessível ao navegador).
4. Teste primeiro com uma planilha de homologação pelo botão **Testar conexão** e só então clique em **Ativar**.
