# Weather Alerter (Local MVP)

## What this includes
- `apps/api`: Node + Express backend that retrieves Geotab trucks and enriches them with weather + risk data.
- `apps/web`: React frontend that talks only to your backend.
- Geotab integration endpoint for trucks + current locations and map display in UI.

## Prerequisites
- Node.js 20+

## Run locally
1. Install deps from repo root:
   - `npm install`
2. Start both backend and frontend:
   - `npm run dev`

## Geotab + 1Password setup
This project uses Geotab API methods `Authenticate` and `Get` (`Device`, `DeviceStatusInfo`, `StatusData`, `User`) to retrieve trucks, drivers, and weight data.

1. Install and sign in to 1Password CLI:
   - `op signin`
2. Create a vault (or reuse one), then create a login item named `Geotab` with fields:
   - `server`
   - `database`
   - `username`
   - `password`
3. Create `.env.op` from `.env.op.example` and adjust vault/item names in the secret references.
4. Run app with secrets injected at runtime:
   - `npm run dev:secure`

When running, the web UI opens directly to a **Current Weather Risks** dashboard with a truck grid on the left and a map on the right.
Only currently driving trucks are returned by the API and shown in the dashboard.
Click a truck row to zoom and center the map on that truck.
Truck popups include weather, weight, and calculated risk score.

## Local URLs
- API: `http://localhost:4000`
- Web: `http://localhost:5173`

## Useful API endpoints
- `GET /api/health`
- `GET /api/geotab/trucks`
