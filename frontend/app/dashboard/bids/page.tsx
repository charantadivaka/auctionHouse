"use client";

import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import { api, getApiErrorMessage } from '@/lib/api';
import Navbar from '@/components/Navbar';
import Link from 'next/link';
import toast from 'react-hot-toast';
import { Activity, ArrowLeft, Gavel, ExternalLink, AlertTriangle, RefreshCw } from 'lucide-react';
import { getBidStatusBadge } from '@/lib/bid-status';
import type { Bid } from '@/lib/types';

export default function MyBidsPage() {
  const { user, loading: authLoading } = useAuth();
  const router = useRouter();
  const [bids, setBids] = useState<Bid[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);

  useEffect(() => {
    if (!authLoading && !user) {
      router.push('/login');
    }
  }, [user, authLoading, router]);

  const fetchBids = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setLoadError(null);
    try {
      const res = await api.get(`/bids/me?page=${page}&limit=15`);
      setBids(res.data.data || []);
      setTotalPages(res.data.totalPages || 1);
      setTotal(res.data.total || 0);
    } catch (err) {
      console.error('Failed to load bids', err);
      const msg = getApiErrorMessage(err, 'Failed to load your bid history');
      setLoadError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, [user, page]);

  useEffect(() => {
    fetchBids();
  }, [fetchBids]);

  if (authLoading || !user) {
    return (
      <div className="min-h-screen bg-gray-50">
        <Navbar />
        <div className="flex justify-center items-center h-96">
          <div className="w-10 h-10 rounded-full border-4 border-indigo-600 border-t-transparent animate-spin" />
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50">
      <Navbar />
      <main className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="mb-6">
          <Link
            href="/dashboard"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-gray-500 hover:text-gray-700 mb-4 transition-colors"
          >
            <ArrowLeft className="w-4 h-4" /> Back to Dashboard
          </Link>
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
                <Gavel className="w-6 h-6 text-indigo-600" />
                My Bids History
              </h1>
              <p className="text-sm text-gray-500 mt-1">
                All bids you have placed across live and ended auctions ({total} total)
              </p>
            </div>
            <Link href="/" className="btn-secondary text-sm">
              Browse Auctions
            </Link>
          </div>
        </div>

        <div className="card overflow-hidden">
          {loading ? (
            <div className="flex justify-center items-center py-20">
              <div className="w-8 h-8 rounded-full border-4 border-indigo-600 border-t-transparent animate-spin" />
            </div>
          ) : loadError ? (
            <div role="alert" className="flex flex-col items-center py-16 px-4 text-center">
              <AlertTriangle className="w-10 h-10 mb-3 text-amber-500" aria-hidden="true" />
              <p className="text-base font-medium text-gray-800">Could not load your bid history</p>
              <p className="text-sm text-gray-500 mt-1">{loadError}</p>
              <button
                type="button"
                onClick={fetchBids}
                className="mt-4 btn-secondary text-sm flex items-center gap-1.5"
              >
                <RefreshCw className="w-4 h-4" aria-hidden="true" /> Retry
              </button>
            </div>
          ) : bids.length === 0 ? (
            <div className="flex flex-col items-center py-16 text-center text-gray-400">
              <Activity className="w-12 h-12 mb-3 text-gray-200" />
              <p className="text-base font-medium text-gray-700">No bids placed yet</p>
              <p className="text-sm text-gray-400 mt-1">Explore auctions to place your first bid</p>
              <Link href="/" className="mt-4 btn-primary text-sm">
                Explore Live Auctions
              </Link>
            </div>
          ) : (
            <>
              <ul className="divide-y divide-gray-100">
                {bids.map((bid) => {
                  const badge = getBidStatusBadge(bid, user.id);
                  return (
                    <li key={bid.id} className="p-5 flex items-center justify-between gap-4 hover:bg-gray-50 transition-colors">
                      <div className="flex-1 min-w-0">
                        {bid.auction?.id ? (
                          <Link
                            href={`/auctions/${bid.auction.id}`}
                            className="font-semibold text-gray-900 hover:text-indigo-600 transition-colors text-base line-clamp-1"
                          >
                            {bid.auction.title || 'Auction'}
                          </Link>
                        ) : (
                          <span className="font-semibold text-gray-700 text-base line-clamp-1">
                            {bid.auction?.title || 'Unavailable auction'}
                          </span>
                        )}
                        <div className="flex items-center gap-3 text-xs text-gray-400 mt-1">
                          <span>Bid Amount: <strong className="text-gray-800 font-semibold">${Number(bid.amount).toFixed(2)}</strong></span>
                          <span>•</span>
                          <span>Placed: {new Date(bid.createdAt).toLocaleDateString()} {new Date(bid.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-3 flex-shrink-0">
                        <span className={`badge ${badge.className}`}>
                          {badge.label}
                        </span>
                        {bid.auction?.id && (
                          <Link
                            href={`/auctions/${bid.auction.id}`}
                            className="p-2 text-gray-400 hover:text-indigo-600 rounded-lg hover:bg-gray-100 transition-colors"
                            aria-label={`View ${bid.auction.title || 'auction'}`}
                            title="View Auction"
                          >
                            <ExternalLink className="w-4 h-4" />
                          </Link>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>

              {totalPages > 1 && (
                <div className="px-6 py-4 border-t border-gray-100 flex items-center justify-between">
                  <button
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    disabled={page === 1}
                    className="btn-secondary text-xs px-3 py-1.5 disabled:opacity-40"
                  >
                    Previous
                  </button>
                  <span className="text-xs text-gray-500 font-medium">
                    Page {page} of {totalPages}
                  </span>
                  <button
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    disabled={page === totalPages}
                    className="btn-secondary text-xs px-3 py-1.5 disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </main>
    </div>
  );
}
