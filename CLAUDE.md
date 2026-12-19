# Working rules for Claude in this repository

## Branch and push rules

- All new work goes on the `Parth_Changes` branch.
- Never push without asking the repository owner first, every time. Show what will be pushed (files and a short summary of the changes) and wait for an explicit yes.
- Never push to `main`, `prod_01_dec_26` or any other branch, never force-push, and never merge pull requests unless the owner explicitly asks for that specific action.

## Production safety

- Pushing or merging does not deploy anything: the website and API are deployed by hand. Still, never deploy, upload files to Hostinger, or change the VPS without the owner's explicit approval.
- Live frontend: `bastionresearch.in` (Hostinger, `domains/bastionresearch.in/public_html`). Live API: `dev-api.bastionresearch.in` (Hostinger VPS).
- `Parth_Changes` was created from the code that is live as of 19 Dec 2026 (commit `1d1a4e7`, same as `prod_01_dec_26`).
- Build the frontend with the production API origin set:
  `cd apps/web && VITE_API_BASE_URL=https://dev-api.bastionresearch.in pnpm build`
