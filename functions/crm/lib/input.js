'use strict';
// Checks and tidies everything that comes from outside. No I/O.
const { bad } = require('./errors');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// Control characters, and the marks that turn the reading direction around.
const HIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/;

function parseText(value, name, min, max, lines = false) {
  if (value === undefined || value === null) value = '';
  if (typeof value !== 'string') throw bad(`${name} must be text`);
  const text = value.replace(/\r\n?/g, '\n').toWellFormed().normalize('NFC').trim();
  if (HIDDEN.test(text) || (!lines && /[\n\t]/.test(text))) throw bad(`${name} has characters that are not allowed`);
  const visible = /[^\p{Z}\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/u.test(text);
  if (text.length < min || (min && !visible)) throw bad(`${name} is missing`);
  if (text.length > max) throw bad(`${name} is longer than ${max} characters`);
  return text;
}

function parseId(value, name = 'id') {
  if (typeof value !== 'string' || !UUID.test(value)) throw bad(`${name} must be a UUID in small letters`);
  return value;
}

// One spelling for each address, so that the unique column can find duplicates.
function parseEmail(value) {
  const email = parseText(value, 'email', 0, 200).toLowerCase();
  if (email && !/^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(email)) throw bad('email is not a valid address');
  return email;
}

// "020 7946 0018", "+44 20 7946 0018" and "0044 (0)20 7946 0018" become +442079460018.
function parsePhone(value, countryCode) {
  const text = parseText(value, 'phone', 0, 40);
  if (!text) return '';
  if (!/^\+?[\d\s().\/-]+$/.test(text)) throw bad('phone may only have digits, spaces, ( ) . / - and a + in front');
  const international = /^(\+|00)/.test(text);
  let digits = (international ? text.replace('(0)', '') : text).replace(/\D/g, '');
  if (international) digits = digits.replace(/^00/, '');
  else if (countryCode === '1' && /^1\d{10}$/.test(digits)) { /* already has its country code */ }
  else digits = countryCode + digits.replace(/^0/, '');
  if (!/^[1-9]\d{6,14}$/.test(digits)) throw bad('phone is not a complete number');
  return `+${digits}`;
}

function parseDay(value) {
  if (value === undefined || value === null || value === '') return '';
  const ms = typeof value === 'string' && /^20\d\d-\d\d-\d\d$/.test(value) ? Date.parse(`${value}T00:00:00Z`) : NaN;
  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== value) throw bad('followUp must be a date such as 2027-03-01');
  return value;
}

function parseContact(body, settings) {
  const kind = body.kind || 'person';
  if (kind !== 'person' && kind !== 'company') throw bad('kind must be "person" or "company"');
  return {
    kind,
    name: parseText(body.name, 'name', 1, 100),
    company: kind === 'company' ? '' : parseText(body.company, 'company', 0, 100),
    email: parseEmail(body.email),
    phone: parsePhone(body.phone, settings.countryCode),
    followUp: parseDay(body.followUp),
  };
}

function parseDeal(body, settings) {
  if (!Number.isSafeInteger(body.value) || body.value < 0 || body.value > 1e9) throw bad('value must be a whole number from 0 to 1000000000');
  if (!settings.stages.some((s) => s.id === body.stage)) throw bad('stage must be one of the stages in settings.json');
  return { title: parseText(body.title, 'title', 1, 100), value: body.value, stage: body.stage };
}

function parseBase(value) {
  if (!Number.isSafeInteger(value) || value < 1) throw bad('base must be the version number that you edited');
  return value;
}

// Up to four words. Only letters, digits and @ . + - reach the query, so a search
// can hold no quote and no wildcard.
function searchWords(value) {
  const typed = parseText(value, 'q', 0, 100);
  // A phone number in any spelling: numbers are saved like +442079460018.
  if (/^[\d\s().\/+-]+$/.test(typed) && typed.replace(/\D/g, '').length > 4) return [typed.replace('(0)', '').replace(/\D/g, '').replace(/^0+/, '') || '0'];
  const text = typed.toLowerCase().replace(/[^\p{L}\p{M}\p{N}@.+-]+/gu, ' ');
  return [...new Set(text.split(' ').filter(Boolean))].slice(0, 4);
}

function readSettings(s) {
  new Intl.DateTimeFormat('en', { timeZone: s.zone }); // throws if the zone is unknown
  if (!/^[1-9]\d{0,2}$/.test(s.countryCode)) throw new Error('settings.json: countryCode must be digits such as "44"');
  new Intl.NumberFormat('en', { style: 'currency', currency: s.currency });
  const ids = s.stages.map((x) => x.id);
  if (!ids.length || new Set(ids).size !== ids.length || !s.stages.every((x) => /^[a-z0-9-]{1,30}$/.test(x.id) && x.name)) throw new Error('settings.json: every stage needs its own id and a name');
  return s;
}

const today = (zone, now = Date.now()) => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

module.exports = { parseText, parseId, parsePhone, parseContact, parseDeal, parseBase, searchWords, readSettings, today };
