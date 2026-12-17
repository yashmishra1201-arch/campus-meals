# Campus Midnight Kitchen

A complete, locally runnable startup proposal + interactive four-role prototype for a subscription-led late-night campus food ecosystem.

**Open:** [http://localhost:4173](http://localhost:4173) after starting the server.

## Run it

### Option A — double-click
1. Install [Node.js](https://nodejs.org) 18 or newer (only needed once).
2. Double-click `start.bat`.
3. Your browser opens `http://localhost:4173`.

### Option B — terminal
```bat
cd campus-midnight-kitchen
npm install
npm run start
```
Then visit `http://localhost:4173`.

> TypeScript source files are compiled locally before the server starts. There is no framework or external asset dependency.

## What's inside

| File | Purpose |
| --- | --- |
| `index.html` | Full proposal, content, SVG icon sprite and page shell |
| `styles.css` | Warm editorial design system, responsive layouts, print styles |
| `app.ts` | TypeScript navigation, economics calculator, charts and dashboards |
| `server.ts` | TypeScript zero-dependency static file server on port 4173 |
| `dist-client/app.js` | Browser build generated from `app.ts` |
| `dist-server/server.js` | Node build generated from `server.ts` |
| `start.bat` | Windows launcher |

## The proposal — five sections

1. **Thesis** — problem, solution, UVP, the 8 PM loop, positioning, pilot scorecard.
2. **Model & journey** — mechanism, order lifecycle, four journeys, revenue model, policies, out-of-scope list.
3. **Unit economics** — live calculator, profit-by-volume chart, receipt, 40/60/100/200-meal P&L, 40-meal stress test, central overhead, explicit assumptions.
4. **AI & technology** — useful-AI vs deterministic-software matrix, architecture, stack, schema, APIs, auth, deployment, compliance.
5. **Risks & rollout** — risk register, edge-case playbook, 12-week roadmap, single-campus pilot, team/budget, go/no-go gates, multi-campus scale.

## The prototype — four dashboards

Switch roles with the tabs at the top of the prototype (sidebar → *Live prototype*):

- **Student** — tonight's meal, pickup pass (QR + OTP), menu editing with the 8 PM cutoff, pause/skip, wallet top-up, preferences, history.
- **Kitchen** — confirmed prep counts, bag scanning, inventory controls, wastage log, dispatch board and colour-coded packaging.
- **Rider** — sequenced batch route, stop-by-stop QR/OTP handover, failed-handover reasons, offline mode simulation.
- **Admin** — nightly KPIs, demand chart with range toggle, contribution by pickup point, retention cohort, exception queue.

All interactions are simulated in the browser and persisted to `localStorage`. **Reset demo** restores the seeded night.

## The economics in one paragraph

At ₹129 incl. 5% GST, with food ₹46, packaging ₹9, wastage reserve ₹4, consumables ₹4, delivery ₹16, support/refunds ₹4 and a 2.36% gateway fee, variable cost is **₹92.18** and contribution is **₹36.82/meal (28.5%)**. A dedicated kitchen at ₹2,200/day breaks even at **~60 meals/day**. **40 meals/day loses ~₹727/day (~₹18,907/month)** — the claim that 40 meals is marginally profitable only holds with partner/spare capacity near ₹1,200/day, not a dedicated kitchen. Central overhead of ₹1.2L/month needs roughly **125 extra meals/day**. The recommended first move is an asset-light partner-kitchen pilot with no production AI before data exists.

## Notes

- This is a proposal prototype, not a production system. Payments, OTPs, QR codes and live data are simulated.
- No Swiggy/Zomato/Money APIs or third-party wallets are assumed; payment design is an independent Indian hosted-gateway + closed-loop meal-credit model.
- Figures are planning estimates for a Tier-2 Indian campus and should be re-quoted with local vendors before any capital commitment.
- Print any section with **Ctrl+P** for a clean proposal handout.


## Neon PostgreSQL Migration (Phase 6A & 6A.2)

See [NEON_SETUP.md](NEON_SETUP.md), [DATABASE_MIGRATION_PLAN.md](DATABASE_MIGRATION_PLAN.md), and [PHASE_6A_2_TEST_RESULTS.md](PHASE_6A_2_TEST_RESULTS.md) for the 22-table Drizzle schema, 9-repository backend architecture (`src/db/repos/`), configuring `DATABASE_URL` / `DIRECT_DATABASE_URL`, running `npm run db:migrate`, and importing `.data/` JSON via `npm run db:migrate-json`.
