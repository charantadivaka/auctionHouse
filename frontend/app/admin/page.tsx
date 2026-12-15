"use client";

import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import { api, getApiErrorMessage } from '@/lib/api';
import Navbar from '@/components/Navbar';
import { Users, Package, Activity, DollarSign, Shield, Ban, CheckCircle, XCircle, Search, ArrowRight } from 'lucide-react';
import Link from 'next/link';
import { getImageUrl } from '@/lib/media';
import toast from 'react-hot-toast';
import type { AdminStats, Auction, UserProfile } from '@/lib/types';

type Tab = 'stats' | 'users' | 'auctions';
type AuctionStatusFilter = 'active' | 'pending' | 'all';

const StatCard = ({ icon: Icon, label, value, color }: any) => (
  <div className="card p-6 flex items-center gap-4 hover:shadow-lg hover:-translate-y-0.5 transition-all">
    <div className={`w-12 h-12 rounded-2xl flex items-center justify-center flex-shrink-0 ${color}`}>
      <Icon className="w-6 h-6" />
    </div>
    <div>
      <p className="text-sm text-gray-500 font-medium">{label}</p>
      <p className="text-2xl font-bold text-gray-900 mt-0.5">{value ?? 0}</p>
    </div>
  </div>
);

export default function AdminDashboard() {
  const { user, loading: authLoading } = useAuth();
  const router = useRouter();
  const [tab, setTab] = useState<Tab>('users');
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [usersPage, setUsersPage] = useState(1);
  const [usersTotal, setUsersTotal] = useState(0);
  const [usersTotalPages, setUsersTotalPages] = useState(1);
  const [auctions, setAuctions] = useState<Auction[]>([]);
  const [auctionStatusFilter, setAuctionStatusFilter] = useState<AuctionStatusFilter>('active');
  const [auctionsPage, setAuctionsPage] = useState(1);
  const [auctionsTotal, setAuctionsTotal] = useState(0);
  const [auctionsTotalPages, setAuctionsTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [userSearch, setUserSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(userSearch.trim());
      setUsersPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [userSearch]);

  useEffect(() => {
    if (!authLoading && (!user || user.role !== 'admin')) {
      router.push('/');
    }
  }, [user, authLoading, router]);

  const fetchAdminData = useCallback(async () => {
    if (!user || user.role !== 'admin') return;
    try {
      const searchParam = debouncedSearch ? `&search=${encodeURIComponent(debouncedSearch)}` : '';
      const statusParam = auctionStatusFilter === 'all' ? '' : `status=${auctionStatusFilter}&`;
      const [statsRes, usersRes, auctionsRes] = await Promise.all([
        api.get('/admin/stats'),
        api.get(`/admin/users?page=${usersPage}&limit=20${searchParam}`),
        api.get(`/auctions?${statusParam}page=${auctionsPage}&limit=10`),
      ]);
      setStats(statsRes.data);
      setUsers(usersRes.data.data || []);
      setUsersTotal(usersRes.data.total ?? 0);
      setUsersTotalPages(usersRes.data.totalPages || 1);
      setAuctions(auctionsRes.data.data || []);
      setAuctionsTotal(auctionsRes.data.total ?? 0);
      setAuctionsTotalPages(auctionsRes.data.totalPages || 1);
    } catch (err: any) {
      console.error('Failed to load admin data', err);
      toast.error(getApiErrorMessage(err, 'Failed to load admin dashboard data'));
    } finally {
      setLoading(false);
    }
  }, [user, usersPage, auctionsPage, auctionStatusFilter, debouncedSearch]);

  useEffect(() => {
    fetchAdminData();
  }, [fetchAdminData]);

  const toggleUserStatus = async (userId: string) => {
    try {
      const res = await api.patch(`/admin/users/${userId}/toggle-status`);
      setUsers(prev => prev.map(u => u.id === userId ? { ...u, isActive: res.data.isActive } : u));
      toast.success(res.data.isActive ? 'User unbanned' : 'User banned');
    } catch (e: any) {
      toast.error(getApiErrorMessage(e, 'Failed to toggle user status'));
    }
  };

  const cancelAuction = async (auctionId: string) => {
    if (!confirm('Cancel this auction? This cannot be undone.')) return;
    try {
      await api.patch(`/admin/auctions/${auctionId}/cancel`);
      toast.success('Auction cancelled');
      if (auctions.length === 1 && auctionsPage > 1) {
        setAuctionsPage(p => Math.max(1, p - 1));
      } else {
        await fetchAdminData();
      }
    } catch (err: any) {
      toast.error(getApiErrorMessage(err, 'Failed to cancel auction'));
    }
  };

  if (authLoading || loading || !user || user.role !== 'admin') {
    return (
      <div className="min-h-screen bg-gray-50">
        <Navbar />
        <div className="flex justify-center items-center h-96">
          <div className="w-10 h-10 rounded-full border-4 border-indigo-600 border-t-transparent animate-spin" />
        </div>
      </div>
    );
  }

  const tabs: { id: Tab; label: string }[] = [
    { id: 'users', label: 'User Management' },
    { id: 'auctions', label: 'Manage Auctions' },
  ];

  return (
    <div className="min-h-screen bg-gray-50">
      <Navbar />
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {/* Header */}
        <div className="mb-8 flex items-center gap-4">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center shadow-lg shadow-indigo-200">
            <Shield className="w-6 h-6 text-white" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-gray-900">Admin Dashboard</h1>
            <p className="text-sm text-gray-500">Platform management & oversight</p>
          </div>
        </div>

        {/* Stats */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
          <StatCard icon={Users}    label="Total Users"      value={stats?.totalUsers}    color="bg-blue-100 text-blue-600" />
          <StatCard icon={Package}  label="Total Auctions"   value={stats?.totalAuctions} color="bg-indigo-100 text-indigo-600" />
          <StatCard icon={Activity} label="Active Auctions"  value={stats?.activeAuctions}color="bg-green-100 text-green-600" />
          <StatCard icon={DollarSign} label="Sold Auctions"  value={stats?.soldAuctions}  color="bg-purple-100 text-purple-600" />
        </div>

        {/* Tabs */}
        <div className="flex gap-1 bg-white border border-gray-200 rounded-xl p-1 mb-6 w-fit">
          {tabs.map(t => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${tab === t.id ? 'bg-indigo-600 text-white shadow-sm' : 'text-gray-600 hover:text-gray-900'}`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Users tab */}
        {tab === 'users' && (
          <div className="card overflow-hidden">
            <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between gap-4">
              <h2 className="font-bold text-gray-900">Users ({usersTotal})</h2>
              <div className="relative w-64">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" aria-hidden="true" />
                <input
                  type="text"
                  placeholder="Search users..."
                  aria-label="Search users"
                  value={userSearch}
                  onChange={e => setUserSearch(e.target.value)}
                  className="input-field pl-9 py-2 text-sm"
                />
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-gray-100">
                <thead className="bg-gray-50">
                  <tr>
                    {['User', 'Role', 'Status', 'Joined', 'Actions'].map(h => (
                      <th key={h} className="px-6 py-3 text-left text-xs font-semibold text-gray-500 uppercase tracking-wider">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {users.map(u => (
                    <tr key={u.id} className="hover:bg-gray-50 transition-colors">
                      <td className="px-6 py-4">
                        <div className="flex items-center gap-3">
                          <img className="h-9 w-9 rounded-xl object-cover flex-shrink-0" src={getImageUrl(u.avatarUrl) || `https://ui-avatars.com/api/?name=${encodeURIComponent(u.name)}&background=6366f1&color=fff`} alt={u.name} />
                          <div>
                            <Link href={`/profile/${u.id}`} className="text-sm font-semibold text-gray-900 hover:text-indigo-600 transition-colors">{u.name}</Link>
                            <p className="text-xs text-gray-400">{u.email}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-6 py-4">
                        <span className={`badge ${u.role === 'admin' ? 'bg-purple-100 text-purple-700' : 'badge-gray'}`}>{u.role}</span>
                      </td>
                      <td className="px-6 py-4">
                        <span className={`badge ${u.isActive ? 'badge-success' : 'badge-danger'}`}>
                          {u.isActive ? '● Active' : '○ Banned'}
                        </span>
                      </td>
                      <td className="px-6 py-4 text-sm text-gray-500">
                        {u.createdAt ? new Date(u.createdAt).toLocaleDateString() : '—'}
                      </td>
                      <td className="px-6 py-4">
                        {u.role !== 'admin' && (
                          <button
                            onClick={() => toggleUserStatus(u.id)}
                            className={`flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg border transition-colors ${u.isActive ? 'text-red-600 border-red-200 hover:bg-red-50' : 'text-green-600 border-green-200 hover:bg-green-50'}`}
                          >
                            {u.isActive ? <><Ban className="w-3.5 h-3.5" /> Ban</> : <><CheckCircle className="w-3.5 h-3.5" /> Unban</>}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {users.length === 0 && (
                <div className="py-12 text-center text-sm text-gray-400">No users found.</div>
              )}
            </div>
            {usersTotalPages > 1 && (
              <div className="px-6 py-4 border-t border-gray-100 flex items-center justify-between">
                <button
                  onClick={() => setUsersPage((p) => Math.max(1, p - 1))}
                  disabled={usersPage === 1}
                  className="btn-secondary text-xs px-3 py-1.5 disabled:opacity-40"
                >
                  Previous
                </button>
                <span className="text-xs text-gray-500">Page {usersPage} of {usersTotalPages}</span>
                <button
                  onClick={() => setUsersPage((p) => Math.min(usersTotalPages, p + 1))}
                  disabled={usersPage === usersTotalPages}
                  className="btn-secondary text-xs px-3 py-1.5 disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            )}
          </div>
        )}

        {/* Auctions tab */}
        {tab === 'auctions' && (
          <div className="card overflow-hidden">
            <div className="px-6 py-4 border-b border-gray-100 flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-bold text-gray-900">
                {auctionStatusFilter === 'active'
                  ? 'Active Auctions'
                  : auctionStatusFilter === 'pending'
                    ? 'Scheduled Auctions'
                    : 'All Auctions'}{' '}
                ({auctionsTotal})
              </h2>
              <div className="flex gap-1 bg-gray-100 rounded-lg p-1" role="group" aria-label="Filter auctions by status">
                {(
                  [
                    { id: 'active', label: 'Active' },
                    { id: 'pending', label: 'Scheduled (Pending)' },
                    { id: 'all', label: 'All' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setAuctionStatusFilter(opt.id);
                      setAuctionsPage(1);
                    }}
                    className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                      auctionStatusFilter === opt.id
                        ? 'bg-white text-indigo-600 shadow-sm'
                        : 'text-gray-600 hover:text-gray-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-gray-100">
                <thead className="bg-gray-50">
                  <tr>
                    {['Auction', 'Seller', 'Price', 'Status', 'Actions'].map(h => (
                      <th key={h} className="px-6 py-3 text-left text-xs font-semibold text-gray-500 uppercase tracking-wider">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {auctions.map(a => (
                    <tr key={a.id} className="hover:bg-gray-50 transition-colors">
                      <td className="px-6 py-4">
                        <Link href={`/auctions/${a.id}`} className="text-sm font-semibold text-gray-900 hover:text-indigo-600 line-clamp-1 flex items-center gap-1">
                          {a.title} <ArrowRight className="w-3 h-3 flex-shrink-0" />
                        </Link>
                      </td>
                      <td className="px-6 py-4 text-sm text-gray-600">{a.creator?.name}</td>
                      <td className="px-6 py-4 text-sm font-bold text-gray-900">${Number(a.currentPrice).toFixed(2)}</td>
                      <td className="px-6 py-4">
                        <span
                          className={`badge ${
                            a.status === 'active'
                              ? 'badge-success'
                              : a.status === 'pending'
                                ? 'badge-warning'
                                : a.status === 'sold'
                                  ? 'badge-primary'
                                  : 'badge-danger'
                          }`}
                        >
                          {a.status}
                        </span>
                      </td>
                      <td className="px-6 py-4">
                        {(a.status === 'active' || a.status === 'pending') ? (
                          <button
                            onClick={() => cancelAuction(a.id)}
                            className="flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg border border-red-200 text-red-600 hover:bg-red-50 transition-colors"
                          >
                            <XCircle className="w-3.5 h-3.5" /> Cancel
                          </button>
                        ) : (
                          <span className="text-xs text-gray-400">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {auctions.length === 0 && (
                <div className="py-12 text-center text-sm text-gray-400">
                  {auctionStatusFilter === 'pending'
                    ? 'No pending auctions.'
                    : auctionStatusFilter === 'active'
                      ? 'No active auctions.'
                      : 'No auctions found.'}
                </div>
              )}
            </div>
            {auctionsTotalPages > 1 && (
              <div className="px-6 py-4 border-t border-gray-100 flex items-center justify-between">
                <button
                  onClick={() => setAuctionsPage((p) => Math.max(1, p - 1))}
                  disabled={auctionsPage === 1}
                  className="btn-secondary text-xs px-3 py-1.5 disabled:opacity-40"
                >
                  Previous
                </button>
                <span className="text-xs text-gray-500">Page {auctionsPage} of {auctionsTotalPages}</span>
                <button
                  onClick={() => setAuctionsPage((p) => Math.min(auctionsTotalPages, p + 1))}
                  disabled={auctionsPage === auctionsTotalPages}
                  className="btn-secondary text-xs px-3 py-1.5 disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
