import { defineConfig } from 'vitest/config';
import path from 'node:path';

// Testes das regras do Firestore: exigem o Firebase Emulator (Java 11+).
// Execução: npm run test:rules
export default defineConfig({
  resolve: {
    alias: { '@': path.resolve(__dirname) },
  },
  test: {
    environment: 'node',
    include: ['tests/rules/**/*.test.ts'],
    testTimeout: 30000,
    hookTimeout: 60000,
    fileParallelism: false,
  },
});
