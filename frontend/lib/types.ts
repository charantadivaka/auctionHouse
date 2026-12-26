export type UserRole = 'user' | 'admin';

export interface UserSummary {
  id: string;
  name: string;
  avatarUrl?: string | null;
  sellerRating?: number;
  totalRatingsCount?: number;
  isEmailVerified?: boolean;
  createdAt?: string;
}

export interface UserProfile extends UserSummary {
  email?: string;
  role?: UserRole | string;
  bio?: string | null;
  location?: string | null;
  phone?: string | null;
  isActive?: boolean;
  followersCount?: number;
  followingCount?: number;
  totalSales?: number;
  totalPurchases?: number;
}

export interface Category {
  id: string;
  name: string;
  slug: string;
  description?: string | null;
  iconUrl?: string | null;
}

export type AuctionStatus = 'pending' | 'active' | 'sold' | 'cancelled';
export type AuctionCondition = 'new' | 'like_new' | 'good' | 'fair' | 'poor';
export type AuctionType = 'timed' | 'manual';
export type PaymentStatus = 'none' | 'pending' | 'paid' | 'failed';

export interface Bid {
  id: string;
  amount: number | string;
  bidder?: UserSummary | null;
  auction?: Auction;
  isWinningBid?: boolean;
  createdAt: string;
}

export interface ProxyBidSummary {
  auctionId: string;
  maxAmount: number;
  isActive: boolean;
  isLeading: boolean;
  updatedAt?: string;
}

export interface Auction {
  id: string;
  title: string;
  description: string;
  images: string[];
  category?: Category | null;
  categoryId?: string | null;
  condition: AuctionCondition;
  startingPrice: number | string;
  currentPrice: number | string;
  minBidIncrement: number | string;
  reservePrice?: number | string | null;
  buyNowPrice?: number | string | null;
  hasReservePrice?: boolean;
  isReserveMet: boolean;
  antiSnipeExtensionCount?: number;
  maxAntiSnipeExtensions?: number;
  videoUrl?: string | null;
  auctionType: AuctionType;
  status: AuctionStatus;
  paymentStatus: PaymentStatus;
  startTime: string;
  endTime: string;
  creator?: UserSummary | null;
  winnerId?: string | null;
  latestBid?: Bid;
  viewCount: number;
  watcherCount: number;
  bidsCount?: number;
  location?: string | null;
  shippingInfo?: string | null;
  createdAt: string;
  updatedAt?: string;
}

export type NotificationType =
  | 'outbid'
  | 'auction_ending'
  | 'auction_won'
  | 'auction_lost'
  | 'payment_status'
  | 'new_bid';

export interface NotificationItem {
  id: string;
  type: NotificationType | string;
  message: string;
  relatedAuctionId?: string | null;
  isRead: boolean;
  createdAt: string;
}

export interface ChatMessageItem {
  id?: string;
  content: string;
  sender?: UserSummary | null;
  createdAt?: string;
}

export interface RatingItem {
  id: string;
  stars: number;
  comment?: string | null;
  reviewer?: UserSummary | null;
  createdAt: string;
}

export interface PaginatedResponse<T> {
  data: T[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface DashboardStats {
  activeListings: number;
  soldListings: number;
  activeBids: number;
  wonAuctions: number;
  totalSales?: number;
  totalPurchases?: number;
  sellerRating?: number;
  totalRatingsCount?: number;
}

export interface AdminStats {
  totalUsers: number;
  totalAuctions: number;
  activeAuctions: number;
  soldAuctions: number;
  recentUsers?: UserProfile[];
}
