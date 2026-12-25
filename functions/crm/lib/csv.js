'use strict';
// Reading and writing CSV. No I/O.
const { bad } = require('./errors');

// A spreadsheet runs a cell that starts with = + - or @ as a formula, so such text
// gets an apostrophe in front. The same happens after a semicolon, because a
// spreadsheet that is set to semicolons would start a new cell there. The import
// takes exactly one apostrophe away again, so every text comes back as it was.
const FORMULA = `(?=['"\\s]*[=+\\-@\uFF1D\uFF0B\uFF0D\uFF20])`;
const protect = (text) => text.replace(new RegExp(`(^|;)${FORMULA}`, 'g'), "$1'");
const unprotect = (text) => text.replace(new RegExp(`(^|;)'${FORMULA}`, 'g'), '$1');
const cell = (value) => `"${protect(value).replaceAll('"', '""')}"`;
const toCsv = (rows) => `\uFEFF${rows.map((row) => row.map(cell).join(',')).join('\r\n')}\r\n`;

function parseCsv(input) {
  const text = input.replace(/^\uFEFF/, '');
  const firstLine = text.split(/\r?\n/, 1)[0];
  const comma = firstLine.split(';').length > firstLine.split(',').length ? ';' : ',';
  const rows = [];
  let row = [];
  let value = '';
  let quoted = false;
  const endCell = () => { row.push(value); value = ''; };
  const endRow = () => { endCell(); if (row.some((c) => c.trim())) rows.push(row); row = []; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') value += c;
      else if (text[i + 1] === '"') { value += '"'; i++; } else quoted = false;
    } else if (c === '"' && !value.trim()) { quoted = true; value = ''; }
    else if (c === comma) endCell();
    else if (c === '\n') endRow();
    else if (c !== '\r') value += c;
  }
  if (quoted) throw bad('The CSV has a quote that is never closed');
  endRow();
  return rows.map((r) => r.map(unprotect));
}

const COLUMNS = { kind: 'kind', name: 'name', 'full name': 'name', company: 'company', email: 'email', 'e-mail': 'email', phone: 'phone', followup: 'followUp', 'follow-up': 'followUp', 'follow up': 'followUp' };

// The first line has the column names, in any order. Other columns are not read.
function readContacts(text) {
  const [head, ...rows] = parseCsv(text);
  const names = (head || []).map((h) => COLUMNS[h.trim().toLowerCase()]);
  if (!names.includes('name')) throw bad('The first line of the CSV must have a column called name');
  return rows.map((row) => Object.fromEntries(names.map((n, i) => [n, (row[i] || '').trim()]).filter(([n]) => n)));
}

module.exports = { toCsv, parseCsv, readContacts };
