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
import type {
  IntegrationActionType,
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

  useEffect(() => {
    fetchIntegrations();
  }, [fetchIntegrations]);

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
  }) => {
    const res = await authorizedFetch('/api/integrations/test-connection', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    if (await handleUnauthorizedResponse(res.status)) {
      return { ok: false, configured: false, message: 'Sessão expirada.' };
    }
    return (await res.json()) as {
      ok: boolean;
      configured: boolean;
      message: string;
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
            </HStack>
            <Heading size="lg" color={textColor}>
              Integrações com Google Sheets
            </Heading>
            <Text fontSize="sm" color={mutedText} mt={1}>
              Gerenciamento administrativo de planilhas por franquia, campos enviados e mapeamento de colunas.
            </Text>
          </Box>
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
            {!googleSheetsConfigured && (
              <Alert status="info" borderRadius="lg" variant="left-accent">
                <AlertIcon />
                <Box fontSize="sm">
                  <AlertTitle>Google Sheets API ainda não configurada (Etapa 2)</AlertTitle>
                  <AlertDescription>
                    As configurações já são persistidas no Cloud Firestore. Quando a autorização Google OAuth 2.0 (<code>GOOGLE_OAUTH_CLIENT_ID</code>, <code>GOOGLE_OAUTH_CLIENT_SECRET</code> e tokens seguros no servidor) for configurada, os botões <strong>Testar conexão</strong>, <strong>Ativar</strong> e a sincronização automática serão habilitados.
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
