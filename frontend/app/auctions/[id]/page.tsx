"use client";

import { useState, useEffect, useRef, useCallback } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import { api, getApiErrorMessage } from '@/lib/api';
import { syncServerClock } from '@/lib/clock';
import { socketManager } from '@/lib/socket';
import Navbar from '@/components/Navbar';
import CountdownTimer from '@/components/CountdownTimer';
import toast from 'react-hot-toast';
import { formatDistanceToNow } from 'date-fns';
import {
  Clock, ArrowLeft, Heart, ShieldCheck, MapPin, Package, AlertTriangle, RefreshCw,
  Star, Edit2, Trash2, StopCircle, Send, Video, ChevronLeft, ChevronRight, MessageCircle, X, CreditCard, CheckCircle2, Trophy
} from 'lucide-react';
import Link from 'next/link';
import Image from 'next/image';
import { getImageUrl, isNextImageSafe } from '@/lib/media';
import type { Auction, Bid, ChatMessageItem, ProxyBidSummary, RatingItem } from '@/lib/types';

const getSafeVideoEmbedUrl = (rawUrl?: string | null): string | null => {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();

    if (host === 'youtu.be') {
      const id = parsed.pathname.slice(1).split('/')[0];
      return /^[a-zA-Z0-9_-]{6,20}$/.test(id) ? `https://www.youtube.com/embed/${id}` : null;
    }

    if (host === 'youtube.com' || host === 'www.youtube.com') {
      if (parsed.pathname.startsWith('/embed/')) {
        const id = parsed.pathname.split('/')[2] || '';
        return /^[a-zA-Z0-9_-]{6,20}$/.test(id) ? `https://www.youtube.com/embed/${id}` : null;
      }
      const v = parsed.searchParams.get('v') || '';
      return /^[a-zA-Z0-9_-]{6,20}$/.test(v) ? `https://www.youtube.com/embed/${v}` : null;
    }

    if (host === 'vimeo.com' || host === 'www.vimeo.com' || host === 'player.vimeo.com') {
      const parts = parsed.pathname.split('/').filter(Boolean);
      const id = parts[parts.length - 1] || '';
      return /^\d+$/.test(id) ? `https://player.vimeo.com/video/${id}` : null;
    }

    return null;
  } catch {
    return null;
  }
};

function ChatPanel({ auctionId, user }: { auctionId: string; user: any }) {
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [input, setInput] = useState('');
  const [isTyping, setIsTyping] = useState<string | null>(null);
  const [chatError, setChatError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const typingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!user || !auctionId) return;
    let chatSocket: any;
    try {
      chatSocket = socketManager.getChatSocket();
    } catch {}
    if (!chatSocket) return;

    const joinRoom = () => {
      chatSocket.emit('joinChatRoom', auctionId);
    };

    const onHistory = (msgs: any[]) => {
      setChatError(null);
      setMessages(Array.isArray(msgs) ? msgs : []);
    };
    const onNewMessage = (msg: any) => {
      setChatError(null);
      setMessages((prev) => (msg?.id && prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
    };
    const onTyping = ({ userName, isTyping: typing }: any) => {
      setIsTyping(typing ? userName : null);
    };
    const onChatError = (payload: { message?: string }) => {
      setChatError(payload?.message || 'Chat error occurred');
    };
    const onAuthError = (payload: { message?: string }) => {
      setChatError(payload?.message || 'Please log in again to use chat');
    };

    if (chatSocket.connected) {
      joinRoom();
    }
    chatSocket.on('connect', joinRoom);
    chatSocket.on('chatHistory', onHistory);
    chatSocket.on('newMessage', onNewMessage);
    chatSocket.on('userTyping', onTyping);
    chatSocket.on('chatError', onChatError);
    chatSocket.on('authError', onAuthError);

    return () => {
      if (typingTimer.current) {
        clearTimeout(typingTimer.current);
        typingTimer.current = null;
      }
      chatSocket.emit('leaveChatRoom', auctionId);
      chatSocket.off('connect', joinRoom);
      chatSocket.off('chatHistory', onHistory);
      chatSocket.off('newMessage', onNewMessage);
      chatSocket.off('userTyping', onTyping);
      chatSocket.off('chatError', onChatError);
      chatSocket.off('authError', onAuthError);
    };
  }, [auctionId, user]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const sendMessage = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || !user) return;
    if (trimmed.length > 1000) {
      setChatError('Message cannot exceed 1000 characters');
      return;
    }
    let chatSocket: any;
    try { chatSocket = socketManager.getChatSocket(); } catch {}
    if (!chatSocket || !chatSocket.connected) {
      setChatError('Chat is currently disconnected. Please wait a moment and try again.');
      return;
    }
    setChatError(null);
    chatSocket.emit('sendMessage', { auctionId, content: trimmed });
    setInput('');
  };

  const handleTyping = () => {
    if (!user) return;
    let chatSocket: any;
    try { chatSocket = socketManager.getChatSocket(); } catch {}
    if (!chatSocket || !chatSocket.connected) return;
    chatSocket.emit('typing', { auctionId, isTyping: true });
    if (typingTimer.current) {
      clearTimeout(typingTimer.current);
    }
    typingTimer.current = setTimeout(() => {
      chatSocket.emit('typing', { auctionId, isTyping: false });
    }, 1500);
  };

  return (
    <div className="flex flex-col h-80">
      <div className="flex-1 overflow-y-auto p-3 space-y-2">
        {!user ? (
          <div className="text-center text-xs text-gray-400 mt-8">Log in to view and participate in live auction chat.</div>
        ) : messages.length === 0 ? (
          <div className="text-center text-xs text-gray-400 mt-8">No messages yet. Start the conversation!</div>
        ) : null}
        {messages.map((msg, idx) => {
          const isOwn = user && msg.sender?.id === user.id;
          return (
            <div key={msg.id || `msg-${idx}`} className={`flex gap-2 ${isOwn ? 'flex-row-reverse' : ''}`}>
              <img
                src={(msg.sender?.avatarUrl && getImageUrl(msg.sender.avatarUrl)) || `https://ui-avatars.com/api/?name=${encodeURIComponent(msg.sender?.name || 'U')}&size=32&background=6366f1&color=fff`}
                className="w-6 h-6 rounded-full object-cover flex-shrink-0 mt-0.5"
                alt={msg.sender?.name || 'User'}
              />
              <div className={`max-w-[75%] ${isOwn ? 'items-end' : ''} flex flex-col`}>
                {!isOwn && <p className="text-[10px] text-gray-400 mb-0.5 ml-1">{msg.sender?.name}</p>}
                <div className={`px-3 py-2 rounded-2xl text-sm ${isOwn ? 'bg-indigo-600 text-white rounded-tr-sm' : 'bg-gray-100 text-gray-900 rounded-tl-sm'}`}>
                  {msg.content}
                </div>
              </div>
            </div>
          );
        })}
        {isTyping && (
          <p className="text-xs text-gray-400 italic px-1">{isTyping} is typing...</p>
        )}
        <div ref={bottomRef} />
      </div>
      {chatError && (
        <div role="alert" className="mx-2 mb-1 px-3 py-1.5 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs flex items-center justify-between gap-2">
          <span>{chatError}</span>
          <button type="button" onClick={() => setChatError(null)} className="text-red-500 hover:text-red-700 font-bold" aria-label="Dismiss chat error">
            ×
          </button>
        </div>
      )}
      {user ? (
        <form onSubmit={sendMessage} className="flex gap-2 p-2 border-t border-gray-100">
          <input
            value={input}
            maxLength={1000}
            onChange={e => { setInput(e.target.value); handleTyping(); }}
            placeholder="Type a message..."
            className="input-field flex-1 py-2 text-sm"
          />
          <button type="submit" disabled={!input.trim()} className="btn-primary px-3 py-2 disabled:opacity-50" aria-label="Send message">
            <Send className="w-4 h-4" />
          </button>
        </form>
      ) : (
        <div className="p-3 border-t border-gray-100 text-center text-sm text-gray-500">
          <Link href="/login" className="text-indigo-600 font-medium hover:underline">Log in</Link> to chat
        </div>
      )}
    </div>
  );
}

