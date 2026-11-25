#!/usr/bin/env node
// Erzeugt DASHBOARD_PASSWORD_HASH (scrypt) und optional ein SESSION_SECRET.
//
//   npm run hash-password              → fragt das Passwort verdeckt ab
//   npm run session-secret             → gibt nur ein zufälliges SESSION_SECRET aus
//   (nicht "npm run hash-password -- --secret": Windows PowerShell verschluckt das "--")
//   echo -n "pw" | npm run hash-password --silent   → liest aus stdin (für Skripte)
import { randomBytes, scrypt } from 'node:crypto';
import { createInterface } from 'node:readline';

if (process.argv.includes('--secret')) {
  console.log(randomBytes(48).toString('base64url'));
  process.exit(0);
}

const N = 2 ** 15;
const r = 8;
const p = 1;

function hash(password) {
  const salt = randomBytes(16);
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 64, { N, r, p, maxmem: 256 * N * r }, (err, key) => {
      if (err) reject(err);
      else resolve(['scrypt', N, r, p, salt.toString('base64url'), key.toString('base64url')].join(':'));
    });
  });
}

function readHidden(prompt) {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => {
      if (s.includes(prompt)) rl.output.write(prompt);
    };
    rl.question(prompt, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
  });
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8').replace(/\r?\n$/, '');
}

const password = process.stdin.isTTY ? await readHidden('Passwort: ') : await readStdin();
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
const result = await hash(password);
if (process.stdin.isTTY) console.log(`\nDASHBOARD_PASSWORD_HASH=${result}`);
else console.log(result);
