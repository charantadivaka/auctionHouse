"use client";

import { useState, useEffect, useCallback } from 'react';
import { useParams } from 'next/navigation';
import { api, getApiErrorMessage } from '@/lib/api';
import Navbar from '@/components/Navbar';
import { useAuth } from '@/context/AuthContext';
import Link from 'next/link';
import toast from 'react-hot-toast';
import { Star, MapPin, Calendar, Users, UserPlus, UserMinus, Edit2, Package, Tag, AlertTriangle, RefreshCw } from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';
import Image from 'next/image';
import { getImageUrl, isNextImageSafe } from '@/lib/media';
import type { Auction, RatingItem, UserProfile } from '@/lib/types';

function StarRating({ stars, size = 'sm' }: { stars: number; size?: 'sm' | 'md' }) {
  const sz = size === 'md' ? 'w-5 h-5' : 'w-4 h-4';
  return (
    <div className="flex items-center gap-0.5">
      {[1, 2, 3, 4, 5].map(i => (
        <Star key={i} className={`${sz} ${i <= stars ? 'text-yellow-400 fill-yellow-400' : 'text-gray-200 fill-gray-200'}`} />
      ))}
    </div>
  );
}

function EditProfileModal({ profile, onClose, onSaved }: { profile: any; onClose: () => void; onSaved: (p: any) => void }) {
  const [form, setForm] = useState({
    name: profile.name || '',
    bio: profile.bio || '',
    location: profile.location || '',
    avatarUrl: profile.avatarUrl || '',
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [previewFailed, setPreviewFailed] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const trimmedAvatar = form.avatarUrl.trim();
      const res = await api.patch('/users/me', {
        name: form.name.trim(),
        bio: form.bio,
        location: form.location,
        avatarUrl: trimmedAvatar === '' ? null : trimmedAvatar,
      });
      await onSaved(res.data);
      onClose();
    } catch (err: any) {
      setError(getApiErrorMessage(err, 'Failed to update profile'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4 animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-labelledby="edit-profile-modal-title"
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
    >
      <div className="card w-full max-w-md p-6 animate-fade-in">
        <h2 id="edit-profile-modal-title" className="text-xl font-bold text-gray-900 mb-5">Edit Profile</h2>
        {error && <p role="alert" className="text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2 mb-4">{error}</p>}
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="profile-name-input" className="block text-sm font-medium text-gray-700 mb-1">Display Name</label>
            <input id="profile-name-input" required minLength={2} maxLength={60} value={form.name} onChange={e => setForm(f => ({...f, name: e.target.value}))} className="input-field" />
          </div>
          <div>
            <label htmlFor="profile-bio-input" className="block text-sm font-medium text-gray-700 mb-1">Bio</label>
            <textarea id="profile-bio-input" maxLength={500} value={form.bio} onChange={e => setForm(f => ({...f, bio: e.target.value}))} rows={3} className="input-field resize-none" placeholder="Tell others about yourself..." />
          </div>
          <div>
            <label htmlFor="profile-location-input" className="block text-sm font-medium text-gray-700 mb-1">Location</label>
            <input id="profile-location-input" maxLength={100} value={form.location} onChange={e => setForm(f => ({...f, location: e.target.value}))} className="input-field" placeholder="e.g. New York, USA" />
          </div>
          <div>
            <label htmlFor="profile-avatar-input" className="block text-sm font-medium text-gray-700 mb-1">Avatar URL</label>
            <input
              id="profile-avatar-input"
              maxLength={500}
              value={form.avatarUrl}
              onChange={e => {
                setPreviewFailed(false);
                setForm(f => ({...f, avatarUrl: e.target.value}));
              }}
              className="input-field"
              placeholder="https://..."
            />
            {form.avatarUrl && !previewFailed && (
              <img
                src={getImageUrl(form.avatarUrl)}
                alt="Preview"
                className="w-12 h-12 rounded-full mt-2 object-cover"
                onError={() => setPreviewFailed(true)}
              />
            )}
          </div>
          <div className="flex gap-3 pt-2">
            <button type="button" onClick={onClose} className="btn-secondary flex-1">Cancel</button>
            <button type="submit" disabled={loading} className="btn-primary flex-1">
              {loading ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

type Tab = 'reviews' | 'auctions';

export default function Profile() {
  const params = useParams();
  const id = params.id as string;
  const { user: currentUser, refreshUser } = useAuth();

  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [ratings, setRatings] = useState<RatingItem[]>([]);
  const [ratingsPage, setRatingsPage] = useState(1);
  const [ratingsTotal, setRatingsTotal] = useState(0);
  const [auctions, setAuctions] = useState<Auction[]>([]);
  const [auctionsPage, setAuctionsPage] = useState(1);
  const [auctionsTotal, setAuctionsTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState<'not_found' | 'network' | null>(null);
  const [activeTab, setActiveTab] = useState<Tab>('auctions');
  const [isFollowing, setIsFollowing] = useState(false);
  const [followLoading, setFollowLoading] = useState(false);
  const [loadingMoreAuctions, setLoadingMoreAuctions] = useState(false);
  const [loadingMoreRatings, setLoadingMoreRatings] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);

  const isOwnProfile = currentUser?.id === id;

  const fetchProfile = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setFetchError(null);
    try {
      const [profileRes, ratingsRes, auctionsRes] = await Promise.all([
        api.get(`/users/${id}`),
        api.get(`/ratings/seller/${id}?page=1&limit=10`),
        api.get(`/users/${id}/auctions?page=1&limit=9`),
      ]);
      setProfile(profileRes.data);
      setRatings(ratingsRes.data.data || []);
      setRatingsTotal(ratingsRes.data.total ?? (ratingsRes.data.data?.length || 0));
      setRatingsPage(1);
      setAuctions(auctionsRes.data.data || []);
      setAuctionsTotal(auctionsRes.data.total ?? (auctionsRes.data.data?.length || 0));
      setAuctionsPage(1);

      if (currentUser && currentUser.id !== id) {
        const followRes = await api.get(`/users/${id}/is-following`).catch(() => ({ data: { isFollowing: false } }));
        setIsFollowing(followRes.data.isFollowing);
      }
    } catch (err: any) {
      console.error('Failed to load profile', err);
      const status = err?.response?.status;
      setFetchError(status === 404 || status === 400 ? 'not_found' : 'network');
    } finally {
      setLoading(false);
    }
  }, [id, currentUser]);

  useEffect(() => {
    fetchProfile();
  }, [fetchProfile]);

  useEffect(() => {
    if (profile?.name) {
      document.title = `${profile.name} | AuctionHouse`;
    }
    return () => {
      document.title = 'AuctionHouse | Premium Online Auctions';
    };
  }, [profile?.name]);

  const handleLoadMoreAuctions = async () => {
    if (loadingMoreAuctions) return;
    setLoadingMoreAuctions(true);
    try {
      const nextPage = auctionsPage + 1;
      const res = await api.get(`/users/${id}/auctions?page=${nextPage}&limit=9`);
      setAuctions(prev => [...prev, ...(res.data.data || [])]);
      setAuctionsPage(nextPage);
    } catch {
      toast.error('Failed to load more auctions');
    } finally {
      setLoadingMoreAuctions(false);
    }
  };

  const handleLoadMoreRatings = async () => {
    if (loadingMoreRatings) return;
    setLoadingMoreRatings(true);
    try {
      const nextPage = ratingsPage + 1;
      const res = await api.get(`/ratings/seller/${id}?page=${nextPage}&limit=10`);
      setRatings(prev => [...prev, ...(res.data.data || [])]);
      setRatingsPage(nextPage);
    } catch {
      toast.error('Failed to load more reviews');
    } finally {
      setLoadingMoreRatings(false);
    }
  };

  const handleFollow = async () => {
    if (!currentUser) return;
    setFollowLoading(true);
    try {
      if (isFollowing) {
        await api.delete(`/users/${id}/follow`);
        setIsFollowing(false);
        setProfile((p: any) => ({ ...p, followersCount: Math.max(0, p.followersCount - 1) }));
      } else {
        await api.post(`/users/${id}/follow`);
        setIsFollowing(true);
        setProfile((p: any) => ({ ...p, followersCount: p.followersCount + 1 }));
      }
    } catch (e: any) {
      toast.error(getApiErrorMessage(e, 'Failed to update follow status'));
    } finally {
      setFollowLoading(false);
    }
  };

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

  if (!profile) {
    const isNetworkError = fetchError === 'network';
    return (
      <div className="min-h-screen bg-gray-50">
        <Navbar />
        <div className="flex flex-col justify-center items-center h-96 gap-4 px-4 text-center">
          {isNetworkError && <AlertTriangle className="w-12 h-12 text-amber-500" />}
          <h2 className="text-2xl font-bold text-gray-900">
            {isNetworkError ? 'Unable to load profile' : 'User not found'}
          </h2>
          <p className="text-sm text-gray-500">
            {isNetworkError
              ? 'A server or network error occurred. Please try again.'
              : 'This user account may not exist.'}
          </p>
          <div className="flex gap-3">
            {isNetworkError && (
              <button onClick={fetchProfile} className="btn-primary flex items-center gap-2">
                <RefreshCw className="w-4 h-4" /> Retry
              </button>
            )}
            <Link href="/" className="btn-secondary">Go Home</Link>
          </div>
        </div>
      </div>
    );
  }

  const tabs: { id: Tab; label: string; count: number }[] = [
    { id: 'auctions', label: 'Auctions', count: auctionsTotal },
    { id: 'reviews', label: 'Reviews', count: ratingsTotal },
  ];

  return (
    <div className="min-h-screen bg-gray-50">
      <Navbar />
      {showEditModal && (
        <EditProfileModal
          profile={profile}
          onClose={() => setShowEditModal(false)}
          onSaved={async (updated) => {
            setProfile((p: any) => ({ ...p, ...updated }));
            await refreshUser();
            toast.success('Profile updated');
          }}
        />
      )}

      <main className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {/* Cover + Avatar */}
        <div className="card overflow-hidden mb-6">
          <div className="h-40 bg-gradient-to-r from-indigo-500 via-purple-500 to-pink-500 relative">
            <div className="absolute inset-0 opacity-20">
              <div className="absolute top-0 left-0 w-full h-full bg-gradient-to-br from-white/10 to-transparent" />
            </div>
          </div>

          <div className="px-6 pb-6">
            {/* Avatar row — pulls up into the banner */}
            <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 mb-4">
              <div className="flex flex-col sm:flex-row sm:items-end gap-4">
                <img
                  src={getImageUrl(profile.avatarUrl) || `https://ui-avatars.com/api/?name=${encodeURIComponent(profile.name)}&size=128&background=6366f1&color=fff`}
                  alt={profile.name}
                  className="w-24 h-24 rounded-2xl border-4 border-white shadow-lg object-cover bg-white flex-shrink-0 -mt-12 relative z-10"
                />
                {/* Name block — sits below banner, never overlapping it */}
                <div className="mt-2 sm:mt-0 min-w-0">
                  <h1 className="text-2xl font-bold text-gray-900 truncate">{profile.name}</h1>
                  <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                    <StarRating stars={Math.round(Number(profile.sellerRating))} />
                    <span className="text-sm text-gray-500">
                      {Number(profile.sellerRating ?? 0) > 0 ? `${Number(profile.sellerRating).toFixed(1)} (${profile.totalRatingsCount ?? 0})` : 'No ratings'}
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex gap-2 flex-shrink-0 mt-2 sm:mt-4">
                {isOwnProfile ? (
                  <button onClick={() => setShowEditModal(true)} className="btn-secondary flex items-center gap-1.5 text-sm">
                    <Edit2 className="w-4 h-4" /> Edit Profile
                  </button>
                ) : currentUser && (
                  <button
                    onClick={handleFollow}
                    disabled={followLoading}
                    className={isFollowing ? 'btn-secondary flex items-center gap-1.5 text-sm' : 'btn-primary flex items-center gap-1.5 text-sm'}
                  >
                    {isFollowing ? <UserMinus className="w-4 h-4" /> : <UserPlus className="w-4 h-4" />}
                    {followLoading ? '...' : isFollowing ? 'Unfollow' : 'Follow'}
                  </button>
                )}
              </div>
            </div>

            {/* Bio + meta */}
            <p className="text-gray-600 text-sm mb-4 max-w-2xl">
              {profile.bio || <span className="text-gray-400 italic">No bio provided.</span>}
            </p>

            <div className="flex flex-wrap gap-5 text-sm text-gray-500 mb-4">
              {profile.location && (
                <span className="flex items-center gap-1.5"><MapPin className="w-4 h-4 text-gray-400" /> {profile.location}</span>
              )}
              {profile.createdAt && (
                <span className="flex items-center gap-1.5">
                  <Calendar className="w-4 h-4 text-gray-400" />
                  Joined {new Date(profile.createdAt).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}
                </span>
              )}
              <span className="flex items-center gap-1.5">
                <Users className="w-4 h-4 text-gray-400" />
                {profile.followersCount || 0} followers · {profile.followingCount || 0} following
              </span>
            </div>

            {/* Stat mini cards */}
            <div className="grid grid-cols-3 gap-3">
              {[
                { label: 'Auctions', value: auctionsTotal },
                { label: 'Rating', value: Number(profile.sellerRating ?? 0) > 0 ? `${Number(profile.sellerRating).toFixed(1)}★` : 'N/A' },
                { label: 'Reviews', value: profile.totalRatingsCount || ratingsTotal },
              ].map(s => (
                <div key={s.label} className="bg-gray-50 rounded-xl p-3 text-center border border-gray-100">
                  <p className="text-xl font-bold text-gray-900">{s.value}</p>
                  <p className="text-xs text-gray-500 mt-0.5">{s.label}</p>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Tabs */}
        <div className="flex gap-1 bg-white border border-gray-200 rounded-xl p-1 mb-6 w-fit">
          {tabs.map(tab => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
                activeTab === tab.id ? 'bg-indigo-600 text-white shadow-sm' : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              {tab.label} ({tab.count})
            </button>
          ))}
        </div>

        {/* Tab content */}
        {activeTab === 'auctions' && (
          <div>
            {auctions.length === 0 ? (
              <div className="card flex flex-col items-center py-16 text-center">
                <Package className="w-12 h-12 text-gray-200 mb-3" />
                <p className="text-gray-500">No auctions listed yet.</p>
              </div>
            ) : (
              <div className="space-y-6">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
                  {auctions.map(auction => (
                    <Link key={auction.id} href={`/auctions/${auction.id}`} className="card group hover:shadow-lg hover:-translate-y-0.5 transition-all overflow-hidden flex flex-col">
                      <div className="relative aspect-[16/9] bg-gray-100 overflow-hidden">
                        {(() => {
                          const imgSrc = auction.images?.length > 0 ? getImageUrl(auction.images[0]) : '';
                          if (!imgSrc) {
                            return <div className="w-full h-full flex items-center justify-center"><Tag className="w-8 h-8 text-gray-300" /></div>;
                          }
                          return isNextImageSafe(imgSrc) ? (
                            <Image src={imgSrc} alt={auction.title} fill sizes="(max-width: 768px) 100vw, (max-width: 1200px) 50vw, 33vw" className="object-cover group-hover:scale-105 transition-transform duration-500" />
                          ) : (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={imgSrc} alt={auction.title} className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500" />
                          );
                        })()}
                      </div>
                      <div className="p-4 flex-1 flex flex-col">
                        <h3 className="font-semibold text-gray-900 mb-1 line-clamp-1 group-hover:text-indigo-600 transition-colors">{auction.title}</h3>
                        <div className="flex items-center gap-2 mt-auto pt-3 border-t border-gray-100">
                          <span className={`badge ${auction.status === 'active' ? 'badge-success' : auction.status === 'sold' ? 'badge-primary' : 'badge-gray'}`}>
                            {auction.status}
                          </span>
                          <span className="text-sm font-bold text-gray-900 ml-auto">${Number(auction.currentPrice).toFixed(2)}</span>
                        </div>
                      </div>
                    </Link>
                  ))}
                </div>
                {auctions.length < auctionsTotal && (
                  <div className="text-center">
                    <button
                      onClick={handleLoadMoreAuctions}
                      disabled={loadingMoreAuctions}
                      className="btn-secondary text-sm px-6 py-2 disabled:opacity-50"
                    >
                      {loadingMoreAuctions ? 'Loading...' : 'Load More Auctions'}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {activeTab === 'reviews' && (
          <div className="card overflow-hidden">
            {ratings.length === 0 ? (
              <div className="flex flex-col items-center py-16 text-center">
                <Star className="w-12 h-12 text-gray-200 mb-3" />
                <p className="text-gray-500">No reviews yet.</p>
              </div>
            ) : (
              <div>
                <ul className="divide-y divide-gray-100">
                  {ratings.map(r => (
                    <li key={r.id} className="p-6 animate-fade-in">
                      <div className="flex items-start justify-between gap-4">
                        <div className="flex items-center gap-3">
                          <img
                            src={getImageUrl(r.reviewer?.avatarUrl) || `https://ui-avatars.com/api/?name=${encodeURIComponent(r.reviewer?.name || 'U')}&background=6366f1&color=fff`}
                            className="w-9 h-9 rounded-full object-cover"
                            alt={r.reviewer?.name}
                          />
                          <div>
                            <p className="text-sm font-semibold text-gray-900">{r.reviewer?.name}</p>
                            <p className="text-xs text-gray-400">{formatDistanceToNow(new Date(r.createdAt), { addSuffix: true })}</p>
                          </div>
                        </div>
                        <StarRating stars={r.stars} size="sm" />
                      </div>
                      {r.comment && (
                        <p className="mt-3 text-sm text-gray-600 leading-relaxed">{r.comment}</p>
                      )}
                    </li>
                  ))}
                </ul>
                {ratings.length < ratingsTotal && (
                  <div className="p-4 border-t border-gray-100 text-center">
                    <button
                      onClick={handleLoadMoreRatings}
                      disabled={loadingMoreRatings}
                      className="btn-secondary text-sm px-6 py-2 disabled:opacity-50"
                    >
                      {loadingMoreRatings ? 'Loading...' : 'Load More Reviews'}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
