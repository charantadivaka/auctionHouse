import { AuctionStatus } from '../auctions/auction.entity';

export const OUTBOX_AGGREGATE_AUCTION = 'auction';

export enum OutboxEventType {
  BID_PLACED = 'BidPlaced',
  AUCTION_ENDED = 'AuctionEnded',
  AUCTION_CANCELLED = 'AuctionCancelled',
}

export interface BidPlacedOutboxPayload {
  auctionId: string;
  auctionTitle: string;
  sellerId: string | null;
  outbidUserId: string | null;
  amount: number;
  prevEndTimeMs: number | null;
  extendedEndTimeMs: number | null;
}

export interface AuctionEndedOutboxPayload {
  auctionId: string;
  auctionTitle: string;
  sellerId: string | null;
  status: AuctionStatus.SOLD | AuctionStatus.CANCELLED;
  winnerId: string | null;
  winnerAmount: number;
  losingBidderIds: string[];
}

export interface AuctionCancelledOutboxPayload {
  auctionId: string;
  auctionTitle: string;
  sellerId: string | null;
  prevEndTimeMs: number | null;
  bidderIds: string[];
  cancelledBy: 'admin';
}
