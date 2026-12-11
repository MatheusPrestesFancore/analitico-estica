// src/components/estica/EsticaSidebarShell.tsx
'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Box,
  Button,
  Collapse,
  Divider,
  Drawer,
  DrawerBody,
  DrawerCloseButton,
  DrawerContent,
  DrawerOverlay,
  Flex,
  HStack,
  IconButton,
  Spinner,
  Text,
  useColorMode,
  useColorModeValue,
  useDisclosure,
  VStack,
} from '@chakra-ui/react';
import {
  ChevronDownIcon,
  ChevronRightIcon,
  HamburgerIcon,
  MoonIcon,
  SunIcon,
} from '@chakra-ui/icons';
import { useEsticaSession } from '@/src/context/EsticaSessionContext';
import {
  ActivityNavIcon,
  GearIcon,
  HistoryNavIcon,
  IndicatorsNavIcon,
  LogoutIcon,
  PlugIntegrationIcon,
} from './EsticaIcons';

interface EsticaSidebarShellProps {
  children: ReactNode;
}

function EsticaBrandLogo() {
  const brandBlue = useColorModeValue('#1556BC', '#83AEFA');
  const subtitleColor = useColorModeValue('#5B6E8C', '#94A8C7');

  return (
    <Box px={5} pt={6} pb={5}>
      <Text
        fontSize="24px"
        fontWeight="800"
        lineHeight="1"
        letterSpacing="-0.03em"
        color={brandBlue}
      >
        estica.
      </Text>
      <Text
        fontSize="10px"
        fontWeight="700"
        letterSpacing="0.24em"
        color={subtitleColor}
        mt={1}
      >
        ANALÍTICO
      </Text>
    </Box>
  );
}

