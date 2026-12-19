# Release notes – `Parth_Changes`

Newest release first. Each push to `Parth_Changes` adds an entry at the top, using the template at the bottom of this file.

---

## 2026-12-19 – Working rules for Claude and release notes

**Summary**
Adds repository rules for Claude and this release-notes file. No application code changed.

**What changed and why**
- `CLAUDE.md`: rules that Claude follows in every session on this branch:
  - restate each requested change and wait for approval before starting
  - ask before every push; work only on `Parth_Changes`
  - include release notes with every push, with migration scripts for database changes and the names of any new environment variables or keys
- `RELEASE_NOTES.md`: this file, to keep a history of what each push changed.

**Files and areas affected**
- `CLAUDE.md` (updated)
- `RELEASE_NOTES.md` (new)
- Website, backend and database: not affected.

**Database migration:** None

**Environment variables / keys:** None

**How to test:** Nothing to test; documentation only.

**Deployment:** Not needed. Nothing changes on the live site or API.

---

## 2026-12-19 – Branch created from live code

**Summary**
`Parth_Changes` created from the code that is live on bastionresearch.in and the API (commit `1d1a4e7`, same as `prod_01_dec_26`). `CLAUDE.md` added with branch and push rules (commit `93a9eab`).

**Known gap:** the coupon / Cashfree payment fixes made 12–18 Dec 2026 in `developer-dwebbox/bastiondwb_monorepo` are not on this branch yet.

**Database migration:** None · **Environment variables / keys:** None · **Deployment:** Not needed.

---

<!--
## YYYY-MM-DD – Short title

**Summary**
One or two sentences.

**What changed and why**
- ...

**Files and areas affected**
- ...

**Database migration**
None — or the full SQL (also saved in migrations/YYYY-MM-DD_name.sql):
```sql
-- migration
```
Rollback:
```sql
-- rollback
```

**Environment variables / keys**
None — or: NAME – purpose – where to set it (never the value)

**How to test**
- ...

**Deployment**
- Frontend: build with VITE_API_BASE_URL=https://dev-api.bastionresearch.in and upload / not needed
- Backend: restart needed / not needed
-->
