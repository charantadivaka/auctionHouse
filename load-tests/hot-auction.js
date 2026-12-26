import http from 'k6/http';
import { check, sleep } from 'k6';

/**
 * Hot-auction contention & read fan-out benchmark for k6.
 *
 * Example:
 *   k6 run -e BASE_URL=http://localhost:3001 -e AUCTION_ID=<uuid> -e TOKEN=<jwt> load-tests/hot-auction.js
 */
const BASE_URL = __ENV.BASE_URL || 'http://localhost:3001';
const AUCTION_ID = __ENV.AUCTION_ID || '';
const TOKEN = __ENV.TOKEN || '';
const START_AMOUNT = Number(__ENV.START_AMOUNT || '100');

export const options = {
  scenarios: {
    watchers: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '15s', target: 100 },
        { duration: '30s', target: 200 },
        { duration: '15s', target: 0 },
      ],
      exec: 'watchAuction',
    },
    bidders: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '15s', target: 25 },
        { duration: '30s', target: 50 },
        { duration: '15s', target: 0 },
      ],
      exec: 'placeContendedBid',
    },
  },
  thresholds: {
    'http_req_duration{scenario:watchers}': ['p(95)<300'],
    'http_req_duration{scenario:bidders}': ['p(95)<600'],
    'http_req_failed{scenario:watchers}': ['rate<0.01'],
  },
};

export function watchAuction() {
  if (!AUCTION_ID) {
    sleep(1);
    return;
  }
  const res = http.get(`${BASE_URL}/auctions/${AUCTION_ID}`);
  check(res, {
    'watcher GET auction 200': (r) => r.status === 200,
    'has x-request-id': (r) => Boolean(r.headers['X-Request-Id'] || r.headers['x-request-id']),
  });
  sleep(0.5);
}

export function placeContendedBid() {
  if (!AUCTION_ID || !TOKEN) {
    sleep(1);
    return;
  }
  const amount = START_AMOUNT + __VU * 100 + __ITER * 10;
  const idempotencyKey = `k6-${__VU}-${__ITER}`;
  const res = http.post(
    `${BASE_URL}/auctions/${AUCTION_ID}/bid`,
    JSON.stringify({ amount }),
    {
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TOKEN}`,
        'Idempotency-Key': idempotencyKey,
      },
    },
  );
  // Under high contention, 201 (accepted) and 400 (outbid by concurrent winner) are both valid outcomes.
  check(res, {
    'bid serialized cleanly (201 or 400)': (r) => r.status === 201 || r.status === 400,
  });
  sleep(0.2);
}
