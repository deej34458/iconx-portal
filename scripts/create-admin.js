#!/usr/bin/env node
'use strict';
// Creates or replaces the single admin account. Usage:
//   npm run create-admin                      (prompts)
//   ADMIN_USERNAME=dee ADMIN_PASSWORD='...' npm run create-admin
const readline = require('readline');
const { openDb } = require('../src/db');
const { setAdmin } = require('../src/auth');

function ask(question, hidden) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      rl._writeToOutput = function (s) { if (s.includes(question)) rl.output.write(s); else rl.output.write('*'); };
    }
    rl.question(question, (a) => { rl.close(); if (hidden) process.stdout.write('\n'); resolve(a); });
  });
}

(async () => {
  try {
    let username = process.env.ADMIN_USERNAME;
    let password = process.env.ADMIN_PASSWORD;
    if (!username) username = (await ask('Admin username: ')).trim();
    if (!password) {
      password = await ask('Password (12+ characters): ', true);
      const again = await ask('Repeat password: ', true);
      if (password !== again) throw new Error('Passwords do not match.');
    }
    const db = openDb();
    setAdmin(db, username, password);
    console.log(`Admin "${username.toLowerCase()}" saved. All existing sessions were signed out.`);
    process.exit(0);
  } catch (e) {
    console.error('Error:', e.message);
    process.exit(1);
  }
})();
