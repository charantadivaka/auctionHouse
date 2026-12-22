"use client";

import { useState, useEffect, useCallback } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import { api, getApiErrorMessage } from '@/lib/api';
import { getImageUrl } from '@/lib/media';
import Navbar from '@/components/Navbar';
import { AlertCircle, Save, Plus, X, Image as ImageIcon, RefreshCw } from 'lucide-react';

export default function EditAuction() {
  const params = useParams();
  const id = params.id as string;
  const { user, loading: authLoading } = useAuth();
  const router = useRouter();

  const [categories, setCategories] = useState<any[]>([]);
  const [imageUrls, setImageUrls] = useState<string[]>([]);
  const [imageUrlInput, setImageUrlInput] = useState('');
  const [uploadingImage, setUploadingImage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [auctionType, setAuctionType] = useState<'timed' | 'manual'>('timed');
  const [bidsCount, setBidsCount] = useState(0);

  const [form, setForm] = useState({
    title: '',
    description: '',
    categoryId: '',
    condition: 'good',
    minBidIncrement: '',
    reservePrice: '',
    endTime: '',
    location: '',
    shippingInfo: '',
    videoUrl: '',
  });

  useEffect(() => {
    if (form.title) {
      document.title = `Edit ${form.title} | AuctionHouse`;
    } else {
      document.title = 'Edit Auction | AuctionHouse';
    }
    return () => {
      document.title = 'AuctionHouse | Premium Online Auctions';
    };
  }, [form.title]);

  useEffect(() => {
    if (!authLoading && !user) router.push('/login');
  }, [user, authLoading, router]);

  const loadAuction = useCallback(async () => {
    if (!user || !id) return;
    let redirecting = false;
    setLoading(true);
    setLoadError('');
    try {
      const [auctionRes, catsRes] = await Promise.all([
        api.get(`/auctions/${id}`),
        api.get('/categories'),
      ]);
      const auction = auctionRes.data;
      if (auction.creator?.id !== user.id) {
        redirecting = true;
        router.replace(`/auctions/${id}`);
        return;
      }
      if (auction.status === 'sold' || auction.status === 'cancelled') {
        redirecting = true;
        router.replace(`/auctions/${id}`);
        return;
      }
      setCategories(catsRes.data);
      setAuctionType(auction.auctionType || 'timed');
      setBidsCount(Number(auction.bidsCount) || 0);
      const toLocalInput = (d?: string) => {
        if (!d) return '';
        const dt = new Date(d);
        if (isNaN(dt.getTime())) return '';
        const off = dt.getTimezoneOffset() * 60000;
        return new Date(dt.getTime() - off).toISOString().slice(0, 16);
      };
      setForm({
        title: auction.title || '',
        description: auction.description || '',
        categoryId: auction.category?.id || '',
        condition: auction.condition || 'good',
        minBidIncrement: auction.minBidIncrement?.toString() || '1',
        reservePrice: auction.reservePrice?.toString() || '',
        endTime: toLocalInput(auction.endTime),
        location: auction.location || '',
        shippingInfo: auction.shippingInfo || '',
        videoUrl: auction.videoUrl || '',
      });
      setImageUrls(auction.images?.length > 0 ? auction.images : []);
    } catch (err: any) {
      setLoadError(getApiErrorMessage(err, 'Failed to load auction'));
    } finally {
      if (!redirecting) {
        setLoading(false);
      }
    }
  }, [id, user, router]);

  useEffect(() => {
    if (user && id) loadAuction();
  }, [user, id, loadAuction]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    setForm(prev => ({ ...prev, [name]: value }));
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files || e.target.files.length === 0) return;
    const file = e.target.files[0];
    if (imageUrls.length >= 5) {
      setError('Maximum 5 images allowed.');
      return;
    }

    setUploadingImage(true);
    const formData = new FormData();
    formData.append('file', file);

    try {
      const res = await api.post('/uploads/image', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      setImageUrls(prev => [...prev, res.data.url]);
    } catch (err: any) {
      setError(getApiErrorMessage(err, 'Failed to upload image'));
    } finally {
      setUploadingImage(false);
      // clear the input
      e.target.value = '';
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      const hasBids = bidsCount > 0;
      const payload = hasBids
        ? {
            ...(auctionType === 'timed' && form.endTime
              ? { endTime: new Date(form.endTime).toISOString() }
              : {}),
          }
        : {
            ...form,
            categoryId: form.categoryId ? form.categoryId : null,
            location: form.location.trim() ? form.location.trim() : null,
            shippingInfo: form.shippingInfo.trim() ? form.shippingInfo.trim() : null,
            minBidIncrement: form.minBidIncrement ? Number(form.minBidIncrement) : undefined,
            reservePrice: form.reservePrice ? Number(form.reservePrice) : null,
            endTime:
              auctionType === 'timed' && form.endTime
                ? new Date(form.endTime).toISOString()
                : undefined,
            images: imageUrls.filter(u => u.trim() !== ''),
            videoUrl: form.videoUrl.trim() ? form.videoUrl.trim() : null,
          };

      await api.patch(`/auctions/${id}`, payload);
      router.push(`/auctions/${id}`);
    } catch (err: any) {
      setError(getApiErrorMessage(err, 'Failed to update auction'));
    } finally {
      setSaving(false);
    }
  };

  if (authLoading || loading) {
    return (
      <div className="min-h-screen bg-gray-50">
        <Navbar />
        <div className="flex justify-center items-center h-96">
          <div className="w-10 h-10 rounded-full border-4 border-indigo-600 border-t-transparent animate-spin" />
        </div>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="min-h-screen bg-gray-50">
        <Navbar />
        <div className="flex flex-col justify-center items-center h-96 gap-4 px-4 text-center">
          <AlertCircle className="w-12 h-12 text-red-500" />
          <h2 className="text-xl font-bold text-gray-900">Unable to load auction</h2>
          <p className="text-sm text-gray-500">{loadError}</p>
          <div className="flex gap-3">
            <button onClick={loadAuction} className="btn-primary flex items-center gap-2">
              <RefreshCw className="w-4 h-4" /> Retry
            </button>
            <button onClick={() => router.back()} className="btn-secondary">Go Back</button>
          </div>
        </div>
      </div>
    );
  }

  const hasBids = bidsCount > 0;

  return (
    <div className="min-h-screen bg-gray-50">
      <Navbar />
      <main className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="mb-6">
          <h1 className="text-3xl font-extrabold text-gray-900">Edit Auction</h1>
          <p className="mt-1 text-sm text-gray-500">Update the details of your listing.</p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-6">
          {hasBids && (
            <div className="flex items-start gap-2 bg-amber-50 border border-amber-200 text-amber-800 px-4 py-3 rounded-xl text-sm">
              <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
              <span>
                {bidsCount} bid{bidsCount === 1 ? '' : 's'} already placed. Listing details and reserve price are locked;{' '}
                {auctionType === 'timed' ? 'you can still extend the end date & time.' : 'no further edits are permitted.'}
              </span>
            </div>
          )}

          {error && (
            <div className="flex items-start gap-2 bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-xl text-sm animate-fade-in">
              <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" /> {error}
            </div>
          )}

          <div className="card p-6 space-y-5">
            <h2 className="text-base font-bold text-gray-900">Basic Information</h2>
            <div>
              <label htmlFor="edit-title" className="block text-sm font-medium text-gray-700 mb-1.5">Title</label>
              <input id="edit-title" name="title" required disabled={hasBids} value={form.title} onChange={handleChange} className="input-field disabled:bg-gray-100 disabled:text-gray-500" />
            </div>
            <div>
              <label htmlFor="edit-description" className="block text-sm font-medium text-gray-700 mb-1.5">Description</label>
              <textarea id="edit-description" name="description" required disabled={hasBids} rows={4} value={form.description} onChange={handleChange} className="input-field resize-none disabled:bg-gray-100 disabled:text-gray-500" />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label htmlFor="edit-category" className="block text-sm font-medium text-gray-700 mb-1.5">Category</label>
                <select id="edit-category" name="categoryId" disabled={hasBids} value={form.categoryId} onChange={handleChange} className="input-field disabled:bg-gray-100 disabled:text-gray-500" suppressHydrationWarning>
                  <option value="">Select category</option>
                  {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="edit-condition" className="block text-sm font-medium text-gray-700 mb-1.5">Condition</label>
                <select id="edit-condition" name="condition" disabled={hasBids} value={form.condition} onChange={handleChange} className="input-field disabled:bg-gray-100 disabled:text-gray-500" suppressHydrationWarning>
                  <option value="new">New</option>
                  <option value="like_new">Like New</option>
                  <option value="good">Good</option>
                  <option value="fair">Fair</option>
                  <option value="poor">Poor</option>
                </select>
              </div>
            </div>
          </div>

          <div className="card p-6 space-y-5">
            <h2 className="text-base font-bold text-gray-900">Pricing & Timing</h2>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label htmlFor="edit-min-increment" className="block text-sm font-medium text-gray-700 mb-1.5">Min. Bid Increment ($)</label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 text-sm">$</span>
                  <input id="edit-min-increment" type="number" name="minBidIncrement" disabled={hasBids} min="0.01" step="0.01" value={form.minBidIncrement} onChange={handleChange} className="input-field pl-7 disabled:bg-gray-100 disabled:text-gray-500" />
                </div>
              </div>
              <div>
                <label htmlFor="edit-reserve-price" className="block text-sm font-medium text-gray-700 mb-1.5">Reserve Price ($)</label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 text-sm">$</span>
                  <input id="edit-reserve-price" type="number" name="reservePrice" disabled={hasBids} min="0.01" step="0.01" value={form.reservePrice} onChange={handleChange} className="input-field pl-7 disabled:bg-gray-100 disabled:text-gray-500" placeholder="Optional (clear to remove)" />
                </div>
              </div>
            </div>
            {auctionType === 'timed' && (
              <div>
                <label htmlFor="edit-end-time" className="block text-sm font-medium text-gray-700 mb-1.5">End Date & Time</label>
                <input id="edit-end-time" type="datetime-local" name="endTime" value={form.endTime} onChange={handleChange} className="input-field" />
              </div>
            )}
          </div>

          <div className="card p-6 space-y-5">
            <h2 className="text-base font-bold text-gray-900">Images & Video</h2>
            <div className="space-y-4">
              <p className="block text-sm font-medium text-gray-700">Images (up to 5)</p>
              
              {imageUrls.length > 0 && (
                <div className="grid grid-cols-5 gap-4">
                  {imageUrls.map((url, idx) => (
                    <div key={idx} className="relative aspect-square rounded-xl overflow-hidden border border-gray-200 group bg-gray-50">
                      <img src={getImageUrl(url)} alt={`Upload ${idx + 1}`} className="w-full h-full object-cover" />
                      {!hasBids && (
                        <button
                          type="button"
                          onClick={() => setImageUrls(imageUrls.filter((_, i) => i !== idx))}
                          className="absolute top-1 right-1 bg-white/90 text-red-500 rounded-full p-1 opacity-0 group-hover:opacity-100 transition-opacity hover:bg-white"
                          aria-label={`Remove image ${idx + 1}`}
                        >
                          <X className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {!hasBids && imageUrls.length < 5 && (
                <div className="flex items-center gap-3">
                  <label htmlFor="edit-image-upload" className="flex-1 cursor-pointer">
                    <div className="flex items-center justify-center gap-2 border-2 border-dashed border-gray-300 rounded-xl p-6 hover:border-indigo-500 hover:bg-indigo-50 transition-colors">
                      {uploadingImage ? (
                        <div className="w-5 h-5 border-2 border-indigo-500 border-t-transparent rounded-full animate-spin" />
                      ) : (
                        <ImageIcon className="w-6 h-6 text-gray-400" />
                      )}
                      <span className="text-sm font-medium text-gray-600">
                        {uploadingImage ? 'Uploading...' : 'Click to upload image'}
                      </span>
                    </div>
                    <input id="edit-image-upload" type="file" accept="image/jpeg,image/png,image/webp,image/gif" className="hidden" onChange={handleImageUpload} disabled={uploadingImage} />
                  </label>
                  
                  <div className="flex-1">
                    <label htmlFor="edit-image-url" className="block text-xs font-semibold text-gray-400 mb-2 px-1 uppercase tracking-wider">Or paste URL</label>
                    <div className="flex gap-2">
                      <input
                        id="edit-image-url"
                        type="url"
                        value={imageUrlInput}
                        onChange={(e) => setImageUrlInput(e.target.value)}
                        placeholder="https://..."
                        className="input-field"
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            const val = imageUrlInput.trim();
                            if (val && imageUrls.length < 5) {
                              setImageUrls(prev => [...prev, val]);
                              setImageUrlInput('');
                            }
                          }
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const val = imageUrlInput.trim();
                          if (val && imageUrls.length < 5) {
                            setImageUrls(prev => [...prev, val]);
                            setImageUrlInput('');
                          }
                        }}
                        className="btn-secondary px-3 flex items-center gap-1"
                      >
                        <Plus className="w-4 h-4" /> Add
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
            <div>
              <label htmlFor="edit-video-url" className="block text-sm font-medium text-gray-700 mb-1.5">Video URL (optional)</label>
              <input id="edit-video-url" type="url" name="videoUrl" disabled={hasBids} value={form.videoUrl} onChange={handleChange} className="input-field disabled:bg-gray-100 disabled:text-gray-500" placeholder="https://youtube.com/watch?v=..." />
            </div>
          </div>

          <div className="card p-6 space-y-5">
            <h2 className="text-base font-bold text-gray-900">Location & Shipping</h2>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label htmlFor="edit-location" className="block text-sm font-medium text-gray-700 mb-1.5">Item Location</label>
                <input id="edit-location" name="location" disabled={hasBids} value={form.location} onChange={handleChange} className="input-field disabled:bg-gray-100 disabled:text-gray-500" />
              </div>
              <div>
                <label htmlFor="edit-shipping-info" className="block text-sm font-medium text-gray-700 mb-1.5">Shipping Info</label>
                <input id="edit-shipping-info" name="shippingInfo" disabled={hasBids} value={form.shippingInfo} onChange={handleChange} className="input-field disabled:bg-gray-100 disabled:text-gray-500" />
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-3 pb-8">
            <button type="button" onClick={() => router.push(`/auctions/${id}`)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={saving || (hasBids && auctionType !== 'timed')} className="btn-primary px-8 flex items-center gap-2 disabled:opacity-50">
              {saving ? <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" /> : <Save className="w-4 h-4" />}
              {saving ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>
      </main>
    </div>
  );
}
