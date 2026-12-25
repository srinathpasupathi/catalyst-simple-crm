'use strict';
// Who is calling, and the list of team members. To use a real sign-in, replace
// identify() and keep the rest: everything else only needs { id, name }.
const crypto = require('node:crypto');
const { AppError, bad } = require('./errors');
const { parseText } = require('./input');

const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');
const sameHash = (a, b) => crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));

function assertAdmin(req, adminKeyHash) {
  if (!/^[0-9a-f]{64}$/.test(adminKeyHash || '')) {
    throw new AppError(503, 'not_configured', 'ADMIN_KEY_HASH is not set, so the admin routes are closed');
  }
  if (!sameHash(sha256(String(req.headers['x-admin-key'] || '')), adminKeyHash)) {
    throw new AppError(401, 'unauthorized', 'Wrong or missing admin key');
  }
}

async function identify(req, store) {
  const key = String(req.headers['x-access-key'] || '');
  const hash = sha256(key);
  const member = /^crm_[A-Za-z0-9_-]{43}$/.test(key) ? await store.memberByKeyHash(hash) : undefined;
  if (!member || member.keyHash !== hash || !member.active) throw new AppError(401, 'unauthorized', 'Wrong or missing access key');
  return { id: member.id, name: member.name };
}

// 32 random bytes cannot be guessed, so a plain hash is enough and no slow
// password hash is needed. Only the hash is stored.
const newKey = () => `crm_${crypto.randomBytes(32).toString('base64url')}`;
const present = ({ id, name, active }) => ({ id, name, active });

function parseMemberId(id) {
  if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,29}$/.test(id)) throw bad('id must be 1 to 30 small letters, digits or -');
  // Data Store takes the text "null" in a mandatory column for an empty one.
  if (id === 'null') throw bad('This id cannot be used');
  return id;
}

function createPeople(store) {
  return {
    list: async () => ({ people: (await store.members()).map(present) }),

    async add(body) {
      const key = newKey();
      const member = { id: parseMemberId(body.id), name: parseText(body.name, 'name', 1, 100), keyHash: sha256(key), active: true };
      await store.assertUniqueColumns();
      if (!(await store.insertMember(member))) throw new AppError(409, 'id_used', 'There is already a member with this id');
      return { ...present(member), key };
    },

    async change(rawId, body) {
      const known = ['name', 'active', 'newKey'];
      if (!Object.keys(body).length || !Object.keys(body).every((k) => known.includes(k))) throw bad(`Send one or more of: ${known.join(', ')}`);
      for (const flag of ['active', 'newKey']) if (flag in body && typeof body[flag] !== 'boolean') throw bad(`${flag} must be true or false`);
      const member = await store.member(parseMemberId(rawId));
      if (!member) throw new AppError(404, 'not_found', 'No such member');
      const key = body.newKey ? newKey() : undefined;
      const next = {
        ...member,
        ...('name' in body && { name: parseText(body.name, 'name', 1, 100) }),
        ...('active' in body && { active: body.active }),
        ...(key && { keyHash: sha256(key) }),
      };
      await store.updateMember(next);
      return { ...present(next), ...(key && { key }) };
    },
  };
}

module.exports = { assertAdmin, identify, createPeople };
