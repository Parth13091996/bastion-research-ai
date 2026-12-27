# Working rules for Claude in this repository

## Branch and push rules

- All new work goes on the `Parth_Changes` branch.
- Never push without asking the repository owner first, every time. Show what will be pushed (files and a short summary of the changes) and wait for an explicit yes.
- Never push to `main`, `prod_01_dec_26` or any other branch, never force-push, and never merge pull requests unless the owner explicitly asks for that specific action.

## Before making any change

- When the owner asks for a change, first restate what you understood and how you plan to do it (what will change, which areas or files, any database or backend impact). Start only after the owner approves.
- Approval to make a change is not approval to push: still ask before pushing.

## Release notes on every push

- Every push to `Parth_Changes` must come with release notes, given to the owner and added at the top of `RELEASE_NOTES.md` in the same push. Use the template in that file:
  - what changed and why
  - files and areas affected
  - database migration (or "None")
  - new or changed environment variables or keys (or "None")
  - how to test
  - deployment steps
- If a change touches the database (tables, columns, indexes, data, policies, functions) include the full SQL migration script, and a rollback script where possible, in the release notes. Also save it in the repository under `migrations/` with a dated file name (e.g. `migrations/2026-12-19_add_column.sql`).
- If a change needs new or changed backend environment variables or keys, list their names, what they are for, and where to set them. Never write secret values into the repository or the notes.

## Production safety

- Pushing or merging does not deploy anything: the website and API are deployed by hand. Still, never deploy, upload files to Hostinger, or change the VPS without the owner's explicit approval.
- Live frontend: `bastionresearch.in` (Hostinger, `domains/bastionresearch.in/public_html`). Live API: `dev-api.bastionresearch.in` (Hostinger VPS).
- `Parth_Changes` was created from the code that is live as of 19 Dec 2026 (commit `1d1a4e7`, same as `prod_01_dec_26`).
- Build the frontend with the production API origin set:
  `cd apps/web && VITE_API_BASE_URL=https://dev-api.bastionresearch.in pnpm build`

## Changes to carry over after reconciling live code

The code on `Parth_Changes` and the code actually deployed (website and API) have not yet been reconciled, and the developer-dwebbox fixes from 12–18 Dec 2026 are not on this branch. Once that reconciliation is done, re-apply or carry over every change below onto the reconciled code, and check it against the release notes entry of the same date in `RELEASE_NOTES.md`:

- 2026-12-27 – WhatsApp welcome message for new free members (AiSensy), commit `7fb2268`. Backend only, plus migration `migrations/2026-12-27_free_member_whatsapp.sql`.

Add every new change made after 27 Dec 2026 to this list until reconciliation is done.
