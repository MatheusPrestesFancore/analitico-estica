// src/app/login/page.tsx
'use client';

import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Alert,
  AlertIcon,
  Box,
  Button,
  Flex,
  FormControl,
  FormLabel,
  HStack,
  IconButton,
  Input,
  InputGroup,
  InputRightElement,
  Text,
  useColorMode,
  useColorModeValue,
  VStack,
} from '@chakra-ui/react';
import { MoonIcon, SunIcon, ViewIcon, ViewOffIcon } from '@chakra-ui/icons';
import { useEsticaSession } from '@/src/context/EsticaSessionContext';

function LoginContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const expired = searchParams?.get('expired') === '1';

  const { colorMode, setColorMode } = useColorMode();
  const { authenticated, authLoading, firebaseConfigured, login } =
    useEsticaSession();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const pageBg = useColorModeValue('#F4F7FD', '#0B1424');
  const cardBg = useColorModeValue('#FFFFFF', '#17243A');
  const inputBg = useColorModeValue('#FFFFFF', '#101B2E');
  const borderColor = useColorModeValue('#DFE6F0', '#30405C');
  const textColor = useColorModeValue('#182E54', '#F2F6FF');
  const mutedText = useColorModeValue('#5B6E8C', '#94A8C7');
  const brandBlue = useColorModeValue('#1556BC', '#83AEFA');
  const hintBg = useColorModeValue('#E8F0FF', '#162844');

  useEffect(() => {
    if (!authLoading && authenticated) {
      router.replace('/movimento-diario');
    }
  }, [authLoading, authenticated, router]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await login(email, password);
      if (!res.ok) {
        setError(res.error || 'Falha ao autenticar.');
        return;
      }
      router.replace('/movimento-diario');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Flex minH="100vh" bg={pageBg} color={textColor} align="center" justify="center" p={4}>
      <Box
        w="full"
        maxW="420px"
        bg={cardBg}
        borderRadius="2xl"
        borderWidth="1px"
        borderColor={borderColor}
        p={{ base: 6, md: 8 }}
        shadow="sm"
      >
        <VStack align="stretch" spacing={5}>
          <Flex justify="space-between" align="start">
            <Box>
              <Text
                fontSize="26px"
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
                color={mutedText}
                mt={1}
              >
                ANALÍTICO
              </Text>
            </Box>

            <HStack spacing={1}>
              <IconButton
                aria-label="Tema claro"
                icon={<SunIcon boxSize={3.5} />}
                size="xs"
                variant="ghost"
                bg={colorMode === 'light' ? hintBg : 'transparent'}
                color={colorMode === 'light' ? brandBlue : mutedText}
                onClick={() => setColorMode('light')}
              />
              <IconButton
                aria-label="Tema escuro"
                icon={<MoonIcon boxSize={3.5} />}
                size="xs"
                variant="ghost"
                bg={colorMode === 'dark' ? hintBg : 'transparent'}
                color={colorMode === 'dark' ? brandBlue : mutedText}
                onClick={() => setColorMode('dark')}
              />
            </HStack>
          </Flex>

          <Box>
            <Text fontSize="lg" fontWeight="700">
              Entrar no sistema
            </Text>
            <Text fontSize="sm" color={mutedText} mt={0.5}>
              Seu perfil e sua unidade são identificados automaticamente pelo login.
            </Text>
          </Box>

          {expired && !error && (
            <Alert status="warning" borderRadius="lg" fontSize="sm">
              <AlertIcon />
              Sua sessão expirou. Faça login novamente para continuar.
            </Alert>
          )}

          {!firebaseConfigured && (
            <Alert status="warning" borderRadius="lg" fontSize="xs">
              <AlertIcon />
              Firebase Authentication não configurado neste ambiente. Defina as variáveis <code>NEXT_PUBLIC_FIREBASE_*</code> para habilitar o login.
            </Alert>
          )}

          {error && (
            <Alert status="error" borderRadius="lg" fontSize="sm">
              <AlertIcon />
              {error}
            </Alert>
          )}

          <Box as="form" onSubmit={handleSubmit}>
            <VStack align="stretch" spacing={4}>
              <FormControl isRequired>
                <FormLabel fontSize="sm" fontWeight="600">
                  E-mail
                </FormLabel>
                <Input
                  type="email"
                  placeholder="seu.email@estica.com.br"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  bg={inputBg}
                  borderColor={borderColor}
                  focusBorderColor={brandBlue}
                />
              </FormControl>

              <FormControl isRequired>
                <FormLabel fontSize="sm" fontWeight="600">
                  Senha
                </FormLabel>
                <InputGroup>
                  <Input
                    type={showPassword ? 'text' : 'password'}
                    placeholder="••••••••"
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    bg={inputBg}
                    borderColor={borderColor}
                    focusBorderColor={brandBlue}
                    pr="3rem"
                  />
                  <InputRightElement width="3rem">
                    <IconButton
                      type="button"
                      size="sm"
                      variant="ghost"
                      aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                      title={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                      aria-pressed={showPassword}
                      icon={showPassword ? <ViewOffIcon /> : <ViewIcon />}
                      onClick={() => setShowPassword((v) => !v)}
                    />
                  </InputRightElement>
                </InputGroup>
              </FormControl>

              <Button
                type="submit"
                bg="#1556BC"
                color="white"
                _hover={{ bg: '#11469A' }}
                borderRadius="lg"
                isLoading={submitting}
                isDisabled={!firebaseConfigured}
                w="full"
                mt={1}
              >
                Entrar →
              </Button>
            </VStack>
          </Box>
        </VStack>
      </Box>
    </Flex>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginContent />
    </Suspense>
  );
}
