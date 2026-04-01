import { defineConfig } from 'vite';
import { resolve } from 'path';
import fs from 'fs';

function loadBuildInfo() {
  const fallbackDate = new Date().toISOString();
  const fallback = {
    version: '0.0.0',
    buildRevision: `dev-${fallbackDate.replace(/[:.]/g, '-')}`,
    buildDateIso: fallbackDate,
    buildDateDisplay: fallbackDate.replace('T', ' ').replace('Z', ' UTC'),
  };

  try {
    const filePath = resolve(__dirname, 'dashboard/public/build-info.json');
    if (!fs.existsSync(filePath)) return fallback;
    return { ...fallback, ...JSON.parse(fs.readFileSync(filePath, 'utf-8')) };
  } catch {
    return fallback;
  }
}

const buildInfo = loadBuildInfo();

function replaceBuildTokens(html) {
  return html
    .replaceAll('__BUILD_REVISION__', buildInfo.buildRevision)
    .replaceAll('__BUILD_DATE__', buildInfo.buildDateDisplay)
    .replaceAll('__APP_VERSION__', buildInfo.version);
}

export default defineConfig({
  root: './dashboard',
  plugins: [
    {
      name: 'inject-build-info',
      transformIndexHtml(html) {
        return replaceBuildTokens(html);
      }
    }
  ],
  define: {
    __BUILD_REVISION__: JSON.stringify(buildInfo.buildRevision),
    __BUILD_DATE__: JSON.stringify(buildInfo.buildDateDisplay),
    __APP_VERSION__: JSON.stringify(buildInfo.version),
  },
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'dashboard/index.html'),
        adminIndex: resolve(__dirname, 'dashboard/admin/index.html'),
        adminProperties: resolve(__dirname, 'dashboard/admin/properties.html'),
        adminPropertyDetails: resolve(__dirname, 'dashboard/admin/property-details.html'),
        adminPropertyDetailsAppeal: resolve(__dirname, 'dashboard/admin/property-details-appeal.html'),
        adminLogs: resolve(__dirname, 'dashboard/admin/logs.html'),
        adminDatabase: resolve(__dirname, 'dashboard/admin/database.html'),
      }
    }
  },
  server: {
    port: 5173,
    open: false,
    proxy: {
      '/api': {
        target: 'http://localhost:8788',
        changeOrigin: true,
      }
    }
  },
});
