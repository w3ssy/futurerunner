#!/usr/bin/env node
// Setzt das Passwort direkt – ohne .env zu bearbeiten und ohne Neustart.
// Schreibt den scrypt-Hash nach <DATA_DIR>/password.json (gleiches Format wie die Oberfläche).
// Der laufende Dienst übernimmt das neue Passwort sofort und meldet alle Sitzungen ab.
//
//   Docker:  docker compose exec futurerunner node scripts/set-password.mjs
//   lokal:   npm run set-password
//   Skript:  echo -n "pw" | docker compose exec -T futurerunner node scripts/set-password.mjs
import { createHash, randomBytes, scrypt } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';

// Gleiche Quelle wie der Dienst: Umgebung, lokal ergänzt um .env (bestehende Variablen haben Vorrang)
const envFile = resolve(process.cwd(), '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const envHash = process.env.DASHBOARD_PASSWORD_HASH?.trim() ?? '';
if (!envHash) {
  console.error('DASHBOARD_PASSWORD_HASH fehlt in der Umgebung – der Dienst startet ohne ihn ohnehin nicht.');
  process.exit(1);
}
const dataDir = resolve(process.env.DATA_DIR?.trim() || 'data');
const file = join(dataDir, 'password.json');

const N = 2 ** 15;
const r = 8;
const p = 1;

function hash(password) {
  const salt = randomBytes(16);
  return new Promise((ok, fail) => {
    scrypt(password, salt, 64, { N, r, p, maxmem: 256 * N * r }, (err, key) => {
      if (err) fail(err);
      else ok(['scrypt', N, r, p, salt.toString('base64url'), key.toString('base64url')].join(':'));
    });
  });
}

/** Muss mit envFingerprint() in server/password-store.ts übereinstimmen. */
function envFingerprint(value) {
  return createHash('sha256').update(value).digest('base64url').slice(0, 16);
}

function readHidden(prompt) {
  return new Promise((done) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => {
      if (s.includes(prompt)) rl.output.write(prompt);
    };
    rl.question(prompt, (answer) => {
      rl.close();
      process.stdout.write('\n');
      done(answer);
    });
  });
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8').replace(/\r?\n$/, '');
}

const password = process.stdin.isTTY ? await readHidden('Neues Passwort: ') : await readStdin();
if (process.stdin.isTTY) {
  const again = await readHidden('Wiederholen: ');
  if (again !== password) {
    console.error('Die Eingaben stimmen nicht überein.');
    process.exit(1);
  }
}
if (password.length < 12) {
  console.error('Bitte mindestens 12 Zeichen verwenden.');
  process.exit(1);
}

const body = { hash: await hash(password), changedAt: new Date().toISOString(), envFingerprint: envFingerprint(envHash) };
try {
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, `${JSON.stringify(body, null, 2)}\n`, { mode: 0o600 });
  await rename(tmp, file);
} catch (err) {
  console.error(`Konnte ${file} nicht schreiben: ${err.message}`);
  console.error('Im Container: ist das Volume unter /data eingehängt (siehe docker-compose.yml)?');
  process.exit(1);
}
console.log(`Passwort gesetzt (${file}). Gilt sofort, alle Sitzungen werden abgemeldet.`);
