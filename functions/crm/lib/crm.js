'use strict';
// Contacts, their timeline and deals.
//
// Every saved version of a contact and every change of a deal is a row with a number.
// The key of the row is unique, so of two people who both edited version 3, one can
// add version 4. The other gets the newer version and decides what to do.
const { createHash } = require('node:crypto');
const { AppError, bad } = require('./errors');
const { parseText, parseId, parseContact, parseDeal, parseBase, searchWords, today } = require('./input');
const { readContacts, toCsv } = require('./csv');

const PER_PAGE = 50;
const REUSE_MS = 30000; // longer than a request takes: a claim this young is ours to use
const RESERVED_MS = 90000; // a claim younger than this may belong to a request that is still running
const IMPORT_MS = 12000; // an import answers after this time and the caller asks for the rest
const MAX_CSV_ROWS = 2000;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sha256 = (text) => createHash('sha256').update(text).digest('hex');
// A hash, because an address can hold characters that must not get into a query.
const claimKeys = (f) => [f.email && `email:${sha256(f.email)}`, f.phone && `phone:${sha256(f.phone)}`].filter(Boolean);

function createCrm({ store, settings, now = Date.now }) {
  // ---- duplicates ----

  // Makes sure that this email address or phone number belongs to this contact.
  // A claim that its holder does not use is left from an edit or from a request that
  // stopped half way. Once it is old enough, anyone may take it over.
  async function claim(key, contactId) {
    for (let attempt = 0; attempt < 4; attempt++) {
      const held = await store.claim(key);
      if (!held) {
        if (await store.addClaim(key, contactId)) return;
        continue; // someone was faster: look again
      }
      const age = now() - held.at;
      if (held.contactId === contactId && age < REUSE_MS) return;
      const holder = await store.newest('contact', held.contactId);
      const inUse = holder && claimKeys(holder.body).includes(key);
      if (inUse && held.contactId === contactId) return;
      if (inUse) {
        const field = key.startsWith('email:') ? 'email' : 'phone';
        throw new AppError(409, 'duplicate', `${holder.body.name} already has this ${field}`, { field, contact: { id: held.contactId, name: holder.body.name } });
      }
      if (held.contactId !== contactId && age < RESERVED_MS) break;
      await store.deleteClaim(held.rowId);
    }
    throw new AppError(409, 'reserved', 'Someone is saving the same email or phone at this moment. Try again in two minutes.');
  }

  // Brings the copy in CrmContacts up to date. After writing we look again, because a
  // newer version may have been saved in between.
  async function refresh(id) {
    let entry = await store.newest('contact', id);
    for (let attempt = 0; attempt < 5; attempt++) {
      await store.saveCopy(id, entry.no, entry.body);
      const newest = await store.newest('contact', id);
      if (newest.no === entry.no) break;
      entry = newest;
    }
    return entry;
  }

  // ---- contacts ----

  const present = (e) => ({ id: e.recordId, version: e.no, ...e.body });

  async function newestContact(id) {
    const entry = await store.newest('contact', id);
    if (!entry) throw new AppError(404, 'not_found', 'No such contact');
    return entry;
  }

  // `id` is made by the caller, so the same request can be sent again after a lost answer.
  async function addContact(member, id, fields) {
    let first = await store.entry(`c.${id}.1`);
    if (!first) {
      for (const key of claimKeys(fields)) await claim(key, id);
      const added = await store.addEntry({ key: `c.${id}.1`, kind: 'contact', recordId: id, contactId: id, no: 1, body: fields, memberId: member.id });
      if (added) return { created: true, contact: present(await refresh(id)) };
      first = await store.entry(`c.${id}.1`);
    }
    if (!same(first.body, fields)) throw new AppError(409, 'id_used', 'This id belongs to another contact');
    return { created: false, contact: present(await refresh(id)) };
  }

  async function saveContact(member, id, base, fields) {
    const newest = await newestContact(id);
    if (newest.no === base) {
      if (same(newest.body, fields)) return present(newest);
      for (const key of claimKeys(fields)) await claim(key, id);
      await store.addEntry({ key: `c.${id}.${base + 1}`, kind: 'contact', recordId: id, contactId: id, no: base + 1, body: fields, memberId: member.id });
    }
    const saved = await refresh(id);
    // Our own version, or the same change sent a second time.
    const next = saved.no === base + 1 ? saved : await store.entry(`c.${id}.${base + 1}`);
    if (next && same(next.body, fields)) return present(saved);
    const people = await names();
    throw new AppError(409, 'changed', `${people[saved.memberId] || 'Someone'} changed this contact since you opened it`, { contact: present(saved) });
  }

  const names = async () => Object.fromEntries((await store.members()).map((m) => [m.id, m.name]));

  async function timeline(id, people) {
    // By number first, so that version 3 never shows up before version 2, even if the
    // clocks of two servers differ a little. Then by time.
    const rows = (await store.entriesOf(id)).sort((a, b) => a.no - b.no);
    const latest = new Map();
    for (const row of rows) {
      row.at = Math.max(row.at, latest.get(row.recordId) || 0);
      latest.set(row.recordId, row.at);
    }
    rows.sort((a, b) => a.at - b.at || a.no - b.no);
    const before = new Map();
    const deals = new Map();
    const items = rows.map((row) => {
      const old = before.get(row.recordId);
      before.set(row.recordId, row.body);
      if (row.kind === 'deal') deals.set(row.recordId, { ...presentDeal(row) });
      const item = { kind: row.kind, at: row.at, by: people[row.memberId] || row.memberId };
      if (row.kind === 'note' || row.kind === 'call') return { ...item, text: row.body.text };
      return { ...item, ...(row.kind === 'deal' && { title: row.body.title }), changes: changes(old, row.body) };
    });
    return { timeline: items.reverse(), deals: [...deals.values()].reverse() };
  }
  // What is different from the version before.
  const changes = (old, body) => Object.keys(body).filter((k) => old && old[k] !== body[k]).map((field) => ({ field, from: old[field], to: body[field] }));

  // ---- deals ----

  const presentDeal = (e) => ({ id: e.recordId, contact: e.contactId, version: e.no, ...e.body, changedAt: e.at });
  const closed = (deal) => Boolean(settings.stages.find((s) => s.id === deal.stage)?.closed);

  async function addDealRow(member, deal, contactId, no, body) {
    const key = `d.${deal}.${no}`;
    await store.addEntry({ key, kind: 'deal', recordId: deal, contactId, no, body, memberId: member.id });
    const row = await store.entry(key);
    if (row.contactId === contactId && same(row.body, body)) return presentDeal(row);
    throw new AppError(409, 'changed', 'Someone else changed this deal since you opened it', { deal: presentDeal(await store.newest('deal', deal)) });
  }

  return {
    async me(member) {
      return { ...member, today: today(settings.zone, now()), stages: settings.stages, currency: settings.currency };
    },

    async search(body) {
      const page = body.page === undefined ? 1 : body.page;
      if (!Number.isSafeInteger(page) || page < 1 || page > 1000) throw bad('page must be a whole number from 1');
      const found = await store.search(searchWords(body.q), (page - 1) * PER_PAGE + 1, PER_PAGE + 1);
      return { contacts: found.slice(0, PER_PAGE), more: found.length > PER_PAGE };
    },

    async contact(id) {
      const newest = await newestContact(parseId(id));
      const copy = await store.copy(id);
      if (copy?.version !== newest.no) await refresh(id); // a save stopped before it reached the list
      return { contact: present(newest), ...(await timeline(id, await names())) };
    },
    create: async (member, body) => (await addContact(member, parseId(body.id), parseContact(body, settings))).contact,
    save: (member, id, body) => saveContact(member, parseId(id), parseBase(body.base), parseContact(body, settings)),

    async addNote(member, contactId, body) {
      await newestContact(parseId(contactId));
      if (body.kind !== 'note' && body.kind !== 'call') throw bad('kind must be "note" or "call"');
      const id = parseId(body.id);
      const text = parseText(body.text, 'text', 1, 4000, true);
      const key = `n.${id}`;
      if (!(await store.addEntry({ key, kind: body.kind, recordId: id, contactId, no: 1, body: { text }, memberId: member.id }))) {
        const row = await store.entry(key);
        if (row.contactId !== contactId || row.body.text !== text) throw new AppError(409, 'id_used', 'This id belongs to another note');
      }
      return { saved: true };
    },

    async due() {
      const day = today(settings.zone, now());
      return { today: day, contacts: await store.due(day) };
    },

    async deals() {
      const newest = new Map();
      for (const row of await store.dealRows()) if (!(newest.get(row.recordId)?.no > row.no)) newest.set(row.recordId, row);
      const deals = [...newest.values()].map(presentDeal);
      const contacts = new Map((await store.allContacts()).map((c) => [c.id, c]));
      for (const deal of deals) Object.assign(deal, { contactName: contacts.get(deal.contact)?.name || '', closed: closed(deal) });
      return { deals: deals.sort((a, b) => b.changedAt - a.changedAt) };
    },
    async createDeal(member, body) {
      const contactId = parseId(body.contact, 'contact');
      await newestContact(contactId);
      return addDealRow(member, parseId(body.id), contactId, 1, parseDeal(body, settings));
    },
    async saveDeal(member, id, body) {
      const base = parseBase(body.base);
      const newest = await store.newest('deal', parseId(id));
      if (!newest) throw new AppError(404, 'not_found', 'No such deal');
      if (base > newest.no) throw bad('base is higher than the newest version');
      // On top of the version that was edited, so that the same request sent again
      // gives the same row, also when the deal has moved on since.
      const edited = base === newest.no ? newest : await store.entry(`d.${id}.${base}`);
      return addDealRow(member, id, newest.contactId, base + 1, parseDeal({ ...edited.body, ...body }, settings));
    },

    async exportCsv() {
      const contacts = (await store.allContacts()).sort((a, b) => a.name.localeCompare(b.name));
      return toCsv([['kind', 'name', 'company', 'email', 'phone', 'follow-up'], ...contacts.map((c) => [c.kind, c.name, c.company, c.email, c.phone, c.followUp])]);
    },

    // Works for some seconds and says where to go on. The id of a contact comes from the
    // file and the line, so sending the same file again adds nothing twice.
    async importCsv(member, body) {
      if (typeof body.csv !== 'string') throw bad('csv must be text');
      const rows = readContacts(body.csv);
      if (rows.length > MAX_CSV_ROWS) throw bad(`Import at most ${MAX_CSV_ROWS} contacts at a time`);
      const from = body.from === undefined ? 0 : body.from;
      if (!Number.isSafeInteger(from) || from < 0 || from > rows.length) throw bad('from must be a number that an earlier answer gave as next');
      const file = sha256(body.csv);
      const until = Date.now() + IMPORT_MS;
      const report = [];
      let next = from;
      while (next < rows.length && (next === from || Date.now() < until)) {
        const line = { row: next + 1, name: rows[next].name };
        try {
          const { created, contact } = await addContact(member, idFrom(`${file}.${next}`), parseContact(rows[next], settings));
          report.push({ ...line, status: created ? 'added' : 'already here', checked: Boolean(contact.email || contact.phone) });
        } catch (err) {
          if (!(err instanceof AppError)) {
            // The rows before this one are saved. Report them and let the caller go on here.
            if (next === from) throw err;
            break;
          }
          report.push({ ...line, status: err.code === 'duplicate' ? 'duplicate' : 'skipped', message: err.message, ...err.more });
        }
        next++;
      }
      return { total: rows.length, next: next < rows.length ? next : null, rows: report };
    },
  };
}

// The same text always gives the same UUID.
function idFrom(text) {
  const h = sha256(text);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

module.exports = { createCrm };
