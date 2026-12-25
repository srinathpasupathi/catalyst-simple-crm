'use strict';
// The only file that talks to Catalyst.
const { randomUUID } = require('node:crypto');
const { setTimeout: sleep } = require('node:timers/promises');
const { zcAuth } = require('@zcatalyst/auth');
const { Datastore } = require('@zcatalyst/datastore');

const TEAM = 'CrmTeam';
const CONTACTS = 'CrmContacts'; // a copy of the newest version of each contact, for lists and search
const ENTRIES = 'CrmEntries'; // everything that happened. Rows are added and never changed
const CLAIMS = 'CrmClaims'; // which contact has an email address or a phone number
const PAGE = 300; // rows per SELECT, by default
const MAX_PAGES = 50;
const READ_ATTEMPTS = 4;
const UNIQUE_COLUMNS = [[TEAM, 'member_id'], [TEAM, 'key_hash'], [CONTACTS, 'contact_id'], [ENTRIES, 'entry_key'], [CLAIMS, 'claim_key']];
let uniqueColumnsChecked = false;

async function getStore(req) {
  // Admin scope, because callers have an access key and no Catalyst account. That
  // makes this function the only guard: call it after identify() or assertAdmin().
  const app = await zcAuth.init(req, { scope: 'admin' });
  // Always pass the app to the service class, so calls run with the scope you chose.
  const datastore = new Datastore(app);

  // Only SELECTs go through here, so a call that Data Store refuses with 429 can be repeated.
  async function query(table, zcql) {
    for (let attempt = 1; ; attempt++) {
      try {
        return ((await datastore.executeZCQLQuery(zcql)) || []).map((row) => row[table]);
      } catch (err) {
        if (err?.statusCode !== 429 || attempt === READ_ATTEMPTS) throw err;
        await sleep(attempt * 100 + Math.random() * 100);
      }
    }
  }
  const one = async (table, where) => (await query(table, `SELECT * FROM ${table} WHERE ${where} LIMIT 1,1`))[0];

  // LIMIT counts from 1: "LIMIT 1,300" gives the first 300 rows, "LIMIT 301,300" the next.
  async function readAll(table, where, key) {
    const rows = new Map();
    for (let page = 0; page < MAX_PAGES; page++) {
      const found = await query(table, `SELECT * FROM ${table}${where} ORDER BY ${key} ASC LIMIT ${page * PAGE + 1},${PAGE}`);
      for (const row of found) rows.set(row[key], row);
      if (found.length < PAGE) return [...rows.values()];
    }
    throw new Error(`${table} has more rows than this app is made for`);
  }

  // Adds a row whose key is unique. Of several requests with the same key, one gets
  // true. The SDK repeats an insert after a connection error, so after an error we
  // look whose row it is.
  async function claimRow(table, keyColumn, tokenColumn, row) {
    try {
      await datastore.table(table).insertRow(row);
      return true;
    } catch (err) {
      const existing = await one(table, `${keyColumn} = ${literal(row[keyColumn])}`);
      if (!existing) throw err;
      return existing[tokenColumn] === row[tokenColumn];
    }
  }

  return {
    async assertUniqueColumns() {
      if (uniqueColumnsChecked) return;
      for (const [table, name] of UNIQUE_COLUMNS) {
        const column = (await datastore.table(table).getAllColumns()).find((c) => c.column_name === name);
        if (!column || String(column.is_unique) !== 'true') throw new Error(`${table}.${name} must exist and have "Is Unique" ticked`);
      }
      uniqueColumnsChecked = true;
    },

    members: async () => (await readAll(TEAM, '', 'member_id')).map(toMember),
    member: async (id) => toMember(await one(TEAM, `member_id = ${literal(id)}`)),
    memberByKeyHash: async (hash) => toMember(await one(TEAM, `key_hash = ${literal(hash)}`)),
    insertMember: (m) => claimRow(TEAM, 'member_id', 'key_hash', fromMember(m)),
    // The last write wins. That is fine here, because only the admin does this.
    updateMember: (m) => datastore.table(TEAM).updateRow({ ROWID: m.rowId, ...fromMember(m) }),

    // One row for everything that happens. Answers false if the key is taken.
    addEntry: (e) => claimRow(ENTRIES, 'entry_key', 'row_token', {
      entry_key: e.key, row_token: randomUUID(), entry_kind: e.kind, record_id: e.recordId, contact_id: e.contactId,
      entry_no: e.no, body_json: JSON.stringify(e.body), member_id: e.memberId, created_ms: Date.now(),
    }),
    entry: async (key) => toEntry(await one(ENTRIES, `entry_key = ${literal(key)}`)),
    newest: async (kind, recordId) => toEntry((await query(ENTRIES,
      `SELECT * FROM ${ENTRIES} WHERE record_id = ${literal(recordId)} AND entry_kind = ${literal(kind)} ORDER BY entry_no DESC LIMIT 1,1`))[0]),
    entriesOf: async (contactId) => (await readAll(ENTRIES, ` WHERE contact_id = ${literal(contactId)}`, 'entry_key')).map(toEntry),
    dealRows: async () => (await readAll(ENTRIES, " WHERE entry_kind = 'deal'", 'entry_key')).map(toEntry),

    async claim(key) {
      const row = await one(CLAIMS, `claim_key = ${literal(key)}`);
      return row && { rowId: String(row.ROWID), contactId: row.contact_id, at: Number(row.created_ms) };
    },
    addClaim: (key, contactId) => claimRow(CLAIMS, 'claim_key', 'row_token', { claim_key: key, contact_id: contactId, row_token: randomUUID(), created_ms: Date.now() }),
    // By ROWID and never by key: if another request has replaced the row, the new one stays.
    async deleteClaim(rowId) {
      try {
        await datastore.table(CLAIMS).deleteRow(rowId);
      } catch (err) {
        if (err?.statusCode !== 404 && err?.code !== 'INVALID_ID') throw err;
      }
    },

    async saveCopy(id, no, fields) {
      const row = {
        contact_id: id, version_no: no, contact_kind: fields.kind, full_name: fields.name, company_name: fields.company || '', email_address: fields.email || '',
        phone_number: fields.phone || '', follow_day: dayNumber(fields.followUp),
        search_text: [fields.name, fields.company, fields.email, fields.phone].filter(Boolean).join(' ').toLowerCase(),
      };
      let existing = await one(CONTACTS, `contact_id = ${literal(id)}`);
      if (!existing) {
        try {
          return void await datastore.table(CONTACTS).insertRow(row);
        } catch (err) {
          existing = await one(CONTACTS, `contact_id = ${literal(id)}`);
          if (!existing) throw err;
        }
      }
      await datastore.table(CONTACTS).updateRow({ ROWID: existing.ROWID, ...row });
    },
    copy: async (id) => toContact(await one(CONTACTS, `contact_id = ${literal(id)}`)),
    search: async (words, from, count) => (await query(CONTACTS,
      `SELECT * FROM ${CONTACTS}${words.length ? ` WHERE ${words.map((w) => `search_text LIKE ${pattern(w)}`).join(' AND ')}` : ''} ORDER BY full_name ASC, ROWID ASC LIMIT ${int(from)},${int(count)}`)).map(toContact),
    due: async (day) => (await readAll(CONTACTS, ` WHERE follow_day > 0 AND follow_day <= ${int(dayNumber(day))}`, 'contact_id')).map(toContact)
      .sort((a, b) => (a.followUp < b.followUp ? -1 : a.followUp > b.followUp ? 1 : a.name.localeCompare(b.name))),
    allContacts: async () => (await readAll(CONTACTS, '', 'contact_id')).map(toContact),
  };
}

