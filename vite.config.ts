import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    port: 3000,
    allowedHosts: true,
  },
  envPrefix: ['VITE_', 'NEXT_PUBLIC_'],
  // @ts-expect-error vitest config
  test: {
    setupFiles: ['./tests/setup.ts'],
    testTimeout: 15000,
  },
})
