# Test results

What happened when this app ran on a live Catalyst project.

I work on Catalyst at Zoho. This is my own example, not an official Zoho product.

These are observations from one day in one project, not guarantees.

## Setup

| | |
|---|---|
| Test date | 25 December 2026 |
| Catalyst environment | Development, shared with other tests |
| Data centre | India (`.in`) |
| Function | Advanced I/O, stack `node24` |
| Settings | `settings.json` from this repo |
| Tables | Columns as in the README, no permissions for `App User` |
| Data | Made up |

## Two people, one deal or one contact

A second test function with the same `lib/` folder started the calls together with `Promise.all`. All of them went to the live Data Store. After each round, the rows were read back.

| Calls at the same moment | Rounds | Result in every round |
|---|---|---|
| 2 people change one deal | 10 | 1 saved, 1 got 409 `changed` with the newer version |
| 20 people change one deal | 3 | 1 saved, 19 got the newer version |
| The same change of a deal, sent 10 times | 2 | 10 times yes, 1 row |
| 2 people edit one contact | 10 | 1 saved, 1 read "Emma Example changed this contact since you opened it" |
| 20 people edit one contact | 3 | 1 saved, 19 got the newer version |

The version numbers had no gap and no repeat, and the copy in `CrmContacts` was the newest version.

## Duplicates

| Test | Rounds | Result in every round |
|---|---|---|
| 20 new contacts with the same email and phone at once | 3 | 1 saved, 19 refused, 1 contact in the table |
| The same new contact, same ID, sent 20 times at once | 2 | 20 times yes, 1 contact, 1 timeline entry |
| Email removed from a contact, then used for another one at once | 3 | 409 `reserved` |
| The same, 95 seconds later | 3 | Saved. The first contact then got 409 `duplicate` when it asked for the email back |

## 20 requests at once over HTTP

Some requests got a 429 from Catalyst before the function ran. The request code of the page was run 20 times at once and tried again by itself.

| Test | 429 or 503 behind the scenes | What the people got |
|---|---|---|
| Same email added 20 times, 4 rounds | 4 to 6 in a round | 1 saved in every round. The others read that the email is taken, and in one round 2 of them read that someone is saving it at this moment. 1 contact |
| Deals page opened 20 times, 2 rounds | 5 and 6 | All 20 got all deals |
| 6 imports of 150 contacts each | 1 | 900 contacts, none missing |

## Sent again after a lost answer

The same new contact, note, new deal, contact change and deal change were each sent twice. Both answers said yes, and the timeline had each of them once. A deal change was also sent again after a colleague had changed the title: it was still recognised as saved.

## Search

A contact named `Zoë O'Brien` at `Éclair & Söhne` was found with `zoe`, `ZOË`, `o'brien`, `eclair sohne`, parts of the email with `+`, `@` and `.`, four words together, and its phone number as `020 ...`, `+44 (0)20 ...` or digits only. `*`, `?` and `%` in the search box are ignored and do not act as wildcards. A text such as `' OR '1'='1` found nothing.

## More than 300 rows

| Test | Result |
|---|---|
| Search for 650 contacts | 13 pages, 650 different contacts, in order of the name |
| Today, with 650 contacts due | All 650, in order of the date |
| Deals, with 400 test deals in 600 rows | All 400 with their newest stage. The totals per stage were right |
| Export | One line for each of the 974 contacts, and the header |
| Speed of `GET /deals` with 416 deals, 4 calls | 1.0 seconds, then 0.23 to 0.27 |

## Timeline

One contact got 23 versions, notes, a call and deal changes from two people. All were there, with the right names, and the versions were in order. `ROWID` of the same rows was not in that order. The app sorts by its own version number and time.

A note of nearly 4,000 characters with quotes, line breaks, accents and emoji came back unchanged, as did one that was nothing but quotes and line breaks. 4,001 characters were refused.

## Empty fields

After company, email, phone and date were cleared, the row had empty text in the three columns and 0 in `follow_day`. A contact named `null` at a company named `null` was saved and read back like any other.

## CSV

| Test | Result |
|---|---|
| Import of 142 lines | 79 in the first call of 12 seconds, 63 in the second. 140 added, 1 duplicate, 1 with a wrong email skipped |
| Same file again, by someone else | Nothing added |
| 2,000 lines in a body of 950 KB | Accepted. 81 lines in the first call, and the second call went on with line 82. The rest was not imported in this test |
| File over 1 MB, or more than 2,000 lines | 413 and 400. Both numbers are set in this example |
| Names such as `=1+1`, `+cmd`, `-2+3`, `@SUM(A1)` and `a;=1+1` | No cell in the export started with a formula character |

The export answered with `Content-Type: text/csv;charset=utf-8` and `Content-Disposition: attachment; filename="contacts.csv"`.

## Keys

| Test | Result |
|---|---|
| 12 routes, each without a key, with a wrong key and with the admin key | 36 times 401 |
| Admin route without a key, with a wrong key and with a team member's key | 401 |
| Key after it was replaced, key of a person who was switched off | 401 |

The list of people has no keys and no hashes. With a column that was not unique, the first `POST /admin/people` refused to add anyone.

## Pages

| Page | Where | Seen at |
|---|---|---|
| Key form | Live address | 1280 and 375 pixels, light and dark |
| Contact with timeline and deals | Local copy | 1280 light and dark, 375 dark |
| Deals, CSV | Local copy | 1280 dark, 375 light and dark |
| Today | Local copy | 375 dark |
| List of contacts | Local copy | 375 light |

Nothing scrolled sideways, also with a company name of 100 wide letters. A contact named `<img src=x onerror=alert(1)>` was shown as text. The live page loaded under its Content-Security-Policy without a message in the console.

Two people edited the same contact, and then the same deal, in the local copy. The second one kept the typed text, saw the other person's changes filled in and the clash named, and could save.

## Logs

A query was broken on purpose. The caller got a general 500 answer, and the log had the status and the text of the query error, without the name that was being saved. The last 100 lines of the function log had no keys, names, email addresses or notes in them.

## Changed because of the review

- The form of a deal keeps the typed text after a 409. Before, it was lost.
- A deal change that is sent again after a colleague's change gets a yes, not a 409.
- The today list was cut at 300 contacts. It is complete now.
- A phone number in the search box is found with spaces, brackets and a leading 0.
- The timeline sorts by version number first, so a difference between two clocks cannot turn versions around.
- The page tries again after a 429 or 503.
- Formula protection also covers text after a semicolon, and every text survives export and import unchanged.
- Names made only of invisible characters, and `null` as the ID of a team member, are refused.

The app was deployed again after these changes, and the HTTP checks were repeated.