// ZCQL has no bind parameters. Everything that goes into a query passes one of these
// three, which refuse what they do not know instead of trying to escape it.
function literal(value) {
  if (typeof value !== 'string' || !/^[a-z0-9.:-]{1,80}$/.test(value)) throw new Error('Unsafe value for a ZCQL query');
  return `'${value}'`;
}
function pattern(word) {
  if (!/^[\p{L}\p{M}\p{N}@.+-]{1,100}$/u.test(word)) throw new Error('Unsafe word for a ZCQL query');
  return `'*${word}*'`;
}
function int(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('Unsafe number for a ZCQL query');
  return String(value);
}

// 2027-03-01 is kept as the number 20270301, and no date as 0, so that "due" is a comparison of numbers.
const dayNumber = (day) => (day ? Number(day.replaceAll('-', '')) : 0);
const dayText = (n) => (Number(n) ? String(n).replace(/^(\d{4})(\d\d)(\d\d)$/, '$1-$2-$3') : '');

const fromMember = (m) => ({ member_id: m.id, member_name: m.name, key_hash: m.keyHash, member_state: m.active ? 'active' : 'inactive' });
const toMember = (r) => r && { rowId: String(r.ROWID), id: r.member_id, name: r.member_name || '', keyHash: r.key_hash, active: r.member_state === 'active' };
// Data Store returns numbers as text, so convert them here.
const toEntry = (r) => r && {
  key: r.entry_key, kind: r.entry_kind, recordId: r.record_id, contactId: r.contact_id, no: Number(r.entry_no), body: JSON.parse(r.body_json), memberId: r.member_id, at: Number(r.created_ms),
};
const toContact = (r) => r && {
  id: r.contact_id, version: Number(r.version_no), kind: r.contact_kind, name: r.full_name, company: r.company_name || '', email: r.email_address || '', phone: r.phone_number || '', followUp: dayText(r.follow_day),
};

module.exports = { getStore };
