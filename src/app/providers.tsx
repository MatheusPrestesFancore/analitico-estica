// src/app/providers.tsx
'use client'

import { CacheProvider } from '@chakra-ui/next-js'
import { ChakraProvider } from '@chakra-ui/react'
import { theme } from '../theme' // Importando nosso tema customizado
import { EsticaSessionProvider } from '../context/EsticaSessionContext'

export function Providers({ 
    children 
  }: { 
  children: React.ReactNode 
  }) {
  return (
    <CacheProvider>
      <ChakraProvider theme={theme}>
        <EsticaSessionProvider>
          {children}
        </EsticaSessionProvider>
      </ChakraProvider>
    </CacheProvider>
  )
}