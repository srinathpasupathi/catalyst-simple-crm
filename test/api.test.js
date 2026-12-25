'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, person, uuid } = require('./helpers');

test('every route needs the key of an active member', async (t) => {
  const { call, admin, emma } = await startApp(t);
  const id = uuid();
  const routes = [['me'], ['today'], ['deals'], ['export'], [`contacts/${id}`], ['search', {}], ['contacts', {}], [`contacts/${id}`, {}], [`contacts/${id}/notes`, {}], ['deals', {}], [`deals/${id}`, {}], ['import', {}]];
  for (const [path, body] of routes) {
    assert.equal((await call(`/api/${path}`, body)).status, 401, path);
    assert.equal((await call(`/api/${path}`, body, { 'x-access-key': `crm_${'a'.repeat(43)}` })).status, 401, path);
  }
  assert.equal((await emma('me')).data.name, 'Emma Example');
  assert.equal((await call('/api/admin/people', undefined, { 'x-access-key': emma.key })).status, 401);

  const { data } = await admin('people/emma', { newKey: true });
  assert.equal((await emma('me')).status, 401);
  assert.equal((await call('/api/me', undefined, { 'x-access-key': data.key })).status, 200);
  await admin('people/emma', { active: false });
  assert.equal((await call('/api/me', undefined, { 'x-access-key': data.key })).status, 401);
  assert.equal((await admin('people', { id: 'tom', name: 'Other' })).status, 409);
  assert.equal((await admin('people', { id: 'null', name: 'Other' })).status, 400);
  assert.doesNotMatch((await admin('people')).text, /hash|crm_/i);
});

