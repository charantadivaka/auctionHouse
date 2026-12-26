/*
 * Auto-generated from ../openapi.json by scripts/generate-api-types.mjs
 * Do not edit manually. Run `npm run types:generate` after backend DTO/route changes.
 */

export interface components {
  schemas: {
    AdminActionReasonDto: {
      reason?: string;
    };
    CreateAuctionDto: {
      auctionType?: "timed" | "manual";
      buyNowPrice?: number;
      categoryId?: string;
      condition?: "new" | "like_new" | "good" | "fair" | "poor";
      description: string;
      endTime?: string;
      images?: Array<string>;
      location?: string;
      maxAntiSnipeExtensions?: number;
      minBidIncrement?: number;
      reservePrice?: number;
      shippingInfo?: string;
      startTime?: string;
      startingPrice: number;
      title: string;
      videoUrl?: string;
    };
    CreateCategoryDto: Record<string, unknown>;
    CreateRatingDto: Record<string, unknown>;
    ForgotPasswordDto: {
      email: string;
    };
    GoogleExchangeDto: {
      code: string;
    };
    LoginDto: {
      email: string;
      password: string;
    };
    PlaceBidDto: {
      amount: number;
    };
    PlaceProxyBidDto: {
      maxAmount: number;
    };
    PresignUploadDto: {
      contentType: "image/jpeg" | "image/png" | "image/webp" | "image/gif";
      fileSizeBytes: number;
    };
    RefreshTokenDto: {
      refreshToken?: string;
    };
    RegisterDto: {
      email: string;
      name: string;
      password: string;
    };
    ResendOtpDto: {
      challengeToken: string;
      email: string;
    };
    ResetPasswordDto: {
      email: string;
      newPassword: string;
      token: string;
    };
    UpdateAuctionDto: Record<string, unknown>;
    UpdateProfileDto: {
      avatarUrl?: Record<string, unknown> | null;
      bio?: string;
      location?: string;
      name?: string;
      phone?: string;
    };
    VerifyEmailDto: {
      email: string;
      token: string;
    };
    VerifyOtpDto: {
      challengeToken: string;
      email: string;
      otp: string;
    };
  };
}

export interface ApiPaths {
  "/admin/auctions/{id}/cancel": "PATCH";
  "/admin/audit-logs": "GET";
  "/admin/stats": "GET";
  "/admin/users": "GET";
  "/admin/users/{id}/toggle-status": "PATCH";
  "/auctions": "GET" | "POST";
  "/auctions/mine": "GET";
  "/auctions/{id}": "DELETE" | "GET" | "PATCH";
  "/auctions/{id}/bid": "POST";
  "/auctions/{id}/buy-now": "POST";
  "/auctions/{id}/end": "POST";
  "/auctions/{id}/pay": "POST";
  "/auctions/{id}/proxy-bid": "POST";
  "/auctions/{id}/proxy-bid/mine": "GET";
  "/auth/forgot-password": "POST";
  "/auth/google": "GET";
  "/auth/google/callback": "GET";
  "/auth/google/exchange": "POST";
  "/auth/login": "POST";
  "/auth/logout": "POST";
  "/auth/me": "GET";
  "/auth/providers": "GET";
  "/auth/refresh": "POST";
  "/auth/register": "POST";
  "/auth/resend-otp": "POST";
  "/auth/resend-verification": "POST";
  "/auth/reset-password": "POST";
  "/auth/verify-email": "POST";
  "/auth/verify-otp": "POST";
  "/bids/auction/{auctionId}": "GET";
  "/bids/me": "GET";
  "/categories": "GET" | "POST";
  "/categories/{id}": "GET";
  "/chat/{auctionId}": "GET";
  "/health": "GET";
  "/health/time": "GET";
  "/notifications": "GET";
  "/notifications/read-all": "PATCH";
  "/notifications/unread-count": "GET";
  "/notifications/{id}/read": "PATCH";
  "/payments/auctions/{auctionId}/intent": "POST";
  "/payments/auctions/{auctionId}/ledger": "GET";
  "/payments/webhooks/{provider}": "POST";
  "/ratings": "POST";
  "/ratings/auction/{auctionId}/mine": "GET";
  "/ratings/seller/{sellerId}": "GET";
  "/uploads/image": "POST";
  "/uploads/presign": "POST";
  "/users": "GET";
  "/users/me": "PATCH";
  "/users/me/dashboard": "GET";
  "/users/{id}": "GET";
  "/users/{id}/auctions": "GET";
  "/users/{id}/follow": "DELETE" | "POST";
  "/users/{id}/followers": "GET";
  "/users/{id}/following": "GET";
  "/users/{id}/is-following": "GET";
  "/watchlist": "GET";
  "/watchlist/check/{auctionId}": "GET";
  "/watchlist/{auctionId}": "DELETE" | "POST";
}

export type ApiSchemaName = keyof components['schemas'];
export type ApiPath = keyof ApiPaths;
