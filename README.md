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
- Real-time bidding and live auction chat over Socket.IO with per-socket rate limiting
- Concurrency control with PostgreSQL pessimistic row locks (`pessimistic_write`)
- Anti-sniper extensions (extends timed auctions by 30s if a bid arrives in the last 30s)
- Automated auction activation and resolution with BullMQ delayed jobs
- Watchlist, seller ratings, user profiles/following, notifications, and admin moderation dashboard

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
