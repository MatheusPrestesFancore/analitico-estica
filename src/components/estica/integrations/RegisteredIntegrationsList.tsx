// src/components/estica/integrations/RegisteredIntegrationsList.tsx
'use client';

import { useMemo, useState } from 'react';
import {
  AlertDialog,
  AlertDialogBody,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogOverlay,
  Badge,
  Box,
  Button,
  Heading,
  HStack,
  Select,
  SimpleGrid,
  Text,
  useColorModeValue,
  useDisclosure,
  VStack,
} from '@chakra-ui/react';
import { useRef } from 'react';
import type { EsticaUnitRecord } from '@/src/types/auth';
import type {
  IntegrationActionType,
  SheetIntegrationConfig,
} from '@/src/types/integrations';
import {
  INTEGRATION_STATUS_META,
  INTEGRATION_TYPE_LABELS,
} from '@/src/services/integrations/spreadsheetUtils';

interface RegisteredIntegrationsListProps {
  authorizedUnits: EsticaUnitRecord[];
  integrations: SheetIntegrationConfig[];
  googleSheetsConfigured: boolean;
  loading: boolean;
  busyId: string | null;
  onView: (integration: SheetIntegrationConfig) => void;
  onEdit: (integration: SheetIntegrationConfig) => void;
  onAction: (
    integrationId: string,
    action: IntegrationActionType
  ) => Promise<void>;
}

