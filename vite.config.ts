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
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'react-vendor',
              test: /node_modules\/(react|react-dom|react-router|react-router-dom|scheduler)\//,
              priority: 40,
            },
            {
              name: 'firebase-firestore',
              test: /node_modules\/@firebase\/firestore\//,
              priority: 35,
            },
            {
              name: 'firebase-vendor',
              test: /node_modules\/(@firebase|firebase)\//,
              priority: 30,
            },
            {
              name: 'supabase-vendor',
              test: /node_modules\/@supabase\//,
              priority: 30,
            },
            {
              name: 'charts-vendor',
              test: /node_modules\/(recharts|d3-|victory-vendor)\//,
              priority: 30,
            },
            {
              name: 'ui-vendor',
              test: /node_modules\/(lucide-react|zustand|@tanstack\/react-query|zod|react-hook-form|@hookform\/resolvers|clsx|tailwind-merge)\//,
              priority: 20,
            },
          ],
        },
      },
    },
  },
  // @ts-expect-error vitest config
  test: {
    setupFiles: ['./tests/setup.ts'],
    testTimeout: 15000,
    env: {
      VITE_FIREBASE_API_KEY:
        process.env.VITE_FIREBASE_API_KEY || 'AIzaSyCITestKey0000000000000000000000',
      VITE_FIREBASE_AUTH_DOMAIN:
        process.env.VITE_FIREBASE_AUTH_DOMAIN || 'resto-os-ci-test.firebaseapp.com',
      VITE_FIREBASE_PROJECT_ID:
        process.env.VITE_FIREBASE_PROJECT_ID || 'resto-os-ci-test',
      VITE_FIREBASE_STORAGE_BUCKET:
        process.env.VITE_FIREBASE_STORAGE_BUCKET || 'resto-os-ci-test.firebasestorage.app',
      VITE_FIREBASE_MESSAGING_SENDER_ID:
        process.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '100000000001',
      VITE_FIREBASE_APP_ID:
        process.env.VITE_FIREBASE_APP_ID || '1:100000000001:web:citest00000000000001',
    },
  },
})
