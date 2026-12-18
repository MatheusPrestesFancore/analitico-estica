// src/components/estica/integrations/ColumnMappingStep.tsx
'use client';

import {
  Alert,
  AlertIcon,
  Badge,
  Box,
  Checkbox,
  HStack,
  Input,
  Table,
  Tbody,
  Td,
  Text,
  Th,
  Thead,
  Tr,
  useColorModeValue,
  VStack,
} from '@chakra-ui/react';
import type { EsticaFieldKey, FieldMapping, IntegrationType } from '@/src/types/integrations';
import {
  findFieldDefinition,
  normalizeColumnLetter,
  REQUIRED_FIELDS_BY_TYPE,
} from '@/src/services/integrations/spreadsheetUtils';

interface ColumnMappingStepProps {
  integrationType: IntegrationType;
  selectedFields: EsticaFieldKey[];
  fieldMapping: FieldMapping;
  preserveUnmappedColumns: boolean;
  onPreserveUnmappedChange: (value: boolean) => void;
  onMappingChange: (
    fieldKey: EsticaFieldKey,
    patch: { column_letter?: string; sheet_header?: string; preserve_formula?: boolean }
  ) => void;
}

export default function ColumnMappingStep({
  integrationType,
  selectedFields,
  fieldMapping,
  preserveUnmappedColumns,
  onPreserveUnmappedChange,
  onMappingChange,
}: ColumnMappingStepProps) {
  const cardBg = useColorModeValue('#F4F7FD', '#101B2E');
  const borderColor = useColorModeValue('#DFE6F0', '#30405C');
  const mutedText = useColorModeValue('#5B6E8C', '#94A8C7');
  const focusBorder = useColorModeValue('#1556BC', '#83AEFA');

  return (
    <Box p={4} bg={cardBg} borderRadius="lg" borderWidth="1px" borderColor={borderColor}>
      <VStack align="stretch" spacing={4}>
        <HStack justify="space-between" flexWrap="wrap" gap={2}>
          <Box>
            <Text fontWeight="bold" fontSize="md">
              Mapear colunas
            </Text>
            <Text fontSize="xs" color={mutedText}>
              Defina exatamente qual coluna da planilha desta franquia recebe cada campo selecionado.
            </Text>
          </Box>
          <Badge colorScheme="blue" variant="subtle">
            {selectedFields.length} campo(s) selecionado(s)
          </Badge>
        </HStack>

        <Alert status="info" variant="left-accent" borderRadius="md">
          <AlertIcon />
          <Box fontSize="xs">
            {integrationType === 'indicadores_consolidados'
              ? 'Consolidado semanal: cada unidade terá uma única linha por semana, atualizada a cada envio. Somente as colunas mapeadas abaixo são gravadas; Investimento, Vendas, Faturamento, fórmulas e demais colunas não são alterados.'
              : 'Cada franquia pode possuir uma planilha com estrutura própria. Fórmulas e colunas sem mapeamento explícito não serão alteradas.'}
          </Box>
        </Alert>

        <Checkbox
          isChecked={preserveUnmappedColumns}
          onChange={(e) => onPreserveUnmappedChange(e.target.checked)}
          colorScheme="blue"
          size="sm"
        >
          <Text fontSize="sm">
            Preservar fórmulas e colunas existentes não configuradas explicitamente
          </Text>
        </Checkbox>

        {selectedFields.length === 0 ? (
          <Text fontSize="sm" color={mutedText} py={2}>
            Selecione ao menos um campo acima para habilitar o mapeamento de colunas.
          </Text>
        ) : (
          <Box overflowX="auto" borderWidth="1px" borderColor={borderColor} borderRadius="md">
            <Table size="sm">
              <Thead>
                <Tr>
                  <Th>Campo do Analítico Estica</Th>
                  <Th w="130px">Coluna (ex: A)</Th>
                  <Th>Cabeçalho na planilha (opcional)</Th>
                  <Th w="170px">Preservar fórmula</Th>
                </Tr>
              </Thead>
              <Tbody>
                {selectedFields.map((fieldKey) => {
                  const fieldDef = findFieldDefinition(fieldKey, integrationType);
                  const isRequired = REQUIRED_FIELDS_BY_TYPE[integrationType].includes(fieldKey);
                  const entry = fieldMapping[fieldKey] ?? {
                    field_key: fieldKey,
                    column_letter: '',
                    sheet_header: '',
                    preserve_formula: true,
                  };

                  return (
                    <Tr key={fieldKey}>
                      <Td>
                        <Text fontWeight="medium" fontSize="sm">
                          {fieldDef?.label ?? fieldKey}
                        </Text>
                        <Text fontSize="xs" color={mutedText}>
                          {fieldDef?.category === 'identificacao' ? 'Identificação' : 'Dado operacional'}
                          {isRequired ? ' • obrigatório' : ''}
                        </Text>
                      </Td>
                      <Td>
                        <Input
                          size="sm"
                          placeholder="A"
                          maxLength={3}
                          value={entry.column_letter}
                          onChange={(e) =>
                            onMappingChange(fieldKey, {
                              column_letter: normalizeColumnLetter(e.target.value),
                            })
                          }
                          focusBorderColor={focusBorder}
                          textTransform="uppercase"
                        />
                      </Td>
                      <Td>
                        <Input
                          size="sm"
                          placeholder={fieldDef?.label ?? 'Nome da coluna'}
                          value={entry.sheet_header ?? ''}
                          onChange={(e) =>
                            onMappingChange(fieldKey, { sheet_header: e.target.value })
                          }
                          focusBorderColor={focusBorder}
                        />
                      </Td>
                      <Td>
                        <Checkbox
                          isChecked={entry.preserve_formula}
                          onChange={(e) =>
                            onMappingChange(fieldKey, {
                              preserve_formula: e.target.checked,
                            })
                          }
                          colorScheme="blue"
                          size="sm"
                        >
                          Não sobrescrever
                        </Checkbox>
                      </Td>
                    </Tr>
                  );
                })}
              </Tbody>
            </Table>
          </Box>
        )}
      </VStack>
    </Box>
  );
}
