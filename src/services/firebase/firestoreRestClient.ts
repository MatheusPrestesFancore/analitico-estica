// src/services/firebase/firestoreRestClient.ts
//
// Cliente REST do Cloud Firestore que SEMPRE repassa o ID Token do chamador
// (usuário final ou identidade de serviço). Assim, toda leitura/gravação feita
// pelo backend da Vercel é avaliada pelas regras de segurança (firestore.rules):
// não há chave privada de Service Account nem bypass de regras.

export class FirestoreRestError extends Error {
  statusCode: number;
  code: string;
  /** Status/mensagem originais do Firestore (somente para logs do servidor; nunca contém token). */
  firestoreStatus?: string;
  firestoreMessage?: string;
  /** Operação REST que falhou (ex.: "commit [...]", "get movement_locks/..."). */
  operation?: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = 'FirestoreRestError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface FirestoreDocSnapshot<T = Record<string, unknown>> {
  id: string;
  exists: boolean;
  data: T | null;
  /** updateTime do documento lido; usado como pré-condição otimista no commit. */
  updateTime?: string;
}

export type FirestoreWriteOp =
  | {
      /** Grava o documento inteiro (cria ou substitui). */
      type: 'set';
      path: string;
      data: Record<string, unknown>;
      /** Pré-condição otimista: só grava se o documento ainda tiver este updateTime. */
      ifUpdateTime?: string;
    }
  | {
      /** Cria o documento; falha (409) se ele já existir. */
      type: 'create';
      path: string;
      data: Record<string, unknown>;
    }
  | {
      /** Atualiza somente os campos informados; falha se o documento não existir. */
      type: 'update';
      path: string;
      data: Record<string, unknown>;
    }
  | {
      type: 'delete';
      path: string;
      /** Pré-condição otimista: só exclui se o documento ainda tiver este updateTime. */
      ifUpdateTime?: string;
    };

export type FirestoreFilterOp =
  | 'EQUAL'
  | 'IN'
  | 'GREATER_THAN_OR_EQUAL'
  | 'LESS_THAN_OR_EQUAL';

export interface FirestoreFilter {
  field: string;
  op: FirestoreFilterOp;
  value: unknown;
}

export interface FirestoreDbClient {
  getDocument<T = Record<string, unknown>>(
    path: string,
    idToken: string,
    transaction?: string
  ): Promise<FirestoreDocSnapshot<T>>;
  runQuery<T = Record<string, unknown>>(
    collectionId: string,
    filters: FirestoreFilter[],
    idToken: string
  ): Promise<Array<{ id: string; data: T }>>;
  beginTransaction(idToken: string): Promise<string>;
  commitTransaction(
    transaction: string,
    writes: FirestoreWriteOp[],
    idToken: string
  ): Promise<void>;
  /** Commit atômico sem transação de leitura (batched write). */
  commitWrites(writes: FirestoreWriteOp[], idToken: string): Promise<void>;
  setDocument(
    path: string,
    data: Record<string, unknown>,
    idToken: string
  ): Promise<void>;
  updateFields(
    path: string,
    data: Record<string, unknown>,
    idToken: string
  ): Promise<void>;
}

type FirestoreRestValue =
  | { nullValue: null }
  | { booleanValue: boolean }
  | { integerValue: string }
  | { doubleValue: number }
  | { stringValue: string }
  | { timestampValue: string }
  | { arrayValue: { values?: FirestoreRestValue[] } }
  | { mapValue: { fields?: Record<string, FirestoreRestValue> } };

export function getFirebaseProjectId(): string {
  const projectId =
    process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || process.env.FIREBASE_PROJECT_ID;
  if (!projectId) {
    throw new FirestoreRestError(
      503,
      'FIREBASE_NOT_CONFIGURED',
      'NEXT_PUBLIC_FIREBASE_PROJECT_ID não configurado.'
    );
  }
  return projectId;
}

