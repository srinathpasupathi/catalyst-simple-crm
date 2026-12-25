'use strict';
const { AppError, bad } = require('./errors');
const { createCrm } = require('./crm');
const { assertAdmin, identify, createPeople } = require('./people');
const { page, PAGE_HEADERS } = require('./page');

const MAX_BODY_BYTES = 32 * 1024;
const MAX_IMPORT_BYTES = 1024 * 1024;
const HEADERS = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };

function createHandler({ getStore, settings, adminKeyHash, now, log = console }) {
  return async (req, res) => {
    try {
      const parts = new URL(req.url, 'http://local').pathname.split('/').filter(Boolean);
      if (!parts.length && req.method === 'GET') {
        res.writeHead(200, PAGE_HEADERS);
        return res.end(page);
      }
      if (parts[0] !== 'api') throw noRoute();
      if (parts[1] === 'admin') {
        assertAdmin(req, adminKeyHash);
        return await admin(req, res, parts.slice(2));
      }

      const store = await getStore(req);
      const member = await identify(req, store);
      const crm = createCrm({ store, settings, now });
      const [, what, id, action] = parts;
      const route = `${req.method} ${what}${id ? '/:id' : ''}${action ? `/${action}` : ''}`;
      if (parts.length > 4) throw noRoute();

      switch (route) {
        case 'GET me': return send(res, 200, await crm.me(member));
        case 'GET today': return send(res, 200, await crm.due());
        case 'POST search': return send(res, 200, await crm.search(await readJson(req)));
        case 'POST contacts': return send(res, 200, await crm.create(member, await readJson(req)));
        case 'GET contacts/:id': return send(res, 200, await crm.contact(id));
        case 'POST contacts/:id': return send(res, 200, await crm.save(member, id, await readJson(req)));
        case 'POST contacts/:id/notes': return send(res, 200, await crm.addNote(member, id, await readJson(req)));
        case 'GET deals': return send(res, 200, await crm.deals());
        case 'POST deals': return send(res, 200, await crm.createDeal(member, await readJson(req)));
        case 'POST deals/:id': return send(res, 200, await crm.saveDeal(member, id, await readJson(req)));
        case 'POST import': return send(res, 200, await crm.importCsv(member, await readJson(req, MAX_IMPORT_BYTES)));
        case 'GET export': {
          const text = await crm.exportCsv();
          res.writeHead(200, { ...HEADERS, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="contacts.csv"' });
          return res.end(text);
        }
        default: throw noRoute();
      }
    } catch (err) {
      if (err instanceof AppError) return send(res, err.status, { error: err.code, message: err.message, ...err.more });
      // Chosen fields only: an SDK error can hold the request headers. Never send this to the caller.
      log.error(`crm failed: ${err?.statusCode || ''} ${err?.code || ''} ${err?.message}`);
      if (err?.statusCode === 429) {
        res.setHeader('Retry-After', '2');
        return send(res, 503, { error: 'busy', message: 'Too many requests at the moment. It is safe to try again.' });
      }
      return send(res, 500, { error: 'server_error', message: 'Something went wrong. It is safe to try again.' });
    }
  };

  async function admin(req, res, parts) {
    if (parts[0] !== 'people' || parts.length > 2) throw noRoute();
    const people = createPeople(await getStore(req));
    if (req.method === 'GET' && parts.length === 1) return send(res, 200, await people.list());
    if (req.method !== 'POST') throw noRoute();
    if (parts.length === 1) return send(res, 201, await people.add(await readJson(req)));
    return send(res, 200, await people.change(parts[1], await readJson(req)));
  }
}

const noRoute = () => new AppError(404, 'not_found', 'No such route');

async function readJson(req, max = MAX_BODY_BYTES) {
  if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) {
    throw new AppError(415, 'not_json', 'Send Content-Type: application/json');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= max) chunks.push(chunk);
  }
  if (size > max) throw new AppError(413, 'too_large', `Send at most ${max / 1024} KB`);
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw bad('The body is not valid JSON');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw bad('The body must be a JSON object');
  return body;
}

function send(res, status, body) {
  res.writeHead(status, { ...HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

module.exports = { createHandler };
