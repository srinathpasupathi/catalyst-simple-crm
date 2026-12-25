'use strict';
// Starts the function with the real SDK in front of the fake Data Store.
const http = require('node:http');
const crypto = require('node:crypto');
const { createFakeCatalyst, CATALYST_HEADERS } = require('../dev/fake-catalyst');
const { TABLES } = require('../dev/fixtures');
const { createHandler } = require('../functions/crm/lib/app');
const { getStore } = require('../functions/crm/lib/store');
const { readSettings } = require('../functions/crm/lib/input');

const ADMIN_KEY = 'admin-key-for-tests';
const uuid = () => crypto.randomUUID();

async function startApp(t, { now } = {}) {
  const fake = createFakeCatalyst({ tables: TABLES });
  await fake.start();
  const errors = [];
  const handler = createHandler({
    getStore, settings: readSettings(require('../functions/crm/settings.json')), adminKeyHash: crypto.createHash('sha256').update(ADMIN_KEY).digest('hex'), now, log: { error: (line) => errors.push(line) },
  });
  const server = http.createServer((req, res) => {
    Object.assign(req.headers, CATALYST_HEADERS);
    return handler(req, res);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await fake.stop();
  });

  const url = `http://127.0.0.1:${server.address().port}`;
  async function call(path, body, headers = {}) {
    const res = await fetch(`${url}${path}`, {
      method: body === undefined ? 'GET' : 'POST', headers: { ...(body !== undefined && { 'Content-Type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, headers: res.headers, text, data: /json/.test(res.headers.get('content-type')) ? JSON.parse(text) : undefined };
  }
  const admin = (path, body) => call(`/api/admin/${path}`, body, { 'x-admin-key': ADMIN_KEY });
  async function member(id) {
    const { key } = (await admin('people', { id, name: `${id[0].toUpperCase()}${id.slice(1)} Example` })).data;
    return Object.assign((path, body) => call(`/api/${path}`, body, { 'x-access-key': key }), { key });
  }
  return { fake, call, admin, member, errors, emma: await member('emma'), tom: await member('tom') };
}

const person = (more = {}) => ({ id: uuid(), name: 'Ana Lima', company: 'Northwind Bakery', email: 'ana@bakery.example', phone: '020 7946 0101', ...more });
// Runs the hook once, just before the first insert into the table.
function beforeInsert(fake, table, hook) {
  let done = false;
  fake.intercept = async (call) => {
    if (done || call.method !== 'POST' || call.path !== `/table/${table}/row`) return undefined;
    done = true;
    return hook(call);
  };
}

module.exports = { startApp, person, uuid, beforeInsert };
