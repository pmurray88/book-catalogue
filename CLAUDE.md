# Book Catalogue

A family book catalogue PWA. **What** it must do lives in the requirements doc:
https://claude.ai/artifact/LacsDv1yoARnEVhNSywUyt (read it with the Claude Docs tools). This file is **how** to build it.

## Stack
- React 19 + Vite (`src/`), served as static assets by the same Worker.
- Cloudflare Worker JSON API with Hono (`worker/`), mounted at `/api/v1`. D1 (`DB`) for data, optional R2 (`COVERS`) for cover images.
- Config: `wrangler.jsonc`. Vite uses `@cloudflare/vite-plugin` **v1** (v2 needs the `cf` CLI's `cloudflare.config.ts`; migrate deliberately, not by accident).
- Free tier only. Don't add paid products or bindings.

## Rules
- The web app talks to the backend **only** through `/api/v1` (see `src/api.ts`). A future iOS client must be able to do everything the web app does, so no server-rendered shortcuts or web-only endpoints.
- Auth: own magic-link flow (`worker/routes/auth.ts`). Sessions work as an httpOnly cookie **or** `Authorization: Bearer <token>`. Tokens are stored only as SHA-256 hashes.
- Access is approval-only: `/auth/request` only sends a link to existing users, the admin (`ADMIN_EMAIL` secret), approved `access_requests`, or people with a pending catalogue invite from the admin; anyone else gets the same neutral reply and a pending request. Admin routes (`worker/routes/admin.ts`) return 404 to everyone else.
- Every catalogue-scoped handler calls `requireRole()` (`worker/lib/access.ts`) before touching data. Non-members get 404, under-privileged members 403. Never rely on the UI hiding buttons.
- Schema changes go in a new numbered file in `migrations/`; never edit an applied migration.
- Owned books and wishlist items share the `books` table (`list` = `owned` | `wishlist`). Removing an owned book is a soft delete (`removed_at` + reason); wishlist items are hard-deleted.
- ISBN lookup: Open Library first, Google Books fallback (`worker/lib/isbn.ts`). R2 is optional: without the `COVERS` binding (current state), covers are stored as links (`cover_url`) and photo uploads are off; with it, covers are copied into R2 (`cover_key`).
- UK English in UI copy. Mobile-first, 48px tap targets, WCAG 2.2 AA contrast, works in light and dark mode.

## Commands
- `npm run dev` – local app + API at http://localhost:5173 (local D1/R2 under `.wrangler/`). Copy `.dev.vars.example` to `.dev.vars` first; with `DEV_SHOW_LINK=true` the sign-in link is shown on screen instead of emailed.
- `npm run db:migrate:local` – apply migrations to the local D1.
- `npm run typecheck`, `npm run build`
- `npm run cf-typegen` – regenerate `worker-configuration.d.ts` after changing bindings.

## Ask first
Pushing to GitHub, creating Cloudflare resources (D1, R2, secrets), running remote migrations and deploying all need Pete's go-ahead.
