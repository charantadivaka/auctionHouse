import type { Bid } from './types';

export interface BidStatusBadge {
  label: string;
  className: string;
}

export function getBidStatusBadge(bid: Bid, currentUserId?: string): BidStatusBadge {
  const status = bid.auction?.status;

  if (status === 'cancelled') {
    return { label: 'Cancelled', className: 'badge-gray' };
  }

  if (status === 'pending') {
    return { label: 'Scheduled', className: 'badge-warning' };
  }

  if (status === 'active') {
    const bidCents = Math.round(Number(bid.amount) * 100);
    const currentCents = Math.round(Number(bid.auction?.currentPrice) * 100);
    if (Number.isFinite(bidCents) && Number.isFinite(currentCents)) {
      return bidCents >= currentCents
        ? { label: 'Leading', className: 'badge-success' }
        : { label: 'Outbid', className: 'badge-warning' };
    }
    return { label: 'Active', className: 'badge-primary' };
  }

  if (status === 'sold') {
    if (bid.isWinningBid) {
      return { label: 'Won ✓', className: 'badge-success' };
    }
    if (currentUserId && bid.auction?.winnerId === currentUserId) {
      return { label: 'Outbid', className: 'badge-gray' };
    }
    return { label: 'Lost', className: 'badge-danger' };
  }

  return bid.isWinningBid
    ? { label: 'Won ✓', className: 'badge-success' }
    : { label: 'Ended', className: 'badge-gray' };
}
