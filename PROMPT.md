# Prompt

Paste this into your coding agent, in an empty folder.

```text
Set up this simple CRM in my Catalyst by Zoho project:
https://github.com/srinathpasupathi/catalyst-simple-crm

1. Clone the repo. Read AGENTS.md and README.md before you change anything.
2. Tell me in three sentences when README recommends Bigin or Zoho CRM instead, and ask if I want to go on.
3. Check that Node is version 22 or later, then run "npm run setup" and "npm test". Stop if a test fails.
4. Check that the Catalyst CLI is installed and that I am logged in. If not, tell me what to run. Do not ask me for passwords.
5. Show me my Catalyst projects and ask which one to use. Do not pick one yourself.
6. Walk me through README step 1 in the console: four tables with every column, Is Unique where the README says so, and no table permissions for App User. Create these for me only if you have a tool for it, and show me the list first.
7. Ask me for our time zone, country code, currency and deal stages. Put them in functions/crm/settings.json, show me the file and run "npm test" again.
8. Copy functions/crm/catalyst-config.example.json to catalyst-config.json. Ask me to run "npm run key" myself, to keep the admin key in my password manager and to give you only the hash.
9. Run "catalyst init" for the project I chose. Keep the catalyst.json from the repo.
10. Show me what you are about to deploy and wait for my yes. Then run "catalyst deploy --only functions:crm".
11. Give me the command from README step 5, so that I can add my team with my admin key.
12. Tell me what README says under "Before you put real people in it".

Keep the unique columns, the numbered rows in CrmEntries and the pinned @zcatalyst versions as they are.

Changes I want: (none)
```