export default function EsticaSidebarShell({ children }: EsticaSidebarShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { colorMode, setColorMode } = useColorMode();
  const { authLoading, authenticated, authSession, isAdmin, logout } =
    useEsticaSession();
  const {
    isOpen: isDrawerOpen,
    onOpen: onDrawerOpen,
    onClose: onDrawerClose,
  } = useDisclosure();

  const isIntegrationsRoute =
    pathname?.startsWith('/configuracoes/integracoes') ?? false;
  const [isConfigOpen, setIsConfigOpen] = useState<boolean>(isIntegrationsRoute);

  const pageBg = useColorModeValue('#F4F7FD', '#0B1424');
  const sidebarBg = useColorModeValue('#FFFFFF', '#101B2E');
  const borderColor = useColorModeValue('#DFE6F0', '#30405C');
  const textColor = useColorModeValue('#182E54', '#F2F6FF');
  const mutedText = useColorModeValue('#5B6E8C', '#94A8C7');
  const navHoverBg = useColorModeValue('#F0F5FF', 'rgba(131, 174, 250, 0.08)');
  const activeBg = useColorModeValue('#E8F0FF', 'rgba(131, 174, 250, 0.18)');
  const activeColor = useColorModeValue('#1556BC', '#83AEFA');
  const themeBtnActiveBg = useColorModeValue('#E8F0FF', 'rgba(131, 174, 250, 0.2)');

  useEffect(() => {
    if (!authLoading && !authenticated) {
      router.replace('/login');
    }
  }, [authLoading, authenticated, router]);

  if (authLoading || !authenticated || !authSession) {
    return (
      <Flex minH="100vh" bg={pageBg} align="center" justify="center">
        <Spinner size="lg" color={activeColor} />
      </Flex>
    );
  }

  const isMovimentoActive = pathname === '/' || pathname === '/movimento-diario';
  const isHistoricoActive = pathname === '/historico';
  const isIndicadoresActive = pathname === '/indicadores';

  const handleLogout = async () => {
    await logout();
    router.replace('/login');
  };

  const navContent = (onNavigate?: () => void) => (
    <Flex direction="column" h="full" justify="space-between">
      <Box>
        <EsticaBrandLogo />

        <VStack align="stretch" spacing={1} px={3} pt={1}>
          <Button
            as={Link}
            href="/movimento-diario"
            onClick={onNavigate}
            justifyContent="flex-start"
            size="sm"
            h="38px"
            variant="ghost"
            leftIcon={<ActivityNavIcon boxSize={4} />}
            bg={isMovimentoActive ? activeBg : 'transparent'}
            color={isMovimentoActive ? activeColor : textColor}
            fontWeight={isMovimentoActive ? '600' : '500'}
            _hover={{ bg: isMovimentoActive ? activeBg : navHoverBg }}
            borderRadius="lg"
          >
            Movimento diário
          </Button>

          <Button
            as={Link}
            href="/historico"
            onClick={onNavigate}
            justifyContent="flex-start"
            size="sm"
            h="38px"
            variant="ghost"
            leftIcon={<HistoryNavIcon boxSize={4} />}
            bg={isHistoricoActive ? activeBg : 'transparent'}
            color={isHistoricoActive ? activeColor : textColor}
            fontWeight={isHistoricoActive ? '600' : '500'}
            _hover={{ bg: isHistoricoActive ? activeBg : navHoverBg }}
            borderRadius="lg"
          >
            Histórico
          </Button>

          <Button
            as={Link}
            href="/indicadores"
            onClick={onNavigate}
            justifyContent="flex-start"
            size="sm"
            h="38px"
            variant="ghost"
            leftIcon={<IndicatorsNavIcon boxSize={4} />}
            bg={isIndicadoresActive ? activeBg : 'transparent'}
            color={isIndicadoresActive ? activeColor : textColor}
            fontWeight={isIndicadoresActive ? '600' : '500'}
            _hover={{ bg: isIndicadoresActive ? activeBg : navHoverBg }}
            borderRadius="lg"
          >
            Indicadores
          </Button>

          {/* Configurações → Integrações: visível exclusivamente para administradores */}
          {isAdmin && (
            <Box>
              <Button
                onClick={() => setIsConfigOpen((prev) => !prev)}
                w="full"
                size="sm"
                h="38px"
                justifyContent="space-between"
                variant="ghost"
                bg={isIntegrationsRoute ? activeBg : 'transparent'}
                color={isIntegrationsRoute ? activeColor : textColor}
                fontWeight={isIntegrationsRoute ? '600' : '500'}
                _hover={{ bg: isIntegrationsRoute ? activeBg : navHoverBg }}
                borderRadius="lg"
              >
                <HStack spacing={2.5}>
                  <GearIcon boxSize={4} />
                  <Text>Configurações</Text>
                </HStack>
                {isConfigOpen ? (
                  <ChevronDownIcon boxSize={4} />
                ) : (
                  <ChevronRightIcon boxSize={4} />
                )}
              </Button>

              <Collapse in={isConfigOpen} animateOpacity>
                <Box pl={4} pt={1}>
                  <Button
                    as={Link}
                    href="/configuracoes/integracoes"
                    onClick={onNavigate}
                    w="full"
                    size="sm"
                    h="34px"
                    justifyContent="flex-start"
                    variant="ghost"
                    leftIcon={<PlugIntegrationIcon boxSize={4} />}
                    bg={isIntegrationsRoute ? activeBg : 'transparent'}
                    color={isIntegrationsRoute ? activeColor : mutedText}
                    fontWeight={isIntegrationsRoute ? '600' : '500'}
                    _hover={{
                      bg: isIntegrationsRoute ? activeBg : navHoverBg,
                      color: activeColor,
                    }}
                    borderRadius="lg"
                  >
                    Integrações
                  </Button>
                </Box>
              </Collapse>
            </Box>
          )}
        </VStack>
      </Box>

      {/* Rodapé compacto: Aparência (Sol / Lua), identificação discreta e Sair */}
      <Box px={4} pb={5} pt={4}>
        <Divider borderColor={borderColor} mb={4} />

        <Flex align="center" justify="space-between" mb={3}>
          <Text fontSize="xs" fontWeight="600" color={mutedText}>
            Aparência
          </Text>
          <HStack spacing={1}>
            <IconButton
              aria-label="Tema claro"
              title="Tema claro"
              icon={<SunIcon boxSize={3.5} />}
              size="xs"
              variant="ghost"
              bg={colorMode === 'light' ? themeBtnActiveBg : 'transparent'}
              color={colorMode === 'light' ? activeColor : mutedText}
              _hover={{ bg: navHoverBg }}
              onClick={() => setColorMode('light')}
            />
            <IconButton
              aria-label="Tema escuro"
              title="Tema escuro"
              icon={<MoonIcon boxSize={3.5} />}
              size="xs"
              variant="ghost"
              bg={colorMode === 'dark' ? themeBtnActiveBg : 'transparent'}
              color={colorMode === 'dark' ? activeColor : mutedText}
              _hover={{ bg: navHoverBg }}
              onClick={() => setColorMode('dark')}
            />
          </HStack>
        </Flex>

        <Box px={2} mb={2}>
          <Text fontSize="xs" fontWeight="600" color={textColor} isTruncated>
            {authSession.user.nome}
          </Text>
          <Text fontSize="11px" color={mutedText} isTruncated>
            {authSession.user.email}
          </Text>
        </Box>

        <Button
          onClick={handleLogout}
          w="full"
          size="sm"
          h="34px"
          variant="ghost"
          justifyContent="flex-start"
          leftIcon={<LogoutIcon boxSize={4} />}
          color={mutedText}
          fontWeight="500"
          _hover={{ bg: navHoverBg, color: textColor }}
          borderRadius="lg"
        >
          Sair
        </Button>
      </Box>
    </Flex>
  );

  return (
    <Flex minH="100vh" bg={pageBg} color={textColor}>
      <Box
        as="aside"
        display={{ base: 'none', lg: 'block' }}
        w="236px"
        flexShrink={0}
        bg={sidebarBg}
        borderRightWidth="1px"
        borderColor={borderColor}
        position="sticky"
        top={0}
        h="100vh"
      >
        {navContent()}
      </Box>

      <Drawer isOpen={isDrawerOpen} placement="left" onClose={onDrawerClose}>
        <DrawerOverlay />
        <DrawerContent bg={sidebarBg} color={textColor} maxW="250px">
          <DrawerCloseButton />
          <DrawerBody p={0}>{navContent(onDrawerClose)}</DrawerBody>
        </DrawerContent>
      </Drawer>

      <Flex direction="column" flex="1" minW={0}>
        <Flex
          display={{ base: 'flex', lg: 'none' }}
          px={4}
          py={3}
          bg={sidebarBg}
          borderBottomWidth="1px"
          borderColor={borderColor}
          align="center"
          justify="space-between"
        >
          <HStack spacing={3}>
            <IconButton
              aria-label="Abrir menu lateral"
              icon={<HamburgerIcon />}
              variant="ghost"
              size="sm"
              onClick={onDrawerOpen}
            />
            <Text
              fontWeight="800"
              fontSize="lg"
              color={activeColor}
              letterSpacing="-0.03em"
            >
              estica.
            </Text>
          </HStack>
        </Flex>

        <Box as="main" flex="1" px={{ base: 4, md: 8 }} py={{ base: 5, md: 7 }}>
          {children}
        </Box>
      </Flex>
    </Flex>
  );
}