function getFirestoreBaseUrl(): { baseUrl: string; documentRoot: string } {
  const projectId = getFirebaseProjectId();
  const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST;
  const origin = emulatorHost
    ? `http://${emulatorHost.replace(/^https?:\/\//, '')}`
    : 'https://firestore.googleapis.com';

  const documentRoot = `projects/${projectId}/databases/(default)/documents`;
  return {
    baseUrl: `${origin}/v1/${documentRoot}`,
    documentRoot,
  };
}

// Qualquer caractere exceto '/' e caracteres de controle; '.', '..' e IDs reservados (__x__) são recusados.
// eslint-disable-next-line no-control-regex
const SAFE_SEGMENT = /^[^/\u0000-\u001f]{1,1500}$/;
const RESERVED_ID = /^__.*__$/;

/**
 * Valida e codifica um caminho "colecao/doc[/subcolecao/doc]".
 * Impede path traversal ("..", "/" embutido em IDs vindos da requisição)
 * e caracteres que alterariam a URL da API REST.
 */
export function encodeDocPath(path: string): string {
  const segments = path.split('/');
  if (segments.length === 0 || segments.length % 2 !== 0) {
    throw new FirestoreRestError(400, 'INVALID_DOCUMENT_PATH', 'Caminho de documento inválido.');
  }
  for (const seg of segments) {
    if (!SAFE_SEGMENT.test(seg) || seg === '.' || seg === '..' || RESERVED_ID.test(seg)) {
      throw new FirestoreRestError(
        400,
        'INVALID_DOCUMENT_ID',
        'Identificador de documento inválido.'
      );
    }
  }
  return segments.map((s) => encodeURIComponent(s)).join('/');
}

export function isSafeDocId(id: unknown): id is string {
  return (
    typeof id === 'string' &&
    SAFE_SEGMENT.test(id) &&
    id !== '.' &&
    id !== '..' &&
    !RESERVED_ID.test(id)
  );
}

function toFirestoreValue(val: unknown): FirestoreRestValue {
  if (val === null || val === undefined) {
    return { nullValue: null };
  }
  if (typeof val === 'boolean') {
    return { booleanValue: val };
  }
  if (typeof val === 'number') {
    if (Number.isInteger(val)) {
      return { integerValue: String(val) };
    }
    return { doubleValue: val };
  }
  if (typeof val === 'string') {
    return { stringValue: val };
  }
  if (Array.isArray(val)) {
    return {
      arrayValue: {
        values: val.map((item) => toFirestoreValue(item)),
      },
    };
  }
  if (typeof val === 'object') {
    return {
      mapValue: {
        fields: toFirestoreFields(val as Record<string, unknown>),
      },
    };
  }
  return { stringValue: String(val) };
}

function toFirestoreFields(
  obj: Record<string, unknown>
): Record<string, FirestoreRestValue> {
  const fields: Record<string, FirestoreRestValue> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) continue;
    fields[k] = toFirestoreValue(v);
  }
  return fields;
}

function fromFirestoreValue(val: FirestoreRestValue): unknown {
  if ('nullValue' in val) return null;
  if ('booleanValue' in val) return val.booleanValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return val.doubleValue;
  if ('stringValue' in val) return val.stringValue;
  if ('timestampValue' in val) return val.timestampValue;
  if ('arrayValue' in val) {
    return (val.arrayValue.values ?? []).map((item) => fromFirestoreValue(item));
  }
  if ('mapValue' in val) {
    return fromFirestoreFields(val.mapValue.fields ?? {});
  }
  return null;
}

function fromFirestoreFields(
  fields: Record<string, FirestoreRestValue>
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) {
    out[k] = fromFirestoreValue(v);
  }
  return out;
}

function extractDocId(fullName: string): string {
  const parts = fullName.split('/');
  return parts[parts.length - 1] || '';
}

