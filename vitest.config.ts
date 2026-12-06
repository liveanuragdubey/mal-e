import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  test: {
    passWithNoTests: true,
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          environment: 'jsdom',
          include: ['src/**/*.test.{ts,tsx}', 'api-src/**/*.test.ts'],
        },
      },
      {
        extends: true,
        test: {
          name: 'rules',
          environment: 'node',
          include: ['tests-rules/**/*.test.ts', 'tests-adapter/**/*.test.ts'],
          testTimeout: 60000,
          hookTimeout: 60000,
          // Every file shares the emulator project demo-mal-e; one file's clearFirestore() would wipe another's data.
          fileParallelism: false,
        },
      },
    ],
  },
});
