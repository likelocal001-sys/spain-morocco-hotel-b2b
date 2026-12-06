# Automated tests

| What | Command | Touches real data? |
| --- | --- | --- |
| Business rules (IBAN, hotel completeness, shared hotel confirmation, city names, notification texts and emails) | `pnpm test:unit` | No |
| Browser tests: agency checks the hotel confirmation, problem report, notifications, concurrent edits, database refusals | `pnpm test:e2e` | No — runs the app against `tests/e2e/mock-supabase.mjs` |
| Database rules (final confirmation, row versions, notifications, who sees what) | `DATABASE_URL=… pnpm test:db` | No — everything runs in one transaction that is always rolled back |

`pnpm test` runs the first two; GitHub Actions runs them on every pull request (`.github/workflows/test.yml`).

The database tests need a database with all migrations applied, an admin user, an agency user and one open
reservation of that agency. The connection string is in Supabase → Project Settings → Database.
