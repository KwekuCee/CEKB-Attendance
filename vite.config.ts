import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { defineConfig, loadEnv, type Plugin } from 'vite';

const DEFAULT_SUPABASE_URL = 'https://ufokdhrlmrztksmyrwpq.supabase.co';

function spaFallbackRoutesPlugin(): Plugin {
  let outDir = path.resolve(__dirname, 'dist');
  return {
    name: 'spa-fallback-routes',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const indexFile = path.join(outDir, 'index.html');
      if (!fs.existsSync(indexFile)) return;
      const html = fs.readFileSync(indexFile, 'utf8');
      const developerDir = path.join(outDir, 'developer');
      fs.mkdirSync(developerDir, { recursive: true });
      fs.writeFileSync(path.join(developerDir, 'index.html'), html, 'utf8');
      fs.writeFileSync(path.join(outDir, '404.html'), html, 'utf8');
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const supabaseTarget = env.VITE_SUPABASE_URL || DEFAULT_SUPABASE_URL;

  return {
    base: '/',
    appType: 'spa',
    plugins: [react(), tailwindcss(), spaFallbackRoutesPlugin()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
        react: path.resolve(__dirname, 'node_modules/react'),
        'react-dom': path.resolve(__dirname, 'node_modules/react-dom'),
      },
      dedupe: ['react', 'react-dom', 'react/jsx-runtime', 'react/jsx-dev-runtime'],
    },
    optimizeDeps: {
      include: ['react', 'react-dom', 'lucide-react', 'xlsx', 'qrcode'],
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts: true as const,
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
      proxy: {
        '/functions/v1': {
          target: supabaseTarget,
          changeOrigin: true,
          secure: false,
        },
      },
    },
    preview: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts: true as const,
      proxy: {
        '/functions/v1': {
          target: supabaseTarget,
          changeOrigin: true,
          secure: false,
        },
      },
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks: {
            'vendor-xlsx': ['xlsx'],
            'vendor-jsqr': ['jsqr'],
            'vendor-qrcode': ['qrcode'],
            'vendor-motion': ['motion'],
          },
        },
      },
      chunkSizeWarningLimit: 800,
    },
  };
});