async function parseErrorResponse(res: Response): Promise<{
  status: string;
  message: string;
}> {
  try {
    const json = (await res.json()) as
      | { error?: { status?: string; message?: string } }
      | Array<{ error?: { status?: string; message?: string } }>;
    const errObj = Array.isArray(json) ? json[0]?.error : json.error;
    return {
      status: errObj?.status || 'FIRESTORE_ERROR',
      message: errObj?.message || `Erro Firestore (${res.status})`,
    };
  } catch {
    return {
      status: 'FIRESTORE_ERROR',
      message: `Erro Firestore (${res.status})`,
    };
  }
}

export function mapHttpFailure(
  httpStatus: number,
  status: string,
  message: string,
  operation?: string
): FirestoreRestError {
  const err = mapHttpFailureCode(httpStatus, status, message);
  err.firestoreStatus = status;
  err.firestoreMessage = message;
  err.operation = operation;
  return err;
}

function mapHttpFailureCode(
  httpStatus: number,
  status: string,
  message: string
): FirestoreRestError {
  if (httpStatus === 401 || status === 'UNAUTHENTICATED') {
    return new FirestoreRestError(401, 'SESSION_EXPIRED', 'Token expirado ou inválido no Firestore.');
  }
  if (httpStatus === 403 || status === 'PERMISSION_DENIED') {
    return new FirestoreRestError(403, 'FIRESTORE_PERMISSION_DENIED', 'Acesso negado pelas regras de segurança do Firestore.');
  }
  if (status === 'ALREADY_EXISTS') {
    return new FirestoreRestError(409, 'ALREADY_EXISTS', 'O registro já existe (gravação concorrente detectada).');
  }
  if (status === 'FAILED_PRECONDITION') {
    if (/index/i.test(message)) {
      return new FirestoreRestError(
        503,
        'FIRESTORE_INDEX_REQUIRED',
        'Índice do Firestore ausente. Publique o arquivo firestore.indexes.json (firebase deploy --only firestore:indexes).'
      );
    }
    return new FirestoreRestError(409, 'PRECONDITION_FAILED', 'O registro foi alterado ou já existe (gravação concorrente detectada).');
  }
  if (httpStatus === 409 || status === 'ABORTED') {
    return new FirestoreRestError(409, 'TRANSACTION_CONFLICT', 'Conflito de gravação concorrente. Tente novamente.');
  }
  if (httpStatus === 404 || status === 'NOT_FOUND') {
    return new FirestoreRestError(404, 'NOT_FOUND', message);
  }
  return new FirestoreRestError(500, status, message);
}

function formatWrites(writes: FirestoreWriteOp[], documentRoot: string) {
  return writes.map((w) => {
    const docName = `${documentRoot}/${encodeDocPath(w.path)}`;
    if (w.type === 'delete') {
      return {
        delete: docName,
        ...(w.ifUpdateTime ? { currentDocument: { updateTime: w.ifUpdateTime } } : {}),
      };
    }
    if (w.type === 'update') {
      return {
        update: { name: docName, fields: toFirestoreFields(w.data) },
        updateMask: { fieldPaths: Object.keys(w.data).map((k) => `\`${k}\``) },
        currentDocument: { exists: true },
      };
    }
    if (w.type === 'create') {
      return {
        update: { name: docName, fields: toFirestoreFields(w.data) },
        currentDocument: { exists: false },
      };
    }
    return {
      update: { name: docName, fields: toFirestoreFields(w.data) },
      ...(w.ifUpdateTime ? { currentDocument: { updateTime: w.ifUpdateTime } } : {}),
    };
  });
}