test('the page is served with a strict policy, and bad requests get a clear answer', async (t) => {
  const { call, emma } = await startApp(t);
  const page = await call('/');
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /default-src 'none'; script-src 'sha256-/);
  assert.doesNotMatch(page.text, /\/\*(style|script)\*\//);
  assert.equal((await call('/nope')).status, 404);
  assert.equal((await emma('contacts/a/b/c')).status, 404);
  assert.equal((await emma('contacts', [])).status, 400);
  assert.equal((await emma('contacts', person({ name: 'x'.repeat(40000) }))).status, 413);
  assert.equal((await call('/api/contacts', {}, { 'x-access-key': emma.key, 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await emma('contacts/not-an-id')).status, 400);
  assert.equal((await emma(`contacts/${uuid()}`)).status, 404);
});

test('a contact is saved, found, changed, and its timeline shows who did what', async (t) => {
  const { emma, tom } = await startApp(t);
  const ana = person();
  assert.equal((await emma('contacts', ana)).data.version, 1);
  for (const q of ['ana', 'LIMA north', '+4420794', 'bakery.example', '']) assert.equal((await tom('search', { q })).data.contacts.length, 1, q);
  for (const q of ['bob', 'ana bob', "nobody' OR '1'='1"]) assert.equal((await tom('search', { q })).data.contacts.length, 0, q);

  await tom(`contacts/${ana.id}/notes`, { id: uuid(), kind: 'call', text: 'Said "hello"\nand \\ goodbye' });
  const saved = await tom(`contacts/${ana.id}`, { ...ana, base: 1, name: 'Ana Costa' });
  assert.equal(saved.data.version, 2);
  assert.equal((await emma('search', { q: 'costa' })).data.contacts[0].version, 2);
  assert.equal((await emma('search', { q: 'ana lima' })).data.contacts.length, 0);

  const { timeline } = (await emma(`contacts/${ana.id}`)).data;
  assert.deepEqual(timeline.map((i) => [i.kind, i.by]), [['contact', 'Tom Example'], ['call', 'Tom Example'], ['contact', 'Emma Example']]);
  assert.deepEqual(timeline[0].changes, [{ field: 'name', from: 'Ana Lima', to: 'Ana Costa' }]);
  assert.equal(timeline[1].text, 'Said "hello"\nand \\ goodbye');
});

test('the longest note with the most escaping still fits its column', async (t) => {
  const { emma } = await startApp(t);
  const ana = person();
  await emma('contacts', ana);
  assert.equal((await emma(`contacts/${ana.id}/notes`, { id: uuid(), kind: 'note', text: `x${'"\n'.repeat(1999)}x` })).status, 200);
  assert.equal((await emma(`contacts/${ana.id}/notes`, { id: uuid(), kind: 'note', text: 'x'.repeat(4001) })).status, 400);
});

test('an email or phone that another contact has is refused, in any spelling', async (t) => {
  const { emma } = await startApp(t);
  const ana = person();
  await emma('contacts', ana);
  const byMail = await emma('contacts', person({ email: 'ANA@bakery.example', phone: '' }));
  assert.equal(byMail.status, 409);
  assert.deepEqual([byMail.data.error, byMail.data.field, byMail.data.contact], ['duplicate', 'email', { id: ana.id, name: 'Ana Lima' }]);
  assert.equal((await emma('contacts', person({ email: '', phone: '+44 (0)20 7946 0101' }))).data.field, 'phone');

  const ben = person({ name: 'Ben', email: "o'ben+1@cycles.example", phone: '' });
  assert.equal((await emma('contacts', ben)).status, 200);
  assert.equal((await emma(`contacts/${ben.id}`, { ...ben, base: 1, email: ana.email })).status, 409);
  assert.equal((await emma('search', { q: '' })).data.contacts.length, 2);
  assert.equal((await emma(`contacts/${ben.id}`)).data.contact.version, 1);
});

test('an address that a contact gave up is free again', async (t) => {
  const { emma, fake } = await startApp(t);
  const ana = person({ phone: '' });
  await emma('contacts', ana);
  await emma(`contacts/${ana.id}`, { ...ana, base: 1, email: 'new@bakery.example' });
  assert.equal((await emma('contacts', person({ phone: '' }))).data.error, 'reserved');
  for (const row of fake.rows.CrmClaims) row.created_ms = String(Date.now() - 91000);
  const other = person({ phone: '' });
  assert.equal((await emma('contacts', other)).status, 200);
  // Ana cannot take it back now.
  assert.equal((await emma(`contacts/${ana.id}`, { ...ana, base: 2 })).data.error, 'duplicate');
});

test('the today list has everything that is due in the time zone of the team', async (t) => {
  const { emma } = await startApp(t, { now: () => Date.parse('2027-06-01T23:30:00Z') }); // 00:30 on 2 June in London
  for (const [name, followUp] of [['late', '2027-05-20'], ['due', '2027-06-02'], ['later', '2027-06-03'], ['never', '']]) {
    assert.equal((await emma('contacts', person({ name, followUp, email: '', phone: '' }))).status, 200);
  }
  const { data } = await emma('today');
  assert.equal(data.today, '2027-06-02');
  assert.deepEqual(data.contacts.map((c) => c.name), ['late', 'due']);
  const { id, version, ...fields } = data.contacts[0];
  await emma(`contacts/${id}`, { ...fields, base: version, followUp: '' });
  assert.deepEqual((await emma('today')).data.contacts.map((c) => c.name), ['due']);
});

test('deals move through the stages and every move is a row', async (t) => {
  const { emma, tom, fake } = await startApp(t);
  const ana = person();
  await emma('contacts', ana);
  const deal = { id: uuid(), contact: ana.id, title: 'Website', value: 4800, stage: 'new' };
  assert.equal((await emma('deals', deal)).status, 200);
  assert.equal((await emma('deals', { ...deal, id: uuid(), stage: 'nope' })).status, 400);
  assert.equal((await emma('deals', { ...deal, id: uuid(), value: 1.5 })).status, 400);
  assert.equal((await emma('deals', { ...deal, id: uuid(), contact: uuid() })).status, 404);
  assert.equal((await tom(`deals/${deal.id}`, { base: 1, stage: 'offer' })).data.version, 2);
  assert.equal((await emma(`deals/${deal.id}`, { base: 2, stage: 'won', value: 5000 })).data.stage, 'won');
  assert.deepEqual(fake.rows.CrmEntries.filter((r) => r.entry_kind === 'deal').map((r) => JSON.parse(r.body_json).stage), ['new', 'offer', 'won']);
  const [only] = (await tom('deals')).data.deals;
  assert.deepEqual([only.stage, only.value, only.contactName, only.closed], ['won', 5000, 'Ana Lima', true]);
  const { timeline } = (await tom(`contacts/${ana.id}`)).data;
  assert.deepEqual(timeline[1].changes, [{ field: 'stage', from: 'new', to: 'offer' }]);
});

test('import reports duplicates and bad lines, and the same file twice adds nothing', async (t) => {
  const { emma, tom } = await startApp(t);
  await emma('contacts', person());
  const csv = 'Name,Email,Phone,Follow-up\nAna L.,ana@bakery.example,,\nBen,ben@cycles.example,,2027-03-01\nBenny,BEN@cycles.example,,\nBad,not-an-address,,\nCleo,,,\n';
  const { data } = await emma('import', { csv });
  assert.deepEqual(data.rows.map((r) => r.status), ['duplicate', 'added', 'duplicate', 'skipped', 'added']);
  assert.deepEqual([data.total, data.next, data.rows[0].contact.name, data.rows[4].checked], [5, null, 'Ana Lima', false]);
  assert.deepEqual((await tom('import', { csv })).data.rows.map((r) => r.status), ['duplicate', 'already here', 'duplicate', 'skipped', 'already here']);
  assert.equal((await emma('search', {})).data.contacts.length, 3);
  assert.equal((await emma('import', { csv, from: 6 })).status, 400);
});

test('an export can be imported into an empty CRM', async (t) => {
  const first = await startApp(t);
  await first.emma('contacts', person({ name: '=Ana, "A"', followUp: '2027-03-01' }));
  await first.emma('contacts', { id: uuid(), kind: 'company', name: 'Northwind Bakery' });
  const { text, headers } = await first.emma('export');
  assert.match(headers.get('content-type'), /^text\/csv/);
  const second = await startApp(t);
  assert.deepEqual((await second.emma('import', { csv: text })).data.rows.map((r) => r.status), ['added', 'added']);
  assert.equal((await second.emma('export')).text, text);
});

test('more contacts than one query returns', async (t) => {
  const { emma, fake } = await startApp(t, { now: () => Date.parse('2027-02-01T12:00:00Z') });
  const csv = `name\n${Array.from({ length: 310 }, (_, i) => `Contact ${String(i).padStart(3, '0')}`).join('\n')}`;
  let next = 0;
  while (next !== null) ({ next } = (await emma('import', { csv, from: next })).data);
  assert.equal((await emma('export')).text.trim().split('\r\n').length, 311);
  const pages = [];
  for (let page = 1; ; page++) {
    const { data } = await emma('search', { page });
    pages.push(...data.contacts.map((c) => c.id));
    if (!data.more) break;
  }
  assert.equal(new Set(pages).size, 310);
  for (const row of fake.rows.CrmContacts) row.follow_day = '20270101';
  fake.rows.CrmContacts[300].follow_day = '20261231';
  const due = (await emma('today')).data.contacts;
  assert.deepEqual([due.length, due[0].followUp], [310, '2026-12-31']);
});
