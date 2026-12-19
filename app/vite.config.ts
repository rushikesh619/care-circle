import { defineConfig } from 'vite';
export default defineConfig(({ mode }) => ({
  envDir: mode === 'qa' ? 'qa/no-env' : undefined,
  server: {
    host: '127.0.0.1',
    proxy:
      mode === 'qa'
        ? undefined
        : { '/api': 'http://127.0.0.1:8080', '/health': 'http://127.0.0.1:8080' },
  },
}));
