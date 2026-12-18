// src/components/estica/MovimentoConfirmModal.tsx
'use client';

import {
  Alert,
  AlertIcon,
  Box,
  Button,
  Divider,
  HStack,
  Modal,
  ModalBody,
  ModalCloseButton,
  ModalContent,
  ModalFooter,
  ModalHeader,
  ModalOverlay,
  SimpleGrid,
  Text,
  useColorModeValue,
  VStack,
} from '@chakra-ui/react';
import type { MovimentoFormState } from '@/src/context/EsticaSessionContext';

interface MovimentoConfirmModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  movimento: MovimentoFormState;
  unidadeCidadeUf: string;
  dataFormatadaBr: string;
  totalAtendimentos: number;
  noShowDisplay: string;
  isSubmitting?: boolean;
  /** true = unidade com integração ativa; false = sem integração ativa; null = ainda verificando. */
  sheetsActive?: boolean | null;
}

function toIntDisplay(raw: string): number {
  const parsed = Number.parseInt(raw, 10);
  return Number.isNaN(parsed) || parsed < 0 ? 0 : parsed;
}

export default function MovimentoConfirmModal({
  isOpen,
  onClose,
  onConfirm,
  movimento,
  unidadeCidadeUf,
  dataFormatadaBr,
  totalAtendimentos,
  noShowDisplay,
  isSubmitting = false,
  sheetsActive = null,
}: MovimentoConfirmModalProps) {
  const modalBg = useColorModeValue('#FFFFFF', '#17243A');
  const boxBg = useColorModeValue('#F4F7FD', '#101B2E');
  const borderColor = useColorModeValue('#DFE6F0', '#30405C');
  const textColor = useColorModeValue('#182E54', '#F2F6FF');
  const mutedText = useColorModeValue('#5B6E8C', '#94A8C7');
  const summaryBg = useColorModeValue('#E8F0FF', '#162844');

  return (
    <Modal isOpen={isOpen} onClose={onClose} isCentered size="lg">
      <ModalOverlay />
      <ModalContent bg={modalBg} color={textColor} borderWidth="1px" borderColor={borderColor}>
        <ModalHeader fontSize="lg" pb={2}>
          Tem certeza de que deseja enviar este movimento?
        </ModalHeader>
        <ModalCloseButton />

        <ModalBody>
          <VStack align="stretch" spacing={4}>
            <Box p={3} bg={boxBg} borderRadius="lg" borderWidth="1px" borderColor={borderColor}>
              <SimpleGrid columns={3} spacing={3} fontSize="sm">
                <Box>
                  <Text fontSize="xs" color={mutedText}>Unidade</Text>
                  <Text fontWeight="semibold">{unidadeCidadeUf}</Text>
                </Box>
                <Box>
                  <Text fontSize="xs" color={mutedText}>Data</Text>
                  <Text fontWeight="semibold">{dataFormatadaBr}</Text>
                </Box>
                <Box>
                  <Text fontSize="xs" color={mutedText}>Período</Text>
                  <Text fontWeight="semibold">{movimento.periodo}</Text>
                </Box>
              </SimpleGrid>
            </Box>

            <SimpleGrid columns={2} spacing={3} fontSize="sm">
              <Box p={3} bg={boxBg} borderRadius="lg" borderWidth="1px" borderColor={borderColor}>
                <Text fontSize="xs" fontWeight="bold" color={mutedText} mb={2}>
                  1. Quem compareceu
                </Text>
                <VStack align="stretch" spacing={1}>
                  <HStack justify="space-between">
                    <Text color={mutedText}>Sessões de 25 min</Text>
                    <Text fontWeight="semibold">{toIntDisplay(movimento.sessoes25)}</Text>
                  </HStack>
                  <HStack justify="space-between">
                    <Text color={mutedText}>Sessões de 50 min</Text>
                    <Text fontWeight="semibold">{toIntDisplay(movimento.sessoes50)}</Text>
                  </HStack>
                  <HStack justify="space-between">
                    <Text color={mutedText}>Experimentais</Text>
                    <Text fontWeight="semibold">{toIntDisplay(movimento.sessoesExperimentais)}</Text>
                  </HStack>
                </VStack>
              </Box>

              <Box p={3} bg={boxBg} borderRadius="lg" borderWidth="1px" borderColor={borderColor}>
                <Text fontSize="xs" fontWeight="bold" color={mutedText} mb={2}>
                  2. Faltas e cancelamentos
                </Text>
                <VStack align="stretch" spacing={1}>
                  <HStack justify="space-between">
                    <Text color={mutedText}>Faltas experimentais</Text>
                    <Text fontWeight="semibold">{toIntDisplay(movimento.faltasExperimentais)}</Text>
                  </HStack>
                  <HStack justify="space-between">
                    <Text color={mutedText}>Faltas de clientes</Text>
                    <Text fontWeight="semibold">{toIntDisplay(movimento.faltasClientes)}</Text>
                  </HStack>
                  <HStack justify="space-between">
                    <Text color={mutedText}>Cancelamentos</Text>
                    <Text fontWeight="semibold">{toIntDisplay(movimento.cancelamentos)}</Text>
                  </HStack>
                </VStack>
              </Box>
            </SimpleGrid>

            <Box p={3} bg={summaryBg} borderRadius="lg" borderWidth="1px" borderColor={borderColor}>
              <SimpleGrid columns={2} spacing={3}>
                <Box>
                  <Text fontSize="xs" color={mutedText}>Total de atendimentos</Text>
                  <Text fontSize="xl" fontWeight="bold">{totalAtendimentos}</Text>
                </Box>
                <Box>
                  <Text fontSize="xs" color={mutedText}>No-show experimental</Text>
                  <Text fontSize="xl" fontWeight="bold">{noShowDisplay}</Text>
                </Box>
              </SimpleGrid>
            </Box>

            {movimento.observacoes.trim() && (
              <Box>
                <Text fontSize="xs" color={mutedText} mb={1}>Observações</Text>
                <Text fontSize="sm" p={2.5} bg={boxBg} borderRadius="md" borderWidth="1px" borderColor={borderColor}>
                  {movimento.observacoes}
                </Text>
              </Box>
            )}

            {sheetsActive === false && (
              <>
                <Divider borderColor={borderColor} />
                <Alert status="info" borderRadius="md" fontSize="xs">
                  <AlertIcon />
                  Este movimento será salvo no sistema. A integração com o Google Sheets ainda não está ativa para esta unidade.
                </Alert>
              </>
            )}
          </VStack>
        </ModalBody>

        <ModalFooter gap={3}>
          <Button
            variant="outline"
            borderColor={borderColor}
            onClick={onClose}
          >
            Voltar e revisar
          </Button>
          <Button
            bg="#1556BC"
            color="white"
            _hover={{ bg: '#11469A' }}
            borderRadius="lg"
            isLoading={isSubmitting}
            onClick={onConfirm}
          >
            Confirmar envio
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}
