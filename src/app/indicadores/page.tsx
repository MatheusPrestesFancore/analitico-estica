// src/app/indicadores/page.tsx
'use client';

import { useEffect, useState } from 'react';
import {
  Alert,
  AlertIcon,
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
  Stat,
  StatHelpText,
  StatLabel,
  StatNumber,
  Text,
  useColorMode,
  useColorModeValue,
  VStack,
} from '@chakra-ui/react';
import EsticaSidebarShell from '@/src/components/estica/EsticaSidebarShell';
import { MapPinIcon } from '@/src/components/estica/EsticaIcons';
import { useEsticaSession } from '@/src/context/EsticaSessionContext';

interface IndicadoresPayload {
  movements_count: number;
  kpis: {
    total_atendimentos: number;
    sessoes_25: number;
    sessoes_50: number;
    sessoes_experimentais: number;
    faltas_experimentais: number;
    faltas_clientes: number;
    cancelamentos: number;
    no_show_experimental: number | null;
    comparecimento_experimental: number | null;
    taxa_comparecimento: number | null;
  };
}

function formatPercent(val: number | null): string {
  if (val === null) return 'Sem base para cálculo.';
  return `${val.toFixed(1).replace('.', ',')}%`;
}

export default function IndicadoresPage() {
  const { colorMode } = useColorMode();
  const { authSession, isAdmin, authorizedFetch, handleUnauthorizedResponse } =
    useEsticaSession();

  const [unitFilter, setUnitFilter] = useState<string>('ALL');
  const [periodFilter, setPeriodFilter] = useState<string>('ALL');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(true);
  const [fetchError, setFetchError] = useState<string>('');
  const [payload, setPayload] = useState<IndicadoresPayload | null>(null);

  const cardBg = useColorModeValue('#FFFFFF', '#17243A');
  const inputBg = useColorModeValue('#FFFFFF', '#101B2E');
  const borderColor = useColorModeValue('#DFE6F0', '#30405C');
  const textColor = useColorModeValue('#182E54', '#F2F6FF');
  const mutedText = useColorModeValue('#5B6E8C', '#94A8C7');
  const accentBlue = useColorModeValue('#1556BC', '#83AEFA');

  useEffect(() => {
    if (!authSession) return;
    let active = true;
    setLoading(true);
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
    authorizedFetch(`/api/indicadores${qs ? `?${qs}` : ''}`, { cache: 'no-store' })
      .then(async (res) => {
        if (await handleUnauthorizedResponse(res.status)) return null;
        const data = (await res.json()) as IndicadoresPayload & { error?: string };
        if (!res.ok) {
          throw new Error(data.error || 'Falha ao carregar indicadores.');
        }
        return data;
      })
      .then((data) => {
        if (active && data) {
          setPayload(data);
        }
      })
      .catch((err: unknown) => {
        if (!active) return;
        setPayload(null);
        setFetchError(
          err instanceof Error ? err.message : 'Erro ao consultar indicadores.'
        );
      })
      .finally(() => {
        if (active) setLoading(false);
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

  const locationLabel = (() => {
    if (!authSession) return '';
    if (!isAdmin) {
      return authSession.unit
        ? `${authSession.unit.cidade}/${authSession.unit.uf}`
        : '';
    }
    if (unitFilter === 'ALL') {
      return `Todas as unidades autorizadas (${authSession.authorized_units.length})`;
    }
    const found = authSession.authorized_units.find(
      (u) => u.unidade_id === unitFilter
    );
    return found ? `${found.cidade}/${found.uf}` : '';
  })();

  const hasFilters =
    (isAdmin && unitFilter !== 'ALL') ||
    periodFilter !== 'ALL' ||
    Boolean(startDate) ||
    Boolean(endDate);

  const handleClearFilters = () => {
    setUnitFilter('ALL');
    setPeriodFilter('ALL');
    setStartDate('');
    setEndDate('');
  };

  const kpis = payload?.kpis;
  const sentCount = payload?.movements_count ?? 0;

  const primaryCards = [
    {
      label: 'Total de atendimentos',
      value: String(kpis?.total_atendimentos ?? 0),
      help: `${sentCount} movimento(s) enviado(s)`,
    },
    {
      label: 'No-show experimental',
      value: formatPercent(kpis?.no_show_experimental ?? null),
      help: 'Somente movimentos enviados',
    },
    {
      label: 'Taxa de comparecimento',
      value: formatPercent(kpis?.taxa_comparecimento ?? null),
      help: 'Sessões 25 min + 50 min realizadas',
    },
  ];

  const breakdownCards = [
    { label: 'Sessões de 25 minutos', value: kpis?.sessoes_25 ?? 0 },
    { label: 'Sessões de 50 minutos', value: kpis?.sessoes_50 ?? 0 },
    { label: 'Sessões experimentais', value: kpis?.sessoes_experimentais ?? 0 },
    { label: 'Faltas experimentais', value: kpis?.faltas_experimentais ?? 0 },
    { label: 'Faltas de clientes', value: kpis?.faltas_clientes ?? 0 },
    { label: 'Cancelamentos', value: kpis?.cancelamentos ?? 0 },
  ];

  return (
    <EsticaSidebarShell>
      <VStack align="stretch" spacing={6} maxW="1200px" mx="auto">
        <Flex
          justify="space-between"
          align={{ base: 'stretch', md: 'flex-end' }}
          direction={{ base: 'column', md: 'row' }}
          gap={4}
        >
          <Box>
            <Heading size="lg" color={textColor}>
              Indicadores
            </Heading>
            <HStack spacing={1.5} mt={1}>
              <MapPinIcon boxSize={4} color={accentBlue} />
              <Text fontSize="sm" color={mutedText}>
                {locationLabel}
              </Text>
            </HStack>
          </Box>

          {isAdmin && authSession && (
            <FormControl w={{ base: 'full', md: '260px' }}>
              <FormLabel fontSize="xs" fontWeight="600" color={mutedText} mb={1}>
                Unidade
              </FormLabel>
              <Select
                size="sm"
                value={unitFilter}
                onChange={(e) => setUnitFilter(e.target.value)}
                bg={cardBg}
                borderColor={borderColor}
                focusBorderColor={accentBlue}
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

        {/* Filtros de data e período */}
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
                onChange={(e) => setPeriodFilter(e.target.value)}
                bg={inputBg}
                borderColor={borderColor}
                focusBorderColor={accentBlue}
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
                onChange={(e) => setStartDate(e.target.value)}
                bg={inputBg}
                borderColor={borderColor}
                focusBorderColor={accentBlue}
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
                onChange={(e) => setEndDate(e.target.value)}
                bg={inputBg}
                borderColor={borderColor}
                focusBorderColor={accentBlue}
                borderRadius="md"
                sx={{ colorScheme: colorMode }}
              />
            </FormControl>

            <HStack justify={{ base: 'flex-start', md: 'flex-end' }}>
              <Button
                size="sm"
                variant="outline"
                borderColor={borderColor}
                isDisabled={!hasFilters}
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

        {!loading && !fetchError && sentCount === 0 && (
          <Alert status="info" variant="left-accent" borderRadius="lg" fontSize="sm">
            <AlertIcon />
            Nenhum movimento com status Enviado encontrado para os filtros selecionados. Rascunhos não são contabilizados nos indicadores oficiais.
          </Alert>
        )}

        <SimpleGrid columns={{ base: 1, md: 3 }} spacing={5}>
          {primaryCards.map((kpi) => (
            <Stat
              key={kpi.label}
              p={5}
              bg={cardBg}
              borderRadius="xl"
              borderWidth="1px"
              borderColor={borderColor}
            >
              <StatLabel color={mutedText}>{kpi.label}</StatLabel>
              <StatNumber
                fontSize={kpi.value === 'Sem base para cálculo.' ? 'lg' : '3xl'}
                color={accentBlue}
                mt={1}
              >
                {loading ? '...' : kpi.value}
              </StatNumber>
              <StatHelpText mb={0} color={mutedText}>
                {kpi.help}
              </StatHelpText>
            </Stat>
          ))}
        </SimpleGrid>

        <SimpleGrid columns={{ base: 1, sm: 2, lg: 3 }} spacing={4}>
          {breakdownCards.map((item) => (
            <Stat
              key={item.label}
              p={4}
              bg={cardBg}
              borderRadius="xl"
              borderWidth="1px"
              borderColor={borderColor}
            >
              <StatLabel color={mutedText} fontSize="xs">
                {item.label}
              </StatLabel>
              <StatNumber fontSize="2xl" color={textColor} mt={1}>
                {loading ? '...' : item.value}
              </StatNumber>
            </Stat>
          ))}
        </SimpleGrid>
      </VStack>
    </EsticaSidebarShell>
  );
}
