"use client";

import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import { api } from '@/lib/api';
import Navbar from '@/components/Navbar';
import Link from 'next/link';
import Image from 'next/image';
import CountdownTimer from '@/components/CountdownTimer';
import toast from 'react-hot-toast';
import { Heart, Tag, ArrowRight, Trash2 } from 'lucide-react';
import { getImageUrl, isNextImageSafe } from '@/lib/media';
import type { Auction } from '@/lib/types';

export default function WatchlistPage() {
  const { user, loading: authLoading } = useAuth();
  const router = useRouter();
  const [items, setItems] = useState<Auction[]>([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);

  useEffect(() => {
    if (!authLoading && !user) router.push('/login');
  }, [user, authLoading, router]);

  const fetchWatchlist = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const res = await api.get(`/watchlist?page=${page}&limit=12`);
      setItems(Array.isArray(res.data?.data) ? res.data.data : []);
      setTotalPages(res.data?.totalPages || 1);
      setTotal(res.data?.total || 0);
    } catch {
      toast.error('Failed to load watchlist');
    } finally {
      setLoading(false);
    }
  }, [user, page]);

  useEffect(() => {
    fetchWatchlist();
  }, [fetchWatchlist]);

  const handleRemove = async (auctionId: string) => {
    try {
      await api.delete(`/watchlist/${auctionId}`);
      setItems((prev) => prev.filter((a) => a.id !== auctionId));
      setTotal((t) => Math.max(0, t - 1));
      toast.success('Removed from watchlist');
    } catch {
      toast.error('Failed to remove from watchlist');
    }
  };

  if (authLoading || !user) return null;

  return (
    <div className="min-h-screen bg-gray-50">
      <Navbar />
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="flex items-center justify-between mb-8">
          <div>
            <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
              <Heart className="w-6 h-6 text-red-500 fill-red-500" />
              My Watchlist
            </h1>
            <p className="text-sm text-gray-500 mt-1">
              {total} saved auction{total !== 1 ? 's' : ''}
            </p>
          </div>
          <Link href="/" className="btn-secondary text-sm">
            Browse Auctions
          </Link>
        </div>

        {loading ? (
          <div className="flex justify-center items-center py-24">
            <div className="w-10 h-10 rounded-full border-4 border-indigo-600 border-t-transparent animate-spin" />
          </div>
        ) : items.length === 0 ? (
          <div className="card text-center py-20 px-4">
            <Heart className="w-12 h-12 text-gray-200 mx-auto mb-3" />
            <h2 className="text-lg font-semibold text-gray-900 mb-1">Your watchlist is empty</h2>
            <p className="text-sm text-gray-500 mb-6">
              Save auctions you want to keep an eye on and track them here.
            </p>
            <Link href="/" className="btn-primary inline-flex">
              Explore Live Auctions
            </Link>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
              {items.map((auction) => (
                <div key={auction.id} className="card overflow-hidden flex flex-col">
                  <div className="relative aspect-[4/3] bg-gray-100">
                    {(() => {
                      const imgSrc = auction.images?.length > 0 ? getImageUrl(auction.images[0]) : '';
                      if (!imgSrc) {
                        return (
                          <div className="w-full h-full flex items-center justify-center">
                            <Tag className="w-10 h-10 text-gray-300" />
                          </div>
                        );
                      }
                      return isNextImageSafe(imgSrc) ? (
                        <Image
                          src={imgSrc}
                          alt={auction.title}
                          fill
                          className="object-cover"
                          sizes="(max-width: 768px) 100vw, (max-width: 1200px) 50vw, 25vw"
                        />
                      ) : (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={imgSrc}
                          alt={auction.title}
                          className="w-full h-full object-cover"
                        />
                      );
                    })()}
                    <button
                      type="button"
                      onClick={() => handleRemove(auction.id)}
                      title="Remove from watchlist"
                      aria-label={`Remove ${auction.title} from watchlist`}
                      className="absolute top-3 right-3 bg-white/90 hover:bg-white text-red-500 p-2 rounded-full shadow-sm transition-colors"
                    >
                      <Trash2 className="w-4 h-4" aria-hidden="true" />
                    </button>
                    {auction.status === 'active' && auction.auctionType !== 'manual' && (
                      <div className="absolute top-3 left-3 bg-white/95 px-2.5 py-1 rounded-full text-xs shadow-sm">
                        <CountdownTimer endTime={auction.endTime} />
                      </div>
                    )}
                  </div>
                  <div className="p-4 flex flex-col flex-grow">
                    <h3 className="font-semibold text-gray-900 text-base mb-1 line-clamp-1">
                      {auction.title}
                    </h3>
                    <p className="text-xs text-gray-400 mb-3">
                      {auction.creator?.name ? `by ${auction.creator.name}` : ''}
                    </p>
                    <div className="mt-auto flex items-center justify-between pt-3 border-t border-gray-100">
                      <div>
                        <p className="text-[10px] text-gray-400 uppercase font-medium">Current Bid</p>
                        <p className="font-bold text-lg text-gray-900">
                          ${Number(auction.currentPrice).toFixed(2)}
                        </p>
                      </div>
                      <Link
                        href={`/auctions/${auction.id}`}
                        className="flex items-center gap-1 text-xs font-semibold text-indigo-600 bg-indigo-50 hover:bg-indigo-100 px-3 py-2 rounded-lg"
                      >
                        View <ArrowRight className="w-3.5 h-3.5" />
                      </Link>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {totalPages > 1 && (
              <div className="mt-10 flex justify-center items-center gap-3">
                <button
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  disabled={page === 1}
                  className="btn-secondary text-sm py-2 px-4 disabled:opacity-40"
                >
                  Previous
                </button>
                <span className="text-sm text-gray-600">
                  Page {page} of {totalPages}
                </span>
                <button
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  disabled={page === totalPages}
                  className="btn-secondary text-sm py-2 px-4 disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}
