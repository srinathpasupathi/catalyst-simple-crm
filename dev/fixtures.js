'use strict';
// The tables from the README.
const TABLES = {
  CrmTeam: { member_id: { unique: true, max: 30 }, member_name: { max: 100 }, key_hash: { unique: true, max: 64 }, member_state: { max: 10 } },
  CrmContacts: {
    contact_id: { unique: true, max: 36 }, version_no: { int: true }, contact_kind: { max: 10 }, full_name: { max: 100 }, company_name: { max: 100 },
    email_address: { max: 200 }, phone_number: { max: 20 }, follow_day: { int: true }, search_text: { max: 10000 },
  },
  CrmEntries: {
    entry_key: { unique: true, max: 60 }, row_token: { max: 36 }, entry_kind: { max: 10 }, record_id: { max: 36 }, contact_id: { max: 36 },
    entry_no: { int: true }, body_json: { max: 10000 }, member_id: { max: 30 }, created_ms: { int: true },
  },
  CrmClaims: { claim_key: { unique: true, max: 80 }, contact_id: { max: 36 }, row_token: { max: 36 }, created_ms: { int: true } },
};

module.exports = { TABLES };
