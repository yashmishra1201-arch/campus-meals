# Neon PostgreSQL Setup Guide — Campus Meals

## 1. Create a Neon Project & Obtain Connection Strings

1. Sign in to the [Neon Console](https://console.neon.tech) and create a project (e.g. `campus-meals`, PostgreSQL 16+).
2. Copy **two** connection strings from the **Connection Details** panel:
   - **Pooled connection string** (`-pooler` hostname) → `DATABASE_URL`
   - **Direct connection string** (non-pooler hostname) → `DIRECT_DATABASE_URL`

## 2. Configure `.env`

Copy `.env.example` to `.env` (never commit `.env` to Git):

```bat
copy .env.example .env
```

Set:

```env
DATABASE_URL=postgresql://USER:PASSWORD@ep-your-pooler.region.aws.neon.tech/campus_meals?sslmode=require
DIRECT_DATABASE_URL=postgresql://USER:PASSWORD@ep-your-direct.region.aws.neon.tech/campus_meals?sslmode=require
PERSISTENCE_MODE=postgres
```

## 3. Run Database Migrations & Import Existing `.data/` JSON

```bat
npm run db:migrate
npm run db:migrate-json
```

- `db:migrate` applies `drizzle/0000_medical_warhawk.sql` and `drizzle/0001_serious_lethal_legion.sql` (22 normalized tables) using `DIRECT_DATABASE_URL`.
- `db:migrate-json` automatically backs up `.data/*.json` into `.data/backups/<timestamp>/` and idempotently imports all existing records (users, Super Admin enterprise users, pickup points, meal slots, wallet accounts & transactions, subscriptions & history, campus menu items, orders, delivery batches, rider availability, partner applications, shortlists, search history, synced menus, MCP tokens/clients/logs, contact inquiries, system settings, and audit logs) without deleting local JSON files.

## 4. Verify Connectivity & Run PostgreSQL Integration Tests

```bat
npm run db:test
npm run start
```

Then check `GET http://localhost:4173/api/health/db` — it should return `{"mode":"postgres","connected":true,"latencyMs":...}`.

## 5. Rollback Procedure

- Local `.data/*.json` files are preserved untouched by `db:migrate-json`, and a timestamped snapshot is saved in `.data/backups/`.
- For local development rollback, set `PERSISTENCE_MODE=json` in `.env` (note: `NODE_ENV=production` intentionally disables JSON fallback and fails fast if `DATABASE_URL` is missing).
