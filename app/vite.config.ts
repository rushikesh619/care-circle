import { defineConfig } from 'vite';
export default defineConfig(({ mode }) => ({
  server: {
    host: '127.0.0.1',
    proxy: mode === 'qa' ? undefined : { '/api': 'http://127.0.0.1:8080' },
  },
}));
