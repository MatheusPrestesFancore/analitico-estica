// src/context/EsticaSessionContext.tsx
'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  onIdTokenChanged,
  signInWithEmailAndPassword,
  signOut,
  type User,
} from 'firebase/auth';
import {
  getFirebaseClientAuth,
  isFirebaseClientConfigured,
} from '@/lib/firebase';
import type {
  AuthenticatedEsticaSession,
  EsticaUnitRecord,
} from '@/src/types/auth';
import type { EsticaUserSession } from '@/src/types/integrations';
import type {
  MovementRecord,
  MovimentoFormStatus,
  MovimentoPeriodo,
} from '@/src/types/movements';

export type { MovimentoPeriodo, MovimentoFormStatus as MovimentoStatus };

export interface MovimentoFormState {
  movement_id: string | null;
  unidade_id: string | null;
  unidade_nome: string | null;
  dataMovimento: string;
  periodo: MovimentoPeriodo;
  sessoes25: string;
  sessoes50: string;
  sessoesExperimentais: string;
  faltasExperimentais: string;
  faltasClientes: string;
  cancelamentos: string;
  observacoes: string;
  status: MovimentoFormStatus;
}

export function getTodayIsoDate(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export const INITIAL_MOVIMENTO_STATE = (): MovimentoFormState => ({
  movement_id: null,
  unidade_id: null,
  unidade_nome: null,
  dataMovimento: getTodayIsoDate(),
  periodo: 'Matutino',
  sessoes25: '',
  sessoes50: '',
  sessoesExperimentais: '',
  faltasExperimentais: '',
  faltasClientes: '',
  cancelamentos: '',
  observacoes: '',
  status: 'Novo movimento',
});

interface LoginResponse {
  ok: boolean;
  error?: string;
}

interface EsticaSessionContextValue {
  authLoading: boolean;
  authenticated: boolean;
  firebaseConfigured: boolean;
  authSession: AuthenticatedEsticaSession | null;
  session: EsticaUserSession | null;
  isAdmin: boolean;
  selectedAdminUnitId: string;
  setSelectedAdminUnitId: (unidadeId: string) => void;
  activeMovimentoUnit: EsticaUnitRecord | null;
  login: (email: string, password: string) => Promise<LoginResponse>;
  logout: () => Promise<void>;
  refreshSession: () => Promise<void>;
  authorizedFetch: (
    input: RequestInfo | URL,
    init?: RequestInit
  ) => Promise<Response>;
  handleUnauthorizedResponse: (status: number) => Promise<boolean>;
  movimento: MovimentoFormState;
  setMovimento: React.Dispatch<React.SetStateAction<MovimentoFormState>>;
  loadDraftIntoForm: (record: MovementRecord) => void;
  resetMovimentoForm: () => void;
}

function mapFirebaseAuthError(error: unknown): string {
  const code = (error as { code?: string })?.code ?? '';
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'E-mail ou senha inválidos.';
    case 'auth/invalid-email':
      return 'Formato de e-mail inválido.';
    case 'auth/user-disabled':
      return 'Usuário desativado no Firebase Authentication.';
    case 'auth/too-many-requests':
      return 'Muitas tentativas seguidas. Aguarde alguns instantes e tente novamente.';
    case 'auth/network-request-failed':
      return 'Falha de rede ao conectar ao Firebase Authentication.';
    default:
      return 'Não foi possível autenticar no Firebase Authentication.';
  }
}

const EsticaSessionContext = createContext<EsticaSessionContextValue>({
  authLoading: true,
  authenticated: false,
  firebaseConfigured: false,
  authSession: null,
  session: null,
  isAdmin: false,
  selectedAdminUnitId: '',
  setSelectedAdminUnitId: () => {},
  activeMovimentoUnit: null,
  login: async () => ({ ok: false }),
  logout: async () => {},
  refreshSession: async () => {},
  authorizedFetch: async () => new Response(null, { status: 401 }),
  handleUnauthorizedResponse: async () => false,
  movimento: INITIAL_MOVIMENTO_STATE(),
  setMovimento: () => {},
  loadDraftIntoForm: () => {},
  resetMovimentoForm: () => {},
});

