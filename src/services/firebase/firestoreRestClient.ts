// src/services/firebase/firestoreRestClient.ts

export class FirestoreRestError extends Error {
  statusCode: number;
  code: string;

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
}

export type FirestoreWriteOp =
  | {
      type: 'set';
      path: string;
      data: Record<string, unknown>;
    }
  | {
      type: 'update';
      path: string;
      data: Record<string, unknown>;
    }
  | {
      type: 'delete';
      path: string;
    };

export interface FirestoreFilter {
  field: string;
  op: 'EQUAL' | 'IN';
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
    const json = (await res.json()) as {
      error?: { status?: string; message?: string };
    };
    return {
      status: json.error?.status || 'FIRESTORE_ERROR',
      message: json.error?.message || `Erro Firestore (${res.status})`,
    };
  } catch {
    return {
      status: 'FIRESTORE_ERROR',
      message: `Erro Firestore (${res.status})`,
    };
  }
}

function mapHttpFailure(httpStatus: number, status: string, message: string): FirestoreRestError {
  if (httpStatus === 401 || status === 'UNAUTHENTICATED') {
    return new FirestoreRestError(401, 'SESSION_EXPIRED', 'Token expirado ou inválido no Firestore.');
  }
  if (httpStatus === 403 || status === 'PERMISSION_DENIED') {
    return new FirestoreRestError(403, 'FIRESTORE_PERMISSION_DENIED', 'Acesso negado pelas regras de segurança do Firestore.');
  }
  if (httpStatus === 409 || status === 'ABORTED' || status === 'ALREADY_EXISTS') {
    return new FirestoreRestError(409, 'TRANSACTION_CONFLICT', 'Conflito de gravação concorrente. Tente novamente.');
  }
  if (httpStatus === 404 || status === 'NOT_FOUND') {
    return new FirestoreRestError(404, 'NOT_FOUND', message);
  }
  return new FirestoreRestError(500, status, message);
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
    const res = await fetch(`${baseUrl}/${path}${qs}`, {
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
      throw mapHttpFailure(res.status, err.status, err.message);
    }

    const doc = (await res.json()) as {
      name: string;
      fields?: Record<string, FirestoreRestValue>;
    };

    return {
      id: extractDocId(doc.name),
      exists: true,
      data: fromFirestoreFields(doc.fields ?? {}) as T,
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
      throw mapHttpFailure(res.status, err.status, err.message);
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
      throw mapHttpFailure(res.status, err.status, err.message);
    }

    const body = (await res.json()) as { transaction: string };
    return body.transaction;
  }

  async commitTransaction(
    transaction: string,
    writes: FirestoreWriteOp[],
    idToken: string
  ): Promise<void> {
    const { baseUrl, documentRoot } = getFirestoreBaseUrl();

    const formattedWrites = writes.map((w) => {
      const docName = `${documentRoot}/${w.path}`;
      if (w.type === 'delete') {
        return { delete: docName };
      }
      if (w.type === 'update') {
        const fieldPaths = Object.keys(w.data);
        return {
          update: {
            name: docName,
            fields: toFirestoreFields(w.data),
          },
          updateMask: { fieldPaths },
          currentDocument: { exists: true },
        };
      }
      return {
        update: {
          name: docName,
          fields: toFirestoreFields(w.data),
        },
      };
    });

    const res = await fetch(`${baseUrl}:commit`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        transaction,
        writes: formattedWrites,
      }),
      cache: 'no-store',
    });

    if (!res.ok) {
      const err = await parseErrorResponse(res);
      throw mapHttpFailure(res.status, err.status, err.message);
    }
  }

  async setDocument(
    path: string,
    data: Record<string, unknown>,
    idToken: string
  ): Promise<void> {
    const { baseUrl } = getFirestoreBaseUrl();
    const res = await fetch(`${baseUrl}/${path}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        fields: toFirestoreFields(data),
      }),
      cache: 'no-store',
    });

    if (!res.ok) {
      const err = await parseErrorResponse(res);
      throw mapHttpFailure(res.status, err.status, err.message);
    }
  }

  async updateFields(
    path: string,
    data: Record<string, unknown>,
    idToken: string
  ): Promise<void> {
    const { baseUrl } = getFirestoreBaseUrl();
    const maskParams = Object.keys(data)
      .map((field) => `updateMask.fieldPaths=${encodeURIComponent(field)}`)
      .join('&');

    const res = await fetch(
      `${baseUrl}/${path}?currentDocument.exists=true&${maskParams}`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          fields: toFirestoreFields(data),
        }),
        cache: 'no-store',
      }
    );

    if (!res.ok) {
      const err = await parseErrorResponse(res);
      throw mapHttpFailure(res.status, err.status, err.message);
    }
  }
}

export const firestoreRestClient = new RestFirestoreClient();
