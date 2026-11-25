import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Das Frontend enthält keine Geheimnisse: Es werden keine Umgebungsvariablen
// in das Bundle übernommen (envPrefix zeigt auf einen Präfix, der nie verwendet wird).
export default defineConfig({
  plugins: [react()],
  envPrefix: 'FUTURERUNNER_PUBLIC_',
  build: {
    outDir: 'dist/client',
    emptyOutDir: true,
    sourcemap: false,
  },
  server: {
    port: 5173,
    // Objektform mit changeOrigin: false – die Kurzschreibweise würde den Host-Header
    // auf 127.0.0.1:3000 umschreiben, und die Herkunftsprüfung beim Login schlüge fehl.
    proxy: {
      '/api': { target: 'http://127.0.0.1:3000', changeOrigin: false },
      '/healthz': { target: 'http://127.0.0.1:3000', changeOrigin: false },
    },
  },
});
