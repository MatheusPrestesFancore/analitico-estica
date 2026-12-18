// src/components/estica/integrations/IntegrationFormCard.tsx
'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  AlertIcon,
  Badge,
  Box,
  Button,
  Checkbox,
  Divider,
  FormControl,
  FormErrorMessage,
  FormHelperText,
  FormLabel,
  Heading,
  HStack,
  Input,
  Radio,
  RadioGroup,
  Select,
  SimpleGrid,
  Stack,
  Text,
  useColorModeValue,
  useToast,
  VStack,
} from '@chakra-ui/react';
import type { EsticaUnitRecord } from '@/src/types/auth';
import type {
  EsticaFieldKey,
  FieldMapping,
  IntegrationType,
  SheetIntegrationConfig,
} from '@/src/types/integrations';
import {
  ESTICA_FIELD_CATALOG,
  extractSpreadsheetId,
  fieldsForIntegrationType,
  findFieldDefinition,
  REQUIRED_FIELDS_BY_TYPE,
  SUGGESTED_SHEET_TABS,
  type HeaderSuggestion,
} from '@/src/services/integrations/spreadsheetUtils';
import ColumnMappingStep from './ColumnMappingStep';

export interface SaveIntegrationPayload {
  integration_id?: string | null;
  unidade_id: string;
  spreadsheet_url: string;
  sheet_name: string;
  integration_type: IntegrationType;
  field_mapping: FieldMapping;
  preserve_unmapped_columns: boolean;
}

interface IntegrationFormCardProps {
  authorizedUnits: EsticaUnitRecord[];
  googleSheetsConfigured: boolean;
  editingIntegration: SheetIntegrationConfig | null;
  onCancelEdit: () => void;
  onSaveIntegration: (payload: SaveIntegrationPayload) => Promise<boolean>;
  onPreviewMapping: (config: SheetIntegrationConfig) => void;
  onTestDraftConnection: (params: {
    spreadsheet_url: string;
    sheet_name: string;
    integration_type: IntegrationType;
    write_test_column?: string;
  }) => Promise<{
    ok: boolean;
    configured: boolean;
    message: string;
    header_suggestions?: Partial<Record<EsticaFieldKey, HeaderSuggestion>>;
  }>;
}

const DEFAULT_SELECTED_FIELDS: EsticaFieldKey[] = [
  'unidade',
  'data',
  'periodo',
  'movimento_id',
  'sessoes_25_min',
  'sessoes_50_min',
  'total_atendimentos',
];

/** Consolidado semanal: campos obrigatórios, SEM coluna pré-definida (cada planilha tem sua estrutura). */
const CONSOLIDATED_DEFAULT_FIELDS: EsticaFieldKey[] =
  REQUIRED_FIELDS_BY_TYPE.indicadores_consolidados;

function createConsolidatedMapping(keys: EsticaFieldKey[]): FieldMapping {
  const mapping: FieldMapping = {};
  keys.forEach((key) => {
    mapping[key] = {
      field_key: key,
      column_letter: '',
      sheet_header: findFieldDefinition(key, 'indicadores_consolidados')?.label ?? key,
      preserve_formula: true,
    };
  });
  return mapping;
}

const DEFAULT_SHEET_BY_TYPE: Record<IntegrationType, string> = {
  movimentos_diarios: 'Movimento Diário',
  indicadores_consolidados: 'Media Geral',
};

function createDefaultMapping(keys: EsticaFieldKey[]): FieldMapping {
  const letters = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M'];
  const mapping: FieldMapping = {};
  keys.forEach((key, index) => {
    const meta = ESTICA_FIELD_CATALOG.find((item) => item.key === key);
    mapping[key] = {
      field_key: key,
      column_letter: letters[index] ?? 'N',
      sheet_header: meta?.label ?? key,
      preserve_formula: true,
    };
  });
  return mapping;
}