export function EsticaSessionProvider({ children }: { children: ReactNode }) {
  const [authLoading, setAuthLoading] = useState<boolean>(true);
  const [authSession, setAuthSession] =
    useState<AuthenticatedEsticaSession | null>(null);
  const [selectedAdminUnitId, setSelectedAdminUnitId] = useState<string>('');
  const [movimento, setMovimento] = useState<MovimentoFormState>(
    INITIAL_MOVIMENTO_STATE
  );
  const currentUserRef = useRef<User | null>(null);
  const firebaseConfigured = isFirebaseClientConfigured();

  const syncDefaultAdminUnit = useCallback(
    (nextSession: AuthenticatedEsticaSession | null) => {
      if (!nextSession || nextSession.user.role !== 'admin') {
        setSelectedAdminUnitId('');
        return;
      }
      setSelectedAdminUnitId((prev) => {
        if (
          prev &&
          nextSession.authorized_units.some((u) => u.unidade_id === prev)
        ) {
          return prev;
        }
        return nextSession.authorized_units[0]?.unidade_id ?? '';
      });
    },
    []
  );

  const fetchBackendSession = useCallback(
    async (firebaseUser: User | null): Promise<{
      ok: boolean;
      error?: string;
      session?: AuthenticatedEsticaSession;
    }> => {
      if (!firebaseUser) {
        setAuthSession(null);
        setSelectedAdminUnitId('');
        return { ok: false, error: 'Não autenticado.' };
      }

      try {
        const idToken = await firebaseUser.getIdToken();
        const res = await fetch('/api/auth/session', {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${idToken}`,
          },
          cache: 'no-store',
        });

        const data = (await res.json()) as {
          authenticated: boolean;
          session: AuthenticatedEsticaSession | null;
          error?: string;
        };

        if (!res.ok || !data.session) {
          setAuthSession(null);
          setSelectedAdminUnitId('');
          return {
            ok: false,
            error: data.error || 'Usuário sem permissão ou unidade vinculada.',
          };
        }

        setAuthSession(data.session);
        syncDefaultAdminUnit(data.session);
        return { ok: true, session: data.session };
      } catch {
        setAuthSession(null);
        return {
          ok: false,
          error: 'Erro de comunicação ao validar sessão no servidor.',
        };
      }
    },
    [syncDefaultAdminUnit]
  );

  const refreshSession = useCallback(async () => {
    const auth = getFirebaseClientAuth();
    if (!auth) {
      setAuthSession(null);
      setAuthLoading(false);
      return;
    }
    setAuthLoading(true);
    try {
      await fetchBackendSession(auth.currentUser ?? currentUserRef.current);
    } finally {
      setAuthLoading(false);
    }
  }, [fetchBackendSession]);

  useEffect(() => {
    const auth = getFirebaseClientAuth();
    if (!auth) {
      setAuthLoading(false);
      return;
    }

    const unsubscribe = onIdTokenChanged(auth, async (firebaseUser) => {
      currentUserRef.current = firebaseUser;
      if (!firebaseUser) {
        setAuthSession(null);
        setSelectedAdminUnitId('');
        setAuthLoading(false);
        return;
      }
      setAuthLoading(true);
      await fetchBackendSession(firebaseUser);
      setAuthLoading(false);
    });

    return () => unsubscribe();
  }, [fetchBackendSession]);

  const login = useCallback(
    async (email: string, password: string): Promise<LoginResponse> => {
      const auth = getFirebaseClientAuth();
      if (!auth) {
        return {
          ok: false,
          error:
            'Firebase Authentication não configurado. Preencha as variáveis NEXT_PUBLIC_FIREBASE_* no ambiente.',
        };
      }

      try {
        const credential = await signInWithEmailAndPassword(
          auth,
          email.trim(),
          password
        );
        currentUserRef.current = credential.user;
        const result = await fetchBackendSession(credential.user);

        if (!result.ok || !result.session) {
          await signOut(auth).catch(() => {});
          currentUserRef.current = null;
          return {
            ok: false,
            error: result.error || 'Usuário sem permissão ou unidade vinculada.',
          };
        }

        setMovimento(INITIAL_MOVIMENTO_STATE());
        return { ok: true };
      } catch (err) {
        return {
          ok: false,
          error: mapFirebaseAuthError(err),
        };
      }
    },
    [fetchBackendSession]
  );

  const logout = useCallback(async () => {
    const auth = getFirebaseClientAuth();
    try {
      if (auth) {
        await signOut(auth).catch(() => {});
      }
    } finally {
      currentUserRef.current = null;
      setAuthSession(null);
      setSelectedAdminUnitId('');
      setMovimento(INITIAL_MOVIMENTO_STATE());
    }
  }, []);

  const authorizedFetch = useCallback(
    async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const auth = getFirebaseClientAuth();
      const user = auth?.currentUser ?? currentUserRef.current;
      if (!user) {
        return new Response(
          JSON.stringify({ error: 'Sessão não autenticada.', code: 'UNAUTHENTICATED' }),
          {
            status: 401,
            headers: { 'Content-Type': 'application/json' },
          }
        );
      }

      const idToken = await user.getIdToken();
      const headers = new Headers(init?.headers);
      headers.set('Authorization', `Bearer ${idToken}`);

      return fetch(input, {
        ...init,
        headers,
      });
    },
    []
  );

  const handleUnauthorizedResponse = useCallback(
    async (status: number): Promise<boolean> => {
      if (status !== 401) return false;
      await logout();
      if (typeof window !== 'undefined') {
        window.location.href = '/login?expired=1';
      }
      return true;
    },
    [logout]
  );

  const isAdmin = authSession?.user.role === 'admin';

  const activeMovimentoUnit = useMemo<EsticaUnitRecord | null>(() => {
    if (!authSession) return null;
    if (authSession.user.role === 'franqueado') {
      return authSession.unit;
    }
    return (
      authSession.authorized_units.find(
        (u) => u.unidade_id === selectedAdminUnitId
      ) ??
      authSession.authorized_units[0] ??
      null
    );
  }, [authSession, selectedAdminUnitId]);

  const session = useMemo<EsticaUserSession | null>(() => {
    if (!authSession) return null;
    const unitForDisplay = activeMovimentoUnit ?? authSession.unit;
    return {
      user_id: authSession.user.user_id,
      nome: authSession.user.nome,
      email: authSession.user.email,
      role: authSession.user.role,
      unidade_id: authSession.user.unidade_id,
      cidade_uf: unitForDisplay
        ? `${unitForDisplay.cidade}/${unitForDisplay.uf}`
        : '',
    };
  }, [authSession, activeMovimentoUnit]);

  const loadDraftIntoForm = useCallback((record: MovementRecord) => {
    setMovimento({
      movement_id: record.movement_id,
      unidade_id: record.unidade_id,
      unidade_nome: record.unidade_nome,
      dataMovimento: record.data_movimento,
      periodo: record.periodo,
      sessoes25: String(record.sessoes_25),
      sessoes50: String(record.sessoes_50),
      sessoesExperimentais: String(record.sessoes_experimentais),
      faltasExperimentais: String(record.faltas_experimentais),
      faltasClientes: String(record.faltas_clientes),
      cancelamentos: String(record.cancelamentos),
      observacoes: record.observacoes ?? '',
      status: record.status,
    });
  }, []);

  const resetMovimentoForm = useCallback(() => {
    setMovimento(INITIAL_MOVIMENTO_STATE());
  }, []);

  return (
    <EsticaSessionContext.Provider
      value={{
        authLoading,
        authenticated: Boolean(authSession),
        firebaseConfigured,
        authSession,
        session,
        isAdmin,
        selectedAdminUnitId,
        setSelectedAdminUnitId,
        activeMovimentoUnit,
        login,
        logout,
        refreshSession,
        authorizedFetch,
        handleUnauthorizedResponse,
        movimento,
        setMovimento,
        loadDraftIntoForm,
        resetMovimentoForm,
      }}
    >
      {children}
    </EsticaSessionContext.Provider>
  );
}

export const useEsticaSession = () => useContext(EsticaSessionContext);
