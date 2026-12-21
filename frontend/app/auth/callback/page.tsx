"use client";

import { useEffect, useRef, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { api } from '@/lib/api';
import { useAuth } from '@/context/AuthContext';

function AuthCallbackContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { login } = useAuth();
  const exchangedRef = useRef<string | null>(null);

  useEffect(() => {
    const code = searchParams.get('code');
    if (!code) {
      router.push('/login?error=OAuthFailed');
      return;
    }

    if (exchangedRef.current === code) return;
    exchangedRef.current = code;

    api
      .post('/auth/google/exchange', { code })
      .then((res) => {
        login(res.data.token, res.data.user);
        router.push('/dashboard');
      })
      .catch(() => {
        router.push('/login?error=OAuthFailed');
      });
  }, [searchParams, router, login]);

  return (
    <div className="min-h-screen bg-gray-50 flex items-center justify-center">
      <div className="flex flex-col items-center gap-4">
        <div className="w-12 h-12 rounded-full border-4 border-indigo-600 border-t-transparent animate-spin" />
        <p className="text-gray-500 font-medium animate-pulse">Completing sign in...</p>
      </div>
    </div>
  );
}

export default function AuthCallback() {
  return (
    <Suspense fallback={
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <div className="w-12 h-12 rounded-full border-4 border-indigo-600 border-t-transparent animate-spin" />
      </div>
    }>
      <AuthCallbackContent />
    </Suspense>
  );
}
