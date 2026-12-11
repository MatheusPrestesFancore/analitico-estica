// src/components/estica/MovementDetailModal.tsx
'use client';

import {
  Alert,
  AlertIcon,
  Badge,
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
import type { MovementRecord } from '@/src/types/movements';
import {
  formatMovementBrDate,
  formatNoShowText,
} from '@/src/services/movements/movementRepository';

interface MovementDetailModalProps {
  record: MovementRecord | null;
  isOpen: boolean;
  onClose: () => void;
}

export default function MovementDetailModal({
  record,
  isOpen,
  onClose,
}: MovementDetailModalProps) {
  const modalBg = useColorModeValue('#FFFFFF', '#17243A');
  const boxBg = useColorModeValue('#F4F7FD', '#101B2E');
  const summaryBg = useColorModeValue('#E8F0FF', '#162844');
  const borderColor = useColorModeValue('#DFE6F0', '#30405C');
  const textColor = useColorModeValue('#182E54', '#F2F6FF');
  const mutedText = useColorModeValue('#5B6E8C', '#94A8C7');
  const sentBadgeBg = useColorModeValue('#E8F0FF', 'rgba(131, 174, 250, 0.2)');
  const sentBadgeColor = useColorModeValue('#1556BC', '#83AEFA');

  if (!record) return null;

  return (
    <Modal isOpen={isOpen} onClose={onClose} isCentered size="lg">
      <ModalOverlay />
      <ModalContent bg={modalBg} color={textColor} borderWidth="1px" borderColor={borderColor}>
        <ModalHeader pb={2}>
          <HStack justify="space-between" pr={6} flexWrap="wrap" gap={2}>
            <Text fontSize="lg" fontWeight="700">
              Detalhes do movimento
            </Text>
            <Badge
              bg={sentBadgeBg}
              color={sentBadgeColor}
              px={2.5}
              py={1}
              borderRadius="md"
              fontSize="xs"
            >
              {record.status}
            </Badge>
          </HStack>
          <Text fontSize="xs" fontFamily="mono" color={mutedText} mt={1}>
            {record.movement_id}
          </Text>
        </ModalHeader>
        <ModalCloseButton />

        <ModalBody>
          <VStack align="stretch" spacing={4}>
            <Box p={3} bg={boxBg} borderRadius="lg" borderWidth="1px" borderColor={borderColor}>
              <SimpleGrid columns={{ base: 1, sm: 3 }} spacing={3} fontSize="sm">
                <Box>
                  <Text fontSize="xs" color={mutedText}>Unidade</Text>
                  <Text fontWeight="semibold">{record.unidade_nome}</Text>
                </Box>
                <Box>
                  <Text fontSize="xs" color={mutedText}>Data</Text>
                  <Text fontWeight="semibold">
                    {formatMovementBrDate(record.data_movimento)}
                  </Text>
                </Box>
                <Box>
                  <Text fontSize="xs" color={mutedText}>Período</Text>
                  <Text fontWeight="semibold">{record.periodo}</Text>
                </Box>
              </SimpleGrid>
            </Box>

            <SimpleGrid columns={{ base: 1, sm: 2 }} spacing={3} fontSize="sm">
              <Box p={3} bg={boxBg} borderRadius="lg" borderWidth="1px" borderColor={borderColor}>
                <Text fontSize="xs" fontWeight="bold" color={mutedText} mb={2}>
                  1. Quem compareceu
                </Text>
                <VStack align="stretch" spacing={1}>
                  <HStack justify="space-between">
                    <Text color={mutedText}>Sessões de 25 min</Text>
                    <Text fontWeight="semibold">{record.sessoes_25}</Text>
                  </HStack>
                  <HStack justify="space-between">
                    <Text color={mutedText}>Sessões de 50 min</Text>
                    <Text fontWeight="semibold">{record.sessoes_50}</Text>
                  </HStack>
                  <HStack justify="space-between">
                    <Text color={mutedText}>Sessões experimentais</Text>
                    <Text fontWeight="semibold">{record.sessoes_experimentais}</Text>
                  </HStack>
                </VStack>
              </Box>

              <Box p={3} bg={boxBg} borderRadius="lg" borderWidth="1px" borderColor={borderColor}>
                <Text fontSize="xs" fontWeight="bold" color={mutedText} mb={2}>
                  2. Faltas e cancelamentos
                </Text>
                <VStack align="stretch" spacing={1}>
                  <HStack justify="space-between">
                    <Text color={mutedText}>Faltas de experimentais</Text>
                    <Text fontWeight="semibold">{record.faltas_experimentais}</Text>
                  </HStack>
                  <HStack justify="space-between">
                    <Text color={mutedText}>Faltas de clientes</Text>
                    <Text fontWeight="semibold">{record.faltas_clientes}</Text>
                  </HStack>
                  <HStack justify="space-between">
                    <Text color={mutedText}>Cancelamentos no período</Text>
                    <Text fontWeight="semibold">{record.cancelamentos}</Text>
                  </HStack>
                </VStack>
              </Box>
            </SimpleGrid>

            <Box p={3} bg={summaryBg} borderRadius="lg" borderWidth="1px" borderColor={borderColor}>
              <SimpleGrid columns={2} spacing={3}>
                <Box>
                  <Text fontSize="xs" color={mutedText}>Total de atendimentos</Text>
                  <Text fontSize="xl" fontWeight="bold">{record.total_atendimentos}</Text>
                </Box>
                <Box>
                  <Text fontSize="xs" color={mutedText}>No-show experimental</Text>
                  <Text fontSize="xl" fontWeight="bold">
                    {formatNoShowText(record.no_show_percentual)}
                  </Text>
                </Box>
              </SimpleGrid>
            </Box>

            <Box>
              <Text fontSize="xs" color={mutedText} mb={1}>
                Observações
              </Text>
              <Text
                fontSize="sm"
                p={2.5}
                bg={boxBg}
                borderRadius="md"
                borderWidth="1px"
                borderColor={borderColor}
              >
                {record.observacoes.trim() || 'Nenhuma observação registrada.'}
              </Text>
            </Box>

            <Divider borderColor={borderColor} />

            <Alert status="info" borderRadius="md" fontSize="xs">
              <AlertIcon />
              Registro enviado e bloqueado para alterações. Somente a visualização está disponível.
            </Alert>
          </VStack>
        </ModalBody>

        <ModalFooter>
          <Button
            bg="#1556BC"
            color="white"
            _hover={{ bg: '#11469A' }}
            borderRadius="lg"
            onClick={onClose}
          >
            Voltar ao Histórico
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}