export default function AuctionDetails() {
  const params = useParams();
  const id = params.id as string;
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();

  const [auction, setAuction] = useState<Auction | null>(null);
  const [bids, setBids] = useState<Bid[]>([]);
  const [bidsPage, setBidsPage] = useState(1);
  const [totalBids, setTotalBids] = useState(0);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState<'not_found' | 'network' | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [loadingMoreBids, setLoadingMoreBids] = useState(false);
  const [bidAmount, setBidAmount] = useState('');
  const [bidMode, setBidMode] = useState<'single' | 'proxy'>('single');
  const [myProxyBid, setMyProxyBid] = useState<ProxyBidSummary | null>(null);
  const [buyNowLoading, setBuyNowLoading] = useState(false);
  const [bidLoading, setBidLoading] = useState(false);
  const [error, setError] = useState('');
  const [isWatchlisted, setIsWatchlisted] = useState(false);
  const [activeImageIdx, setActiveImageIdx] = useState(0);
  const [endingAuction, setEndingAuction] = useState(false);
  const [deletingAuction, setDeletingAuction] = useState(false);
  const [showChat, setShowChat] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [paymentLoading, setPaymentLoading] = useState(false);
  const [userRating, setUserRating] = useState<RatingItem | null>(null);
  const [ratingStars, setRatingStars] = useState(5);
  const [ratingComment, setRatingComment] = useState('');
  const [submittingRating, setSubmittingRating] = useState(false);
  const [ratingSubmitted, setRatingSubmitted] = useState(false);

  const knownBidIdsRef = useRef<Set<string>>(new Set());
  const pendingBidRef = useRef(false);
  const bidTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const currentUserIdRef = useRef<string | undefined>(user?.id);
  currentUserIdRef.current = user?.id;

  const clearPendingBid = useCallback((errorMsg?: string) => {
    if (bidTimeoutRef.current) {
      clearTimeout(bidTimeoutRef.current);
      bidTimeoutRef.current = null;
    }
    pendingBidRef.current = false;
    setBidLoading(false);
    if (errorMsg) {
      setError(errorMsg);
    }
  }, []);

  const mergeLiveAuction = useCallback((prev: any, incoming: any) => {
    if (!prev) return incoming;
    return {
      ...prev,
      ...incoming,
      creator: incoming.creator ?? prev.creator,
      category: incoming.category !== undefined ? incoming.category : prev.category,
      ...(incoming.reservePrice !== undefined
        ? { reservePrice: incoming.reservePrice }
        : prev.reservePrice !== undefined
          ? { reservePrice: prev.reservePrice }
          : {}),
    };
  }, []);

  const syncAuctionAndBids = useCallback(async () => {
    if (!id) return;
    const [auctionRes, bidsRes] = await Promise.all([
      api.get(`/auctions/${id}`),
      api.get(`/bids/auction/${id}?page=1&limit=20`),
    ]);
    const fetchedAuction = auctionRes.data;
    const fetchedBids = bidsRes.data.data || [];
    knownBidIdsRef.current = new Set(fetchedBids.map((b: any) => b.id));
    setAuction(fetchedAuction);
    setBids(fetchedBids);
    setTotalBids(bidsRes.data.total ?? fetchedAuction.bidsCount ?? fetchedBids.length);
    setBidsPage(1);
    return fetchedAuction;
  }, [id]);

  const applyBidUpdate = useCallback((incomingAuction: any) => {
    setAuction((prev: any) => mergeLiveAuction(prev, incomingAuction));
    if (incomingAuction.latestBid) {
      const latest = incomingAuction.latestBid;
      const isNew = !knownBidIdsRef.current.has(latest.id);
      if (isNew) {
        knownBidIdsRef.current.add(latest.id);
        setBids((prev) => {
          if (prev.some((b) => b.id === latest.id)) return prev;
          return [latest, ...prev];
        });
      }
      if (typeof incomingAuction.bidsCount === 'number') {
        setTotalBids(incomingAuction.bidsCount);
      } else if (isNew) {
        setTotalBids((t) => t + 1);
      }
    } else {
      api.get(`/bids/auction/${id}?page=1&limit=20`).then((r) => {
        const latestBids = r.data.data || [];
        knownBidIdsRef.current = new Set(latestBids.map((b: any) => b.id));
        setBids(latestBids);
        setTotalBids(r.data.total || 0);
        setBidsPage(1);
      }).catch(() => {});
    }
  }, [id, mergeLiveAuction]);

  useEffect(() => {
    if (authLoading) return;
    let active = true;
    const loadInitial = async () => {
      setFetchError(null);
      try {
        const fetchedAuction = await syncAuctionAndBids();
        if (!active || !fetchedAuction) return;
        if (user) {
          api.get(`/watchlist/check/${id}`).then((r) => {
            if (active) setIsWatchlisted(r.data.isWatchlisted);
          }).catch(() => {});
          api.get(`/auctions/${id}/proxy-bid/mine`).then((r) => {
            if (active) setMyProxyBid(r.data || null);
          }).catch(() => {});
          if (fetchedAuction.status === 'sold' && fetchedAuction.winnerId === user.id) {
            api.get(`/ratings/auction/${id}/mine`).then((r) => {
              if (active && r.data) {
                setUserRating(r.data);
                setRatingSubmitted(true);
              }
            }).catch(() => {});
          }
        }
      } catch (err: any) {
        console.error('Failed to load auction', err);
        if (!active) return;
        const status = err?.response?.status;
        if (status === 404 || status === 400) {
          setFetchError('not_found');
        } else {
          setFetchError('network');
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    loadInitial();
    return () => {
      active = false;
    };
  }, [id, user, authLoading, syncAuctionAndBids, reloadKey]);

  useEffect(() => {
    if (!id) return;
    const socket = socketManager.getAuctionsSocket();
    let isReconnect = false;

    const handleConnect = () => {
      socket.emit('joinAuction', id);
      if (isReconnect) {
        syncAuctionAndBids().catch(() => {});
        void syncServerClock(true);
        if (currentUserIdRef.current) {
          api.get(`/auctions/${id}/proxy-bid/mine`).then((r) => {
            setMyProxyBid(r.data || null);
          }).catch(() => {});
        }
      }
      isReconnect = true;
    };

    if (socket.connected) {
      handleConnect();
    }

    const onBid = (a: any) => {
      applyBidUpdate(a);
      if (a.latestBid?.bidder?.id) {
        const bidderId = a.latestBid.bidder.id;
        setMyProxyBid((prev) =>
          prev ? { ...prev, isLeading: bidderId === currentUserIdRef.current } : prev,
        );
      }
      const isOwnBid =
        pendingBidRef.current &&
        (!a.latestBid?.bidder?.id || a.latestBid.bidder.id === currentUserIdRef.current);
      if (isOwnBid) {
        clearPendingBid();
        setError('');
        setBidAmount('');
      }
    };
    const onEnded = (a: any) => {
      setAuction((prev: any) => mergeLiveAuction(prev, a));
      if (pendingBidRef.current) {
        clearPendingBid();
      }
    };
    const onActivated = (a: any) => {
      setAuction((prev: any) => mergeLiveAuction(prev, a));
    };
    const onPaymentUpdated = (a: any) => {
      setAuction((prev: any) => mergeLiveAuction(prev, a));
    };
    const onError = (d: { message: string }) => {
      clearPendingBid(d?.message || 'Failed to place bid');
    };
    const onAuthError = (d: { message?: string }) => {
      if (pendingBidRef.current) {
        clearPendingBid(d?.message || 'Authentication failed. Please log in again.');
      }
    };
    const onDisconnect = () => {
      if (pendingBidRef.current) {
        clearPendingBid('Connection lost while placing bid. Please check bid history before retrying.');
      }
    };

    socket.on('connect', handleConnect);
    socket.on('bidPlaced', onBid);
    socket.on('auctionEnded', onEnded);
    socket.on('auctionActivated', onActivated);
    socket.on('paymentUpdated', onPaymentUpdated);
    socket.on('bidError', onError);
    socket.on('authError', onAuthError);
    socket.on('disconnect', onDisconnect);

    return () => {
      clearPendingBid();
      socket.off('connect', handleConnect);
      socket.off('bidPlaced', onBid);
      socket.off('auctionEnded', onEnded);
      socket.off('auctionActivated', onActivated);
      socket.off('paymentUpdated', onPaymentUpdated);
      socket.off('bidError', onError);
      socket.off('authError', onAuthError);
      socket.off('disconnect', onDisconnect);
      socket.emit('leaveAuction', id);
    };
  }, [id, applyBidUpdate, clearPendingBid, mergeLiveAuction, syncAuctionAndBids]);

  const handlePlaceBid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) { router.push('/login'); return; }
    if (pendingBidRef.current) return;
    const amountNum = Number(bidAmount);
    if (!amountNum || isNaN(amountNum) || amountNum <= 0) {
      setError('Please enter a valid bid amount.');
      return;
    }
    setError('');
    pendingBidRef.current = true;
    setBidLoading(true);

    if (bidMode === 'proxy') {
      try {
        const res = await api.post(`/auctions/${id}/proxy-bid`, { maxAmount: amountNum });
        if (res.data?.auction) {
          applyBidUpdate(res.data.auction);
        }
        setMyProxyBid(res.data?.myProxyBid || null);
        setBidAmount('');
        clearPendingBid();
        toast.success(
          res.data?.myProxyBid?.isLeading
            ? 'Auto-bid saved! You are currently leading.'
            : 'Auto-bid saved, but another bidder has a higher max.',
        );
      } catch (err: any) {
        clearPendingBid(getApiErrorMessage(err, 'Failed to set auto-bid'));
      }
      return;
    }

    const socket = socketManager.getAuctionsSocket();
    if (socket?.connected) {
      bidTimeoutRef.current = setTimeout(() => {
        if (pendingBidRef.current) {
          clearPendingBid('Bid request timed out. Please check bid history and try again.');
        }
      }, 10000);
      socket.emit('placeBid', { auctionId: id, amount: amountNum });
    } else {
      // REST fallback when WebSocket is disconnected or blocked
      try {
        const res = await api.post(`/auctions/${id}/bid`, { amount: amountNum });
        applyBidUpdate(res.data);
        setBidAmount('');
        clearPendingBid();
      } catch (err: any) {
        clearPendingBid(getApiErrorMessage(err, 'Failed to place bid'));
      }
    }
  };

  const handleBuyNow = async () => {
    if (!user) { router.push('/login'); return; }
    if (buyNowLoading) return;
    setBuyNowLoading(true);
    setError('');
    try {
      const res = await api.post(`/auctions/${id}/buy-now`);
      if (res.data) {
        applyBidUpdate(res.data);
      }
      toast.success('Congratulations! You purchased this item.');
    } catch (err: any) {
      const msg = getApiErrorMessage(err, 'Failed to complete instant purchase');
      setError(msg);
      toast.error(msg);
    } finally {
      setBuyNowLoading(false);
    }
  };

  const loadMoreBids = async () => {
    if (loadingMoreBids) return;
    setLoadingMoreBids(true);
    try {
      const nextPage = bidsPage + 1;
      const res = await api.get(`/bids/auction/${id}?page=${nextPage}&limit=20`);
      const incoming = res.data.data || [];
      incoming.forEach((b: any) => knownBidIdsRef.current.add(b.id));
      setBids((prev) => {
        const existing = new Set(prev.map((b) => b.id));
        const uniqueIncoming = incoming.filter((b: any) => !existing.has(b.id));
        return [...prev, ...uniqueIncoming];
      });
      if (typeof res.data.total === 'number') {
        setTotalBids(res.data.total);
      }
      setBidsPage(nextPage);
    } catch (err) {
      console.error('Failed to load more bids', err);
    } finally {
      setLoadingMoreBids(false);
    }
  };

  const toggleWatchlist = async () => {
    if (!user) { router.push('/login'); return; }
    try {
      isWatchlisted ? await api.delete(`/watchlist/${id}`) : await api.post(`/watchlist/${id}`);
      setIsWatchlisted(!isWatchlisted);
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Failed to update watchlist'));
    }
  };

  const handleManualEnd = async () => {
    setEndingAuction(true);
    try {
      const res = await api.post(`/auctions/${id}/end`);
      if (res.data?.id) {
        setAuction(res.data);
      } else {
        await syncAuctionAndBids();
      }
      toast.success('Auction ended successfully.');
    } catch (err: any) {
      toast.error(getApiErrorMessage(err, 'Failed to end auction'));
    } finally {
      setEndingAuction(false);
    }
  };

  const handleDelete = async () => {
    setDeletingAuction(true);
    try {
      await api.delete(`/auctions/${id}`);
      toast.success('Auction deleted.');
      router.push('/dashboard');
    } catch (err: any) {
      toast.error(getApiErrorMessage(err, 'Failed to delete auction'));
      setDeletingAuction(false);
      setShowDeleteConfirm(false);
    }
  };

  const handleMarkAsPaid = async () => {
    setPaymentLoading(true);
    try {
      const res = await api.post(`/auctions/${id}/pay`);
      if (res.data?.id) {
        setAuction(res.data);
      }
      toast.success('Payment confirmed!');
    } catch (err: any) {
      toast.error(getApiErrorMessage(err, 'Failed to confirm payment'));
    } finally {
      setPaymentLoading(false);
    }
  };

  const handleRatingSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!auction?.creator?.id) return;
    setSubmittingRating(true);
    try {
      const res = await api.post('/ratings', {
        sellerId: auction.creator.id,
        auctionId: id,
        stars: ratingStars,
        comment: ratingComment.trim() || undefined,
      });
      setUserRating(res.data);
      setRatingSubmitted(true);
      toast.success('Review submitted!');
    } catch (err: any) {
      toast.error(getApiErrorMessage(err, 'Failed to submit rating'));
    } finally {
      setSubmittingRating(false);
    }
  };

  useEffect(() => {
    if (auction?.title) {
      document.title = `${auction.title} | AuctionHouse`;
    }
    return () => {
      document.title = 'AuctionHouse | Premium Online Auctions';
    };
  }, [auction?.title]);

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50">
        <Navbar />
        <div className="flex justify-center items-center h-96">
          <div className="w-10 h-10 rounded-full border-4 border-indigo-600 border-t-transparent animate-spin" />
        </div>
      </div>
    );
  }

  if (!auction) {
    const isNetworkError = fetchError === 'network';
    return (
      <div className="min-h-screen bg-gray-50">
        <Navbar />
        <div className="flex flex-col justify-center items-center h-96 gap-4 px-4 text-center">
          <div className={`w-14 h-14 rounded-2xl flex items-center justify-center ${isNetworkError ? 'bg-amber-100 text-amber-600' : 'bg-gray-100 text-gray-500'}`}>
            {isNetworkError ? <AlertTriangle className="w-7 h-7" /> : <Package className="w-7 h-7" />}
          </div>
          <h2 className="text-2xl font-bold text-gray-900">
            {isNetworkError ? 'Unable to load auction' : 'Auction not found'}
          </h2>
          <p className="text-sm text-gray-500 max-w-md">
            {isNetworkError
              ? 'A network or server error occurred while loading this auction. Please try again.'
              : 'This auction may have been removed or the URL is invalid.'}
          </p>
          <div className="flex items-center gap-3">
            {isNetworkError && (
              <button
                onClick={() => {
                  setLoading(true);
                  setFetchError(null);
                  setReloadKey((k) => k + 1);
                }}
                className="btn-primary flex items-center gap-2"
              >
                <RefreshCw className="w-4 h-4" /> Retry
              </button>
            )}
            <Link href="/" className="btn-secondary">Browse auctions</Link>
            <button onClick={() => router.back()} className="btn-secondary">Go back</button>
          </div>
        </div>
      </div>
    );
  }

  const isSeller = user?.id === auction.creator?.id;
  const isWinner = user?.id === auction.winnerId;
  const images = auction.images?.length > 0 ? auction.images : [];

  return (
    <div className="min-h-screen bg-gray-50">
      <Navbar />

      {/* Delete confirm modal */}
      {showDeleteConfirm && (
        <div
          className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4 animate-fade-in"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-auction-modal-title"
          onKeyDown={(e) => {
            if (e.key === 'Escape') setShowDeleteConfirm(false);
          }}
        >
          <div className="card p-6 w-full max-w-sm">
            <h3 id="delete-auction-modal-title" className="text-lg font-bold text-gray-900 mb-2">Delete Auction</h3>
            <p className="text-sm text-gray-500 mb-5">Are you sure? This will permanently delete this auction. Auctions with existing bids cannot be deleted.</p>
            <div className="flex gap-3">
              <button type="button" onClick={() => setShowDeleteConfirm(false)} className="btn-secondary flex-1">Cancel</button>
              <button type="button" onClick={handleDelete} disabled={deletingAuction} className="flex-1 btn-primary bg-red-600 hover:bg-red-700 shadow-red-200">
                {deletingAuction ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <button onClick={() => router.back()} className="flex items-center text-gray-500 hover:text-indigo-600 mb-6 transition-colors text-sm font-medium">
          <ArrowLeft className="w-4 h-4 mr-1" /> Back to auctions
        </button>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Left: Images + Info */}
          <div className="lg:col-span-2 space-y-5">
            {/* Image gallery */}
            <div className="card overflow-hidden">
              {images.length > 0 ? (
                <div className="relative">
                  <div className="relative aspect-[16/10] overflow-hidden bg-gray-100">
                    {(() => {
                      const activeSrc = getImageUrl(images[activeImageIdx]);
                      if (!activeSrc) return null;
                      return isNextImageSafe(activeSrc) ? (
                        <Image
                          src={activeSrc}
                          alt={auction.title}
                          fill
                          className="object-contain"
                          sizes="(max-width: 768px) 100vw, 66vw"
                        />
                      ) : (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={activeSrc}
                          alt={auction.title}
                          className="w-full h-full object-contain"
                        />
                      );
                    })()}
                  </div>
                  {images.length > 1 && (
                    <>
                      <button type="button" aria-label="Previous image" onClick={() => setActiveImageIdx(i => Math.max(0, i - 1))} disabled={activeImageIdx === 0} className="absolute left-2 top-1/2 -translate-y-1/2 w-8 h-8 bg-white/90 rounded-full shadow flex items-center justify-center disabled:opacity-30 hover:bg-white transition-all">
                        <ChevronLeft className="w-4 h-4 text-gray-700" aria-hidden="true" />
                      </button>
                      <button type="button" aria-label="Next image" onClick={() => setActiveImageIdx(i => Math.min(images.length - 1, i + 1))} disabled={activeImageIdx === images.length - 1} className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 bg-white/90 rounded-full shadow flex items-center justify-center disabled:opacity-30 hover:bg-white transition-all">
                        <ChevronRight className="w-4 h-4 text-gray-700" aria-hidden="true" />
                      </button>
                      <div className="flex gap-1.5 p-3 overflow-x-auto bg-gray-50 border-t border-gray-100">
                        {images.map((img: string, i: number) => {
                          const thumbSrc = getImageUrl(img);
                          return (
                            <button
                              key={i}
                              type="button"
                              aria-label={`View image ${i + 1}`}
                              aria-current={i === activeImageIdx ? 'true' : undefined}
                              onClick={() => setActiveImageIdx(i)}
                              className={`relative flex-shrink-0 w-14 h-14 rounded-lg overflow-hidden border-2 transition-all ${i === activeImageIdx ? 'border-indigo-500' : 'border-transparent opacity-60 hover:opacity-100'}`}
                            >
                              {thumbSrc && (
                                isNextImageSafe(thumbSrc) ? (
                                  <Image src={thumbSrc} alt="" fill className="object-cover" sizes="56px" />
                                ) : (
                                  // eslint-disable-next-line @next/next/no-img-element
                                  <img src={thumbSrc} alt="" className="w-full h-full object-cover" />
                                )
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </>
                  )}
                </div>
              ) : (
                <div className="aspect-[16/10] flex items-center justify-center bg-gray-50">
                  <Package className="w-20 h-20 text-gray-200" />
                </div>
              )}
            </div>

            {/* Video */}
            {(() => {
              const safeEmbedUrl = getSafeVideoEmbedUrl(auction.videoUrl);
              if (!safeEmbedUrl) return null;
              return (
                <div className="card p-4">
                  <h3 className="text-sm font-semibold text-gray-900 flex items-center gap-2 mb-3">
                    <Video className="w-4 h-4 text-indigo-500" /> Product Video
                  </h3>
                  <div className="aspect-video rounded-xl overflow-hidden bg-black">
                    <iframe
                      src={safeEmbedUrl}
                      className="w-full h-full"
                      allowFullScreen
                      sandbox="allow-scripts allow-same-origin allow-presentation"
                      title="Product video"
                    />
                  </div>
                </div>
              );
            })()}

            {/* Details */}
            <div className="card p-6">
              <div className="flex flex-wrap gap-2 mb-3">
                <span className={`badge ${auction.status === 'active' ? 'badge-success' : auction.status === 'sold' ? 'badge-primary' : auction.status === 'pending' ? 'badge-warning' : 'badge-gray'}`}>
                  {auction.status === 'active' ? '● Live' : auction.status}
                </span>
                {auction.auctionType === 'manual' && (
                  <span className="badge badge-primary bg-purple-100 text-purple-700">Manual</span>
                )}
                {auction.condition && (
                  <span className="badge badge-gray capitalize">{auction.condition.replace('_', ' ')}</span>
                )}
                {auction.category && (
                  <span className="badge badge-primary">{auction.category.name}</span>
                )}
              </div>

              <h1 className="text-2xl font-extrabold text-gray-900 mb-3">{auction.title}</h1>

              {/* Seller actions (only visible to creator) */}
              {isSeller && (auction.status === 'active' || auction.status === 'pending') && (
                <div className="flex flex-wrap gap-2 mb-5 p-3 bg-indigo-50 rounded-xl border border-indigo-100">
                  <p className="text-xs text-indigo-700 font-medium w-full mb-1">Seller Actions</p>
                  <Link href={`/auctions/${id}/edit`} className="btn-secondary text-xs py-1.5 flex items-center gap-1">
                    <Edit2 className="w-3.5 h-3.5" /> Edit
                  </Link>
                  {auction.auctionType === 'manual' && (
                    <button onClick={handleManualEnd} disabled={endingAuction} className="btn-primary text-xs py-1.5 bg-green-600 shadow-green-200 hover:bg-green-700 flex items-center gap-1">
                      <StopCircle className="w-3.5 h-3.5" />
                      {endingAuction ? 'Ending...' : 'End Auction Now'}
                    </button>
                  )}
                  <button onClick={() => setShowDeleteConfirm(true)} className="btn-secondary text-xs py-1.5 text-red-600 border-red-200 hover:bg-red-50 flex items-center gap-1">
                    <Trash2 className="w-3.5 h-3.5" /> Delete
                  </button>
                </div>
              )}

              <p className="text-gray-600 leading-relaxed text-sm mb-5">{auction.description}</p>

              <div className="grid grid-cols-2 gap-3 text-sm">
                {auction.location && (
                  <div className="flex items-center gap-2 text-gray-500">
                    <MapPin className="w-4 h-4 text-gray-400 flex-shrink-0" />
                    <span>{auction.location}</span>
                  </div>
                )}
                {auction.shippingInfo && (
                  <div className="flex items-center gap-2 text-gray-500">
                    <Package className="w-4 h-4 text-gray-400 flex-shrink-0" />
                    <span>{auction.shippingInfo}</span>
                  </div>
                )}
                {auction.creator && (
                  <div className="flex items-center gap-2 col-span-2">
                    <span className="text-gray-400 text-xs">Seller:</span>
                    <Link href={`/profile/${auction.creator.id}`} className="flex items-center gap-1.5 text-indigo-600 hover:underline">
                      <img src={(auction.creator.avatarUrl && getImageUrl(auction.creator.avatarUrl)) || `https://ui-avatars.com/api/?name=${encodeURIComponent(auction.creator.name)}&size=20&background=6366f1&color=fff`} className="w-5 h-5 rounded-full object-cover" alt="" />
                      <span className="text-sm font-medium">{auction.creator.name}</span>
                    </Link>
                    {Number(auction.creator.sellerRating ?? 0) > 0 && (
                      <div className="flex items-center gap-1 text-yellow-500">
                        <Star className="w-3.5 h-3.5 fill-current" />
                        <span className="text-xs font-medium">{Number(auction.creator.sellerRating).toFixed(1)}</span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Bid History */}
            <div className="card overflow-hidden">
              <div className="px-6 py-4 border-b border-gray-100">
                <h3 className="font-bold text-gray-900">Bid History ({totalBids || bids.length})</h3>
              </div>
              {bids.length === 0 ? (
                <div className="py-10 text-center text-sm text-gray-400">No bids yet — be the first!</div>
              ) : (
                <div className="flex flex-col max-h-64 overflow-y-auto">
                  <ul className="divide-y divide-gray-100">
                    {bids.map((bid, i) => (
                      <li key={bid.id} className={`px-6 py-3 flex items-center justify-between ${i === 0 ? 'bg-green-50' : ''}`}>
                        <div className="flex items-center gap-2">
                          <img src={(bid.bidder?.avatarUrl && getImageUrl(bid.bidder.avatarUrl)) || `https://ui-avatars.com/api/?name=${encodeURIComponent(bid.bidder?.name || 'U')}&size=28&background=6366f1&color=fff`} className="w-7 h-7 rounded-full" alt="" />
                          <span className="text-sm text-gray-700 font-medium">{bid.bidder?.name || 'Anonymous'}</span>
                          {i === 0 && <span className="badge badge-success text-[9px]">Leading</span>}
                        </div>
                        <div className="text-right">
                          <p className="font-bold text-gray-900 text-sm">${Number(bid.amount).toLocaleString()}</p>
                          <p className="text-xs text-gray-400">{formatDistanceToNow(new Date(bid.createdAt), { addSuffix: true })}</p>
                        </div>
                      </li>
                    ))}
                  </ul>
                  {bids.length < totalBids && (
                    <div className="p-3 text-center border-t border-gray-100">
                      <button
                        onClick={loadMoreBids}
                        disabled={loadingMoreBids}
                        className="text-xs font-semibold text-indigo-600 hover:text-indigo-800 transition-colors bg-indigo-50 hover:bg-indigo-100 px-4 py-2 rounded-full disabled:opacity-50"
                      >
                        {loadingMoreBids ? 'Loading...' : 'Load More Bids'}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Chat Panel */}
            <div className="card overflow-hidden">
              <button
                type="button"
                aria-expanded={showChat}
                onClick={() => setShowChat(v => !v)}
                className="w-full px-6 py-4 flex items-center justify-between hover:bg-gray-50 transition-colors"
              >
                <span className="font-bold text-gray-900 flex items-center gap-2">
                  <MessageCircle className="w-4 h-4 text-indigo-500" aria-hidden="true" /> Auction Chat
                </span>
                {showChat ? <X className="w-4 h-4 text-gray-400" aria-hidden="true" /> : <ChevronRight className="w-4 h-4 text-gray-400" aria-hidden="true" />}
              </button>
              {showChat && (
                <div className="border-t border-gray-100">
                  <ChatPanel auctionId={id} user={user} />
                </div>
              )}
            </div>
          </div>

          {/* Right: Bid Panel */}
          <div className="space-y-4">
            {/* Price + Status */}
            <div className="card p-6 sticky top-20">
              <div className="text-center mb-5">
                <p className="text-xs text-gray-400 uppercase tracking-wider font-medium mb-1">
                  {auction.status === 'active'
                    ? 'Current Bid'
                    : auction.status === 'pending'
                      ? 'Starting Price'
                      : 'Final Price'}
                </p>
                <p className="text-4xl font-extrabold text-gray-900">
                  ${Number(auction.currentPrice).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                </p>
                {(auction.hasReservePrice ?? Boolean(auction.reservePrice)) && (
                  <p className={`text-xs mt-1.5 font-medium ${auction.isReserveMet ? 'text-green-600' : 'text-amber-600'}`}>
                    {auction.isReserveMet ? '✓ Reserve price met' : '⚠ Reserve price not met'}
                  </p>
                )}
              </div>

              {auction.status === 'active' && auction.auctionType !== 'manual' && (
                <div className="flex items-center justify-center gap-2 text-sm font-medium mb-5">
                  <CountdownTimer endTime={auction.endTime} />
                </div>
              )}
              {auction.status === 'active' && auction.auctionType === 'manual' && (
                <div className="flex items-center justify-center gap-2 text-xs font-semibold text-purple-700 bg-purple-50 rounded-full py-1.5 px-3 mb-5">
                  Seller closes manually
                </div>
              )}
              {auction.status === 'pending' && (
                <div className="flex flex-col items-center gap-1.5 bg-amber-50 border border-amber-200 rounded-xl py-2.5 px-3 mb-5 text-center">
                  <span className="text-xs font-semibold text-amber-800">Bidding starts in</span>
                  <CountdownTimer endTime={auction.startTime} className="text-sm text-amber-900" />
                </div>
              )}

              {auction.status === 'sold' && isWinner && (
                <div className="mb-5 space-y-3">
                  {auction.paymentStatus === 'paid' ? (
                    <div className="bg-green-50 border border-green-200 rounded-xl p-4 text-center">
                      <div className="flex items-center justify-center gap-2 mb-1">
                        <CheckCircle2 className="w-5 h-5 text-green-600" />
                        <p className="text-lg font-bold text-green-700">Payment Confirmed</p>
                      </div>
                      <p className="text-sm text-green-600">Thank you! The seller has been notified.</p>
                    </div>
                  ) : (
                    <div className="bg-amber-50 border border-amber-200 rounded-xl p-4">
                      <div className="flex items-center gap-2 mb-2">
                        <Trophy className="w-5 h-5 text-amber-600" />
                        <p className="font-bold text-amber-800">🏆 You Won!</p>
                      </div>
                      <p className="text-sm text-amber-700 mb-4">
                        Congratulations! Please confirm your payment to complete the transaction.
                      </p>
                      <button
                        onClick={handleMarkAsPaid}
                        disabled={paymentLoading}
                        className="btn-primary w-full flex items-center justify-center gap-2 py-3"
                      >
                        {paymentLoading ? (
                          <>
                            <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                            Processing...
                          </>
                        ) : (
                          <>
                            <CreditCard className="w-4 h-4" />
                            Complete Payment
                          </>
                        )}
                      </button>
                    </div>
                  )}

                  {/* Rating / Review the seller */}
                  {ratingSubmitted || userRating ? (
                    <div className="bg-indigo-50 border border-indigo-200 rounded-xl p-3 text-center">
                      <div className="flex items-center justify-center gap-1 text-yellow-500 mb-1">
                        {[1, 2, 3, 4, 5].map((s) => (
                          <Star
                            key={s}
                            className={`w-4 h-4 ${
                              s <= (userRating?.stars || ratingStars)
                                ? 'fill-yellow-400 text-yellow-400'
                                : 'text-gray-300'
                            }`}
                          />
                        ))}
                      </div>
                      <p className="text-xs font-semibold text-indigo-900">
                        Your seller review has been submitted!
                      </p>
                      {userRating?.comment && (
                        <p className="text-xs text-gray-600 mt-1 italic">
                          &ldquo;{userRating.comment}&rdquo;
                        </p>
                      )}
                    </div>
                  ) : (
                    <form
                      onSubmit={handleRatingSubmit}
                      className="bg-white border border-gray-200 rounded-xl p-3 space-y-2.5"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-gray-800">Rate the Seller</span>
                        <div className="flex items-center gap-0.5">
                          {[1, 2, 3, 4, 5].map((s) => (
                            <button
                              key={s}
                              type="button"
                              aria-label={`Rate ${s} star${s > 1 ? 's' : ''}`}
                              aria-pressed={s <= ratingStars}
                              onClick={() => setRatingStars(s)}
                              className="p-0.5 hover:scale-110 transition-transform"
                            >
                              <Star
                                aria-hidden="true"
                                className={`w-4 h-4 ${
                                  s <= ratingStars
                                    ? 'fill-yellow-400 text-yellow-400'
                                    : 'text-gray-300'
                                }`}
                              />
                            </button>
                          ))}
                        </div>
                      </div>
                      <textarea
                        value={ratingComment}
                        onChange={(e) => setRatingComment(e.target.value)}
                        placeholder="Write a review for the seller (optional)..."
                        rows={2}
                        className="input-field text-xs py-1.5 resize-none w-full"
                      />
                      <button
                        type="submit"
                        disabled={submittingRating}
                        className="btn-secondary w-full text-xs py-1.5 flex items-center justify-center gap-1"
                      >
                        {submittingRating ? 'Submitting...' : 'Submit Review'}
                      </button>
                    </form>
                  )}
                </div>
              )}

              {auction.status === 'sold' && isSeller && (
                <div className="mb-5">
                  {auction.paymentStatus === 'paid' ? (
                    <div className="bg-green-50 border border-green-200 rounded-xl p-4 text-center">
                      <div className="flex items-center justify-center gap-2 mb-1">
                        <CheckCircle2 className="w-5 h-5 text-green-600" />
                        <p className="text-lg font-bold text-green-700">Payment Received</p>
                      </div>
                      <p className="text-sm text-green-600">
                        The winning bidder has confirmed payment.
                      </p>
                    </div>
                  ) : (
                    <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-center">
                      <div className="flex items-center justify-center gap-2 mb-1">
                        <Clock className="w-5 h-5 text-amber-600" />
                        <p className="font-bold text-amber-800">Awaiting Buyer Payment</p>
                      </div>
                      <p className="text-sm text-amber-700">
                        This status will update automatically once the winner confirms payment.
                      </p>
                    </div>
                  )}
                </div>
              )}

              {auction.status === 'active' && !isSeller && (() => {
                const isOpeningBid = bids.length === 0 && totalBids === 0;
                const minBidAmount = isOpeningBid
                  ? Number(auction.currentPrice)
                  : Number(auction.currentPrice) + Number(auction.minBidIncrement || 1);
                const buyNowPrice =
                  auction.buyNowPrice !== null && auction.buyNowPrice !== undefined
                    ? Number(auction.buyNowPrice)
                    : null;
                const canBuyNow =
                  buyNowPrice !== null && Number(auction.currentPrice) < buyNowPrice;

                return (
                  <form onSubmit={handlePlaceBid} className="space-y-3">
                    <div className="grid grid-cols-2 gap-1 p-1 bg-gray-100 rounded-lg text-xs font-semibold">
                      <button
                        type="button"
                        onClick={() => setBidMode('single')}
                        aria-pressed={bidMode === 'single'}
                        className={`py-1.5 rounded-md transition-colors ${
                          bidMode === 'single'
                            ? 'bg-white text-gray-900 shadow-sm'
                            : 'text-gray-500 hover:text-gray-700'
                        }`}
                      >
                        Single Bid
                      </button>
                      <button
                        type="button"
                        onClick={() => setBidMode('proxy')}
                        aria-pressed={bidMode === 'proxy'}
                        className={`py-1.5 rounded-md transition-colors ${
                          bidMode === 'proxy'
                            ? 'bg-white text-indigo-700 shadow-sm'
                            : 'text-gray-500 hover:text-gray-700'
                        }`}
                      >
                        Auto-Bid (Max)
                      </button>
                    </div>
                    {myProxyBid && (
                      <div
                        className={`px-3 py-2 rounded-lg border text-xs ${
                          myProxyBid.isLeading
                            ? 'bg-green-50 border-green-200 text-green-800'
                            : 'bg-amber-50 border-amber-200 text-amber-800'
                        }`}
                      >
                        <span className="font-semibold">
                          Your auto-bid max: ${Number(myProxyBid.maxAmount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </span>
                        <span className="ml-1.5">
                          — {myProxyBid.isLeading ? 'Leading' : 'Outbid (raise max to take the lead)'}
                        </span>
                      </div>
                    )}
                    {error && (
                      <div role="alert" className="bg-red-50 border border-red-200 text-red-600 text-xs px-3 py-2 rounded-lg flex items-start gap-1.5">
                        {error}
                      </div>
                    )}
                    <div>
                      <label htmlFor="bid-amount-input" className="block text-xs font-medium text-gray-700 mb-1.5">
                        {bidMode === 'proxy' ? 'Your secret max auto-bid ($)' : 'Your bid ($)'}
                      </label>
                      <div className="relative">
                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 text-sm font-medium">$</span>
                        <input
                          id="bid-amount-input"
                          type="number"
                          min={bidMode === 'proxy' && myProxyBid?.isLeading ? (Number(auction.currentPrice) + 0.01).toFixed(2) : minBidAmount.toFixed(2)}
                          step="0.01"
                          value={bidAmount}
                          onChange={e => setBidAmount(e.target.value)}
                          required
                          className="input-field pl-7 text-lg font-bold"
                          placeholder={`Min: $${minBidAmount.toFixed(2)}`}
                          suppressHydrationWarning
                        />
                      </div>
                      <p className="text-xs text-gray-400 mt-1">
                        {bidMode === 'proxy'
                          ? 'We automatically bid just enough to keep you ahead up to your secret max.'
                          : isOpeningBid
                            ? `Opening bid starts at: $${minBidAmount.toFixed(2)}`
                            : `Min. increment: $${Number(auction.minBidIncrement || 1).toFixed(2)}`}
                      </p>
                    </div>
                    <button
                      type="submit"
                      disabled={bidLoading || buyNowLoading}
                      className="btn-primary w-full py-3.5 text-base"
                    >
                      {bidLoading ? (
                        <span className="flex items-center gap-2">
                          <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                          {bidMode === 'proxy' ? 'Saving auto-bid...' : 'Placing bid...'}
                        </span>
                      ) : bidMode === 'proxy' ? (
                        'Set Max Auto-Bid'
                      ) : (
                        '⚡ Place Bid'
                      )}
                    </button>
                    {canBuyNow && (
                      <button
                        type="button"
                        onClick={handleBuyNow}
                        disabled={buyNowLoading || bidLoading}
                        className="w-full py-3 rounded-xl font-semibold text-sm bg-emerald-600 hover:bg-emerald-700 text-white transition-colors disabled:opacity-50"
                      >
                        {buyNowLoading
                          ? 'Completing purchase...'
                          : `Buy It Now for $${buyNowPrice.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                      </button>
                    )}
                  </form>
                );
              })()}

              {auction.status === 'active' && (
                <button
                  onClick={toggleWatchlist}
                  className={`w-full mt-3 btn-secondary flex items-center justify-center gap-2 ${isWatchlisted ? 'text-red-600 border-red-200' : ''}`}
                >
                  <Heart className={`w-4 h-4 ${isWatchlisted ? 'fill-red-500 text-red-500' : ''}`} />
                  {isWatchlisted ? 'Remove from Watchlist' : 'Add to Watchlist'}
                </button>
              )}

              <div className="mt-4 pt-4 border-t border-gray-100 flex items-center gap-2 text-xs text-gray-400">
                <ShieldCheck className="w-4 h-4 text-green-500 flex-shrink-0" />
                Buyer protection applies to this auction
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
