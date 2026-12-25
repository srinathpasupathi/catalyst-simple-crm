'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parsePhone, parseContact, parseText, searchWords, readSettings, today } = require('../functions/crm/lib/input');
const { toCsv, parseCsv, readContacts } = require('../functions/crm/lib/csv');
const { TABLES } = require('../dev/fixtures');
const settings = require('../functions/crm/settings.json');

test('one phone number in many spellings is one number', () => {
  for (const text of ['020 7946 0018', '+44 20 7946 0018', '0044 20 7946 0018', '+44 (0)20 7946-0018', '(020) 7946.0018']) assert.equal(parsePhone(text, '44'), '+442079460018', text);
  assert.equal(parsePhone('(555) 010-1234', '1'), '+15550101234');
  assert.equal(parsePhone('1-555-010-1234', '1'), '+15550101234');
  assert.equal(parsePhone('', '44'), '');
  for (const text of ['12', 'call me', '020 7946 0018 ext 5', '+0 123 456 789', '1'.repeat(30)]) assert.throws(() => parsePhone(text, '44'), { code: 'invalid_input' }, text);
});

test('contact fields are checked and tidied', () => {
  const c = parseContact({ name: '  Zoe\u0301  ', email: ' Ana@Bakery.Example ', followUp: '2027-02-28' }, settings);
  assert.deepEqual(c, { kind: 'person', name: 'Zo\u00e9', company: '', email: 'ana@bakery.example', phone: '', followUp: '2027-02-28' });
  assert.equal(parseContact({ name: 'A', kind: 'company', company: 'B' }, settings).company, '');
  for (const more of [{ name: '' }, { name: 'a'.repeat(101) }, { name: 'a\nb' }, { name: 'a\u202eb' }, { name: '\u200b\u2060' }, { name: '\u3164' }, { name: 5 }, { email: 'a@b' }, { email: 'a b@c.example' }, { followUp: '2027-02-30' }, { followUp: 'soon' }, { kind: 'robot' }]) {
    assert.throws(() => parseContact({ name: 'A', ...more }, settings), { code: 'invalid_input' }, JSON.stringify(more));
  }
  assert.equal(parseText('a\r\nb', 'text', 1, 10, true), 'a\nb');
});

test('search words cannot carry quotes or wildcards into a query', () => {
  assert.deepEqual(searchWords("O'Brien* ana@x.example ' OR 1=1"), ['o', 'brien', 'ana@x.example', 'or']);
  assert.deepEqual(searchWords(''), []);
  for (const q of ['020 7946 0018', '+44 (0)20 7946-0018', '0044 20 7946 0018']) assert.ok('+442079460018'.includes(searchWords(q)[0]), q);
  assert.deepEqual(searchWords('2 go'), ['2', 'go']);
});

test('today is the date in the time zone of the team', () => {
  const ms = Date.parse('2027-03-01T23:30:00Z');
  assert.equal(today('Europe/London', ms), '2027-03-01');
  assert.equal(today('Asia/Kolkata', ms), '2027-03-02');
  assert.equal(today('America/New_York', ms), '2027-03-01');
});

test('CSV: quotes, line breaks, semicolons and formulas', () => {
  const rows = [['name', 'phone'], ['=HYPERLINK("x")', '+442079460018'], ['Smith, "Al"\nJr', "'quoted"]];
  const text = toCsv(rows);
  for (const odd of ["'=1", "''=1", 'a; =1+1', 'a;"=1', ';;@x', "it's", "a;'b", ' -1']) assert.deepEqual(parseCsv(toCsv([[odd]])), [[odd]]);
  assert.match(toCsv([['a;=1']]), /a;'=1/);
  assert.match(text, /"'=HYPERLINK/);
  assert.match(text, /"'\+44/);
  assert.deepEqual(parseCsv(text), rows);
  assert.deepEqual(readContacts('Phone;Name;Shoe size\n123;Ana;40\n\n;Ben;41\n'), [{ phone: '123', name: 'Ana' }, { phone: '', name: 'Ben' }]);
  assert.throws(() => readContacts('email\na@b.example'), { code: 'invalid_input' });
  assert.throws(() => readContacts('name\n"open'), { code: 'invalid_input' });
});

test('settings.json is valid and mistakes in it are found', () => {
  readSettings(settings);
  assert.throws(() => readSettings({ ...settings, zone: 'Mars/Base' }));
  assert.throws(() => readSettings({ ...settings, countryCode: '+44' }));
  assert.throws(() => readSettings({ ...settings, stages: [settings.stages[0], settings.stages[0]] }));
});

test('the README has the same tables as the code, with at most two unique Var Char columns each', () => {
  const readme = fs.readFileSync(path.join(__dirname, '..', 'README.md'), 'utf8');
  for (const [table, columns] of Object.entries(TABLES)) {
    const section = readme.split(`\n\`${table}\``)[1].split('\n\n')[1];
    const found = section.split('\n').slice(2).map((line) => /^\| `(\w+)` \| ([^|]+) \| ([^|]*)\|/.exec(line));
    assert.deepEqual(found.map((m) => m[1]), Object.keys(columns), table);
    for (const [, name, type, note] of found) {
      const spec = columns[name];
      assert.equal(/Is Unique/.test(note), Boolean(spec.unique), name);
      assert.equal(type.trim(), spec.int ? (name === 'created_ms' ? 'BigInt' : 'Int') : spec.max > 255 ? 'Text' : `Var Char, ${spec.max}`, name);
    }
    assert.ok(Object.values(columns).filter((c) => c.unique).length <= 2);
  }
});
