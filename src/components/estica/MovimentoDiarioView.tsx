// src/components/estica/MovimentoDiarioView.tsx
'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Alert,
  AlertIcon,
  Badge,
  Box,
  Button,
  Divider,
  Flex,
  FormControl,
  FormLabel,
  Heading,
  HStack,
  Input,
  Select,
  SimpleGrid,
  Text,
  Textarea,
  useColorMode,
  useColorModeValue,
  useDisclosure,
  useToast,
  VStack,
} from '@chakra-ui/react';
import EsticaSidebarShell from './EsticaSidebarShell';
import MovimentoConfirmModal from './MovimentoConfirmModal';
import { MapPinIcon } from './EsticaIcons';
import {
  useEsticaSession,
  type MovimentoFormState,
  type MovimentoPeriodo,
} from '@/src/context/EsticaSessionContext';
import {
  formatMovementBrDate,
  formatNoShowText,
} from '@/src/services/movements/movementRepository';
import type { MovementRecord } from '@/src/types/movements';

function parseNonNegativeInt(raw: string): number {
  const parsed = Number.parseInt(raw, 10);
  if (Number.isNaN(parsed) || parsed < 0) return 0;
  return parsed;
}

function sanitizeIntegerInput(raw: string): string {
  return raw.replace(/\D/g, '');
}

