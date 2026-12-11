// src/theme.ts
import { extendTheme, type ThemeConfig } from '@chakra-ui/react'

const config: ThemeConfig = {
  initialColorMode: 'light',
  useSystemColorMode: false,
}

const colors = {
  // Identidade oficial Analítico Estica
  estica: {
    lightBg: '#F4F7FD',
    lightSidebar: '#FFFFFF',
    lightCard: '#FFFFFF',
    lightBlue: '#1556BC',
    lightBlueHover: '#11469A',
    lightBlueSoft: '#E8F0FF',
    lightText: '#182E54',
    lightBorder: '#DFE6F0',
    darkBg: '#0B1424',
    darkSidebar: '#101B2E',
    darkCard: '#17243A',
    darkBlue: '#83AEFA',
    darkBlueSoft: '#162844',
    darkText: '#F2F6FF',
    darkBorder: '#30405C',
  },
}

export const theme = extendTheme({
  config,
  colors,
  styles: {
    global: (props: { colorMode: 'light' | 'dark' }) => ({
      body: {
        bg: props.colorMode === 'dark' ? '#0B1424' : '#F4F7FD',
        color: props.colorMode === 'dark' ? '#F2F6FF' : '#182E54',
      },
    }),
  },
})