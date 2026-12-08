"use client";

import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import Cookies from 'js-cookie';
import { api } from '@/lib/api';
import { socketManager } from '@/lib/socket';

export interface User {
  id: string;
  name: string;
  email: string;
  role: string;
  avatarUrl: string | null;
}

interface AuthContextType {
  user: User | null;
  loading: boolean;
  unreadCount: number;
  login: (token: string, user: User, rememberMe?: boolean) => void;
  logout: () => Promise<void>;
  clearUnread: () => void;
  refreshUnread: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  loading: true,
  unreadCount: 0,
  login: () => {},
  logout: async () => {},
  clearUnread: () => {},
  refreshUnread: async () => {},
  refreshUser: async () => {},
});

export const AuthProvider = ({ children }: { children: React.ReactNode }) => {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [unreadCount, setUnreadCount] = useState(0);

  const fetchUnreadCount = useCallback(async () => {
    try {
      const res = await api.get('/notifications/unread-count');
      if (typeof res.data?.count === 'number') {
        setUnreadCount(res.data.count);
      } else if (Array.isArray(res.data)) {
        setUnreadCount(res.data.length);
      } else if (typeof res.data?.total === 'number') {
        setUnreadCount(res.data.total);
      }
    } catch {
      // Non-critical — ignore errors
    }
  }, []);

  const refreshUser = useCallback(async () => {
    const token = Cookies.get('token');
    if (!token) {
      setUser(null);
      return;
    }
    try {
      const res = await api.get('/auth/me');
      setUser(res.data);
    } catch {
      // Token refresh/redirect handled by api interceptor if unauthorized
    }
  }, []);

  useEffect(() => {
    let active = true;
    const fetchUser = async () => {
      const token = Cookies.get('token');
      if (token) {
        try {
          const res = await api.get('/auth/me');
          if (!active) return;
          setUser(res.data);
          if (typeof window !== 'undefined') socketManager.reconnectAll();
        } catch {
          if (!active) return;
          Cookies.remove('token');
          delete api.defaults.headers.common['Authorization'];
        }
      }
      if (active) setLoading(false);
    };

    fetchUser();
    return () => {
      active = false;
    };
  }, []);

  // Sync logout across browser tabs
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onStorage = (event: StorageEvent) => {
      if (event.key === 'auth_logout') {
        Cookies.remove('token');
        Cookies.remove('refreshToken');
        delete api.defaults.headers.common['Authorization'];
        setUser(null);
        setUnreadCount(0);
        socketManager.disconnectAll();
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  // BUG-08: Subscribe to notifications socket to maintain live unread count
  useEffect(() => {
    if (!user) return;
    // Guard: socket APIs are browser-only
    if (typeof window === 'undefined') return;

    fetchUnreadCount();

    // Listen for new notifications via WebSocket
    const notifSocket = socketManager.getNotificationsSocket();
    let isReconnect = notifSocket.connected;
    const handleConnect = () => {
      if (isReconnect) {
        fetchUnreadCount();
      }
      isReconnect = true;
    };
    const handleNew = () => setUnreadCount(c => c + 1);
    notifSocket.on('connect', handleConnect);
    notifSocket.on('newNotification', handleNew);

    return () => {
      notifSocket.off('connect', handleConnect);
      notifSocket.off('newNotification', handleNew);
    };
  }, [user, fetchUnreadCount]);

  const login = useCallback((token: string, userData: User, rememberMe: boolean = true) => {
    const secure = typeof window !== 'undefined' && window.location.protocol === 'https:';
    const tokenExpiry = rememberMe ? 7 : 1;
    Cookies.set('token', token, { expires: tokenExpiry, sameSite: 'lax', secure });
    Cookies.remove('refreshToken');
    api.defaults.headers.common['Authorization'] = `Bearer ${token}`;
    setUser(userData);
    socketManager.reconnectAll();
  }, []);

  // BUG-11: Use window.location.replace instead of window.location.href for proper redirect
  const logout = useCallback(async () => {
    await api.post('/auth/logout').catch(() => null);
    Cookies.remove('token');
    Cookies.remove('refreshToken');
    delete api.defaults.headers.common['Authorization'];
    try {
      localStorage.setItem('auth_logout', String(Date.now()));
    } catch {}
    setUser(null);
    setUnreadCount(0);
    socketManager.disconnectAll();
    window.location.replace('/');
  }, []);

  const clearUnread = useCallback(() => setUnreadCount(0), []);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        unreadCount,
        login,
        logout,
        clearUnread,
        refreshUnread: fetchUnreadCount,
        refreshUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);