export default function MovimentoDiarioView() {
  const toast = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();
  const movementIdParam = searchParams?.get('movementId') ?? null;

  const { colorMode } = useColorMode();
  const {
    authSession,
    isAdmin,
    selectedAdminUnitId,
    setSelectedAdminUnitId,
    activeMovimentoUnit,
    authorizedFetch,
    handleUnauthorizedResponse,
    movimento,
    setMovimento,
    loadDraftIntoForm,
    resetMovimentoForm,
  } = useEsticaSession();
  const { isOpen, onOpen, onClose } = useDisclosure();
  const [submitting, setSubmitting] = useState(false);
  // Trava síncrona contra clique duplo (o estado React só atualiza no próximo render)
  const inFlightRef = useRef(false);

  const cardBg = useColorModeValue('#FFFFFF', '#17243A');
  const borderColor = useColorModeValue('#DFE6F0', '#30405C');
  const textColor = useColorModeValue('#182E54', '#F2F6FF');
  const mutedText = useColorModeValue('#5B6E8C', '#94A8C7');
  const inputBg = useColorModeValue('#FFFFFF', '#101B2E');
  const focusBorder = useColorModeValue('#1556BC', '#83AEFA');
  const summaryBg = useColorModeValue('#E8F0FF', '#162844');
  const summaryAccent = useColorModeValue('#1556BC', '#83AEFA');
  const secondaryBtnBg = useColorModeValue('#FFFFFF', '#17243A');
  const secondaryBtnHover = useColorModeValue('#F4F7FD', '#1E2F4B');

  useEffect(() => {
    if (!movementIdParam || !authSession) return;
    let active = true;

    authorizedFetch(`/api/movements?movement_id=${encodeURIComponent(movementIdParam)}`, {
      cache: 'no-store',
    })
      .then(async (res) => {
        if (await handleUnauthorizedResponse(res.status)) return null;
        if (!res.ok) {
          throw new Error('Acesso negado ou movimento não encontrado.');
        }
        return (await res.json()) as { record?: MovementRecord };
      })
      .then((data) => {
        if (!active || !data || !data.record) return;
        if (data.record.status !== 'Rascunho') {
          toast({
            title: 'Edição bloqueada',
            description: 'Somente movimentos com status Rascunho podem ser editados.',
            status: 'warning',
            duration: 4500,
            isClosable: true,
          });
          router.replace('/historico');
          return;
        }
        if (isAdmin) {
          setSelectedAdminUnitId(data.record.unidade_id);
        }
        loadDraftIntoForm(data.record);
      })
      .catch(() => {
        if (!active) return;
        toast({
          title: 'Movimento não disponível',
          description: 'Este registro não existe ou não está autorizado para sua unidade.',
          status: 'error',
          duration: 4000,
          isClosable: true,
        });
        router.replace('/historico');
      });

    return () => {
      active = false;
    };
  }, [
    movementIdParam,
    authSession,
    isAdmin,
    authorizedFetch,
    handleUnauthorizedResponse,
    setSelectedAdminUnitId,
    loadDraftIntoForm,
    router,
    toast,
  ]);

  const isLockedSent = movimento.status === 'Enviado';

  const displayedUnit = useMemo(() => {
    if (!authSession) return null;
    if (movimento.unidade_id) {
      const matched = authSession.authorized_units.find(
        (u) => u.unidade_id === movimento.unidade_id
      );
      if (matched) return matched;
    }
    return activeMovimentoUnit;
  }, [authSession, movimento.unidade_id, activeMovimentoUnit]);

  // Popup de envio: verifica (sem expor configurações) se a unidade tem integração ativa.
  const [sheetsActive, setSheetsActive] = useState<boolean | null>(null);
  const confirmUnitId = isOpen ? displayedUnit?.unidade_id ?? null : null;
  useEffect(() => {
    if (!confirmUnitId) return;
    let cancelled = false;
    setSheetsActive(null);
    authorizedFetch(
      `/api/integrations/sync/status?unidade_id=${encodeURIComponent(confirmUnitId)}`,
      { cache: 'no-store' }
    )
      .then(async (res) => {
        if (!res.ok) return null;
        const data = (await res.json()) as { sheets_active?: boolean };
        return Boolean(data.sheets_active);
      })
      .catch(() => null)
      .then((active) => {
        if (!cancelled) setSheetsActive(active);
      });
    return () => {
      cancelled = true;
    };
  }, [confirmUnitId, authorizedFetch]);

  const cidadeUf = displayedUnit
    ? `${displayedUnit.cidade}/${displayedUnit.uf}`
    : 'Nenhuma unidade vinculada';

  const updateNumericField = (
    field:
      | 'sessoes25'
      | 'sessoes50'
      | 'sessoesExperimentais'
      | 'faltasExperimentais'
      | 'faltasClientes'
      | 'cancelamentos',
    value: string
  ) => {
    if (isLockedSent) return;
    const clean = sanitizeIntegerInput(value);
    setMovimento((prev) => ({
      ...prev,
      [field]: clean,
    }));
  };

  const blockInvalidNumberKeys = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (['-', '+', '.', ',', 'e', 'E'].includes(e.key)) {
      e.preventDefault();
    }
  };

  const { totalAtendimentos, noShowDisplay } = useMemo(() => {
    const s25 = parseNonNegativeInt(movimento.sessoes25);
    const s50 = parseNonNegativeInt(movimento.sessoes50);
    const sExp = parseNonNegativeInt(movimento.sessoesExperimentais);
    const fExp = parseNonNegativeInt(movimento.faltasExperimentais);

    const total = s25 + s50 + sExp;
    const denom = sExp + fExp;
    const noShow =
      denom === 0
        ? formatNoShowText(null)
        : formatNoShowText(Number(((fExp / denom) * 100).toFixed(1)));

    return {
      totalAtendimentos: total,
      noShowDisplay: noShow,
    };
  }, [
    movimento.sessoes25,
    movimento.sessoes50,
    movimento.sessoesExperimentais,
    movimento.faltasExperimentais,
  ]);

  const dataFormatadaBr = useMemo(
    () => formatMovementBrDate(movimento.dataMovimento),
    [movimento.dataMovimento]
  );

  const persistMovement = async (targetStatus: 'Rascunho' | 'Enviado') => {
    if (!displayedUnit) {
      return {
        ok: false,
        error: 'Nenhuma unidade autorizada vinculada à sessão.',
      };
    }

    try {
      const res = await authorizedFetch('/api/movements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          movement_id: movimento.movement_id,
          unidade_id: displayedUnit.unidade_id,
          data_movimento: movimento.dataMovimento,
          periodo: movimento.periodo,
          sessoes_25: parseNonNegativeInt(movimento.sessoes25),
          sessoes_50: parseNonNegativeInt(movimento.sessoes50),
          sessoes_experimentais: parseNonNegativeInt(
            movimento.sessoesExperimentais
          ),
          faltas_experimentais: parseNonNegativeInt(
            movimento.faltasExperimentais
          ),
          faltas_clientes: parseNonNegativeInt(movimento.faltasClientes),
          cancelamentos: parseNonNegativeInt(movimento.cancelamentos),
          observacoes: movimento.observacoes.trim(),
          status: targetStatus,
        }),
      });

      if (await handleUnauthorizedResponse(res.status)) {
        return { ok: false, error: 'Sessão expirada.' };
      }

      const data = (await res.json()) as {
        record?: MovementRecord;
        error?: string;
      };
      if (!res.ok || !data.record) {
        return { ok: false, error: data.error || 'Erro ao salvar movimento.' };
      }

      return { ok: true, record: data.record };
    } catch {
      return {
        ok: false,
        error: 'Erro de comunicação ao gravar no Firestore. Os campos foram preservados.',
      };
    }
  };

  const handleSaveDraft = async () => {
    if (isLockedSent || submitting || inFlightRef.current) return;
    inFlightRef.current = true;
    setSubmitting(true);
    try {
      const result = await persistMovement('Rascunho');
      if (!result.ok || !result.record) {
        toast({
          title: 'Não foi possível salvar o rascunho',
          description: result.error,
          status: 'error',
          duration: 5000,
          isClosable: true,
        });
        return;
      }

      const nextState: MovimentoFormState = {
        ...movimento,
        movement_id: result.record.movement_id,
        unidade_id: result.record.unidade_id,
        unidade_nome: result.record.unidade_nome,
        status: 'Rascunho',
      };
      setMovimento(nextState);
      toast({
        title: `Rascunho salvo (${result.record.movement_id})`,
        description:
          'Gravado no Cloud Firestore e disponível no Histórico para continuar editando.',
        status: 'success',
        duration: 4500,
        isClosable: true,
      });
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  };

  const handleConfirmSend = async () => {
    if (isLockedSent || submitting || inFlightRef.current) {
      if (!inFlightRef.current) onClose();
      return;
    }
    inFlightRef.current = true;
    setSubmitting(true);
    try {
      const result = await persistMovement('Enviado');
      if (!result.ok || !result.record) {
        onClose();
        toast({
          title: 'Não foi possível enviar o movimento',
          description: result.error,
          status: 'error',
          duration: 5000,
          isClosable: true,
        });
        return;
      }

      setMovimento((prev) => ({
        ...prev,
        movement_id: result.record!.movement_id,
        unidade_id: result.record!.unidade_id,
        unidade_nome: result.record!.unidade_nome,
        status: 'Enviado',
      }));
      onClose();

      // O movimento já está salvo no Firestore; o Google Sheets nunca impede o envio.
      const syncInfo = result.record.sync_summary;
      const syncStatus =
        syncInfo?.sync_status ??
        (syncInfo?.failed_count ? 'error' : syncInfo?.triggered ? 'synced' : 'not_configured');
      const movementId = result.record.movement_id;
      if (syncStatus === 'synced') {
        toast({
          title: 'Movimento enviado com sucesso e sincronizado com o Google Sheets.',
          description: `Registro ${movementId} bloqueado para edição no Histórico.`,
          status: 'success',
          duration: 5500,
          isClosable: true,
        });
      } else if (syncStatus === 'error' || syncStatus === 'pending') {
        toast({
          title:
            syncStatus === 'error'
              ? 'Movimento salvo com sucesso, mas não foi possível sincronizar com o Google Sheets. Tente sincronizar novamente.'
              : 'Movimento salvo com sucesso. A sincronização com o Google Sheets está pendente.',
          description: `Registro ${movementId} salvo no sistema. A sincronização ficou registrada para reenvio.`,
          status: 'warning',
          duration: 8000,
          isClosable: true,
        });
      } else {
        toast({
          title: `Movimento enviado (${movementId})`,
          description: `Salvo no sistema e bloqueado para edição no Histórico.${
            syncInfo?.details ? ` ${syncInfo.details}` : ''
          }`,
          status: 'success',
          duration: 5500,
          isClosable: true,
        });
      }
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  };

  const handleStartNew = () => {
    resetMovimentoForm();
    if (movementIdParam) {
      router.replace('/movimento-diario');
    }
  };

  return (
    <EsticaSidebarShell>
      <VStack align="stretch" spacing={6} maxW="920px" mx="auto">
        <Flex justify="space-between" align="flex-end" flexWrap="wrap" gap={3}>
          <Box>
            <Heading size="lg" color={textColor} fontWeight="700">
              Analítico Estica
            </Heading>
            <HStack spacing={1.5} mt={1}>
              <MapPinIcon boxSize={4} color={summaryAccent} />
              <Text fontSize="sm" color={mutedText} fontWeight="500">
                {cidadeUf}
              </Text>
            </HStack>
          </Box>

          <HStack spacing={3} flexWrap="wrap">
            {isAdmin &&
              authSession &&
              authSession.authorized_units.length > 0 &&
              !movimento.movement_id && (
                <FormControl w={{ base: 'full', sm: '240px' }}>
                  <FormLabel fontSize="xs" color={mutedText} mb={1}>
                    Unidade selecionada
                  </FormLabel>
                  <Select
                    size="sm"
                    value={selectedAdminUnitId}
                    onChange={(e) => setSelectedAdminUnitId(e.target.value)}
                    bg={cardBg}
                    borderColor={borderColor}
                    focusBorderColor={focusBorder}
                    borderRadius="lg"
                  >
                    {authSession.authorized_units.map((unit) => (
                      <option key={unit.unidade_id} value={unit.unidade_id}>
                        {unit.nome_unidade} ({unit.cidade}/{unit.uf})
                      </option>
                    ))}
                  </Select>
                </FormControl>
              )}

            {movimento.movement_id && (
              <HStack spacing={2}>
                <Badge colorScheme="blue" fontFamily="mono" px={2.5} py={1} borderRadius="md">
                  {movimento.movement_id}
                </Badge>
                <Button
                  size="xs"
                  variant="outline"
                  borderColor={borderColor}
                  onClick={handleStartNew}
                >
                  Novo movimento
                </Button>
              </HStack>
            )}
          </HStack>
        </Flex>

        {isAdmin && authSession && authSession.authorized_units.length === 0 && (
          <Alert status="warning" borderRadius="lg" variant="left-accent">
            <AlertIcon />
            Nenhuma unidade ativa cadastrada na coleção <code>units</code> do Firestore. Cadastre ao menos uma unidade ativa para registrar movimentos.
          </Alert>
        )}

        {isLockedSent && (
          <Alert status="info" borderRadius="lg" variant="left-accent">
            <AlertIcon />
            <Flex justify="space-between" align="center" w="full" flexWrap="wrap" gap={2}>
              <Text fontSize="sm">
                Movimento enviado ({movimento.movement_id}). Registros enviados permanecem bloqueados para edição.
              </Text>
              <HStack spacing={2}>
                <Button as={Link} href="/historico" size="xs" variant="outline" borderColor={borderColor}>
                  Voltar ao Histórico
                </Button>
                <Button size="xs" bg="#1556BC" color="white" _hover={{ bg: '#11469A' }} onClick={handleStartNew}>
                  Novo movimento
                </Button>
              </HStack>
            </Flex>
          </Alert>
        )}

        <Box
          p={{ base: 4, md: 6 }}
          bg={cardBg}
          borderRadius="xl"
          borderWidth="1px"
          borderColor={borderColor}
          shadow="xs"
        >
          <VStack align="stretch" spacing={6}>
            <SimpleGrid columns={{ base: 1, md: 2 }} spacing={4}>
              <FormControl>
                <FormLabel fontSize="sm" fontWeight="600" color={textColor}>
                  Data do movimento
                </FormLabel>
                <Input
                  type="date"
                  value={movimento.dataMovimento}
                  isDisabled={isLockedSent}
                  onChange={(e) =>
                    setMovimento((prev) => ({
                      ...prev,
                      dataMovimento: e.target.value,
                    }))
                  }
                  bg={inputBg}
                  borderColor={borderColor}
                  focusBorderColor={focusBorder}
                  sx={{ colorScheme: colorMode }}
                />
                <Text fontSize="xs" color={mutedText} mt={1}>
                  Selecionada: {dataFormatadaBr}
                </Text>
              </FormControl>

              <FormControl>
                <FormLabel fontSize="sm" fontWeight="600" color={textColor}>
                  Período
                </FormLabel>
                <Select
                  value={movimento.periodo}
                  isDisabled={isLockedSent}
                  onChange={(e) =>
                    setMovimento((prev) => ({
                      ...prev,
                      periodo: e.target.value as MovimentoPeriodo,
                    }))
                  }
                  bg={inputBg}
                  borderColor={borderColor}
                  focusBorderColor={focusBorder}
                >
                  <option value="Matutino">Matutino</option>
                  <option value="Vespertino">Vespertino</option>
                </Select>
              </FormControl>
            </SimpleGrid>

            <Divider borderColor={borderColor} />

            <Box>
              <Text fontSize="sm" fontWeight="700" color={textColor} mb={3}>
                1. Quem compareceu
              </Text>
              <SimpleGrid columns={{ base: 1, md: 3 }} spacing={4}>
                <FormControl>
                  <FormLabel fontSize="xs" fontWeight="600" color={mutedText}>
                    Sessões de 25 minutos
                  </FormLabel>
                  <Input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    step={1}
                    placeholder="0"
                    isDisabled={isLockedSent}
                    value={movimento.sessoes25}
                    onKeyDown={blockInvalidNumberKeys}
                    onChange={(e) => updateNumericField('sessoes25', e.target.value)}
                    bg={inputBg}
                    borderColor={borderColor}
                    focusBorderColor={focusBorder}
                  />
                </FormControl>

                <FormControl>
                  <FormLabel fontSize="xs" fontWeight="600" color={mutedText}>
                    Sessões de 50 minutos
                  </FormLabel>
                  <Input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    step={1}
                    placeholder="0"
                    isDisabled={isLockedSent}
                    value={movimento.sessoes50}
                    onKeyDown={blockInvalidNumberKeys}
                    onChange={(e) => updateNumericField('sessoes50', e.target.value)}
                    bg={inputBg}
                    borderColor={borderColor}
                    focusBorderColor={focusBorder}
                  />
                </FormControl>

                <FormControl>
                  <FormLabel fontSize="xs" fontWeight="600" color={mutedText}>
                    Sessões experimentais
                  </FormLabel>
                  <Input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    step={1}
                    placeholder="0"
                    isDisabled={isLockedSent}
                    value={movimento.sessoesExperimentais}
                    onKeyDown={blockInvalidNumberKeys}
                    onChange={(e) =>
                      updateNumericField('sessoesExperimentais', e.target.value)
                    }
                    bg={inputBg}
                    borderColor={borderColor}
                    focusBorderColor={focusBorder}
                  />
                </FormControl>
              </SimpleGrid>
            </Box>

            <Divider borderColor={borderColor} />

            <Box>
              <Text fontSize="sm" fontWeight="700" color={textColor} mb={3}>
                2. Faltas e cancelamentos
              </Text>
              <SimpleGrid columns={{ base: 1, md: 3 }} spacing={4}>
                <FormControl>
                  <FormLabel fontSize="xs" fontWeight="600" color={mutedText}>
                    Faltas de experimentais
                  </FormLabel>
                  <Input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    step={1}
                    placeholder="0"
                    isDisabled={isLockedSent}
                    value={movimento.faltasExperimentais}
                    onKeyDown={blockInvalidNumberKeys}
                    onChange={(e) =>
                      updateNumericField('faltasExperimentais', e.target.value)
                    }
                    bg={inputBg}
                    borderColor={borderColor}
                    focusBorderColor={focusBorder}
                  />
                </FormControl>

                <FormControl>
                  <FormLabel fontSize="xs" fontWeight="600" color={mutedText}>
                    Faltas de clientes
                  </FormLabel>
                  <Input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    step={1}
                    placeholder="0"
                    isDisabled={isLockedSent}
                    value={movimento.faltasClientes}
                    onKeyDown={blockInvalidNumberKeys}
                    onChange={(e) =>
                      updateNumericField('faltasClientes', e.target.value)
                    }
                    bg={inputBg}
                    borderColor={borderColor}
                    focusBorderColor={focusBorder}
                  />
                </FormControl>

                <FormControl>
                  <FormLabel fontSize="xs" fontWeight="600" color={mutedText}>
                    Cancelamentos no período
                  </FormLabel>
                  <Input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    step={1}
                    placeholder="0"
                    isDisabled={isLockedSent}
                    value={movimento.cancelamentos}
                    onKeyDown={blockInvalidNumberKeys}
                    onChange={(e) =>
                      updateNumericField('cancelamentos', e.target.value)
                    }
                    bg={inputBg}
                    borderColor={borderColor}
                    focusBorderColor={focusBorder}
                  />
                </FormControl>
              </SimpleGrid>
            </Box>

            <FormControl>
              <FormLabel fontSize="sm" fontWeight="600" color={textColor}>
                Observações · opcional
              </FormLabel>
              <Textarea
                placeholder="Alguma ocorrência neste período?"
                rows={3}
                isDisabled={isLockedSent}
                value={movimento.observacoes}
                onChange={(e) =>
                  setMovimento((prev) => ({
                    ...prev,
                    observacoes: e.target.value,
                  }))
                }
                bg={inputBg}
                borderColor={borderColor}
                focusBorderColor={focusBorder}
              />
            </FormControl>

            <Flex
              justify="flex-end"
              gap={3}
              pt={2}
              direction={{ base: 'column', sm: 'row' }}
            >
              <Button
                type="button"
                variant="outline"
                bg={secondaryBtnBg}
                borderColor={borderColor}
                color={textColor}
                _hover={{ bg: secondaryBtnHover }}
                borderRadius="lg"
                isDisabled={isLockedSent || !displayedUnit}
                isLoading={submitting}
                onClick={handleSaveDraft}
              >
                Salvar rascunho
              </Button>

              <Button
                type="button"
                bg="#1556BC"
                color="white"
                _hover={{ bg: '#11469A' }}
                _active={{ bg: '#0E3B82' }}
                borderRadius="lg"
                px={6}
                isDisabled={isLockedSent || !displayedUnit || submitting}
                onClick={onOpen}
              >
                Enviar movimento →
              </Button>
            </Flex>
          </VStack>
        </Box>

        <Box
          p={{ base: 4, md: 6 }}
          bg={summaryBg}
          borderRadius="xl"
          borderWidth="1px"
          borderColor={borderColor}
        >
          <VStack align="stretch" spacing={4}>
            <Text fontSize="sm" fontWeight="700" color={summaryAccent}>
              Resumo automático
            </Text>

            <SimpleGrid columns={{ base: 1, sm: 2 }} spacing={5}>
              <Box>
                <Text fontSize="xs" color={mutedText} fontWeight="600">
                  Total de atendimentos
                </Text>
                <Text fontSize="2xl" fontWeight="800" color={textColor} mt={0.5}>
                  {totalAtendimentos}
                </Text>
              </Box>

              <Box>
                <Text fontSize="xs" color={mutedText} fontWeight="600">
                  No-show experimental
                </Text>
                <Text
                  fontSize={noShowDisplay === 'Sem base para cálculo.' ? 'md' : '2xl'}
                  fontWeight={noShowDisplay === 'Sem base para cálculo.' ? '600' : '800'}
                  color={noShowDisplay === 'Sem base para cálculo.' ? mutedText : textColor}
                  mt={1}
                >
                  {noShowDisplay}
                </Text>
              </Box>
            </SimpleGrid>

            <Divider borderColor={borderColor} />

            <HStack justify="space-between" flexWrap="wrap" gap={2}>
              <HStack spacing={2}>
                <Text fontSize="xs" color={mutedText}>
                  Status do registro:
                </Text>
                <Badge colorScheme="blue" variant="subtle" px={2.5} py={0.5} borderRadius="full">
                  {movimento.status}
                </Badge>
              </HStack>
              <Text fontSize="xs" color={mutedText}>
                {dataFormatadaBr} • {movimento.periodo}
              </Text>
            </HStack>
          </VStack>
        </Box>
      </VStack>

      <MovimentoConfirmModal
        isOpen={isOpen}
        onClose={onClose}
        onConfirm={handleConfirmSend}
        movimento={movimento}
        unidadeCidadeUf={cidadeUf}
        dataFormatadaBr={dataFormatadaBr}
        totalAtendimentos={totalAtendimentos}
        noShowDisplay={noShowDisplay}
        isSubmitting={submitting}
        sheetsActive={sheetsActive}
      />
    </EsticaSidebarShell>
  );
}
