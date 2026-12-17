# Phase 7.9 — Visual QA Status & Manual Checklist

**Date:** 2026-12-17  
**Automated Browser Status:** **PENDING (Unavailable in Environment)** — `playwright`, `playwright-core`, `puppeteer`, and `puppeteer-core` are not installed, and Chrome remote debugging (`DevToolsActivePort`) is not enabled on the host. No visual pass is claimed without live browser inspection.

---

## Manual Visual QA Matrix (`375px`, `430px`, `768px`, `1024px`, `1440px`)

Start the production build with `npm run start` (`http://localhost:4173`) and inspect each page in Chrome DevTools Device Toolbar (`Ctrl+Shift+M`):

| Surface | Key Visual & Interactive Checks | Status |
| --- | --- | --- |
| **Public Homepage** (`/`) | `#publicMenuBtn` mobile drawer (`<=960px`), `Escape`-to-close, WebGPU hero gradient + CSS fallback, `#benefits` grid, `#publicPlansGrid`, `#publicPickupGrid`, zero horizontal overflow. | **Pending Manual Check** |
| **Contact Page** (`/contact`) | Two-column `.cm-contact-grid` (1-col at `<=960px`), client validation, `Sending…` submit lock, success/error banners. | **Pending Manual Check** |
| **Role Login** (`/login`) | Split-screen visual panel, `role="tab"` + `ArrowLeft`/`ArrowRight`, Show/Hide password `aria-label`, demo account autofill, 1-col `.cm-demo-grid` at `<=640px`. | **Pending Manual Check** |
| **Super Admin Login** (`/super-admin/login`) | Minimal enterprise card, Show/Hide password, error `role="alert"`, no password rotation UI. | **Pending Manual Check** |
| **Student Portal** (`/student`) | `#portalMenuToggle` drawer + `Escape`, `.cm-student-hero`, custom wallet top-up, `.cm-order-toolbar`, Cancel confirmation, `.cm-qr-code` wrapping, error+retry state. | **Pending Manual Check** |
| **Rider Portal** (`/rider`) | `#portalMenuToggle` drawer, `.cm-rider-hero`, 4-step `.cm-batch-steps`, QR success/already-redeemed/error banners, **Stop Camera** button, `.cm-table-wrap`. | **Pending Manual Check** |
| **Restaurant Portal** (`/restaurant`) | `#portalMenuToggle` drawer, `.cm-kitchen-hero`, 4 KPIs, `#ksSlotFilter`, forward-only status buttons, `Dispatch & Handover` pickup-gate grouping. | **Pending Manual Check** |
| **Admin Portal + MCP Centre** (`/admin`) | `#portalMenuToggle` drawer, `.cm-admin-hero`, Orders/Directory filters, pickup/slot forms, `.campus-table` `13.5px` legibility in MCP Monitoring, `.smcp-dish-row` mobile wrapping. | **Pending Manual Check** |
| **Super Admin Portal** (`/super-admin`) | `#saMenuToggle` drawer + backdrop scrim + `Escape`, `.sa-hero` with DB health, User/Audit search & filters, confirmation dialogs, `setMcpSubTab` sync. | **Pending Manual Check** |
