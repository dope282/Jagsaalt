// npm run pack:nas — NAS-д хуулах бэлэн багц (../jagsaalt-nas.tgz) үүсгэнэ.
// ~/jagsaalt дотор задлахад .env, data/-д хүрэхгүй.
// node_modules-ийг linux/arm64 (ASUSTOR AS1102TL) + glibc (node:22-slim)-д зориулж
// prebuilt/ хавтсанд суулгадаг тул NAS дээр npm install хэрэггүй.
// Өөр төрлийн NAS бол:  npm run pack:nas -- --cpu=x64
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cpu = (process.argv.find(a => a.startsWith('--cpu=')) || '--cpu=arm64').slice(6);
const out = path.resolve(root, '..', 'jagsaalt-nas.tgz');

const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'jagsaalt-pack-'));
const dest = path.join(stage, 'jagsaalt');
fs.mkdirSync(dest);

const FILES = ['src', 'public', 'scripts', 'package.json', 'package-lock.json', 'Dockerfile', 'Dockerfile.prebuilt',
  'docker-entrypoint.sh', 'docker-compose.yml', '.dockerignore', '.env.example', 'README.md', 'DEPLOY_ASUSTOR.md'];
for (const f of FILES) fs.cpSync(path.join(root, f), path.join(dest, f), { recursive: true });

// linux/<cpu> node_modules
const pre = path.join(dest, 'prebuilt');
fs.mkdirSync(pre);
for (const f of ['package.json', 'package-lock.json']) fs.copyFileSync(path.join(root, f), path.join(pre, f));
console.log(`• linux/${cpu} node_modules суулгаж байна...`);
execFileSync('npm', ['ci', '--omit=dev', '--os=linux', `--cpu=${cpu}`, '--libc=glibc', '--ignore-scripts', '--no-audit', '--no-fund'],
  { cwd: pre, stdio: 'inherit', shell: process.platform === 'win32' });
const sharpPkg = path.join(pre, 'node_modules', '@img', `sharp-linux-${cpu}`);
if (!fs.existsSync(sharpPkg)) throw new Error(`sharp-ийн linux-${cpu} хувилбар суугаагүй: ${sharpPkg}`);

fs.rmSync(out, { force: true });
const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
execFileSync(tar, ['-czf', out, '-C', dest, '.'], { stdio: 'inherit' });
fs.rmSync(stage, { recursive: true, force: true });
console.log(`✓ ${out}  (${(fs.statSync(out).size / 1e6).toFixed(1)} MB)`);
