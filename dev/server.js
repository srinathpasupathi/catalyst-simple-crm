'use strict';
// npm run dev: the function on this computer with a fake Catalyst behind it.
// Data is in memory, so it only listens on 127.0.0.1 and must never be deployed.
const http = require('node:http');
const crypto = require('node:crypto');
const { createFakeCatalyst, CATALYST_HEADERS } = require('./fake-catalyst');
const { TABLES } = require('./fixtures');

const PORT = Number(process.env.PORT || 3000);
const BASE = '/server/crm';

async function main() {
  const fake = createFakeCatalyst({ tables: TABLES });
  await fake.start();
  const adminKey = crypto.randomBytes(32).toString('base64url');
  process.env.ADMIN_KEY_HASH = crypto.createHash('sha256').update(adminKey).digest('hex');
  const api = require('../functions/crm');

  const server = http.createServer((req, res) => {
    if (!req.url.startsWith(BASE)) return res.writeHead(302, { Location: `${BASE}/` }).end();
    req.url = req.url.slice(BASE.length).replace(/^(?!\/)/, '/');
    Object.assign(req.headers, CATALYST_HEADERS);
    return api(req, res);
  });
  await new Promise((resolve) => server.listen(PORT, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}${BASE}`;
  console.log(`${url}/\nAdmin key: ${adminKey}`);
  const post = async (path, headers, body) => (await fetch(`${url}/api/${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
  })).json();
  let key;
  for (const [id, name] of [['emma', 'Emma Example'], ['tom', 'Tom Example']]) {
    ({ key } = await post('admin/people', { 'x-admin-key': adminKey }, { id, name }));
    console.log(`${name}: ${key}`);
  }

  // Some made-up contacts, so that the page is not empty.
  const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
  const id = () => crypto.randomUUID();
  const mine = { 'x-access-key': key };
  const people = [
    { name: 'Northwind Bakery', kind: 'company', phone: '020 7946 0100' },
    { name: 'Ana Lima', company: 'Northwind Bakery', email: 'ana@bakery.example', phone: '020 7946 0101', followUp: day(0) },
    { name: 'Ben Okoro', company: 'Okoro Cycles', email: 'ben@cycles.example', followUp: day(-2) },
    { name: 'Chloé Martin', company: 'Studio Martin', email: 'chloe@studio.example', phone: '+33 1 99 00 12 34', followUp: day(5) },
  ];
  const saved = [];
  for (const person of people) saved.push(await post('contacts', mine, { id: id(), ...person }));
  await post(`contacts/${saved[1].id}/notes`, mine, { id: id(), kind: 'call', text: 'Wants a price for twelve shops.\nCall again after lunch.' });
  const deal = await post('deals', mine, { id: id(), contact: saved[1].id, title: 'Website for twelve shops', value: 4800, stage: 'new' });
  await post(`deals/${deal.id}`, mine, { base: 1, stage: 'offer' });
  await post('deals', mine, { id: id(), contact: saved[2].id, title: 'Online booking', value: 1500, stage: 'talking' });
  await post('deals', mine, { id: id(), contact: saved[3].id, title: 'Logo', value: 600, stage: 'won' });
}

main();