export default function IntegrationFormCard({
  authorizedUnits,
  googleSheetsConfigured,
  editingIntegration,
  onCancelEdit,
  onSaveIntegration,
  onPreviewMapping,
  onTestDraftConnection,
}: IntegrationFormCardProps) {
  const toast = useToast();
  const cardBg = useColorModeValue('#FFFFFF', '#17243A');
  const borderColor = useColorModeValue('#DFE6F0', '#30405C');
  const inputBg = useColorModeValue('#FFFFFF', '#101B2E');
  const focusBorder = useColorModeValue('#1556BC', '#83AEFA');
  const mutedText = useColorModeValue('#5B6E8C', '#94A8C7');

  const firstUnitId = authorizedUnits[0]?.unidade_id ?? '';
  const [unidadeId, setUnidadeId] = useState<string>(firstUnitId);
  const [spreadsheetUrl, setSpreadsheetUrl] = useState<string>('');
  const [sheetName, setSheetName] = useState<string>('Movimento Diário');
  const [integrationType, setIntegrationType] =
    useState<IntegrationType>('movimentos_diarios');
  const [selectedFields, setSelectedFields] =
    useState<EsticaFieldKey[]>(DEFAULT_SELECTED_FIELDS);
  const [fieldMapping, setFieldMapping] = useState<FieldMapping>(() =>
    createDefaultMapping(DEFAULT_SELECTED_FIELDS)
  );
  const [preserveUnmappedColumns, setPreserveUnmappedColumns] =
    useState<boolean>(true);
  const [connectionFeedback, setConnectionFeedback] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [testingConnection, setTestingConnection] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);

  useEffect(() => {
    if (editingIntegration) {
      setUnidadeId(editingIntegration.unidade_id);
      setSpreadsheetUrl(editingIntegration.spreadsheet_url);
      setSheetName(editingIntegration.sheet_name);
      setIntegrationType(editingIntegration.integration_type);
      const keys = Object.keys(
        editingIntegration.field_mapping
      ) as EsticaFieldKey[];
      setSelectedFields(keys);
      setFieldMapping(editingIntegration.field_mapping);
      setPreserveUnmappedColumns(editingIntegration.preserve_unmapped_columns);
      setConnectionFeedback(null);
      return;
    }

    setUnidadeId((prev) =>
      prev && authorizedUnits.some((u) => u.unidade_id === prev)
        ? prev
        : firstUnitId
    );
    setSpreadsheetUrl('');
    setSheetName('Movimento Diário');
    setIntegrationType('movimentos_diarios');
    setSelectedFields(DEFAULT_SELECTED_FIELDS);
    setFieldMapping(createDefaultMapping(DEFAULT_SELECTED_FIELDS));
    setPreserveUnmappedColumns(true);
    setConnectionFeedback(null);
  }, [editingIntegration, authorizedUnits, firstUnitId]);

  const selectedUnit = useMemo(
    () =>
      authorizedUnits.find((u) => u.unidade_id === unidadeId) ??
      authorizedUnits[0] ??
      null,
    [authorizedUnits, unidadeId]
  );

  const urlValidation = useMemo(
    () => extractSpreadsheetId(spreadsheetUrl),
    [spreadsheetUrl]
  );

  const fieldCatalog = useMemo(() => fieldsForIntegrationType(integrationType), [integrationType]);
  const requiredFields = REQUIRED_FIELDS_BY_TYPE[integrationType];
  const isConsolidated = integrationType === 'indicadores_consolidados';
  const identificationFields = useMemo(
    () => fieldCatalog.filter((f) => f.category === 'identificacao'),
    [fieldCatalog]
  );
  const metricFields = useMemo(
    () => fieldCatalog.filter((f) => f.category === 'metrica'),
    [fieldCatalog]
  );

  /** Troca de tipo pelo administrador: cada tipo tem campos próprios (o consolidado não usa os 13 campos diários). */
  const handleTypeChange = (next: IntegrationType) => {
    if (next === integrationType) return;
    setIntegrationType(next);
    if (next === 'indicadores_consolidados') {
      setSelectedFields(CONSOLIDATED_DEFAULT_FIELDS);
      setFieldMapping(createConsolidatedMapping(CONSOLIDATED_DEFAULT_FIELDS));
    } else {
      setSelectedFields(DEFAULT_SELECTED_FIELDS);
      setFieldMapping(createDefaultMapping(DEFAULT_SELECTED_FIELDS));
    }
    setSheetName((prev) =>
      !prev.trim() || prev === DEFAULT_SHEET_BY_TYPE[integrationType] ? DEFAULT_SHEET_BY_TYPE[next] : prev
    );
    setConnectionFeedback(null);
  };

  const toggleField = (fieldKey: EsticaFieldKey) => {
    if (isConsolidated && requiredFields.includes(fieldKey)) return;
    setSelectedFields((prev) => {
      const exists = prev.includes(fieldKey);
      if (exists) {
        setFieldMapping((curr) => {
          const next = { ...curr };
          delete next[fieldKey];
          return next;
        });
        return prev.filter((k) => k !== fieldKey);
      }

      const nextList = [...prev, fieldKey];
      const meta = findFieldDefinition(fieldKey, integrationType);
      setFieldMapping((curr) => ({
        ...curr,
        [fieldKey]: curr[fieldKey] ?? {
          field_key: fieldKey,
          column_letter: '',
          sheet_header: meta?.label ?? fieldKey,
          preserve_formula: true,
        },
      }));
      return nextList;
    });
  };

  const handleMappingChange = (
    fieldKey: EsticaFieldKey,
    patch: {
      column_letter?: string;
      sheet_header?: string;
      preserve_formula?: boolean;
    }
  ) => {
    setFieldMapping((prev) => {
      const current = prev[fieldKey] ?? {
        field_key: fieldKey,
        column_letter: '',
        sheet_header: '',
        preserve_formula: true,
      };
      return {
        ...prev,
        [fieldKey]: {
          ...current,
          ...patch,
        },
      };
    });
  };

  const validateAndBuildDraft = (): SheetIntegrationConfig | null => {
    if (!selectedUnit) {
      toast({
        title: 'Nenhuma unidade selecionada',
        description: 'Cadastre unidades ativas no Firestore antes de vincular planilhas.',
        status: 'error',
        duration: 4000,
        isClosable: true,
      });
      return null;
    }

    if (!urlValidation.valid || !urlValidation.spreadsheetId) {
      toast({
        title: 'Link da planilha inválido',
        description: urlValidation.error,
        status: 'error',
        duration: 4000,
        isClosable: true,
      });
      return null;
    }

    if (!sheetName.trim()) {
      toast({
        title: 'Informe a aba de destino',
        description: 'Preencha o nome da aba da planilha Google Sheets.',
        status: 'error',
        duration: 4000,
        isClosable: true,
      });
      return null;
    }

    if (selectedFields.length === 0) {
      toast({
        title: 'Selecione os campos de envio',
        description: 'Escolha ao menos um campo para mapear.',
        status: 'error',
        duration: 4000,
        isClosable: true,
      });
      return null;
    }

    const missingRequired = requiredFields.filter((key) => !selectedFields.includes(key));
    if (isConsolidated && missingRequired.length > 0) {
      toast({
        title: 'Campos obrigatórios do consolidado',
        description: `Selecione: ${missingRequired
          .map((k) => findFieldDefinition(k, integrationType)?.label ?? k)
          .join(', ')}.`,
        status: 'warning',
        duration: 4500,
        isClosable: true,
      });
      return null;
    }

    const missingColumns = selectedFields.filter(
      (key) => !fieldMapping[key]?.column_letter?.trim()
    );
    if (missingColumns.length > 0) {
      toast({
        title: 'Mapeamento de colunas incompleto',
        description: 'Informe a letra da coluna para todos os campos selecionados.',
        status: 'warning',
        duration: 4500,
        isClosable: true,
      });
      return null;
    }

    const now = new Date().toISOString();
    const cleanedMapping: FieldMapping = {};
    selectedFields.forEach((key) => {
      const entry = fieldMapping[key];
      if (entry) {
        cleanedMapping[key] = entry;
      }
    });

    return {
      integration_id: editingIntegration?.integration_id ?? 'preview',
      unidade_id: selectedUnit.unidade_id,
      unidade_nome: selectedUnit.nome_unidade,
      spreadsheet_url: spreadsheetUrl.trim(),
      spreadsheet_id: urlValidation.spreadsheetId,
      sheet_name: sheetName.trim(),
      integration_type: integrationType,
      field_mapping: cleanedMapping,
      preserve_unmapped_columns: preserveUnmappedColumns,
      integration_status: googleSheetsConfigured
        ? 'aguardando_validacao'
        : 'nao_configurada',
      created_at: editingIntegration?.created_at ?? now,
      updated_at: now,
    };
  };

  const handlePreviewClick = () => {
    const draft = validateAndBuildDraft();
    if (draft) {
      onPreviewMapping(draft);
    }
  };

  const handleTestConnection = async () => {
    if (!urlValidation.valid || !urlValidation.spreadsheetId || !sheetName.trim()) {
      toast({
        title: 'Dados insuficientes para testar',
        description:
          'Informe um link válido do Google Sheets e a aba de destino antes de testar.',
        status: 'warning',
        duration: 4000,
        isClosable: true,
      });
      return;
    }

    setTestingConnection(true);
    try {
      const writeTestColumn = isConsolidated
        ? fieldMapping.semana?.column_letter
        : fieldMapping.movimento_id?.column_letter;
      const result = await onTestDraftConnection({
        spreadsheet_url: spreadsheetUrl.trim(),
        sheet_name: sheetName.trim(),
        integration_type: integrationType,
        write_test_column: writeTestColumn || undefined,
      });

      // Sugestão pelo cabeçalho: preenche SOMENTE campos selecionados ainda sem coluna
      // (o que o administrador já configurou prevalece).
      const suggestions = result.header_suggestions ?? {};
      const applied: string[] = [];
      if (result.ok) {
        setFieldMapping((prev) => {
          const next = { ...prev };
          for (const key of selectedFields) {
            const sug = suggestions[key];
            const entry = next[key];
            if (sug && entry && !entry.column_letter?.trim()) {
              next[key] = {
                ...entry,
                column_letter: sug.column_letter,
                sheet_header: sug.sheet_header || entry.sheet_header,
              };
              applied.push(`${findFieldDefinition(key, integrationType)?.label ?? key} → ${sug.column_letter}`);
            }
          }
          return next;
        });
      }
      setConnectionFeedback({
        ok: result.ok,
        message:
          applied.length > 0
            ? `${result.message} Colunas sugeridas pelo cabeçalho (confira antes de salvar): ${applied.join(', ')}.`
            : result.message,
      });
    } finally {
      setTestingConnection(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const draft = validateAndBuildDraft();
    if (!draft) return;

    setSaving(true);
    try {
      const savedOk = await onSaveIntegration({
        integration_id: editingIntegration?.integration_id ?? null,
        unidade_id: draft.unidade_id,
        spreadsheet_url: draft.spreadsheet_url,
        sheet_name: draft.sheet_name,
        integration_type: draft.integration_type,
        field_mapping: draft.field_mapping,
        preserve_unmapped_columns: draft.preserve_unmapped_columns,
      });

      if (savedOk) {
        if (!editingIntegration) {
          setSpreadsheetUrl('');
          setConnectionFeedback(null);
        } else {
          onCancelEdit();
        }
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <Box
      as="form"
      onSubmit={handleSubmit}
      p={{ base: 4, md: 6 }}
      bg={cardBg}
      borderRadius="xl"
      borderWidth="1px"
      borderColor={borderColor}
      shadow="xs"
    >
      <VStack align="stretch" spacing={6}>
        <HStack justify="space-between" flexWrap="wrap" gap={2}>
          <Box>
            <Heading size="md">
              {editingIntegration
                ? `Editar integração • ${editingIntegration.unidade_nome}`
                : 'Cadastro de integração'}
            </Heading>
            <Text fontSize="sm" color={mutedText} mt={1}>
              Vincule uma ou mais planilhas Google Sheets por unidade e defina o mapeamento explícito das colunas.
            </Text>
          </Box>
          {editingIntegration && (
            <Button size="sm" variant="outline" onClick={onCancelEdit}>
              Cancelar edição
            </Button>
          )}
        </HStack>

        {authorizedUnits.length === 0 ? (
          <Alert status="warning" borderRadius="md">
            <AlertIcon />
            Nenhuma unidade ativa encontrada na coleção <code>units</code> do Firestore.
          </Alert>
        ) : (
          <SimpleGrid columns={{ base: 1, md: 2 }} spacing={4}>
            <FormControl isRequired>
              <FormLabel fontSize="sm">Franquia</FormLabel>
              <Select
                value={unidadeId}
                onChange={(e) => setUnidadeId(e.target.value)}
                focusBorderColor={focusBorder}
                bg={inputBg}
                isDisabled={Boolean(editingIntegration)}
              >
                {authorizedUnits.map((unit) => (
                  <option key={unit.unidade_id} value={unit.unidade_id}>
                    {unit.nome_unidade} ({unit.cidade}/{unit.uf})
                  </option>
                ))}
              </Select>
            </FormControl>

            <FormControl>
              <FormLabel fontSize="sm">Identificação automática (unidade_id)</FormLabel>
              <Input
                value={selectedUnit?.unidade_id ?? ''}
                isReadOnly
                variant="filled"
                fontFamily="mono"
              />
              <FormHelperText fontSize="xs">
                Associado automaticamente à unidade selecionada.
              </FormHelperText>
            </FormControl>
          </SimpleGrid>
        )}

        <FormControl
          isRequired
          isInvalid={Boolean(spreadsheetUrl) && !urlValidation.valid}
        >
          <FormLabel fontSize="sm">Link da planilha Google Sheets</FormLabel>
          <Input
            placeholder="https://docs.google.com/spreadsheets/d/<spreadsheet_id>/edit"
            value={spreadsheetUrl}
            onChange={(e) => setSpreadsheetUrl(e.target.value)}
            focusBorderColor={focusBorder}
            bg={inputBg}
          />
          {urlValidation.valid && urlValidation.spreadsheetId ? (
            <FormHelperText>
              <HStack spacing={2} mt={1}>
                <Badge colorScheme="green">spreadsheet_id válido</Badge>
                <Text as="span" fontFamily="mono" fontSize="xs">
                  {urlValidation.spreadsheetId}
                </Text>
              </HStack>
            </FormHelperText>
          ) : (
            <FormErrorMessage>{urlValidation.error}</FormErrorMessage>
          )}
        </FormControl>

        <SimpleGrid columns={{ base: 1, md: 2 }} spacing={4}>
          <FormControl isRequired>
            <FormLabel fontSize="sm">Aba de destino (sheet_name)</FormLabel>
            <Input
              placeholder="Ex: Movimento Diário"
              value={sheetName}
              onChange={(e) => setSheetName(e.target.value)}
              focusBorderColor={focusBorder}
              bg={inputBg}
            />
            <HStack spacing={1.5} mt={2} flexWrap="wrap">
              {SUGGESTED_SHEET_TABS.map((tab) => (
                <Button
                  key={tab}
                  type="button"
                  size="xs"
                  variant={sheetName === tab ? 'solid' : 'outline'}
                  colorScheme={sheetName === tab ? 'blue' : 'gray'}
                  bg={sheetName === tab ? '#1556BC' : undefined}
                  color={sheetName === tab ? 'white' : undefined}
                  _hover={sheetName === tab ? { bg: '#11469A' } : undefined}
                  onClick={() => setSheetName(tab)}
                >
                  {tab}
                </Button>
              ))}
            </HStack>
          </FormControl>

          <FormControl isRequired>
            <FormLabel fontSize="sm">Tipo de informação (integration_type)</FormLabel>
            <RadioGroup
              value={integrationType}
              onChange={(val) => handleTypeChange(val as IntegrationType)}
            >
              <Stack direction={{ base: 'column', sm: 'row' }} spacing={4} pt={1}>
                <Radio value="movimentos_diarios" colorScheme="blue">
                  Movimentos diários
                </Radio>
                <Radio value="indicadores_consolidados" colorScheme="blue">
                  Indicadores consolidados
                </Radio>
              </Stack>
            </RadioGroup>
          </FormControl>
        </SimpleGrid>

        <Divider />

        <Box>
          <HStack justify="space-between" mb={3} flexWrap="wrap" gap={2}>
            <Box>
              <Text fontWeight="bold" fontSize="md">
                Dados que serão enviados
              </Text>
              <Text fontSize="xs" color={mutedText}>
                {isConsolidated
                  ? 'Consolidado semanal: Semana #, Período, Data Final e Sessões Realizadas são obrigatórios. Os demais são opcionais e só devem ser marcados se a planilha tiver uma coluna com o mesmo significado.'
                  : 'Selecione individualmente os campos de identificação e métricas do Analítico Estica.'}
              </Text>
            </Box>
            <HStack spacing={2}>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => {
                  const all = fieldCatalog.map((f) => f.key);
                  setSelectedFields(all);
                  setFieldMapping((curr) => ({
                    ...(isConsolidated ? createConsolidatedMapping(all) : createDefaultMapping(all)),
                    ...curr,
                  }));
                }}
              >
                Selecionar todos
              </Button>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={() => {
                  if (isConsolidated) {
                    setSelectedFields(CONSOLIDATED_DEFAULT_FIELDS);
                    setFieldMapping((curr) => {
                      const kept: FieldMapping = {};
                      for (const k of CONSOLIDATED_DEFAULT_FIELDS) {
                        kept[k] = curr[k] ?? createConsolidatedMapping([k])[k];
                      }
                      return kept;
                    });
                    return;
                  }
                  setSelectedFields([]);
                  setFieldMapping({});
                }}
              >
                Limpar seleção
              </Button>
            </HStack>
          </HStack>

          <SimpleGrid columns={{ base: 1, md: 2 }} spacing={5}>
            <Box p={3} borderWidth="1px" borderColor={borderColor} borderRadius="md">
              <Text
                fontSize="xs"
                fontWeight="bold"
                textTransform="uppercase"
                color={mutedText}
                mb={2}
              >
                Campos de identificação
              </Text>
              <VStack align="stretch" spacing={2}>
                {identificationFields.map((field) => (
                  <Checkbox
                    key={field.key}
                    isChecked={selectedFields.includes(field.key)}
                    isDisabled={isConsolidated && requiredFields.includes(field.key)}
                    onChange={() => toggleField(field.key)}
                    colorScheme="blue"
                    size="sm"
                  >
                    <Text fontSize="sm">{field.label}</Text>
                  </Checkbox>
                ))}
              </VStack>
            </Box>

            <Box p={3} borderWidth="1px" borderColor={borderColor} borderRadius="md">
              <Text
                fontSize="xs"
                fontWeight="bold"
                textTransform="uppercase"
                color={mutedText}
                mb={2}
              >
                Métricas e observações
              </Text>
              <SimpleGrid columns={{ base: 1, sm: 2 }} spacing={2}>
                {metricFields.map((field) => (
                  <Checkbox
                    key={field.key}
                    isChecked={selectedFields.includes(field.key)}
                    isDisabled={isConsolidated && requiredFields.includes(field.key)}
                    onChange={() => toggleField(field.key)}
                    colorScheme="blue"
                    size="sm"
                  >
                    <Text fontSize="sm">{field.label}</Text>
                  </Checkbox>
                ))}
              </SimpleGrid>
            </Box>
          </SimpleGrid>
        </Box>

        <ColumnMappingStep
          integrationType={integrationType}
          selectedFields={selectedFields}
          fieldMapping={fieldMapping}
          preserveUnmappedColumns={preserveUnmappedColumns}
          onPreserveUnmappedChange={setPreserveUnmappedColumns}
          onMappingChange={handleMappingChange}
        />

        {connectionFeedback && (
          <Alert
            status={connectionFeedback.ok ? 'success' : 'warning'}
            borderRadius="md"
          >
            <AlertIcon />
            <Text fontSize="sm">{connectionFeedback.message}</Text>
          </Alert>
        )}

        <HStack justify="flex-end" spacing={3} flexWrap="wrap">
          <Button type="button" variant="outline" onClick={handlePreviewClick}>
            Visualizar mapeamento
          </Button>
          <Button
            type="button"
            variant="outline"
            borderColor={borderColor}
            onClick={handleTestConnection}
            isLoading={testingConnection}
            isDisabled={!googleSheetsConfigured}
            title={
              googleSheetsConfigured
                ? 'Testar acesso via Google Sheets API'
                : 'Google Sheets API ainda não configurada no servidor'
            }
          >
            {googleSheetsConfigured
              ? 'Testar conexão'
              : 'Testar conexão (API não configurada)'}
          </Button>
          <Button
            type="submit"
            bg="#1556BC"
            color="white"
            _hover={{ bg: '#11469A' }}
            borderRadius="lg"
            isLoading={saving}
            isDisabled={!selectedUnit}
          >
            {editingIntegration ? 'Salvar alterações' : 'Salvar integração'}
          </Button>
        </HStack>
      </VStack>
    </Box>
  );
}
