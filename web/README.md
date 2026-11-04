# ITSM web UI

React + Vite + TypeScript front end (agent workspace, self-service portal, dashboard). It talks only to the ITSM API.

## Run

```
cd web
npm install
npm run dev:mock   # no server needed; in-memory mock API
npm run dev        # uses the real API (see below)
npm test           # Vitest + Testing Library (mock adapter)
```

**Mock mode** (`VITE_MOCK=1`, set by `--mode mock`): sign in as `agent@example.com` (agent workspace) or `user@example.com` (portal); any password works. Data is in memory and resets on reload. The mock is in `src/api/mock.ts`.

## Point it at the API

The base URL is `VITE_API_URL` (default `https://itsm-api.getservices.ai`, also set in `.env.production`). For local development against another server, create `.env.local`:

```
VITE_API_URL=http://localhost:8080
```

The client sends `Authorization: Bearer <token>` using the token returned by `POST /api/auth/login` (request body `{username, password}`, response `{token, user}`). The endpoint shapes are in `src/api/types.ts` and the mock; adjust them there once `server/openapi.yaml` is final. List endpoints are expected to accept `q`, `sort`, `order` and field filters (`state`, `priority`, `assigned_to` with `@me`). The server must allow CORS from `https://itsm.getservices.ai`.

## Build and deploy (GitHub Pages)

```
npm run build
```

Output goes to `../app/` (Vite `base: '/app/'`), served by the existing Pages site at `https://itsm.getservices.ai/app/`. The build also writes `app/404.html` (a copy of `index.html`) so deep links such as `/app/incidents/i1` load the SPA. Commit the `app/` folder. Do not edit it by hand.

## Notes

- Saved filters: the filter state lives in the URL query (bookmarkable); "Save filter" also stores named filters in the browser.
- Help: every section and field has a "?" toggle; the "? Help" button opens a panel with user guide links (`GUIDE_URL` in `src/components/Help.tsx`).
- Light/dark theme follows the system and can be toggled; choice is stored locally.
