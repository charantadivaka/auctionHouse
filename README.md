# Auction House - Real-Time Bidding Marketplace

## Tech Stack
- **Frontend:** Next.js 15, React 19, TypeScript, Tailwind CSS, Socket.IO Client
- **Backend:** NestJS 11, TypeScript, Socket.IO, TypeORM
- **Database:** PostgreSQL
- **Cache & Queue:** Redis (BullMQ + OTP / category caching)

## Prerequisites
- Node.js (v20 or higher)
- PostgreSQL 16+ (or Docker)
- Redis 7+ (or Docker)

## Environment Setup
1. Copy `backend/.env.example` to `backend/.env` and fill in database, Redis, JWT (`JWT_SECRET`, `JWT_REFRESH_SECRET`), SMTP, and optional Cloudinary/Google OAuth values.
2. Copy `frontend/.env.example` to `frontend/.env.local` and verify `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_SOCKET_URL`.

## Running with Docker Compose
```bash
docker compose up --build
```
- Frontend: `http://localhost:3000`
- Backend API: `http://localhost:3001`
- Health Check: `GET http://localhost:3001/health`

## Local Development

### Backend
```bash
cd backend
npm install
npm run migration:run
npm run start:dev
```
Swagger docs (non-production): `http://localhost:3001/api/docs`

### Frontend
```bash
cd frontend
npm install
npm run dev
```

## Features
- Two-step email OTP authentication, JWT access + rotating SHA-256-backed refresh tokens, Google OAuth, email verification, and password reset
- Startup environment validation (`class-validator` schema) and PostgreSQL `CHECK` constraints across auctions, bids, users, outbox, and payment tables
- Real-time bidding and live auction chat over Socket.IO with atomic Redis Lua rate limiting and Redis TTL-backed distributed presence
- Concurrency control with PostgreSQL pessimistic row locks (`pessimistic_write`), idempotent bid placement (`Idempotency-Key`), and capped anti-snipe extensions
- Server-side eBay-style proxy/auto-bidding engine (secret `maxAmount` with earlier-bidder tie-breaking) and atomic Buy-It-Now instant purchase
- Transactional Outbox pattern with `FOR UPDATE SKIP LOCKED` relay worker, exponential backoff, dead-lettering, and Redis step idempotency markers
- PaymentProvider abstraction with explicit payment state machine, HMAC-signed idempotent webhooks, balanced double-entry ledger, and live `paymentUpdated` events
- PostgreSQL `tsvector` + `pg_trgm` full-text/fuzzy search, opt-in keyset cursor pagination, and direct pre-signed Cloudinary uploads (`POST /uploads/presign`)
- Server-authoritative countdown clock sync (`GET /health/time`), WebSocket reconnect resync, and OpenAPI-generated frontend TypeScript types (`npm run openapi:export` / `npm run types:check`)
- Immutable append-only admin `audit_logs` table (DB trigger enforced) with `GET /admin/audit-logs`
- Observability: structured JSON logging (`LOG_FORMAT=json`) with `x-request-id` correlation, Prometheus `/metrics`, and split `/health/live` + `/health/ready` probes with graceful SIGTERM drain

## Load Testing & Multi-Replica Scaling
```bash
# Run k6 hot-auction contention + watcher fan-out benchmark
k6 run -e BASE_URL=http://localhost:3001 -e AUCTION_ID=<uuid> -e TOKEN=<jwt> load-tests/hot-auction.js

# Run 2 backend replicas behind Nginx with shared Postgres & Redis
docker compose -f docker-compose.yml -f docker-compose.multi-replica.yml up --build
```

## Testing
```bash
# Backend unit & E2E tests
cd backend
npm test
npm run test:e2e

# Frontend typecheck & lint
cd frontend
npx tsc --noEmit
npm run lint
```
