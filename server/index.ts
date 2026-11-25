import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ConfigError, loadConfig } from './config.js';
import { buildApp } from './app.js';

// .env im Arbeitsverzeichnis laden, falls vorhanden (bestehende Variablen haben Vorrang).
const envFile = resolve(process.cwd(), '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

// Gebautes Frontend: dist/client relativ zum Projektstamm.
const here = dirname(fileURLToPath(import.meta.url));
const candidates = [resolve(here, '../../client'), resolve(process.cwd(), 'dist/client')];
const staticDir = candidates.find((dir) => existsSync(resolve(dir, 'index.html'))) ?? null;

let config;
try {
  config = loadConfig(process.env, process.env.NODE_ENV === 'production' ? staticDir : null);
} catch (err) {
  if (err instanceof ConfigError) {
    console.error(err.message);
    process.exit(1);
  }
  throw err;
}

if (config.isProduction && !config.staticDir) {
  console.warn('Hinweis: Kein gebautes Frontend gefunden (dist/client). Zuerst "npm run build" ausführen.');
}
if (config.socialDemoMode) {
  console.warn('SOCIAL_DEMO_MODE ist aktiv – Social-Zahlen sind fiktive Demo-Werte.');
}

const app = await buildApp(config);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    app.close().finally(() => process.exit(0));
  });
}

await app.listen({ host: config.host, port: config.port });