export class RestFirestoreClient implements FirestoreDbClient {
  async getDocument<T = Record<string, unknown>>(
    path: string,
    idToken: string,
    transaction?: string
  ): Promise<FirestoreDocSnapshot<T>> {
    const { baseUrl } = getFirestoreBaseUrl();
    const qs = transaction
      ? `?transaction=${encodeURIComponent(transaction)}`
      : '';
    const res = await fetch(`${baseUrl}/${encodeDocPath(path)}${qs}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
      cache: 'no-store',
    });

    if (res.status === 404) {
      return {
        id: extractDocId(path),
        exists: false,
        data: null,
      };
    }

    if (!res.ok) {
      const err = await parseErrorResponse(res);
      throw mapHttpFailure(res.status, err.status, err.message, `get ${path}`);
    }

    const doc = (await res.json()) as {
      name: string;
      fields?: Record<string, FirestoreRestValue>;
      updateTime?: string;
    };

    return {
      id: extractDocId(doc.name),
      exists: true,
      data: fromFirestoreFields(doc.fields ?? {}) as T,
      updateTime: doc.updateTime,
    };
  }

  async runQuery<T = Record<string, unknown>>(
    collectionId: string,
    filters: FirestoreFilter[],
    idToken: string
  ): Promise<Array<{ id: string; data: T }>> {
    const { baseUrl } = getFirestoreBaseUrl();

    const fieldFilters = filters.map((f) => ({
      fieldFilter: {
        field: { fieldPath: f.field },
        op: f.op,
        value: toFirestoreValue(f.value),
      },
    }));

    const where =
      fieldFilters.length === 0
        ? undefined
        : fieldFilters.length === 1
        ? fieldFilters[0]
        : {
            compositeFilter: {
              op: 'AND',
              filters: fieldFilters,
            },
          };

    const res = await fetch(`${baseUrl}:runQuery`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId }],
          ...(where ? { where } : {}),
        },
      }),
      cache: 'no-store',
    });

    if (!res.ok) {
      const err = await parseErrorResponse(res);
      throw mapHttpFailure(res.status, err.status, err.message, `runQuery ${collectionId}`);
    }

    const rows = (await res.json()) as Array<{
      document?: {
        name: string;
        fields?: Record<string, FirestoreRestValue>;
      };
    }>;

    const results: Array<{ id: string; data: T }> = [];
    for (const row of rows) {
      if (!row.document) continue;
      results.push({
        id: extractDocId(row.document.name),
        data: fromFirestoreFields(row.document.fields ?? {}) as T,
      });
    }
    return results;
  }

  async beginTransaction(idToken: string): Promise<string> {
    const { baseUrl } = getFirestoreBaseUrl();
    const res = await fetch(`${baseUrl}:beginTransaction`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        options: { readWrite: {} },
      }),
      cache: 'no-store',
    });

    if (!res.ok) {
      const err = await parseErrorResponse(res);
      throw mapHttpFailure(res.status, err.status, err.message, 'beginTransaction');
    }

    const body = (await res.json()) as { transaction: string };
    return body.transaction;
  }

  async commitTransaction(
    transaction: string,
    writes: FirestoreWriteOp[],
    idToken: string
  ): Promise<void> {
    await this.commit(writes, idToken, transaction);
  }

  async commitWrites(writes: FirestoreWriteOp[], idToken: string): Promise<void> {
    await this.commit(writes, idToken);
  }

  private async commit(
    writes: FirestoreWriteOp[],
    idToken: string,
    transaction?: string
  ): Promise<void> {
    const { baseUrl, documentRoot } = getFirestoreBaseUrl();
    const res = await fetch(`${baseUrl}:commit`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        ...(transaction ? { transaction } : {}),
        writes: formatWrites(writes, documentRoot),
      }),
      cache: 'no-store',
    });

    if (!res.ok) {
      const err = await parseErrorResponse(res);
      throw mapHttpFailure(
        res.status,
        err.status,
        err.message,
        `commit [${writes.map((w) => `${w.type} ${w.path}`).join(', ')}]`
      );
    }
  }

  async setDocument(
    path: string,
    data: Record<string, unknown>,
    idToken: string
  ): Promise<void> {
    await this.commit([{ type: 'set', path, data }], idToken);
  }

  async updateFields(
    path: string,
    data: Record<string, unknown>,
    idToken: string
  ): Promise<void> {
    await this.commit([{ type: 'update', path, data }], idToken);
  }
}

export const firestoreRestClient = new RestFirestoreClient();
