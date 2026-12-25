'use strict';
// Two people at the same moment, lost answers and refused requests.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, person, uuid, beforeInsert } = require('./helpers');

test('two people edit one contact: the second one is told and nothing is overwritten', async (t) => {
  const { emma, tom } = await startApp(t);
  const ana = person();
  await emma('contacts', ana);
  await emma(`contacts/${ana.id}`, { ...ana, base: 1, name: 'Ana Costa' });
  const late = await tom(`contacts/${ana.id}`, { ...ana, base: 1, company: 'Okoro Cycles' });
  assert.equal(late.status, 409);
  assert.equal(late.data.error, 'changed');
  assert.match(late.data.message, /^Emma Example changed/);
  assert.deepEqual([late.data.contact.version, late.data.contact.name, late.data.contact.company], [2, 'Ana Costa', 'Northwind Bakery']);
  assert.equal((await tom(`contacts/${ana.id}`, { ...ana, base: 2, name: 'Ana Costa', company: 'Okoro Cycles' })).data.version, 3);
});

test('a rival version that arrives after the check still wins, and the list shows it', async (t) => {
  const { emma, tom, fake } = await startApp(t);
  const ana = person();
  await emma('contacts', ana);
  beforeInsert(fake, 'CrmEntries', async () => { assert.equal((await tom(`contacts/${ana.id}`, { ...ana, base: 1, name: 'From Tom' })).status, 200); });
  assert.equal((await emma(`contacts/${ana.id}`, { ...ana, base: 1, name: 'From Emma' })).status, 409);
  assert.equal((await emma('search', { q: '' })).data.contacts[0].name, 'From Tom');
});

test('many saves at once: one per version', async (t) => {
  const { emma, tom, fake } = await startApp(t);
  const ana = person();
  await emma('contacts', ana);
  const answers = await Promise.all(Array.from({ length: 12 }, (_, i) => (i % 2 ? emma : tom)(`contacts/${ana.id}`, { ...ana, base: 1, name: `Name ${i}` })));
  assert.equal(answers.filter((a) => a.status === 200).length, 1);
  assert.equal(answers.filter((a) => a.status === 409).length, 11);
  const winner = answers.find((a) => a.status === 200).data.name;
  assert.equal(fake.rows.CrmContacts[0].full_name, winner);
});

test('a slow save cannot leave an old version in the list', async (t) => {
  const { emma, tom, fake } = await startApp(t);
  const ana = person();
  await emma('contacts', ana);
  let done = false;
  fake.intercept = async (call) => {
    if (done || call.method !== 'PATCH' || !call.path.includes('CrmContacts')) return;
    done = true; // Emma's copy waits while Tom saves the next version completely
    assert.equal((await tom(`contacts/${ana.id}`, { ...ana, base: 2, name: 'Third' })).status, 200);
  };
  assert.equal((await emma(`contacts/${ana.id}`, { ...ana, base: 1, name: 'Second' })).status, 200);
  assert.equal(fake.rows.CrmContacts[0].full_name, 'Third');
});

test('one email address typed in by several people at once gives one contact', async (t) => {
  const { emma, tom } = await startApp(t);
  const answers = await Promise.all(Array.from({ length: 10 }, (_, i) => (i % 2 ? emma : tom)('contacts', person({ phone: '' }))));
  assert.equal(answers.filter((a) => a.status === 200).length, 1);
  assert.ok(answers.filter((a) => a.status !== 200).every((a) => a.status === 409));
  assert.equal((await emma('search', {})).data.contacts.length, 1);
});

test('an old claim that nobody uses goes to one contact only', async (t) => {
  const { emma, tom, fake } = await startApp(t);
  const ana = person({ phone: '' });
  await emma('contacts', ana);
  await emma(`contacts/${ana.id}`, { ...ana, base: 1, email: '' });
  for (const row of fake.rows.CrmClaims) row.created_ms = String(Date.now() - 91000);
  // Ana wants her old address back while others take it.
  const answers = await Promise.all([emma(`contacts/${ana.id}`, { ...ana, base: 2 }), ...Array.from({ length: 6 }, () => tom('contacts', person({ phone: '' })))]);
  assert.equal(answers.filter((a) => a.status === 200).length, 1);
  assert.equal((await emma('search', { q: ana.email })).data.contacts.length, 1);
});

test('a contact that takes its old address back holds it while the save is running', async (t) => {
  const { emma, tom, fake } = await startApp(t);
  const ana = person({ phone: '' });
  await emma('contacts', ana);
  await emma(`contacts/${ana.id}`, { ...ana, base: 1, email: '' });
  for (const row of fake.rows.CrmClaims) row.created_ms = String(Date.now() - 91000);
  beforeInsert(fake, 'CrmEntries', async () => { assert.equal((await tom('contacts', person({ phone: '' }))).data.error, 'reserved'); });
  assert.equal((await emma(`contacts/${ana.id}`, { ...ana, base: 2 })).status, 200);
});