export default function RegisteredIntegrationsList({
  authorizedUnits,
  integrations,
  googleSheetsConfigured,
  loading,
  busyId,
  onView,
  onEdit,
  onAction,
}: RegisteredIntegrationsListProps) {
  const [unitFilter, setUnitFilter] = useState<string>('ALL');
  const [unlinkTarget, setUnlinkTarget] =
    useState<SheetIntegrationConfig | null>(null);
  const { isOpen, onOpen, onClose } = useDisclosure();
  const cancelRef = useRef<HTMLButtonElement>(null);

  const cardBg = useColorModeValue('#FFFFFF', '#17243A');
  const itemBg = useColorModeValue('#F4F7FD', '#101B2E');
  const borderColor = useColorModeValue('#DFE6F0', '#30405C');
  const mutedText = useColorModeValue('#5B6E8C', '#94A8C7');
  const focusBorder = useColorModeValue('#1556BC', '#83AEFA');

  const filtered = useMemo(() => {
    if (unitFilter === 'ALL') return integrations;
    return integrations.filter((item) => item.unidade_id === unitFilter);
  }, [integrations, unitFilter]);

  const askUnlink = (item: SheetIntegrationConfig) => {
    setUnlinkTarget(item);
    onOpen();
  };

  const confirmUnlink = async () => {
    if (!unlinkTarget) return;
    const id = unlinkTarget.integration_id;
    onClose();
    setUnlinkTarget(null);
    await onAction(id, 'unlink');
  };

  return (
    <Box
      p={{ base: 4, md: 6 }}
      bg={cardBg}
      borderRadius="xl"
      borderWidth="1px"
      borderColor={borderColor}
      shadow="xs"
    >
      <VStack align="stretch" spacing={4}>
        <HStack justify="space-between" flexWrap="wrap" gap={3}>
          <Box>
            <Heading size="md">Planilhas cadastradas</Heading>
            <Text fontSize="sm" color={mutedText} mt={1}>
              Uma franquia pode possuir múltiplas planilhas vinculadas por aba e tipo de informação.
            </Text>
          </Box>

          <Select
            size="sm"
            w={{ base: 'full', sm: '250px' }}
            value={unitFilter}
            onChange={(e) => setUnitFilter(e.target.value)}
            focusBorderColor={focusBorder}
          >
            <option value="ALL">Todas as franquias ({integrations.length})</option>
            {authorizedUnits.map((unit) => (
              <option key={unit.unidade_id} value={unit.unidade_id}>
                {unit.nome_unidade} ({unit.unidade_id})
              </option>
            ))}
          </Select>
        </HStack>

        {loading ? (
          <Text fontSize="sm" color={mutedText} py={4}>
            Carregando integrações no Firestore...
          </Text>
        ) : filtered.length === 0 ? (
          <Text fontSize="sm" color={mutedText} py={4}>
            Nenhuma planilha cadastrada até o momento.
          </Text>
        ) : (
          <SimpleGrid columns={{ base: 1, xl: 2 }} spacing={4}>
            {filtered.map((item) => {
              const statusMeta = INTEGRATION_STATUS_META[item.integration_status];
              const mappedCount = Object.keys(item.field_mapping).length;
              const isUnlinked = item.integration_status === 'desvinculada';
              const isActive = item.integration_status === 'ativa';
              const isDeactivated = item.integration_status === 'desativada';
              const isBusy = busyId === item.integration_id;

              return (
                <Box
                  key={item.integration_id}
                  p={4}
                  bg={itemBg}
                  borderRadius="lg"
                  borderWidth="1px"
                  borderColor={borderColor}
                >
                  <VStack align="stretch" spacing={3}>
                    <HStack justify="space-between" align="start" gap={2}>
                      <Box>
                        <Text fontWeight="bold" fontSize="md">
                          {item.unidade_nome}
                        </Text>
                        <Text fontSize="xs" color={mutedText} fontFamily="mono">
                          {item.unidade_id} • spreadsheet_id: {item.spreadsheet_id.slice(0, 16)}...
                        </Text>
                      </Box>
                      <Badge colorScheme={statusMeta.colorScheme} variant="subtle">
                        {statusMeta.label}
                      </Badge>
                    </HStack>

                    <SimpleGrid columns={3} spacing={2} fontSize="xs">
                      <Box>
                        <Text color={mutedText}>Aba</Text>
                        <Text fontWeight="semibold">{item.sheet_name}</Text>
                      </Box>
                      <Box>
                        <Text color={mutedText}>Tipo</Text>
                        <Text fontWeight="semibold">
                          {INTEGRATION_TYPE_LABELS[item.integration_type]}
                        </Text>
                      </Box>
                      <Box>
                        <Text color={mutedText}>Campos mapeados</Text>
                        <Text fontWeight="semibold">{mappedCount} campo(s)</Text>
                      </Box>
                    </SimpleGrid>

                    {item.last_sync_at && (
                      <Text fontSize="xs" color={mutedText}>
                        Última sincronização: {new Date(item.last_sync_at).toLocaleString('pt-BR')}
                        {item.last_sync_status === 'error' ? ' (com falha; use "Reenviar pendentes")' : ''}
                      </Text>
                    )}
                    {item.last_error && (
                      <Text fontSize="xs" color="red.400">
                        Último aviso: {item.last_error}
                      </Text>
                    )}

                    <HStack justify="flex-end" spacing={2} pt={1} flexWrap="wrap">
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => onView(item)}
                      >
                        Visualizar
                      </Button>

                      {!isUnlinked && (
                        <>
                          <Button
                            size="xs"
                            variant="outline"
                            onClick={() => onEdit(item)}
                          >
                            Editar
                          </Button>

                          <Button
                            size="xs"
                            variant="outline"
                            isLoading={isBusy}
                            isDisabled={!googleSheetsConfigured}
                            onClick={() => onAction(item.integration_id, 'test')}
                          >
                            Testar conexão
                          </Button>

                          {!isActive && !isDeactivated && (
                            <Button
                              size="xs"
                              bg="#1556BC"
                              color="white"
                              _hover={{ bg: '#11469A' }}
                              isLoading={isBusy}
                              isDisabled={!googleSheetsConfigured}
                              onClick={() =>
                                onAction(item.integration_id, 'activate')
                              }
                            >
                              Ativar
                            </Button>
                          )}

                          {isActive && (
                            <Button
                              size="xs"
                              colorScheme="orange"
                              variant="outline"
                              isLoading={isBusy}
                              onClick={() =>
                                onAction(item.integration_id, 'deactivate')
                              }
                            >
                              Desativar
                            </Button>
                          )}

                          {isDeactivated && (
                            <Button
                              size="xs"
                              bg="#1556BC"
                              color="white"
                              _hover={{ bg: '#11469A' }}
                              isLoading={isBusy}
                              isDisabled={!googleSheetsConfigured}
                              onClick={() =>
                                onAction(item.integration_id, 'reactivate')
                              }
                            >
                              Reativar
                            </Button>
                          )}

                          <Button
                            size="xs"
                            colorScheme="red"
                            variant="ghost"
                            isLoading={isBusy}
                            onClick={() => askUnlink(item)}
                          >
                            Desvincular
                          </Button>
                        </>
                      )}
                    </HStack>
                  </VStack>
                </Box>
              );
            })}
          </SimpleGrid>
        )}
      </VStack>

      <AlertDialog
        isOpen={isOpen}
        leastDestructiveRef={cancelRef}
        onClose={onClose}
        isCentered
      >
        <AlertDialogOverlay />
        <AlertDialogContent bg={cardBg} borderWidth="1px" borderColor={borderColor}>
          <AlertDialogHeader fontSize="md" fontWeight="bold">
            Desvincular integração?
          </AlertDialogHeader>
          <AlertDialogBody fontSize="sm">
            Esta ação encerra definitivamente o vínculo entre{' '}
            <strong>{unlinkTarget?.unidade_nome}</strong> e a aba{' '}
            <strong>{unlinkTarget?.sheet_name}</strong> no Analítico Estica.
            O histórico administrativo será preservado e o arquivo no Google Drive não será excluído.
          </AlertDialogBody>
          <AlertDialogFooter gap={2}>
            <Button ref={cancelRef} onClick={onClose} size="sm" variant="outline">
              Cancelar
            </Button>
            <Button colorScheme="red" onClick={confirmUnlink} size="sm">
              Confirmar desvinculação
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Box>
  );
}
