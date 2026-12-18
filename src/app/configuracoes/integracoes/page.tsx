// src/app/configuracoes/integracoes/page.tsx
'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Alert,
  AlertDescription,
  AlertIcon,
  AlertTitle,
  Badge,
  Box,
  Button,
  Heading,
  HStack,
  Text,
  useColorModeValue,
  useDisclosure,
  useToast,
  VStack,
} from '@chakra-ui/react';
import EsticaSidebarShell from '@/src/components/estica/EsticaSidebarShell';
import IntegrationFormCard, {
  type SaveIntegrationPayload,
} from '@/src/components/estica/integrations/IntegrationFormCard';
import RegisteredIntegrationsList from '@/src/components/estica/integrations/RegisteredIntegrationsList';
import MappingPreviewModal from '@/src/components/estica/integrations/MappingPreviewModal';
import { useEsticaSession } from '@/src/context/EsticaSessionContext';
import type { HeaderSuggestion } from '@/src/services/integrations/spreadsheetUtils';
import type {
  EsticaFieldKey,
  IntegrationActionType,
  IntegrationType,
  SheetIntegrationConfig,
} from '@/src/types/integrations';

export default function IntegracoesPage() {
  const toast = useToast();
  const { authSession, isAdmin, authorizedFetch, handleUnauthorizedResponse } =
    useEsticaSession();

  const [integrations, setIntegrations] = useState<SheetIntegrationConfig[]>([]);
  const [googleSheetsConfigured, setGoogleSheetsConfigured] =
    useState<boolean>(false);
  const [loadingList, setLoadingList] = useState<boolean>(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editingIntegration, setEditingIntegration] =
    useState<SheetIntegrationConfig | null>(null);
  const [previewIntegration, setPreviewIntegration] =
    useState<SheetIntegrationConfig | null>(null);

  const {
    isOpen: isPreviewOpen,
    onOpen: onPreviewOpen,
    onClose: onPreviewClose,
  } = useDisclosure();

  const [googleStatus, setGoogleStatus] = useState<{
    connected: boolean;
    connect_flow_available: boolean;
    service_identity_configured: boolean;
    source: 'firestore' | 'env' | null;
    account_email: string | null;
    missing_env?: string[];
  } | null>(null);
  const [googleBusy, setGoogleBusy] = useState<boolean>(false);

  const missingEnv = googleStatus?.missing_env ?? [];
  const textColor = useColorModeValue('#182E54', '#F2F6FF');
  const mutedText = useColorModeValue('#5B6E8C', '#94A8C7');

  const fetchIntegrations = useCallback(async () => {
    if (!isAdmin) return;
    setLoadingList(true);
    try {
      const res = await authorizedFetch('/api/integrations', { cache: 'no-store' });
      if (await handleUnauthorizedResponse(res.status)) return;
      const data = (await res.json()) as {
        integrations?: SheetIntegrationConfig[];
        google_sheets_configured?: boolean;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Erro ao carregar integrações.');
      }
      setIntegrations(data.integrations ?? []);
      setGoogleSheetsConfigured(Boolean(data.google_sheets_configured));
    } catch (err) {
      toast({
        title: 'Erro ao carregar integrações',
        description:
          err instanceof Error ? err.message : 'Falha na leitura do Firestore.',
        status: 'error',
        duration: 4500,
        isClosable: true,
      });
    } finally {
      setLoadingList(false);
    }
  }, [isAdmin, authorizedFetch, handleUnauthorizedResponse, toast]);

  const fetchGoogleStatus = useCallback(async () => {
    if (!isAdmin) return;
    try {
      const res = await authorizedFetch('/api/integrations/google/status', { cache: 'no-store' });
      if (await handleUnauthorizedResponse(res.status)) return;
      if (res.ok) {
        setGoogleStatus(await res.json());
      }
    } catch {
      setGoogleStatus(null);
    }
  }, [isAdmin, authorizedFetch, handleUnauthorizedResponse]);

  useEffect(() => {
    fetchIntegrations();
    fetchGoogleStatus();
  }, [fetchIntegrations, fetchGoogleStatus]);

  // Resultado do retorno do consentimento Google (?google_oauth=connected|error)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const result = params.get('google_oauth');
    if (!result) return;
    toast({
      title: result === 'connected' ? 'Conta Google conectada' : 'Autorização Google não concluída',
      description:
        result === 'connected'
          ? 'Use "Testar conexão" e "Ativar" em cada planilha para iniciar a sincronização.'
          : `Motivo: ${params.get('reason') || 'desconhecido'}.`,
      status: result === 'connected' ? 'success' : 'error',
      duration: 6000,
      isClosable: true,
    });
    window.history.replaceState(null, '', window.location.pathname);
  }, [toast]);

  const handleConnectGoogle = async () => {
    setGoogleBusy(true);
    try {
      const res = await authorizedFetch('/api/integrations/google/oauth/start', { method: 'POST' });
      if (await handleUnauthorizedResponse(res.status)) return;
      const data = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !data.url) {
        throw new Error(data.error || 'Não foi possível iniciar a autorização Google.');
      }
      window.location.assign(data.url);
    } catch (err) {
      toast({
        title: 'Conexão Google indisponível',
        description: err instanceof Error ? err.message : 'Erro ao iniciar OAuth.',
        status: 'error',
        duration: 6000,
        isClosable: true,
      });
      setGoogleBusy(false);
    }
  };

  const handleRetrySync = async () => {
    setGoogleBusy(true);
    try {
      const res = await authorizedFetch('/api/integrations/sync/retry', { method: 'POST' });
      if (await handleUnauthorizedResponse(res.status)) return;
      const data = (await res.json()) as { message?: string; error?: string; failed?: number };
      toast({
        title: res.ok ? 'Reenvio executado' : 'Reenvio não executado',
        description: data.message || data.error,
        status: res.ok ? (data.failed ? 'warning' : 'success') : 'error',
        duration: 6000,
        isClosable: true,
      });
      await fetchIntegrations();
    } finally {
      setGoogleBusy(false);
    }
  };

  const handleSaveIntegration = async (
    payload: SaveIntegrationPayload
  ): Promise<boolean> => {
    try {
      const res = await authorizedFetch('/api/integrations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (await handleUnauthorizedResponse(res.status)) return false;

      const data = (await res.json()) as {
        integration?: SheetIntegrationConfig;
        google_sheets_configured?: boolean;
        error?: string;
      };

      if (!res.ok || !data.integration) {
        toast({
          title: 'Não foi possível salvar a integração',
          description: data.error || 'Erro ao gravar no Firestore.',
          status: 'error',
          duration: 5000,
          isClosable: true,
        });
        return false;
      }

      setGoogleSheetsConfigured(Boolean(data.google_sheets_configured));
      await fetchIntegrations();
      toast({
        title: payload.integration_id
          ? 'Integração atualizada no Firestore'
          : 'Integração salva no Firestore',
        description: data.google_sheets_configured
          ? 'Clique em "Testar conexão" e "Ativar" quando desejar iniciar a sincronização.'
          : 'Salva com status "Não configurada" até a configuração das credenciais Google no backend.',
        status: 'success',
        duration: 5000,
        isClosable: true,
      });
      return true;
    } catch {
      toast({
        title: 'Erro de comunicação',
        description: 'Falha ao salvar a integração no servidor.',
        status: 'error',
        duration: 4500,
        isClosable: true,
      });
      return false;
    }
  };

  const handleTestDraftConnection = async (params: {
    spreadsheet_url: string;
    sheet_name: string;
    integration_type: IntegrationType;
    write_test_column?: string;
  }) => {
    const res = await authorizedFetch('/api/integrations/test-connection', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    if (await handleUnauthorizedResponse(res.status)) {
      return { ok: false, configured: false, message: 'Sessão expirada.' };
    }
    const data = (await res.json()) as {
      ok?: boolean;
      configured?: boolean;
      message?: string;
      error?: string;
      header_suggestions?: Partial<Record<EsticaFieldKey, HeaderSuggestion>>;
    };
    return {
      ok: Boolean(data.ok),
      configured: Boolean(data.configured),
      message: data.message || data.error || 'Não foi possível testar a conexão.',
      header_suggestions: data.header_suggestions,
    };
  };

  const handleAction = async (
    integrationId: string,
    action: IntegrationActionType
  ) => {
    setBusyId(integrationId);
    try {
      const res = await authorizedFetch('/api/integrations', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ integration_id: integrationId, action }),
      });
      if (await handleUnauthorizedResponse(res.status)) return;

      const data = (await res.json()) as {
        ok?: boolean;
        message?: string;
        error?: string;
        google_sheets_configured?: boolean;
      };

      if (!res.ok) {
        toast({
          title: 'Ação não concluída',
          description: data.error || data.message || 'Erro ao atualizar integração.',
          status: 'error',
          duration: 5000,
          isClosable: true,
        });
        return;
      }

      if (typeof data.google_sheets_configured === 'boolean') {
        setGoogleSheetsConfigured(data.google_sheets_configured);
      }

      await fetchIntegrations();
      toast({
        title: data.ok ? 'Integração atualizada' : 'Validação pendente ou falhou',
        description: data.message,
        status: data.ok ? 'success' : 'warning',
        duration: 5000,
        isClosable: true,
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleOpenPreview = (config: SheetIntegrationConfig) => {
    setPreviewIntegration(config);
    onPreviewOpen();
  };

  return (
    <EsticaSidebarShell>
      <VStack align="stretch" spacing={6} maxW="1200px" mx="auto">
        <HStack justify="space-between" flexWrap="wrap" gap={3}>
          <Box>
            <HStack spacing={2} mb={1}>
              <Text
                fontSize="xs"
                color={mutedText}
                textTransform="uppercase"
                fontWeight="bold"
              >
                Configurações → Integrações
              </Text>
              {isAdmin && (
                <Badge
                  colorScheme={googleSheetsConfigured ? 'green' : 'gray'}
                  variant="subtle"
                >
                  {googleSheetsConfigured
                    ? 'Google Sheets API Configurada'
                    : 'Google Sheets API Não Configurada'}
                </Badge>
              )}
              {isAdmin && googleStatus?.connected && googleStatus.account_email && (
                <Text fontSize="xs" color={mutedText}>
                  Conta: {googleStatus.account_email}
                </Text>
              )}
            </HStack>
            <Heading size="lg" color={textColor}>
              Integrações com Google Sheets
            </Heading>
            <Text fontSize="sm" color={mutedText} mt={1}>
              Gerenciamento administrativo de planilhas por franquia, campos enviados e mapeamento de colunas.
            </Text>
          </Box>
          {isAdmin && (
            <HStack spacing={2} flexWrap="wrap">
              {googleStatus?.connect_flow_available && (
                <Button
                  size="sm"
                  variant="outline"
                  borderRadius="lg"
                  isLoading={googleBusy}
                  onClick={handleConnectGoogle}
                >
                  {googleStatus.connected && googleStatus.source === 'firestore'
                    ? 'Reconectar conta Google'
                    : 'Conectar conta Google'}
                </Button>
              )}
              {googleSheetsConfigured && (
                <Button
                  size="sm"
                  bg="#1556BC"
                  color="white"
                  _hover={{ bg: '#11469A' }}
                  borderRadius="lg"
                  isLoading={googleBusy}
                  onClick={handleRetrySync}
                >
                  Reenviar pendentes
                </Button>
              )}
            </HStack>
          )}
        </HStack>

        {!isAdmin ? (
          <VStack align="stretch" spacing={4}>
            <Alert status="error" borderRadius="lg" variant="left-accent">
              <AlertIcon />
              <Box>
                <AlertTitle>
                  Acesso restrito aos administradores da franqueadora
                </AlertTitle>
                <AlertDescription fontSize="sm">
                  Esta área é exclusiva para administradores. Sua conta ({authSession?.user.email}) não possui permissão para acessar Configurações → Integrações.
                </AlertDescription>
              </Box>
            </Alert>

            <Box>
              <Button
                as={Link}
                href="/movimento-diario"
                bg="#1556BC"
                color="white"
                _hover={{ bg: '#11469A' }}
                borderRadius="lg"
                size="sm"
              >
                Voltar para Movimento diário
              </Button>
            </Box>
          </VStack>
        ) : (
          <>
            {/* Aviso dinâmico: calculado no servidor (somente nomes de variáveis, nunca valores). */}
            {googleStatus && (missingEnv.length > 0 || !googleSheetsConfigured) && (
              <Alert status="info" borderRadius="lg" variant="left-accent">
                <AlertIcon />
                <Box fontSize="sm">
                  <AlertTitle>
                    {missingEnv.length > 0
                      ? 'Google Sheets API ainda não configurada'
                      : 'Conta Google ainda não conectada'}
                  </AlertTitle>
                  <AlertDescription>
                    As configurações já são persistidas no Cloud Firestore.{' '}
                    {missingEnv.length > 0 ? (
                      <>
                        Configure no servidor (Vercel):{' '}
                        {missingEnv.map((name, i) => (
                          <span key={name}>
                            {i > 0 ? ', ' : ''}
                            <code>{name}</code>
                          </span>
                        ))}
                        .
                      </>
                    ) : googleStatus.connect_flow_available ? (
                      <>Clique em <strong>Conectar conta Google</strong> e autorize o acesso às planilhas com a conta que é editora delas.</>
                    ) : null}{' '}
                    Depois disso, os botões <strong>Testar conexão</strong>, <strong>Ativar</strong> e a sincronização automática serão habilitados.
                  </AlertDescription>
                </Box>
              </Alert>
            )}

            <IntegrationFormCard
              authorizedUnits={authSession?.authorized_units ?? []}
              googleSheetsConfigured={googleSheetsConfigured}
              editingIntegration={editingIntegration}
              onCancelEdit={() => setEditingIntegration(null)}
              onSaveIntegration={handleSaveIntegration}
              onPreviewMapping={handleOpenPreview}
              onTestDraftConnection={handleTestDraftConnection}
            />

            <RegisteredIntegrationsList
              authorizedUnits={authSession?.authorized_units ?? []}
              integrations={integrations}
              googleSheetsConfigured={googleSheetsConfigured}
              loading={loadingList}
              busyId={busyId}
              onView={handleOpenPreview}
              onEdit={(item) => {
                setEditingIntegration(item);
                if (typeof window !== 'undefined') {
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }
              }}
              onAction={handleAction}
            />
          </>
        )}
      </VStack>

      <MappingPreviewModal
        integration={previewIntegration}
        isOpen={isPreviewOpen}
        onClose={onPreviewClose}
      />
    </EsticaSidebarShell>
  );
}
