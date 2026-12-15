/**
 * Sanitizes an auction creator relation for public HTTP and WebSocket payloads,
 * stripping private account fields such as email, phone, and auth metadata.
 */
export function sanitizeAuctionCreator(creator: any) {
  if (!creator) return creator;
  return {
    id: creator.id,
    name: creator.name,
    avatarUrl: creator.avatarUrl ?? null,
    sellerRating: creator.sellerRating ?? 0,
    totalRatingsCount: creator.totalRatingsCount ?? 0,
    isEmailVerified: creator.isEmailVerified ?? true,
    createdAt: creator.createdAt,
  };
}

/**
 * Sanitizes an auction entity for public responses and broadcasts, hiding
 * reservePrice unless viewerId matches the auction creator.
 */
export function sanitizeAuction(auction: any, viewerId?: string): any {
  if (!auction) return auction;
  const isCreator = Boolean(viewerId && auction.creator?.id === viewerId);
  const hasReservePrice = auction.reservePrice !== null && auction.reservePrice !== undefined;
  const { reservePrice: _rp, ...rest } = auction;
  return {
    ...rest,
    hasReservePrice,
    ...(isCreator ? { reservePrice: auction.reservePrice } : {}),
    creator: auction.creator ? sanitizeAuctionCreator(auction.creator) : auction.creator,
  };
}
