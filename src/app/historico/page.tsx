// src/app/historico/page.tsx
'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Alert,
  AlertIcon,
  Badge,
  Box,
  Button,
  Flex,
  FormControl,
  FormLabel,
  Heading,
  HStack,
  Input,
  Select,
  SimpleGrid,
  Table,
  Tbody,
  Td,
  Text,
  Th,
  Thead,
  Tr,
  useColorMode,
  useColorModeValue,
  useDisclosure,
  VStack,
} from '@chakra-ui/react';
import EsticaSidebarShell from '@/src/components/estica/EsticaSidebarShell';
import MovementDetailModal from '@/src/components/estica/MovementDetailModal';
import { EyeIcon, PencilIcon } from '@/src/components/estica/EsticaIcons';
import { useEsticaSession } from '@/src/context/EsticaSessionContext';
import { formatMovementBrDate } from '@/src/services/movements/movementRepository';
import type { MovementRecord } from '@/src/types/movements';

const PAGE_SIZE = 8;

export default function HistoricoPage() {
  const router = useRouter();
  const { colorMode } = useColorMode();
  const { authSession, isAdmin, authorizedFetch, handleUnauthorizedResponse } =
    useEsticaSession();
  const { isOpen, onOpen, onClose } = useDisclosure();

  const [records, setRecords] = useState<MovementRecord[]>([]);
  const [loadingRecords, setLoadingRecords] = useState<boolean>(true);
  const [fetchError, setFetchError] = useState<string>('');
  const [unitFilter, setUnitFilter] = useState<string>('ALL');
  const [periodFilter, setPeriodFilter] = useState<string>('ALL');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [selectedRecord, setSelectedRecord] = useState<MovementRecord | null>(null);

  const cardBg = useColorModeValue('#FFFFFF', '#17243A');
  const inputBg = useColorModeValue('#FFFFFF', '#101B2E');
  const borderColor = useColorModeValue('#DFE6F0', '#30405C');
  const textColor = useColorModeValue('#182E54', '#F2F6FF');
  const mutedText = useColorModeValue('#5B6E8C', '#94A8C7');
  const focusBorder = useColorModeValue('#1556BC', '#83AEFA');
  const idBadgeBg = useColorModeValue('#E8F0FF', 'rgba(131, 174, 250, 0.16)');
  const idBadgeColor = useColorModeValue('#1556BC', '#83AEFA');
  const draftBg = useColorModeValue('#FEF3C7', 'rgba(217, 155, 38, 0.22)');
  const draftColor = useColorModeValue('#92400E', '#FCD34D');
  const sentBg = useColorModeValue('#E8F0FF', 'rgba(131, 174, 250, 0.2)');
  const sentColor = useColorModeValue('#1556BC', '#83AEFA');
  const rowHoverBg = useColorModeValue('#F8FAFF', 'rgba(255, 255, 255, 0.03)');

  useEffect(() => {
    if (!authSession) return;
    let active = true;
    setLoadingRecords(true);
    setFetchError('');

    const params = new URLSearchParams();
    if (isAdmin && unitFilter !== 'ALL') {
      params.set('unidade_id', unitFilter);
    }
    if (periodFilter !== 'ALL') {
      params.set('periodo', periodFilter);
    }
    if (startDate) {
      params.set('start_date', startDate);
    }
    if (endDate) {
      params.set('end_date', endDate);
    }

    const qs = params.toString();
    authorizedFetch(`/api/movements${qs ? `?${qs}` : ''}`, { cache: 'no-store' })
      .then(async (res) => {
        if (await handleUnauthorizedResponse(res.status)) return null;
        const data = (await res.json()) as {
          records?: MovementRecord[];
          error?: string;
        };
        if (!res.ok) {
          throw new Error(data.error || 'Falha ao carregar histórico.');
        }
        return data;
      })
      .then((data) => {
        if (!active || !data) return;
        setRecords(data.records ?? []);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setRecords([]);
        setFetchError(
          err instanceof Error ? err.message : 'Erro ao consultar movimentos no Firestore.'
        );
      })
      .finally(() => {
        if (active) setLoadingRecords(false);
      });

    return () => {
      active = false;
    };
  }, [
    authSession,
    isAdmin,
    unitFilter,
    periodFilter,
    startDate,
    endDate,
    authorizedFetch,
    handleUnauthorizedResponse,
  ]);

  useEffect(() => {
    if (!isAdmin) {
      setUnitFilter('ALL');
    }
    setCurrentPage(1);
  }, [isAdmin, authSession?.user.unidade_id]);

  const totalPages = Math.max(1, Math.ceil(records.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);

  const paginatedRecords = useMemo(() => {
    const startIndex = (safePage - 1) * PAGE_SIZE;
    return records.slice(startIndex, startIndex + PAGE_SIZE);
  }, [records, safePage]);

  const hasActiveFilters =
    (isAdmin && unitFilter !== 'ALL') ||
    periodFilter !== 'ALL' ||
    Boolean(startDate) ||
    Boolean(endDate);

  const handleClearFilters = () => {
    setUnitFilter('ALL');
    setPeriodFilter('ALL');
    setStartDate('');
    setEndDate('');
    setCurrentPage(1);
  };

  const handleEditDraft = (record: MovementRecord) => {
    if (record.status !== 'Rascunho') return;
    router.push(
      `/movimento-diario?movementId=${encodeURIComponent(record.movement_id)}`
    );
  };

  const handleViewSent = (record: MovementRecord) => {
    setSelectedRecord(record);
    onOpen();
  };

  return (
    <EsticaSidebarShell>
      <VStack align="stretch" spacing={5} maxW="1220px" mx="auto">
        <Flex
          justify="space-between"
          align={{ base: 'stretch', md: 'flex-end' }}
          direction={{ base: 'column', md: 'row' }}
          gap={4}
        >
          <Box>
            <Heading size="lg" color={textColor} fontWeight="700">
              Histórico
            </Heading>
            <Text fontSize="sm" color={mutedText} mt={1}>
              Histórico de movimentos registrados por unidade.
            </Text>
          </Box>

          {isAdmin && authSession && (
            <FormControl w={{ base: 'full', md: '260px' }}>
              <FormLabel fontSize="xs" fontWeight="600" color={mutedText} mb={1}>
                Unidade
              </FormLabel>
              <Select
                size="sm"
                value={unitFilter}
                onChange={(e) => {
                  setUnitFilter(e.target.value);
                  setCurrentPage(1);
                }}
                bg={cardBg}
                borderColor={borderColor}
                focusBorderColor={focusBorder}
                borderRadius="lg"
              >
                <option value="ALL">Todas as unidades</option>
                {authSession.authorized_units.map((unit) => (
                  <option key={unit.unidade_id} value={unit.unidade_id}>
                    {unit.nome_unidade}
                  </option>
                ))}
              </Select>
            </FormControl>
          )}
        </Flex>

        <Box
          p={4}
          bg={cardBg}
          borderRadius="xl"
          borderWidth="1px"
          borderColor={borderColor}
        >
          <SimpleGrid columns={{ base: 1, sm: 2, md: 4 }} spacing={3} alignItems="end">
            <FormControl>
              <FormLabel fontSize="xs" fontWeight="600" color={mutedText} mb={1}>
                Período
              </FormLabel>
              <Select
                size="sm"
                value={periodFilter}
                onChange={(e) => {
                  setPeriodFilter(e.target.value);
                  setCurrentPage(1);
                }}
                bg={inputBg}
                borderColor={borderColor}
                focusBorderColor={focusBorder}
                borderRadius="md"
              >
                <option value="ALL">Todos</option>
                <option value="Matutino">Matutino</option>
                <option value="Vespertino">Vespertino</option>
              </Select>
            </FormControl>

            <FormControl>
              <FormLabel fontSize="xs" fontWeight="600" color={mutedText} mb={1}>
                Data inicial
              </FormLabel>
              <Input
                type="date"
                size="sm"
                value={startDate}
                onChange={(e) => {
                  setStartDate(e.target.value);
                  setCurrentPage(1);
                }}
                bg={inputBg}
                borderColor={borderColor}
                focusBorderColor={focusBorder}
                borderRadius="md"
                sx={{ colorScheme: colorMode }}
              />
            </FormControl>

            <FormControl>
              <FormLabel fontSize="xs" fontWeight="600" color={mutedText} mb={1}>
                Data final
              </FormLabel>
              <Input
                type="date"
                size="sm"
                value={endDate}
                onChange={(e) => {
                  setEndDate(e.target.value);
                  setCurrentPage(1);
                }}
                bg={inputBg}
                borderColor={borderColor}
                focusBorderColor={focusBorder}
                borderRadius="md"
                sx={{ colorScheme: colorMode }}
              />
            </FormControl>

            <HStack justify={{ base: 'flex-start', md: 'flex-end' }}>
              <Button
                size="sm"
                variant="outline"
                borderColor={borderColor}
                isDisabled={!hasActiveFilters}
                onClick={handleClearFilters}
              >
                Limpar filtros
              </Button>
            </HStack>
          </SimpleGrid>
        </Box>

        {fetchError && (
          <Alert status="error" variant="left-accent" borderRadius="lg" fontSize="sm">
            <AlertIcon />
            {fetchError}
          </Alert>
        )}

        <Box
          bg={cardBg}
          borderRadius="xl"
          borderWidth="1px"
          borderColor={borderColor}
          overflowX="auto"
        >
          <Table size="sm" minW="900px">
            <Thead>
              <Tr borderBottomWidth="1px" borderColor={borderColor}>
                <Th color={mutedText} fontSize="11px" py={3.5}>
                  ID Movimento
                </Th>
                <Th color={mutedText} fontSize="11px" py={3.5}>
                  Data
                </Th>
                <Th color={mutedText} fontSize="11px" py={3.5}>
                  Período
                </Th>
                <Th color={mutedText} fontSize="11px" py={3.5}>
                  Unidade
                </Th>
                <Th color={mutedText} fontSize="11px" py={3.5} isNumeric>
                  Total de atendimentos
                </Th>
                <Th color={mutedText} fontSize="11px" py={3.5} isNumeric>
                  Cancelamentos
                </Th>
                <Th color={mutedText} fontSize="11px" py={3.5}>
                  Status
                </Th>
                <Th color={mutedText} fontSize="11px" py={3.5} textAlign="right">
                  Ação
                </Th>
              </Tr>
            </Thead>
            <Tbody>
              {loadingRecords ? (
                <Tr>
                  <Td colSpan={8} py={10} textAlign="center" color={mutedText}>
                    Carregando movimentos...
                  </Td>
                </Tr>
              ) : paginatedRecords.length === 0 ? (
                <Tr>
                  <Td colSpan={8} py={10} textAlign="center" color={mutedText}>
                    {hasActiveFilters
                      ? 'Nenhum movimento encontrado para os filtros selecionados.'
                      : 'Nenhum movimento registrado até o momento.'}
                  </Td>
                </Tr>
              ) : (
                paginatedRecords.map((row) => {
                  const isDraft = row.status === 'Rascunho';

                  return (
                    <Tr
                      key={row.movement_id}
                      borderColor={borderColor}
                      _hover={{ bg: rowHoverBg }}
                    >
                      <Td py={3}>
                        <Badge
                          bg={idBadgeBg}
                          color={idBadgeColor}
                          fontFamily="mono"
                          fontSize="11px"
                          px={2}
                          py={0.5}
                          borderRadius="md"
                          fontWeight="600"
                        >
                          {row.movement_id}
                        </Badge>
                      </Td>
                      <Td py={3} fontSize="sm">
                        {formatMovementBrDate(row.data_movimento)}
                      </Td>
                      <Td py={3} fontSize="sm">
                        {row.periodo}
                      </Td>
                      <Td py={3} fontSize="sm" fontWeight="600">
                        {row.unidade_nome}
                      </Td>
                      <Td py={3} fontSize="sm" isNumeric fontWeight="600">
                        {row.total_atendimentos}
                      </Td>
                      <Td py={3} fontSize="sm" isNumeric>
                        {row.cancelamentos}
                      </Td>
                      <Td py={3}>
                        <Badge
                          bg={isDraft ? draftBg : sentBg}
                          color={isDraft ? draftColor : sentColor}
                          px={2.5}
                          py={0.5}
                          borderRadius="md"
                          fontSize="xs"
                          fontWeight="600"
                          textTransform="none"
                        >
                          {row.status}
                        </Badge>
                      </Td>
                      <Td py={3} textAlign="right">
                        {isDraft ? (
                          <Button
                            size="xs"
                            leftIcon={<PencilIcon boxSize={3.5} />}
                            bg="#1556BC"
                            color="white"
                            _hover={{ bg: '#11469A' }}
                            borderRadius="md"
                            onClick={() => handleEditDraft(row)}
                          >
                            Editar
                          </Button>
                        ) : (
                          <Button
                            size="xs"
                            variant="outline"
                            borderColor={borderColor}
                            color={textColor}
                            leftIcon={<EyeIcon boxSize={3.5} />}
                            borderRadius="md"
                            onClick={() => handleViewSent(row)}
                          >
                            Visualizar
                          </Button>
                        )}
                      </Td>
                    </Tr>
                  );
                })
              )}
            </Tbody>
          </Table>
        </Box>

        {records.length > 0 && (
          <Flex
            justify="space-between"
            align="center"
            flexWrap="wrap"
            gap={3}
            px={1}
          >
            <Text fontSize="xs" color={mutedText}>
              Exibindo {paginatedRecords.length} de {records.length} movimento(s)
            </Text>

            <HStack spacing={2}>
              <Button
                size="xs"
                variant="outline"
                borderColor={borderColor}
                isDisabled={safePage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              >
                Anterior
              </Button>
              <Text fontSize="xs" color={mutedText}>
                Página {safePage} de {totalPages}
              </Text>
              <Button
                size="xs"
                variant="outline"
                borderColor={borderColor}
                isDisabled={safePage >= totalPages}
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              >
                Próxima
              </Button>
            </HStack>
          </Flex>
        )}
      </VStack>

      <MovementDetailModal
        record={selectedRecord}
        isOpen={isOpen}
        onClose={onClose}
      />
    </EsticaSidebarShell>
  );
}
