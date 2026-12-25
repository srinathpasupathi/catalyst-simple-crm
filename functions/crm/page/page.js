'use strict';
const $ = (id) => document.getElementById(id);
const base = location.pathname.replace(/\/$/, '');
let key = sessionStorage.getItem('crm-key') || '';
let me;
let view = 0; // counts page changes, so that a slow answer cannot replace a newer page

// Builds an element. Text is always set as text, never as HTML.
function h(tag, props = {}, ...children) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children.flat().filter((c) => c !== undefined && c !== null && c !== false));
  return el;
}
const button = (label, onclick, className = 'plain') => h('button', { type: 'button', className, onclick: (e) => busy(e.currentTarget, onclick) }, label);
const field = (label, input) => h('label', {}, label, input);
const option = (value, text, selected) => h('option', { value, selected: value === selected }, text);
const stageName = (id) => me.stages.find((s) => s.id === id)?.name || id;
const stageSelect = (selected) => h('select', { name: 'stage' }, me.stages.map((s) => option(s.id, s.name, selected)));
const money = (n) => new Intl.NumberFormat(undefined, { style: 'currency', currency: me.currency, maximumFractionDigits: 0 }).format(n);
const day = (text) => new Date(`${text}T00:00:00Z`).toLocaleDateString(undefined, { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const time = (ms) => new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const link = (c, name = c.name) => h('a', { href: `#c/${c.id}` }, name);

function notice(text, bad = false) {
  $('notice').textContent = text;
  $('notice').className = bad ? 'bad' : '';
  if (text) $('notice').scrollIntoView({ block: 'nearest' });
}

async function api(path, body) {
  let res;
  for (let attempt = 1; ; attempt++) {
    try {
      res = await fetch(`${base}/api/${path}`, {
        method: body ? 'POST' : 'GET', headers: { 'x-access-key': key, ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body),
      });
    } catch {
      throw Object.assign(new Error('No connection. Your text is still here. Try again.'), { data: {} });
    }
    // Too many requests at once. Every request can be sent again without saving twice.
    if ((res.status !== 429 && res.status !== 503) || attempt === 4) break;
    await new Promise((resolve) => setTimeout(resolve, attempt * 700 + Math.random() * 500));
  }
  // Catalyst itself can answer before the function runs, and then the body may not be JSON.
  const data = await res.json().catch(() => ({}));
  if (res.ok) return data;
  const text = data.message || (res.status === 429 ? 'Too many requests at the moment. Try again in a few seconds.' : `The server answered with an error (${res.status}). Try again.`);
  if (res.status === 401) signOut();
  throw Object.assign(new Error(text), { data, status: res.status });
}

// Runs an action once at a time and shows what went wrong.
async function busy(el, action) {
  if (el.disabled) return;
  el.disabled = true;
  await guard(action);
  el.disabled = false;
}
async function guard(action) {
  notice('');
  try {
    await action();
  } catch (err) {
    if (!err.data) console.error(err);
    notice(err.data ? err.message : 'Something went wrong on this page. Load it again.', true);
  }
}
function form(className, action, ...children) {
  const el = h('form', { className }, ...children);
  el.addEventListener('submit', (e) => {
    e.preventDefault();
    busy(el.querySelector('[type=submit]') || el.querySelector('button:not([type=button])'), () => action(el));
  });
  return el;
}
const submit = (label) => h('button', { type: 'submit' }, label);
const values = (el) => Object.fromEntries(new FormData(el));

// ---- sign in ----

function signOut() {
  key = '';
  me = undefined;
  sessionStorage.removeItem('crm-key');
  $('nav').hidden = true;
  $('who').hidden = true;
  signIn();
}
function signIn() {
  view++;
  const input = h('input', { type: 'password', name: 'key', autocomplete: 'off', required: true });
  $('main').replaceChildren(form('', async () => {
    key = input.value.trim();
    await start();
  }, field('Your access key', input), submit('Open')));
}
async function start() {
  me = await api('me');
  sessionStorage.setItem('crm-key', key);
  $('nav').hidden = false;
  $('who').hidden = false;
  $('who').replaceChildren(`${me.name} `, button('Sign out', signOut));
  await show();
}

// ---- pages ----

const pages = { today: todayPage, contacts: contactsPage, deals: dealsPage, csv: csvPage, new: newPage, c: contactPage };

async function show() {
  const [name, id] = (location.hash.slice(1) || 'today').split('/');
  const mine = ++view;
  for (const a of $('nav').children) {
    if (a.hash === `#${name}` || (a.hash === '#contacts' && ['c', 'new'].includes(name))) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  const content = await (pages[name] || todayPage)(id);
  if (mine === view) $('main').replaceChildren(...content.filter(Boolean));
}

async function todayPage() {
  const { today, contacts } = await api('today');
  const move = (c, followUp, text) => async () => {
    const { id, version, ...fields } = c;
    try {
      await api(`contacts/${id}`, { ...fields, base: version, followUp });
    } finally {
      await show();
    }
    notice(text);
  };
  const later = (days) => new Date(Date.parse(`${today}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
  return [
    h('h2', {}, `Follow up today, ${day(today)}`),
    contacts.length ? h('ul', { className: 'list' }, contacts.map((c) => h('li', {},
      h('div', { className: 'top' }, h('strong', {}, link(c)), h('span', { className: c.followUp < today ? 'late' : 'small' }, c.followUp < today ? `Due ${day(c.followUp)}` : 'Today')),
      h('div', { className: 'small' }, reach(c)),
      h('div', { className: 'row' }, button('Done', move(c, '', `${c.name}: follow-up done.`)), button('In a week', move(c, later(7), `${c.name}: moved to ${day(later(7))}.`))))))
      : h('p', {}, 'Nobody is waiting. Set a follow-up date on a contact and it shows up here on that day.'),
  ];
}
const reach = (c) => [c.company, c.phone && h('a', { href: `tel:${c.phone}` }, c.phone), c.email && h('a', { href: `mailto:${encodeURIComponent(c.email).replace('%40', '@')}` }, c.email)]
  .filter(Boolean).flatMap((part, i) => (i ? [' · ', part] : [part]));

let lastSearch = '';
async function contactsPage() {
  const list = h('ul', { className: 'list' });
  const more = h('div');
  const input = h('input', { type: 'search', name: 'q', maxLength: 100, value: lastSearch, placeholder: 'Name, company, email or phone' });
  let page;
  async function load(next) {
    page = next;
    lastSearch = input.value;
    const found = await api('search', { q: lastSearch, page });
    if (page === 1) list.replaceChildren();
    list.append(...found.contacts.map((c) => h('li', {}, h('strong', {}, link(c)), c.kind === 'company' && h('span', { className: 'small' }, ' Company'), h('div', { className: 'small' }, reach(c)))));
    if (!list.children.length) list.append(h('li', {}, lastSearch ? 'Nothing found.' : 'No contacts yet. Add one, or import a CSV file.'));
    more.replaceChildren(...(found.more ? [button('Show more', () => load(page + 1))] : []));
  }
  await load(1);
  return [
    h('div', { className: 'top' }, h('h2', {}, 'Contacts'), h('p', {}, h('a', { href: '#new' }, 'New contact'))),
    form('', () => load(1), field('Search', input), submit('Search')),
    list, more,
  ];
}

const FIELDS = { kind: 'Type', name: 'Name', company: 'Company', email: 'Email', phone: 'Phone', followUp: 'Follow up on' };
function contactFields(c = {}) {
  const kind = h('select', { name: 'kind' }, option('person', 'Person', c.kind), option('company', 'Company', c.kind));
  const company = field(FIELDS.company, h('input', { name: 'company', value: c.company || '', maxLength: 100, autocomplete: 'off' }));
  const sync = () => { company.hidden = kind.value === 'company'; };
  kind.addEventListener('change', sync);
  sync();
  return [
    field(FIELDS.kind, kind),
    field(FIELDS.name, h('input', { name: 'name', value: c.name || '', required: true, maxLength: 100, autocomplete: 'off' })),
    company,
    field(FIELDS.email, h('input', { name: 'email', value: c.email || '', inputMode: 'email', maxLength: 200, autocomplete: 'off' })),
    field(FIELDS.phone, h('input', { name: 'phone', value: c.phone || '', type: 'tel', maxLength: 40, autocomplete: 'off' })),
    field(FIELDS.followUp, h('input', { name: 'followUp', value: c.followUp || '', type: 'date', min: '2000-01-01', max: '2099-12-31' })),
  ];
}
// Says who already has the email or phone, with a link.
function showDuplicate(err, box) {
  if (err.data?.error !== 'duplicate') throw err;
  box.replaceChildren(h('p', { className: 'box wide', role: 'alert' }, `Not saved. This ${err.data.field} belongs to `, link(err.data.contact), '.'));
}

function newPage() {
  const id = crypto.randomUUID(); // the same for every try, so a lost answer does not make two contacts
  const box = h('div', { className: 'wide' });
  return [h('h2', {}, 'New contact'), form('fields', async (el) => {
    box.replaceChildren();
    try {
      await api('contacts', { id, ...values(el) });
      location.hash = `#c/${id}`;
    } catch (err) {
      showDuplicate(err, box);
    }
  }, contactFields(), box, submit('Save'))];
}

async function contactPage(id) {
  let { contact, timeline, deals } = await api(`contacts/${id}`);
  const box = h('div', { className: 'wide' });
  const edit = form('fields', async (el) => {
    box.replaceChildren();
    const mine = values(el);
    try {
      await api(`contacts/${id}`, { ...mine, base: contact.version });
      await show();
      notice('Saved.');
    } catch (err) {
      if (err.data?.error !== 'changed') return showDuplicate(err, box);
      // Take over what they changed, except where this person typed something else.
      const theirs = err.data.contact;
      const clash = [];
      for (const name of Object.keys(FIELDS)) {
        const input = el.elements[name];
        if (theirs[name] === contact[name] || theirs[name] === input.value) continue;
        if (input.value === contact[name]) input.value = theirs[name];
        else clash.push(`${FIELDS[name]}: ${theirs[name] || '(empty)'}`);
      }
      el.elements.kind.dispatchEvent(new Event('change'));
      contact = theirs;
      box.replaceChildren(h('div', { className: 'box', role: 'alert' },
        h('p', {}, `${err.message}. Nothing is lost: your text is still in the form, and their other changes are filled in. Check it and save again.`),
        clash.length > 0 && h('p', { className: 'text' }, `You both changed this. Their text:\n${clash.join('\n')}`),
        button('Drop my changes', show)));
    }
  }, contactFields(contact), box, submit('Save'));

  let noteId = crypto.randomUUID();
  const note = form('', async (el) => {
    const { kind, text } = values(el);
    await api(`contacts/${id}/notes`, { id: noteId, kind, text });
    noteId = crypto.randomUUID();
    el.reset();
    ({ timeline } = await api(`contacts/${id}`));
    list.replaceChildren(...entries(timeline));
  }, field('What happened', h('textarea', { name: 'text', required: true, maxLength: 4000 })),
  h('div', { className: 'row' }, h('select', { name: 'kind', ariaLabel: 'Type of entry', className: 'short' }, option('note', 'Note'), option('call', 'Call')), submit('Add')));
  const list = h('ul', { className: 'list' }, entries(timeline));
  const people = contact.kind === 'company' && button('Find people of this company', () => { lastSearch = contact.name; location.hash = '#contacts'; });

  return [h('h2', {}, contact.name), h('p', { className: 'small' }, reach(contact)), people, h('div', { className: 'split' },
    h('section', {}, h('details', { open: matchMedia('(min-width: 48rem)').matches }, h('summary', {}, 'Edit contact'), edit), h('h2', {}, 'Deals'), deals.map((d) => dealForm(id, d)), dealForm(id)),
    h('section', {}, h('h2', {}, 'Timeline'), note, list))];
}

function entries(timeline) {
  const say = (item, change) => {
    const text = (v) => (change.field === 'stage' ? stageName(v) : change.field === 'value' ? money(v) : v || '(empty)');
    return h('div', {}, `${FIELDS[change.field] || change.field[0].toUpperCase() + change.field.slice(1)}: ${text(change.from)} → ${text(change.to)}`);
  };
  const title = (item) => {
    if (item.kind === 'note') return 'Note';
    if (item.kind === 'call') return 'Call';
    if (item.kind === 'deal') return `${item.changes.length ? 'Deal changed' : 'Deal added'}: ${item.title}`;
    return item.changes.length ? 'Contact changed' : 'Contact added';
  };
  return timeline.map((item) => h('li', {},
    h('div', { className: 'top' }, h('strong', {}, title(item)), h('span', { className: 'small' }, `${item.by}, ${time(item.at)}`)),
    item.text && h('div', { className: 'text' }, item.text), (item.changes || []).map((c) => say(item, c))));
}

function dealForm(contact, deal) {
  const id = deal?.id || crypto.randomUUID();
  const box = h('div');
  return h('details', { className: 'panel' }, h('summary', {}, deal ? `${deal.title}: ${money(deal.value)}, ${stageName(deal.stage)}` : 'New deal'),
    form('', async (el) => {
      box.replaceChildren();
      const body = { ...values(el), value: Number(el.elements.value.value) };
      try {
        await api(deal ? `deals/${id}` : 'deals', deal ? { ...body, base: deal.version } : { ...body, id, contact });
      } catch (err) {
        if (!deal || err.data?.error !== 'changed') throw err;
        // Like a contact: take over what they changed, except where this person typed something else.
        const theirs = err.data.deal;
        const clash = [];
        for (const [name, label, show] of [['title', 'Title', String], ['value', 'Value', money], ['stage', 'Stage', stageName]]) {
          const input = el.elements[name];
          if (theirs[name] === deal[name] || String(theirs[name]) === input.value) continue;
          if (input.value === String(deal[name])) input.value = theirs[name];
          else clash.push(`${label}: ${show(theirs[name])}`);
        }
        deal = theirs;
        box.replaceChildren(h('div', { className: 'box', role: 'alert' },
          h('p', {}, `${err.message}. Nothing is lost: what you typed is still here, and their other changes are filled in. Check it and save again.`),
          clash.length > 0 && h('p', { className: 'text' }, `You both changed this. Theirs:\n${clash.join('\n')}`),
          button('Drop my changes', show)));
        return;
      }
      await show();
      notice('Saved.');
    }, field('Title', h('input', { name: 'title', value: deal?.title || '', required: true, maxLength: 100, autocomplete: 'off' })),
    field(`Value in ${me.currency}`, h('input', { name: 'value', type: 'number', min: 0, max: 1e9, step: 1, value: deal?.value ?? '', required: true })),
    field('Stage', stageSelect(deal?.stage || me.stages[0].id)), box, submit(deal ? 'Save deal' : 'Add deal')));
}
async function saveDeal(path, body) {
  try {
    await api(path, body);
  } catch (err) {
    if (err.data?.error !== 'changed') throw err;
    await show();
    const { title, stage, value } = err.data.deal;
    return notice(`Not saved: someone else changed this deal first. It is now "${title}", ${money(value)}, ${stageName(stage)}.`, true);
  }
  await show();
  notice('Saved.');
}

async function dealsPage() {
  const { deals } = await api('deals');
  const card = (d) => {
    const select = stageSelect(d.stage);
    select.ariaLabel = `Stage of ${d.title}`;
    select.addEventListener('change', () => busy(select, () => saveDeal(`deals/${d.id}`, { base: d.version, stage: select.value }).catch((err) => {
      select.value = d.stage;
      throw err;
    })));
    return h('li', {}, h('strong', {}, d.title), h('div', { className: 'small' }, link({ id: d.contact }, d.contactName || 'Contact'), ` · ${money(d.value)}`), select);
  };
  const column = (s) => {
    const mine = deals.filter((d) => d.stage === s.id);
    const list = h('ul', { className: 'list' }, mine.map(card));
    return h('section', { className: 'stage' }, h('h2', {}, s.name), h('div', { className: 'small' }, `${mine.length} · ${money(mine.reduce((sum, d) => sum + d.value, 0))}`),
      s.closed ? h('details', { hidden: !mine.length }, h('summary', {}, 'Show'), list) : list);
  };
  return [h('h2', {}, 'Deals'), !deals.length && h('p', {}, 'No deals yet. Open a contact and add one.'), h('div', { className: 'stages' }, me.stages.map(column))];
}

function csvPage() {
  const file = h('input', { type: 'file', name: 'file', accept: '.csv,text/csv', required: true });
  const out = h('div', { role: 'status' });
  return [
    h('h2', {}, 'Export'),
    h('p', {}, 'All contacts as a CSV file.'),
    button('Download contacts.csv', async () => {
      const res = await fetch(`${base}/api/export`, { headers: { 'x-access-key': key } });
      if (!res.ok) throw Object.assign(new Error('The export did not work. Try again.'), { data: {} });
      const url = URL.createObjectURL(await res.blob());
      h('a', { href: url, download: 'contacts.csv' }).click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }, ''),
    h('h2', {}, 'Import'),
    h('p', {}, 'The first line needs the column names: name, and if you have them kind, company, email, phone and follow-up. A contact whose email or phone is already here is not added.'),
    form('', async () => {
      const csv = await file.files[0].text();
      const rows = [];
      let next = 0;
      let failures = 0;
      while (next !== null) {
        try {
          const part = await api('import', { csv, from: next });
          rows.push(...part.rows);
          next = part.next;
          failures = 0;
          out.replaceChildren(h('p', {}, `${rows.length} of ${part.total} contacts done.`));
        } catch (err) {
          // Sending the same part again is safe: a line that was saved is not saved twice.
          if ((err.status && err.status < 429) || ++failures > 5) throw err;
          await new Promise((resolve) => setTimeout(resolve, 1000 * failures));
        }
      }
      report(rows, out);
    }, field('CSV file', file), submit('Import')),
    out,
  ];
}
function report(rows, out) {
  const count = (status) => rows.filter((r) => r.status === status).length;
  const unchecked = rows.filter((r) => r.status === 'added' && !r.checked).length;
  const problems = rows.filter((r) => r.message);
  out.replaceChildren(
    h('p', {}, h('strong', {}, `${count('added')} added, ${count('duplicate')} duplicates, ${count('skipped')} skipped, ${count('already here')} imported before.`)),
    unchecked > 0 && h('p', {}, `${unchecked} added without an email and phone, so nobody checked them for duplicates.`),
    h('ul', { className: 'list' }, problems.map((r) => h('li', {}, `Contact ${r.row}, ${r.name || 'no name'}: ${r.message} `, r.contact && link(r.contact, 'Open')))));
}

addEventListener('hashchange', () => { if (me) guard(async () => { await show(); scrollTo(0, 0); }); });
if (key) guard(start);
else signIn();
