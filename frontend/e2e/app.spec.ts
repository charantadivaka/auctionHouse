import { test, expect, Page } from '@playwright/test';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001';

function makeAccessJwt(role: 'user' | 'admin' = 'user', sub = 'user-1'): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      sub,
      email: `${sub}@example.com`,
      role,
      type: 'access',
      exp: Math.floor(Date.now() / 1000) + 3600,
    }),
  ).toString('base64url');
  return `${header}.${payload}.mock-signature`;
}

async function mockAuthSession(page: Page, role: 'user' | 'admin' = 'user') {
  const token = makeAccessJwt(role, `${role}-1`);
  await page.context().addCookies([
    {
      name: 'token',
      value: token,
      domain: '127.0.0.1',
      path: '/',
    },
  ]);

  await page.route('**/auth/me', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id: `${role}-1`,
        name: role === 'admin' ? 'Admin User' : 'Alice Bidder',
        email: `${role}@example.com`,
        role,
        avatarUrl: null,
      }),
    });
  });

  await page.route('**/notifications/unread-count', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ count: 2 }),
    });
  });
}

test.describe('AuctionHouse Frontend E2E', () => {
  test('middleware redirects unauthenticated users and blocks non-admins from /admin', async ({
    page,
  }) => {
    await page.goto('/dashboard');
    await expect(page).toHaveURL(/\/login\?redirect=%2Fdashboard/);

    await page.goto('/auctions/11111111-1111-4111-8111-111111111111/edit');
    await expect(page).toHaveURL(/\/login\?redirect=%2Fauctions%2F/);

    await mockAuthSession(page, 'user');
    await page.route('**/categories', (r) =>
      r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
    await page.route('**/auctions?**', (r) =>
      r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [], total: 0, page: 1, limit: 12, totalPages: 0 }),
      }),
    );

    await page.goto('/admin');
    await expect(page).toHaveURL('http://127.0.0.1:3100/');
  });

  test('does not redirect public pages to /login on failed refresh and silently refreshes /dashboard via auth_session', async ({
    page,
  }) => {
    const staleToken = makeAccessJwt('user', 'stale-user');
    await page.context().addCookies([
      {
        name: 'token',
        value: staleToken,
        domain: '127.0.0.1',
        path: '/',
      },
    ]);

    await page.route('**/categories', (r) =>
      r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
    await page.route('**/auctions?**', (r) =>
      r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [], total: 0, page: 1, limit: 12, totalPages: 0 }),
      }),
    );
    await page.route('**/auth/me', (r) =>
      r.fulfill({ status: 401, contentType: 'application/json', body: '{"message":"Unauthorized"}' }),
    );
    await page.route('**/auth/refresh', (r) =>
      r.fulfill({ status: 401, contentType: 'application/json', body: '{"message":"Expired"}' }),
    );

    await page.goto('/');
    await expect(page).toHaveURL('http://127.0.0.1:3100/');
    await expect(page.getByRole('link', { name: 'Log in' })).toBeVisible();

    // Now test silent refresh on /dashboard when token cookie is absent but auth_session=1 exists
    await page.context().clearCookies();
    await page.context().addCookies([
      {
        name: 'auth_session',
        value: '1',
        domain: '127.0.0.1',
        path: '/',
      },
    ]);

    await page.unroute('**/auth/refresh');
    await page.unroute('**/auth/me');
    const freshToken = makeAccessJwt('user', 'user-1');
    await page.route('**/auth/refresh', (r) =>
      r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ token: freshToken }),
      }),
    );
    await page.route('**/auth/me', (r) =>
      r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: 'user-1',
          name: 'Alice Bidder',
          email: 'alice@example.com',
          role: 'user',
          avatarUrl: null,
        }),
      }),
    );
    await page.route('**/notifications/unread-count', (r) =>
      r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ count: 0 }) }),
    );
    await page.route('**/users/me/dashboard', (r) =>
      r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ activeListings: 0, soldListings: 0, activeBids: 0, wonAuctions: 0 }),
      }),
    );
    await page.route('**/bids/me**', (r) =>
      r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [], total: 0, page: 1, limit: 5, totalPages: 0 }),
      }),
    );
    await page.route('**/auctions/mine**', (r) =>
      r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [], total: 0, page: 1, limit: 4, totalPages: 0 }),
      }),
    );

    await page.goto('/dashboard');
    await expect(page).toHaveURL(/\/dashboard/);
    await expect(page.getByText(/Welcome back, Alice!/i)).toBeVisible();
  });

  test('renders home auctions with shared CountdownTimer and executes Navbar search', async ({
    page,
  }) => {
    const endTime = new Date(Date.now() + 3 * 3600_000).toISOString();
    const auctionId = '22222222-2222-4222-8222-222222222222';

    await page.route('**/categories', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([{ id: 'c1', name: 'Watches', slug: 'watches' }]),
      });
    });

    const seenQueries: string[] = [];
    await page.route('**/auctions?**', async (route) => {
      seenQueries.push(route.request().url());
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [
            {
              id: auctionId,
              title: 'Vintage Omega Speedmaster',
              description: 'Clean chronograph watch',
              images: [],
              condition: 'good',
              startingPrice: 500,
              currentPrice: 750,
              minBidIncrement: 25,
              isReserveMet: true,
              auctionType: 'timed',
              status: 'active',
              paymentStatus: 'none',
              startTime: new Date(Date.now() - 3600_000).toISOString(),
              endTime,
              creator: { id: 'seller-1', name: 'WatchCollector' },
              category: { id: 'c1', name: 'Watches', slug: 'watches' },
              viewCount: 12,
              watcherCount: 2,
              bidsCount: 3,
              createdAt: new Date().toISOString(),
            },
          ],
          total: 1,
          page: 1,
          limit: 12,
          totalPages: 1,
        }),
      });
    });

    await page.goto('/');
    await expect(page.getByText('Vintage Omega Speedmaster')).toBeVisible();
    await expect(page.locator('time[datetime]').first()).toBeVisible();

    const searchBox = page.getByRole('search').getByRole('textbox', { name: 'Search auctions' });
    await searchBox.fill('Omega');
    await searchBox.press('Enter');

    await expect(page).toHaveURL(/\?search=Omega/);
    await expect.poll(() => seenQueries.some((u) => u.includes('search=Omega'))).toBe(true);
  });

  test('handles unverified login resend-verification and completes 2-step OTP login', async ({
    page,
  }) => {
    let loginAttempt = 0;
    await page.route('**/auth/login', async (route) => {
      loginAttempt += 1;
      if (loginAttempt === 1) {
        await route.fulfill({
          status: 401,
          contentType: 'application/json',
          body: JSON.stringify({
            message: 'Please verify your email address before logging in. Check your inbox.',
          }),
        });
      } else {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ requiresOtp: true, challengeToken: 'challenge-123' }),
        });
      }
    });

    let resendCalledWith = '';
    await page.route('**/auth/resend-verification', async (route) => {
      resendCalledWith = route.request().postData() || '';
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'Verification link has been sent.' }),
      });
    });

    await page.route('**/auth/verify-otp', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          token: makeAccessJwt('user', 'user-1'),
          user: {
            id: 'user-1',
            name: 'Alice Bidder',
            email: 'alice@example.com',
            role: 'user',
            avatarUrl: null,
          },
        }),
      });
    });

    await page.route('**/users/me/dashboard', (r) =>
      r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          activeListings: 0,
          soldListings: 0,
          activeBids: 1,
          wonAuctions: 0,
        }),
      }),
    );
    await page.route('**/bids/me**', (r) =>
      r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [], total: 0, page: 1, limit: 5, totalPages: 0 }),
      }),
    );
    await page.route('**/auctions/mine**', (r) =>
      r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [], total: 0, page: 1, limit: 4, totalPages: 0 }),
      }),
    );
    await page.route('**/notifications/unread-count', (r) =>
      r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ count: 0 }) }),
    );

    await page.goto('/login');
    await page.locator('#login-email').fill('alice@example.com');
    await page.locator('#login-password').fill('Password123!');
    await page.locator('#login-submit').click();

    await expect(page.getByText(/Please verify your email address/i)).toBeVisible();
    await page.getByRole('button', { name: /Resend verification email/i }).click();
    await expect(page.getByText('Verification link has been sent.')).toBeVisible();
    expect(resendCalledWith).toContain('alice@example.com');

    await page.locator('#login-submit').click();
    await expect(page.getByText('Check your email')).toBeVisible();

    for (let i = 0; i < 6; i++) {
      await page.locator(`#otp-digit-${i}`).fill(String(i + 1));
    }
    await page.locator('#otp-verify-btn').click();

    await expect(page).toHaveURL(/\/dashboard/);
    await expect(page.getByText(/Welcome back, Alice!/i)).toBeVisible();
  });

  test('distinguishes 404 vs network error retry UI and updates bid history on bid submit', async ({
    page,
  }) => {
    const missingId = '33333333-3333-4333-8333-333333333333';
    await page.route(`${API_URL}/auctions/${missingId}`, (r) =>
      r.fulfill({
        status: 404,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'Auction not found' }),
      }),
    );
    await page.route(`${API_URL}/bids/auction/${missingId}**`, (r) =>
      r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [], total: 0, page: 1, limit: 20, totalPages: 0 }),
      }),
    );

    await page.goto(`/auctions/${missingId}`);
    await expect(page.getByRole('heading', { name: 'Auction not found' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Retry' })).toHaveCount(0);

    // Now test 500 network/server error -> Retry -> REST bid placement
    const auctionId = '44444444-4444-4444-8444-444444444444';
    await mockAuthSession(page, 'user');

    let shouldFailDetail = true;
    const baseAuction = {
      id: auctionId,
      title: 'Rare Collectible Camera',
      description: 'Mint Leica M3 with 50mm lens.',
      images: ['http://example.com/camera.jpg'],
      condition: 'like_new',
      startingPrice: 1000,
      currentPrice: 1000,
      minBidIncrement: 50,
      hasReservePrice: false,
      isReserveMet: true,
      auctionType: 'timed',
      status: 'active',
      paymentStatus: 'none',
      startTime: new Date(Date.now() - 3600_000).toISOString(),
      endTime: new Date(Date.now() + 7200_000).toISOString(),
      creator: { id: 'seller-9', name: 'CameraShop', sellerRating: 4.9 },
      viewCount: 5,
      watcherCount: 1,
      bidsCount: 0,
      createdAt: new Date().toISOString(),
    };

    await page.route(`${API_URL}/auctions/${auctionId}`, async (route) => {
      if (shouldFailDetail) {
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ message: 'Internal server error' }),
        });
      } else {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(baseAuction),
        });
      }
    });

    await page.route('http://example.com/camera.jpg', (r) =>
      r.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from('') }),
    );
    await page.route(`${API_URL}/bids/auction/${auctionId}**`, (r) =>
      r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [], total: 0, page: 1, limit: 20, totalPages: 0 }),
      }),
    );

    await page.route(`${API_URL}/watchlist/check/${auctionId}`, (r) =>
      r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ isWatchlisted: false }),
      }),
    );

    await page.route(`${API_URL}/auctions/${auctionId}/bid`, async (route) => {
      const updated = {
        ...baseAuction,
        currentPrice: 1100,
        bidsCount: 1,
        latestBid: {
          id: 'bid-new-1',
          amount: 1100,
          bidder: { id: 'user-1', name: 'Alice Bidder', avatarUrl: null },
          createdAt: new Date().toISOString(),
        },
      };
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify(updated),
      });
    });

    await page.goto(`/auctions/${auctionId}`);
    await expect(page.getByRole('heading', { name: 'Unable to load auction' })).toBeVisible();
    shouldFailDetail = false;
    await page.getByRole('button', { name: 'Retry' }).click();

    await expect(page.getByRole('heading', { name: 'Rare Collectible Camera' })).toBeVisible();
    await page.locator('#bid-amount-input').fill('1100');
    await page.getByRole('button', { name: /Place Bid/i }).click();

    await expect(page.getByText('$1,100.00')).toBeVisible();
    await expect(page.getByText('Bid History (1)')).toBeVisible();
  });

  test('supports paginated notifications and debounced admin user search', async ({ page }) => {
    await mockAuthSession(page, 'admin');

    await page.route('**/notifications?**', async (route) => {
      const url = new URL(route.request().url());
      const p = url.searchParams.get('page') || '1';
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [
            {
              id: `notif-${p}`,
              type: 'outbid',
              message: `Notification item page ${p}`,
              isRead: false,
              createdAt: new Date().toISOString(),
            },
          ],
          total: 25,
          page: Number(p),
          limit: 20,
          totalPages: 2,
        }),
      });
    });

    await page.route('**/notifications/read-all', (r) =>
      r.fulfill({ status: 200, contentType: 'application/json', body: '{"success":true}' }),
    );

    await page.goto('/notifications');
    await expect(page.getByText('Notification item page 1')).toBeVisible();
    await expect(page.getByText('Page 1 of 2')).toBeVisible();
    await page.getByRole('button', { name: 'Next' }).click();
    await expect(page.getByText('Notification item page 2')).toBeVisible();

    await page.route('**/admin/stats', (r) =>
      r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          totalUsers: 2,
          totalAuctions: 0,
          activeAuctions: 0,
          soldAuctions: 0,
        }),
      }),
    );

    const adminUserUrls: string[] = [];
    await page.route('**/admin/users?**', async (route) => {
      adminUserUrls.push(route.request().url());
      const url = new URL(route.request().url());
      const search = url.searchParams.get('search') || '';
      const users = search
        ? [
            {
              id: 'u-alice',
              name: 'Alice Search Match',
              email: 'alice@example.com',
              role: 'user',
              isActive: true,
              createdAt: new Date().toISOString(),
            },
          ]
        : [
            {
              id: 'u-bob',
              name: 'Bob Default',
              email: 'bob@example.com',
              role: 'user',
              isActive: true,
              createdAt: new Date().toISOString(),
            },
          ];

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: users,
          total: users.length,
          page: 1,
          limit: 20,
          totalPages: 1,
        }),
      });
    });

    await page.route('**/auctions?**', (r) =>
      r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [], total: 0, page: 1, limit: 10, totalPages: 0 }),
      }),
    );

    await page.goto('/admin');
    await expect(page.getByText('Bob Default')).toBeVisible();

    await page.getByRole('textbox', { name: 'Search users' }).fill('alice');
    await expect(page.getByText('Alice Search Match')).toBeVisible();
    expect(adminUserUrls.some((u) => u.includes('search=alice'))).toBe(true);
  });
});
