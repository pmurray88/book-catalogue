# Book Catalogue

A home library for a family: scan a book's barcode to add it, see the covers, keep track of books sold or donated, and keep a wishlist that relatives can see when buying presents.

Built on Cloudflare's free tier as a portfolio project.

## Features (beta)
- **Passwordless sign-in** with a one-time email link; sessions last 60 days per device.
- **Approved access only**: new email addresses become access requests. The admin (`ADMIN_EMAIL` secret) gets an email and approves or declines on `/admin/access`, and can invite someone to the app there. People the admin invites to a catalogue are approved automatically.
- **Barcode scanning** in the phone browser (ZXing), with ISBN lookup via Open Library and Google Books as fallback, or search by title or author.
- **Covers** from Open Library or Google Books; with R2 turned on they're copied into storage and you can upload your own photo.
- **Catalogue** with search, sort, edit, and remove with a reason (sold, donated, lost, other) and restore.
- **Wishlist** with shop links (or an automatic "Find on Amazon" title and author search) and one-tap "Bought it" to move a book into the catalogue.
- **Sharing**: invite people by email as viewer or editor, change roles or remove access; invites are picked up when the person first signs in.
- **Per-catalogue roles** (owner, editor, viewer) enforced on every API call.
- **Installable PWA** with offline browsing of the last-loaded catalogue.

## Architecture

```
 Phone / browser (React PWA)            future iOS app
            │  cookie                         │  Bearer token
            └──────────────┬──────────────────┘
                           ▼
           Cloudflare Worker  /api/v1  (Hono)
             │            │             │
          D1 (SQL)    R2 (covers)   Open Library / Google Books
```

One Worker serves both the static React build and the JSON API. The UI uses only the public `/api/v1` endpoints, so a native client can be added without backend changes.

## Running locally

```bash
npm install
cp .dev.vars.example .dev.vars
npm run db:migrate:local
npm run dev
```

Open http://localhost:5173, enter any email and use the on-screen development link to sign in.

## API overview

| Method | Path | Role |
| --- | --- | --- |
| POST | `/api/v1/auth/request` | – |
| POST | `/api/v1/auth/verify` | – |
| POST | `/api/v1/auth/logout` | signed in |
| GET | `/api/v1/me` | signed in |
| GET | `/api/v1/lookup/:isbn` | signed in |
| GET | `/api/v1/search?q=` | signed in |
| GET | `/api/v1/admin/access` | admin |
| POST | `/api/v1/admin/access/:email/approve` \| `decline` | admin |
| POST | `/api/v1/admin/invite` | admin |
| GET/POST | `/api/v1/catalogues` | signed in |
| GET | `/api/v1/catalogues/:id/books?list=&removed=&q=&sort=` | viewer |
| POST | `/api/v1/catalogues/:id/books` | editor |
| PATCH | `/api/v1/catalogues/:id/books/:bookId` | editor |
| PUT | `/api/v1/catalogues/:id/books/:bookId/cover` | editor |
| POST | `/api/v1/catalogues/:id/books/:bookId/bought` \| `remove` \| `restore` | editor |
| DELETE | `/api/v1/catalogues/:id/books/:bookId` (wishlist only) | editor |
| GET | `/api/v1/catalogues/:id/members` | viewer |
| POST | `/api/v1/catalogues/:id/members/invites` | owner |
| DELETE | `/api/v1/catalogues/:id/members/invites/:inviteId` | owner |
| PATCH | `/api/v1/catalogues/:id/members/:userId` | owner |
| DELETE | `/api/v1/catalogues/:id/members/:userId` | owner, or yourself to leave |
