# Simple CRM on Catalyst by Zoho

This is a simple CRM for a small team that runs as one function on [Catalyst by Zoho](https://catalyst.zoho.com/). It has contacts with a timeline of notes and calls, deals in stages, a "today" list of follow-ups, search, and CSV import and export that finds duplicates by email or phone.

I work on Catalyst at Zoho. This is my own example, not an official Zoho product.

**About Catalyst by Zoho:** it is an [agent-ready, full-stack cloud](https://catalyst.zoho.com/). One project brings front-end hosting, functions, app hosting, databases, file storage, sign-in, jobs, events and AI services. Coding agents can work with it through [agent skills](https://catalyst.zoho.com/catalyst-agent-skills.html), an [MCP server](https://docs.catalyst.zoho.com/en/ai-toolkit/catalyst-mcp-server/overview/) and a [CLI mode without prompts](https://docs.catalyst.zoho.com/en/ai-toolkit/ni-cli/motivation/).

```text
browser or script
   |  x-access-key: one key per team member
   v
Advanced I/O function "crm"  (serves the page and the API)
   |
   v
Data Store:  CrmTeam      who may use it
             CrmEntries   everything that happened, one row each, never changed
             CrmContacts  the newest version of each contact, for lists and search
             CrmClaims    which contact has an email address or a phone number
```

- **Two people edit one contact or deal:** the second one gets a 409 with the newer version. The page keeps their text, fills in what the other person changed elsewhere and asks them to save again.
- **History:** each saved version of a contact and each stage change of a deal is a row with a name and a time.
- **Duplicates:** `020 7946 0018` and `+44 (0)20 7946-0018` are the same number, and `Ana@Example.com` is the same address as `ana@example.com`.
- **Sent twice, saved once:** the caller makes the ID, so a request whose answer got lost can be sent again.

## Should you use this, or Zoho CRM or Bigin?

Often a finished product is the better choice.

| Your situation | Better choice |
|---|---|
| A small team that wants contacts and a pipeline today, without code | [Bigin by Zoho](https://www.bigin.com/) |
| You want email, phone calls and mobile apps built in | [Bigin](https://www.bigin.com/) or [Zoho CRM](https://www.zoho.com/crm/) |
| Several sales teams, roles, approvals, automation, reports or forecasts | [Zoho CRM](https://www.zoho.com/crm/) |
| Nobody wants to look after code, backups and access keys | Bigin or Zoho CRM |
| A few contact and deal screens inside an app that you build anyway | this code |
| Your process does not fit a standard CRM, and a developer will maintain it | this code |
| You are learning how to build such an app on Catalyst | this code |

You can also use both: keep the data in Zoho CRM and put only the unusual part into a Catalyst function that calls the CRM API.

## Status

**Run live on 25 December 2026** in the Development environment of a Catalyst project in the India data centre, with made-up data. [RESULTS.md](RESULTS.md) has the numbers.

- Two people save the same deal, or the same contact, at the same moment: one save counts, and the other person gets the newer version. The same with 20 at once.
- The same contact added 20 times at once: one contact.
- Requests that are sent again after a lost answer: saved once.
- Search with accents, apostrophes, `*` and phone numbers, and lists, totals and exports with more than 650 contacts and 400 deals.
- The timeline: complete and in order.
- CSV import in several calls, the same file twice, and names that look like formulas.
- Missing, wrong, replaced and switched off keys.

**Only tested on a local copy:** the pages behind the key, at 1280 and 375 pixels, in light and dark mode. RESULTS.md says which page was seen in which mode. On the live address, only the page with the key form was looked at, and the API was tested with scripts. `npm test` runs 31 automated tests with the real `@zcatalyst` packages against a small fake Data Store.

**Not tested:** real phones, a screen reader, the CSV in Excel, other data centres and the Production environment.

## Quickest way

Give [PROMPT.md](PROMPT.md) to your coding agent.

## Try it without Catalyst

You need Node 22 or later.

```bash
npm run setup
npm test
npm run dev
```

`npm run dev` serves the app on `http://127.0.0.1:3000` with made-up contacts in memory. It prints an admin key and the access keys of two people.

## Set it up yourself

### 1. Tables

Create four tables in Data Store. Tick Is Unique when you create the column: it [cannot be changed later](https://docs.catalyst.zoho.com/en/cloud-scale/help/data-store/columns/). Leave every other column optional.

`CrmTeam`

| Column | Type | Notes |
|---|---|---|
| `member_id` | Var Char, 30 | **Is Unique**, mandatory. Such as `emma` |
| `member_name` | Var Char, 100 | |
| `key_hash` | Var Char, 64 | **Is Unique**, mandatory |
| `member_state` | Var Char, 10 | `active` or `inactive` |

`CrmContacts`

| Column | Type | Notes |
|---|---|---|
| `contact_id` | Var Char, 36 | **Is Unique**, mandatory |
| `version_no` | Int | |
| `contact_kind` | Var Char, 10 | `person` or `company` |
| `full_name` | Var Char, 100 | |
| `company_name` | Var Char, 100 | |
| `email_address` | Var Char, 200 | |
| `phone_number` | Var Char, 20 | such as `+442079460018` |
| `follow_day` | Int | 1 March 2027 is `20270301`, and 0 is no date |
| `search_text` | Text | name, company, email and phone in small letters |

`CrmEntries`

| Column | Type | Notes |
|---|---|---|
| `entry_key` | Var Char, 60 | **Is Unique**, mandatory. `c.CONTACT.3` is version 3 of a contact, `d.DEAL.2` version 2 of a deal |
| `row_token` | Var Char, 36 | tells the function which insert was its own |
| `entry_kind` | Var Char, 10 | `contact`, `deal`, `note` or `call` |
| `record_id` | Var Char, 36 | the contact, deal or note |
| `contact_id` | Var Char, 36 | whose timeline this is on |
| `entry_no` | Int | 1, 2, 3 for each contact and each deal |
| `body_json` | Text | the fields |
| `member_id` | Var Char, 30 | who did it |
| `created_ms` | BigInt | |

`CrmClaims`

| Column | Type | Notes |
|---|---|---|
| `claim_key` | Var Char, 80 | **Is Unique**, mandatory. `email:` or `phone:` and a SHA-256 hash |
| `contact_id` | Var Char, 36 | |
| `row_token` | Var Char, 36 | |
| `created_ms` | BigInt | |

For all four tables, open [Scopes & Permissions](https://docs.catalyst.zoho.com/en/cloud-scale/help/data-store/scopes-and-permissions/) and clear every permission for `App User`. A new table can have Select switched on for that role, and these tables hold personal data.

### 2. Settings

Edit `functions/crm/settings.json`:

- `zone`: the time zone that decides when "today" begins, such as `Europe/London`
- `countryCode`: for phone numbers without one, such as `44`
- `currency`: such as `GBP`. Deal values are whole numbers
- `stages`: your pipeline from left to right. `closed` is for stages such as won and lost. Change a `name` whenever you like, but keep the `id` of a stage that deals already use

### 3. Admin key

```bash
npm run key
cp functions/crm/catalyst-config.example.json functions/crm/catalyst-config.json
```

Keep the admin key in a password manager. Put the hash into `catalyst-config.json` as `ADMIN_KEY_HASH`. The function never needs the key itself.

### 4. Deploy

The project ID is in the [General settings](https://docs.catalyst.zoho.com/en/getting-started/set-up-a-catalyst-project/general-settings/) of your project, and the org ID is part of the [console URL](https://docs.catalyst.zoho.com/en/getting-started/catalyst-organizations/).

```bash
npm install -g zcatalyst-cli
catalyst login
npm run setup
catalyst init --org YOUR_ORG_ID -p YOUR_PROJECT_ID -ni
catalyst deploy --only functions:crm
```

`init` may reformat `catalyst.json`. The content must stay the same. The app is at `https://YOUR_APP_DOMAIN/server/crm/`.

### 5. Team

```bash
URL=https://YOUR_APP_DOMAIN/server/crm
ADMIN_KEY=the-key-from-step-3
curl -H "x-admin-key: $ADMIN_KEY" -H 'Content-Type: application/json' $URL/api/admin/people \
  -d '{"id":"emma","name":"Emma Example"}'
```

The answer has the person's access key. It is shown once, because only its hash is stored. The first call also checks that the unique columns exist, and answers with an error if one is missing. The function's log says which one.

## API

All paths start with `/server/crm/api`. Send your key as `x-access-key`.

```bash
KEY=crm_...
ID=$(node -p 'crypto.randomUUID()')
curl -H "x-access-key: $KEY" -H 'Content-Type: application/json' $URL/api/contacts \
  -d "{\"id\":\"$ID\",\"name\":\"Ana Lima\",\"company\":\"Northwind Bakery\",\"email\":\"ana@bakery.example\",\"followUp\":\"2027-03-01\"}"

curl -H "x-access-key: $KEY" -H 'Content-Type: application/json' $URL/api/search -d '{"q":"ana north"}'

curl -H "x-access-key: $KEY" -o contacts.csv $URL/api/export
```

| Route | Body or answer |
|---|---|
| `GET /me` | your name, today's date, the stages |
| `GET /today` | contacts whose follow-up date is today or earlier |
| `POST /search` | `q`, `page`. Each word must match. A phone number can be typed with spaces and with or without the country code. 50 contacts per page |
| `POST /contacts` | `id`, `name`, and if you like `kind`, `company`, `email`, `phone`, `followUp`. 409 `duplicate` names the contact that has the email or phone |
| `GET /contacts/ID` | the contact, its timeline and its deals |
| `POST /contacts/ID` | all fields, and `base`: the version that you edited. 409 `changed` has the newer version |
| `POST /contacts/ID/notes` | `id`, `kind` (`note` or `call`), `text` |
| `GET /deals` | all deals with their stage |
| `POST /deals` | `id`, `contact`, `title`, `value`, `stage` |
| `POST /deals/ID` | `base`, and what you change of `title`, `value`, `stage`. 409 `changed` has the newer version |
| `POST /import` | `csv` (text), `from`. Works for about 12 seconds. If `next` is a number, send the same `csv` again with it as `from` |
| `GET /export` | CSV |

Every `id` is a random UUID that you make. If you get no answer, send the same request again.

These need `x-admin-key` instead:

| Route | Body |
|---|---|
| `GET /admin/people` | |
| `POST /admin/people` | `id`, `name` |
| `POST /admin/people/emma` | one or more of `name`, `active` (true or false), `"newKey":true` |

## How it stays correct

**One winner per version.** Saving version 4 of a contact adds a row with the key `c.CONTACT.4`. The column is unique, so of two people who both edited version 3, one can add it. The other one gets the newer version. Deals work the same way.

A conditional UPDATE is not a lock; use an insert into a unique column.

**The list is a copy.** `CrmContacts` holds the newest version of each contact, because lists and search need one row per contact. After writing the copy, the function looks whether a newer version has arrived and writes again if so. If a request stops between the two steps, the list shows the older version until someone opens the contact, which repairs it.

**One contact per email and phone.** Before a contact is saved, the function adds a row to `CrmClaims` for its email and one for its phone. A claim whose contact does not use it, for example after an edit, can be taken over once it is 90 seconds old. This relies on requests ending within 30 seconds, the default time for this type of function. If you raise that time, raise `REUSE_MS` and `RESERVED_MS` in `lib/crm.js` too.

## Things that catch you out

- **Do not remove a unique column.** The rules above depend on them.
- **The key goes into `x-access-key`.** Catalyst answers 401 to `Authorization: Bearer` before the function runs.
- **Pin the `@zcatalyst` versions.** On Node 20, npm can install version 0.0.4 without an error, and that version does not work with this code. Use Node 22 or later.
- **A deploy replaces all environment variables** with the ones in `catalyst-config.json`. Keep `ADMIN_KEY_HASH` in that file.
- **ZCQL uses `*` as the wildcard in LIKE.** A `%` finds nothing and gives no error.
- **A contact without an email and phone cannot be checked for duplicates.** The import tells you how many there were.
- **Phone numbers without a country code** get the one from `settings.json`, and a 0 in front is dropped. In a few countries, such as Italy, that 0 belongs to the number: write those with `+39`.
- **Many requests at once** can get a 429 from Catalyst before the function runs. The page tries again by itself, and every request can be sent again safely. How many may run at once is a soft limit that Catalyst support can raise on request: support@zohocatalyst.com.
- **CSV cells that start with `=`, `+`, `-` or `@`** get an apostrophe in front, so that a spreadsheet does not run them as a formula. The import removes it.
- **The Deals page reads every deal change and every contact.** That suits a small team. This example stops with an error at 15,000 rows in one list (`readAll()` in `lib/store.js`). Long before that, keep the newest version of each deal in its own table, as `CrmContacts` does for contacts.

## Before you put real people in it

- An access key is a password that you made for someone. Whoever has it can read and export all contacts. For a real team, use [Catalyst Authentication](https://docs.catalyst.zoho.com/en/cloud-scale/help/authentication/introduction/) and replace `identify()` in `lib/people.js`. The rest only needs an ID and a name.
- Everyone on the team can see and change everything. There are no roles.
- There is no delete button. To remove a person's data, delete the rows with their `contact_id` from `CrmClaims`, `CrmEntries` and `CrmContacts` in the console. Old versions in `CrmEntries` hold personal data too, so do not forget that table.
- The key stays in `sessionStorage` until the tab is closed. The app sets no cookies of its own, but Catalyst adds a technical one and keeps access logs. Search text travels in the body, so it is not part of the address.

## Limits

Limits of Catalyst itself that this repo mentions are defaults or what one test project showed, not fixed ceilings. Catalyst support can raise soft limits on request: write to support@zohocatalyst.com with your project, the limit and the number you need. See [Catalyst limits and how to raise them](https://github.com/srinathpasupathi/catalyst-examples/blob/main/limits.md).

## Related examples

- [catalyst-asset-tracker](https://github.com/srinathpasupathi/catalyst-asset-tracker): track who has which laptop, camera or key
- [catalyst-client-portal](https://github.com/srinathpasupathi/catalyst-client-portal): give clients a portal for projects, documents and approvals
- [catalyst-expense-approvals](https://github.com/srinathpasupathi/catalyst-expense-approvals): submit, approve and reject expenses with an audit trail
- [catalyst-field-service](https://github.com/srinathpasupathi/catalyst-field-service): plan repair visits and let technicians report from the phone

All examples, sorted by what you want to build: [catalyst-examples](https://github.com/srinathpasupathi/catalyst-examples).

## License

[MIT](LICENSE)
