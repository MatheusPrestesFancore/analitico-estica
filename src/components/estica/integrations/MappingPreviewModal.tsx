// src/components/estica/integrations/MappingPreviewModal.tsx
'use client';

import {
  Alert,
  AlertIcon,
  Badge,
  Box,
  Button,
  Code,
  HStack,
  Modal,
  ModalBody,
  ModalCloseButton,
  ModalContent,
  ModalFooter,
  ModalHeader,
  ModalOverlay,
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
import type { SheetIntegrationConfig } from '@/src/types/integrations';
import {
  findFieldDefinition,
  INTEGRATION_STATUS_META,
  INTEGRATION_TYPE_LABELS,
} from '@/src/services/integrations/spreadsheetUtils';
import { buildMappedRowPayload } from '@/src/services/integrations/googleSheetsIntegrationService';

interface MappingPreviewModalProps {
  integration: SheetIntegrationConfig | null;
  isOpen: boolean;
  onClose: () => void;
}

export default function MappingPreviewModal({
  integration,
  isOpen,
  onClose,
}: MappingPreviewModalProps) {
  const modalBg = useColorModeValue('#FFFFFF', '#17243A');
  const boxBg = useColorModeValue('#F4F7FD', '#101B2E');
  const borderColor = useColorModeValue('#DFE6F0', '#30405C');

  if (!integration) return null;

  const mappedCells = buildMappedRowPayload(integration, {});
  const statusMeta = INTEGRATION_STATUS_META[integration.integration_status];

  return (
    <Modal isOpen={isOpen} onClose={onClose} size="3xl" scrollBehavior="inside">
      <ModalOverlay />
      <ModalContent bg={modalBg}>
        <ModalHeader>
          Visualização de Mapeamento de Colunas
          <Text fontSize="sm" fontWeight="normal" color="gray.500" mt={1}>
            {integration.unidade_nome} ({integration.unidade_id}) • Aba &quot;{integration.sheet_name}&quot;
          </Text>
        </ModalHeader>
        <ModalCloseButton />

        <ModalBody>
          <VStack align="stretch" spacing={4}>
            <Alert status="info" borderRadius="md">
              <AlertIcon />
              <Text fontSize="sm">
                {integration.integration_type === 'indicadores_consolidados'
                  ? 'Consolidado semanal: uma linha por unidade e semana. Somente as colunas abaixo são gravadas; as demais colunas e fórmulas da planilha não são alteradas.'
                  : 'Esta visualização mostra os campos configurados e suas colunas de destino na planilha, sem gravar dados reais no Google Sheets.'}
              </Text>
            </Alert>

            <Box p={3} bg={boxBg} borderRadius="md" borderWidth="1px" borderColor={borderColor}>
              <HStack spacing={3} flexWrap="wrap">
                <Badge colorScheme="blue">
                  {INTEGRATION_TYPE_LABELS[integration.integration_type]}
                </Badge>
                <Badge colorScheme={statusMeta.colorScheme}>
                  {statusMeta.label}
                </Badge>
                <Text fontSize="xs">
                  <strong>spreadsheet_id:</strong> <Code>{integration.spreadsheet_id}</Code>
                </Text>
                <Text fontSize="xs">
                  <strong>Colunas não mapeadas:</strong>{' '}
                  {integration.preserve_unmapped_columns ? 'Preservadas' : 'Permitir revisão'}
                </Text>
              </HStack>
            </Box>

            <Box overflowX="auto" borderWidth="1px" borderColor={borderColor} borderRadius="md">
              <Table size="sm">
                <Thead>
                  <Tr>
                    <Th>Coluna</Th>
                    <Th>Campo Analítico Estica</Th>
                    <Th>Cabeçalho na planilha</Th>
                    <Th>Proteção de fórmula</Th>
                  </Tr>
                </Thead>
                <Tbody>
                  {mappedCells.length === 0 ? (
                    <Tr>
                      <Td colSpan={4} textAlign="center" py={4}>
                        Nenhum campo mapeado.
                      </Td>
                    </Tr>
                  ) : (
                    mappedCells.map((cell) => {
                      const fieldMeta = findFieldDefinition(
                        cell.fieldKey,
                        integration.integration_type
                      );
                      return (
                        <Tr key={cell.fieldKey}>
                          <Td>
                            <Badge colorScheme="blue">{cell.columnLetter}</Badge>
                          </Td>
                          <Td fontWeight="medium">{fieldMeta?.label ?? cell.fieldKey}</Td>
                          <Td>{cell.sheetHeader || '—'}</Td>
                          <Td>{cell.preserveFormula ? 'Preservar fórmula' : 'Sobrescrever'}</Td>
                        </Tr>
                      );
                    })
                  )}
                </Tbody>
              </Table>
            </Box>

            <Box>
              <Text fontSize="xs" fontWeight="semibold" mb={1}>
                Configuração armazenada no Firestore:
              </Text>
              <Box
                as="pre"
                p={3}
                bg={boxBg}
                borderRadius="md"
                borderWidth="1px"
                borderColor={borderColor}
                fontSize="xs"
                overflowX="auto"
              >
                {JSON.stringify(
                  {
                    integration_id: integration.integration_id,
                    unidade_id: integration.unidade_id,
                    spreadsheet_id: integration.spreadsheet_id,
                    sheet_name: integration.sheet_name,
                    integration_type: integration.integration_type,
                    integration_status: integration.integration_status,
                    field_mapping: integration.field_mapping,
                    created_at: integration.created_at,
                    updated_at: integration.updated_at,
                  },
                  null,
                  2
                )}
              </Box>
            </Box>
          </VStack>
        </ModalBody>

        <ModalFooter>
          <Button onClick={onClose} bg="#1556BC" color="white" _hover={{ bg: '#11469A' }} borderRadius="lg">
            Fechar visualização
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}
