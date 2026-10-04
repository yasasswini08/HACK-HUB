# HackHub AI — Frontend

Production-oriented Vite + React 19 + TypeScript frontend for the HackHub AI backend
(Express + Mongoose). Built to match the **real** backend API 1:1 — every screen calls
an endpoint that actually exists in `controllers/` and `routes/`.

## Stack
React 19 · Vite · TypeScript · Tailwind CSS v4 · TanStack Query · React Hook Form + Zod ·
Axios · React Router · lucide-react

## Getting started
```bash
npm install
cp .env.example .env   # set VITE_API_BASE_URL to your backend, default http://localhost:5000/api
npm run dev
```
Run your HackHub AI backend (`node server.js`) alongside this on port 5000, or update
`VITE_API_BASE_URL`.

## What's fully wired to the backend
- **Auth** — register (student-only, per backend rule), login, session rehydration via `/auth/me`
- **Hackathons** — browse, create, lifecycle status, registration/submission portal toggles, judge assignment
- **Registrations** — register/withdraw, organizer registration list
- **Teams** — AI team formation trigger, my team, hackathon teams
- **Submissions** — draft save, final submit, links (GitHub/demo/presentation/video)
- **Review Rounds** — create with custom evaluation criteria, activate, complete
- **AI Reports** — generate/regenerate/batch-generate, leaderboard
- **Judgments** — draft, finalize, override tracking
- **Results** — publish (versioned), leaderboard, per-team result

## What's a clearly-marked placeholder ("Coming Soon")
These appear in the original spec but have **no backend endpoint** in this codebase
(no route file, no controller). Rather than fake them with mock data, they render an
explicit "not available yet" state so nothing is misleading:
- Certificates
- AI Mentor Chat / AI Resume Review / AI PPT Review / AI Idea Validation
- Admin role management, platform analytics, audit logs (the `/api/admin` routes are
  commented out as "future" in the backend's own `server.js`)
- Forgot password / OTP / reset password (no such auth route exists)
- Notifications (no notification model/route)
- Mentor portal (no `mentor` role exists — backend only has admin/organizer/judge/student)
- Profile editing (only `GET /auth/me` exists, no update-profile endpoint)

## Known backend gaps worth knowing about
- **No "list judges" endpoint.** Organizers assign judges by pasting comma-separated
  Mongo `_id`s on the Judges tab — there's no searchable picker because the backend
  has no `GET /api/users?role=judge`-style route.
- **No token refresh.** The backend issues a single 7-day JWT; on 401 the app clears
  the session and redirects to `/login`.

## Project structure
```
src/
  api/         axios client + one module per backend resource
  components/  ui primitives, layout shells, shared domain components
  context/     Auth + Toast providers
  hooks/       TanStack Query hooks per domain (useHackathons, useSubmissions, ...)
  pages/       route-level screens, organized by role
  types/       TypeScript types mirroring the Mongoose schemas exactly
```
