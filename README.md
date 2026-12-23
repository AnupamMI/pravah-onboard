# Pravah Onboard

AI-native 90-day onboarding for AceVector: three connected dashboards (New Joiner, Hiring Manager, HR) on one live Supabase database.
**Rules decide the numbers, agents propose, people approve.** All people and data are fictional.

> Work in progress. Steps 1–2 of 7 are done: schema, seed, computed progress, three dashboards, Realtime sync, events, `/demo`.
> The full README (architecture, agent team, live-change playbook, walkthrough) comes in step 7.

## Run it

```bash
npm install
cp .env.example .env.local   # fill in keys; leave Supabase empty to use the in-memory store
npm run db:reset             # applies supabase/schema.sql + supabase/seed.sql to DATABASE_URL
npm run dev                  # http://localhost:3000, side-by-side sync demo at /demo
npm test
```

If `DATABASE_URL` is empty, paste `supabase/schema.sql`, then `supabase/seed.sql`, into the Supabase SQL Editor.
If the database password has special characters, percent-encode them in `DATABASE_URL`.

| Script | What it does |
|---|---|
| `npm run db:seed:gen` | Regenerates `supabase/seed.sql` from `src/data/seed.ts` (the single source for the seed) |
| `npm run db:reset` | Regenerates the seed, then drops, recreates and seeds every table |
| `npm run check:realtime` | Subscribes with the publishable key, writes through the API, and reports Realtime latency and whether anon writes are blocked |
| `npm test`, `npm run lint`, `npm run typecheck` | Quality gates |

## Where things live

- `src/data/plan.ts`: the 22-activity AceVector plan and the Technology / HR / Customer Success variants, stored as data
- `src/data/seed.ts`: the 5 joiners, managers, buddies, HR partner, task states, feedback and documents
- `src/lib/rules.ts`: every number (progress, overdue, expected, survey windows) and every threshold
- `src/lib/permissions.ts`: who can update which task and add which feedback (checked on the server)
- `src/lib/server/`: the store (Supabase or in-memory), writes plus `events` logging, and zod-validated route helpers
- `src/lib/client/data.tsx`: the shared snapshot, Realtime subscription or 2 s polling, and the "Live" pulse

## Built vs simulated (so far)

- **Built:** Postgres schema with RLS (anon can only read), Realtime sync, computed progress, permission-checked writes, append-only event log
- **Simulated:** identity. The role switcher is a demo with no login. Server routes still enforce what the chosen person may do.
