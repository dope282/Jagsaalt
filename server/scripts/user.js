#!/usr/bin/env node
/**
 * Хэрэглэгч удирдах CLI
 *   npm run user -- list
 *   npm run user -- add <нэр> [--admin] [--name "Бат"] [--phone 99112233]   (нууц үгийг асууна)
 *   npm run user -- passwd <нэр>
 *   npm run user -- remove <нэр>
 * Docker дотор:  docker compose exec -u node app npm run user -- add bat --admin
 */
import readline from 'node:readline';
import { listUsers, upsertUser, deleteUser } from '../src/auth.js';

const [cmd, username, ...rest] = process.argv.slice(2);
const flag = n => { const i = rest.indexOf('--' + n); return i < 0 ? undefined : (rest[i + 1] && !rest[i + 1].startsWith('--') ? rest[i + 1] : true); };

function ask(q) {
  return new Promise(res => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    // нууц үгийг дэлгэцэнд харуулахгүй
    rl._writeToOutput = s => { if (s.includes(q)) rl.output.write(s); else rl.output.write('*'); };
    rl.question(q, a => { rl.close(); process.stdout.write('\n'); res(a); });
  });
}

async function newPassword() {
  const p1 = process.env.NEW_PASSWORD || await ask('Нууц үг: ');
  if (!process.env.NEW_PASSWORD) {
    const p2 = await ask('Дахин оруулна уу: ');
    if (p1 !== p2) throw new Error('Нууц үг таарахгүй байна.');
  }
  return p1;
}

try {
  switch (cmd) {
    case 'list':
      console.table(listUsers());
      break;
    case 'add': {
      if (!username) throw new Error('Нэр оруулна уу: npm run user -- add <нэр>');
      const u = upsertUser({ username, password: await newPassword(), role: flag('admin') ? 'admin' : 'agent', name: flag('name'), phone: flag('phone') }, { create: true });
      console.log('✓ Нэмэгдлээ:', u);
      break;
    }
    case 'passwd':
      if (!username) throw new Error('Нэр оруулна уу.');
      if (!listUsers().some(u => u.username === username)) throw new Error('Хэрэглэгч олдсонгүй.');
      upsertUser({ username, password: await newPassword() });
      console.log('✓ Нууц үг солигдлоо.');
      break;
    case 'remove':
      deleteUser(username);
      console.log('✓ Устгагдлаа.');
      break;
    default:
      console.log('Хэрэглээ: npm run user -- list | add <нэр> [--admin] [--name ..] [--phone ..] | passwd <нэр> | remove <нэр>');
  }
} catch (e) {
  console.error('✗', e.message);
  process.exit(1);
}