test('two people move one deal: one move counts and the other person is told', async (t) => {
  const { emma, tom, fake } = await startApp(t);
  const ana = person();
  await emma('contacts', ana);
  const deal = { id: uuid(), contact: ana.id, title: 'Website', value: 100, stage: 'new' };
  await emma('deals', deal);
  beforeInsert(fake, 'CrmEntries', async () => { assert.equal((await tom(`deals/${deal.id}`, { base: 1, stage: 'lost' })).status, 200); });
  const late = await emma(`deals/${deal.id}`, { base: 1, stage: 'won' });
  assert.deepEqual([late.status, late.data.deal.stage, late.data.deal.version], [409, 'lost', 2]);
  // Tom's request again after someone changed the deal once more: it was saved, so he gets a yes.
  assert.equal((await emma(`deals/${deal.id}`, { base: 2, title: 'Shop' })).data.version, 3);
  const again = await tom(`deals/${deal.id}`, { base: 1, stage: 'lost' });
  assert.deepEqual([again.status, again.data.version], [200, 2]);
  assert.equal(fake.rows.CrmEntries.filter((r) => r.entry_kind === 'deal').length, 3);
});

test('a lost answer: the row is saved once and the caller gets a yes', async (t) => {
  const { emma, admin, fake } = await startApp(t);
  beforeInsert(fake, 'CrmTeam', () => 'drop');
  assert.equal((await admin('people', { id: 'mia', name: 'Mia Example' })).status, 201);
  const ana = person();
  for (const table of ['CrmClaims', 'CrmEntries', 'CrmContacts']) {
    beforeInsert(fake, table, () => 'drop');
    assert.equal((await emma('contacts', { ...ana, id: uuid(), email: `${table.toLowerCase()}@x.example`, phone: '' })).status, 200, table);
  }
  assert.equal(fake.rows.CrmContacts.length, 3);
});

test('the same request again does nothing twice', async (t) => {
  const { emma, tom, fake } = await startApp(t);
  const ana = person();
  const deal = { id: uuid(), contact: ana.id, title: 'Website', value: 100, stage: 'new' };
  const note = { id: uuid(), kind: 'note', text: 'Hello' };
  for (let i = 0; i < 2; i++) {
    assert.equal((await emma('contacts', ana)).status, 200);
    assert.equal((await emma(`contacts/${ana.id}/notes`, note)).status, 200);
    assert.equal((await emma('deals', deal)).status, 200);
    assert.equal((await emma(`deals/${deal.id}`, { base: 1, stage: 'offer' })).status, 200);
  }
  for (let i = 0; i < 2; i++) assert.equal((await emma(`contacts/${ana.id}`, { ...ana, base: 1, name: 'Ana C' })).data.version, 2);
  assert.equal(fake.rows.CrmEntries.length, 5);
  assert.equal((await tom('contacts', { ...ana, name: 'Other' })).status, 409);
  assert.equal((await tom(`contacts/${ana.id}/notes`, { ...note, text: 'Changed' })).status, 409);
});

test('a save that stopped before the list was updated is repaired', async (t) => {
  const { emma, fake, errors } = await startApp(t);
  const ana = person();
  await emma('contacts', ana);
  fake.intercept = async (call) => (call.method === 'PATCH' ? { status: 500, code: 'INTERNAL' } : undefined);
  assert.equal((await emma(`contacts/${ana.id}`, { ...ana, base: 1, name: 'Ana Costa' })).status, 500);
  fake.intercept = async () => undefined;
  assert.equal((await emma('search', { q: 'costa' })).data.contacts.length, 0);
  assert.equal((await emma(`contacts/${ana.id}`)).data.contact.name, 'Ana Costa');
  assert.equal((await emma('search', { q: 'costa' })).data.contacts.length, 1);
  assert.ok(errors.length && errors.every((line) => !/token|x-zc/i.test(line)));
});

test('a busy Data Store gives 503, and an import goes on where it stopped', async (t) => {
  const { emma, fake } = await startApp(t);
  const csv = 'name,email\nA,a@x.example\nB,b@x.example\nC,c@x.example';
  let inserts = 0;
  fake.intercept = async (call) => (call.method === 'POST' && call.path === '/table/CrmEntries/row' && ++inserts === 2 ? { status: 429, code: 'TOO_MANY_REQUESTS' } : undefined);
  const first = (await emma('import', { csv })).data;
  assert.deepEqual([first.rows.length, first.next], [1, 1]);
  const second = (await emma('import', { csv, from: first.next })).data;
  assert.deepEqual(second.rows.map((r) => r.status), ['added', 'added']);
  fake.intercept = async () => ({ status: 429, code: 'TOO_MANY_REQUESTS' });
  const refused = await emma('today');
  assert.deepEqual([refused.status, refused.headers.get('retry-after')], [503, '2']);
});

test('the timeline follows the version numbers, also when two clocks differ', async (t) => {
  const { emma, tom, fake } = await startApp(t);
  const ana = person();
  await emma('contacts', ana);
  await tom(`contacts/${ana.id}`, { ...ana, base: 1, name: 'Second' });
  await emma(`contacts/${ana.id}`, { ...ana, base: 2, name: 'Third' });
  fake.rows.CrmEntries[2].created_ms = String(Number(fake.rows.CrmEntries[0].created_ms) - 5000);
  const { timeline } = (await emma(`contacts/${ana.id}`)).data;
  assert.deepEqual(timeline.map((i) => i.changes[0]?.to), ['Third', 'Second', undefined]);
});
