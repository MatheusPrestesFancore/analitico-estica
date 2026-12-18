// Banco em memória que implementa FirestoreDbClient (SIMULAÇÃO — não avalia firestore.rules).
// Reproduz as pré-condições do Firestore (create = não existe; update = existe) e permite
// injetar conflitos de transação para testar concorrência.
import {
  FirestoreRestError,
  type FirestoreDbClient,
  type FirestoreDocSnapshot,
  type FirestoreFilter,
  type FirestoreWriteOp,
} from '@/src/services/firebase/firestoreRestClient';

export class FakeFirestore implements FirestoreDbClient {
  docs = new Map<string, Record<string, unknown>>();
  commits: FirestoreWriteOp[][] = [];
  /** Executado antes de cada commit (permite simular gravação concorrente). */
  beforeCommit: ((writes: FirestoreWriteOp[]) => void) | null = null;
  /** Quantidade de commits que devem falhar com ABORTED (conflito de transação). */
  abortNextCommits = 0;
  private txCounter = 0;

  /** updateTime simulado por documento (pré-condição otimista). */
  private versions = new Map<string, string>();
  private clock = 0;

  private touch(path: string): void {
    this.clock += 1;
    this.versions.set(path, `t${this.clock}`);
  }

  seed(path: string, data: Record<string, unknown>): void {
    this.docs.set(path, structuredClone(data));
    this.touch(path);
  }

  get<T = Record<string, unknown>>(path: string): T | undefined {
    const d = this.docs.get(path);
    return d ? (structuredClone(d) as T) : undefined;
  }

  async getDocument<T = Record<string, unknown>>(path: string): Promise<FirestoreDocSnapshot<T>> {
    const id = path.split('/').pop() || '';
    const d = this.docs.get(path);
    return d
      ? { id, exists: true, data: structuredClone(d) as T, updateTime: this.versions.get(path) }
      : { id, exists: false, data: null };
  }

  async runQuery<T = Record<string, unknown>>(
    collectionId: string,
    filters: FirestoreFilter[]
  ): Promise<Array<{ id: string; data: T }>> {
    const out: Array<{ id: string; data: T }> = [];
    for (const [path, data] of this.docs) {
      const parts = path.split('/');
      if (parts.length !== 2 || parts[0] !== collectionId) continue;
      const ok = filters.every((f) => {
        const v = data[f.field] as string | number | boolean;
        switch (f.op) {
          case 'EQUAL':
            return v === f.value;
          case 'IN':
            return (f.value as unknown[]).includes(v);
          case 'GREATER_THAN_OR_EQUAL':
            return v >= (f.value as string | number);
          case 'LESS_THAN_OR_EQUAL':
            return v <= (f.value as string | number);
          default:
            return false;
        }
      });
      if (ok) out.push({ id: parts[1], data: structuredClone(data) as T });
    }
    return out;
  }

  async beginTransaction(): Promise<string> {
    this.txCounter += 1;
    return `tx-${this.txCounter}`;
  }

  async commitTransaction(_tx: string, writes: FirestoreWriteOp[]): Promise<void> {
    await this.commitWrites(writes);
  }

  async commitWrites(writes: FirestoreWriteOp[]): Promise<void> {
    if (this.abortNextCommits > 0) {
      this.abortNextCommits -= 1;
      throw new FirestoreRestError(409, 'TRANSACTION_CONFLICT', 'aborted');
    }
    this.beforeCommit?.(writes);
    // valida todas as pré-condições antes de aplicar (atomicidade)
    for (const w of writes) {
      const exists = this.docs.has(w.path);
      if (w.type === 'create' && exists) {
        throw new FirestoreRestError(409, 'ALREADY_EXISTS', `exists: ${w.path}`);
      }
      if (w.type === 'update' && !exists) {
        throw new FirestoreRestError(404, 'NOT_FOUND', `missing: ${w.path}`);
      }
      if ((w.type === 'set' || w.type === 'delete') && w.ifUpdateTime && this.versions.get(w.path) !== w.ifUpdateTime) {
        throw new FirestoreRestError(409, 'PRECONDITION_FAILED', `stale: ${w.path}`);
      }
    }
    for (const w of writes) {
      if (w.type === 'delete') {
        this.docs.delete(w.path);
        this.versions.delete(w.path);
        continue;
      }
      if (w.type === 'update') this.docs.set(w.path, { ...this.docs.get(w.path), ...structuredClone(w.data) });
      else this.docs.set(w.path, structuredClone(w.data));
      this.touch(w.path);
    }
    this.commits.push(writes);
  }

  async setDocument(path: string, data: Record<string, unknown>): Promise<void> {
    await this.commitWrites([{ type: 'set', path, data }]);
  }

  async updateFields(path: string, data: Record<string, unknown>): Promise<void> {
    await this.commitWrites([{ type: 'update', path, data }]);
  }

  docsIn(collection: string): Array<Record<string, unknown>> {
    return [...this.docs.entries()]
      .filter(([p]) => p.startsWith(`${collection}/`) && p.split('/').length === 2)
      .map(([, d]) => d);
  }
}
