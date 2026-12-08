"use client";

import { useEffect, useState, useRef, Suspense } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import Link from 'next/link';
import { CheckCircle, XCircle, Loader, Gavel, RefreshCw } from 'lucide-react';

function VerifyEmailContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const [status, setStatus] = useState<'loading' | 'success' | 'error'>('loading');
  const [message, setMessage] = useState('');
  const [resendEmail, setResendEmail] = useState('');
  const [resending, setResending] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [resendFeedback, setResendFeedback] = useState('');
  const [resendError, setResendError] = useState('');

  const isMountedRef = useRef(true);
  const redirectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const attemptedKeyRef = useRef<string | null>(null);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (redirectTimerRef.current) {
        clearTimeout(redirectTimerRef.current);
        redirectTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const interval = setInterval(() => setResendCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearInterval(interval);
  }, [resendCooldown]);

  useEffect(() => {
    const token = searchParams.get('token');
    const email = searchParams.get('email');

    if (email) {
      setResendEmail(email);
    }

    if (!token || !email) {
      setStatus('error');
      setMessage('Invalid verification link. Please check the link in your email.');
      return;
    }

    const attemptKey = `${email}:${token}`;
    if (attemptedKeyRef.current === attemptKey) return;
    attemptedKeyRef.current = attemptKey;

    api
      .post('/auth/verify-email', { token, email })
      .then((res) => {
        if (!isMountedRef.current) return;
        setStatus('success');
        setMessage(res.data.message || 'Email verified successfully!');
        redirectTimerRef.current = setTimeout(() => {
          if (isMountedRef.current) {
            router.push('/login');
          }
        }, 3000);
      })
      .catch((err) => {
        if (!isMountedRef.current) return;
        setStatus('error');
        const msg = err.response?.data?.message;
        setMessage(Array.isArray(msg) ? msg[0] : msg || 'Verification failed. The link may have expired.');
      });
  }, [searchParams, router]);

  const handleResend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resendEmail.trim() || resending || resendCooldown > 0) return;
    setResending(true);
    setResendFeedback('');
    setResendError('');
    try {
      const res = await api.post('/auth/resend-verification', { email: resendEmail.trim() });
      setResendFeedback(res.data?.message || 'Verification email sent. Please check your inbox.');
      setResendCooldown(60);
    } catch (err: any) {
      const msg = err.response?.data?.message;
      setResendError(Array.isArray(msg) ? msg[0] : msg || 'Failed to resend verification email.');
    } finally {
      setResending(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 px-4">
      <div className="w-full max-w-md">
        {/* Logo */}
        <div className="flex justify-center mb-8">
          <Link href="/" className="flex items-center gap-2">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center">
              <Gavel className="w-5 h-5 text-white" />
            </div>
            <span className="text-2xl font-bold gradient-text">AuctionHouse</span>
          </Link>
        </div>

        <div className="card p-8 text-center">
          {status === 'loading' && (
            <>
              <div className="w-16 h-16 rounded-full bg-indigo-100 flex items-center justify-center mx-auto mb-5">
                <Loader className="w-8 h-8 text-indigo-600 animate-spin" />
              </div>
              <h1 className="text-xl font-bold text-gray-900 mb-2">Verifying your email…</h1>
              <p className="text-gray-500 text-sm">Please wait a moment.</p>
            </>
          )}

          {status === 'success' && (
            <>
              <div className="w-16 h-16 rounded-full bg-green-100 flex items-center justify-center mx-auto mb-5">
                <CheckCircle className="w-8 h-8 text-green-600" />
              </div>
              <h1 className="text-xl font-bold text-gray-900 mb-2">Email Verified!</h1>
              <p className="text-gray-600 text-sm mb-6">{message}</p>
              <p className="text-xs text-gray-400 mb-4">Redirecting you to login in a moment…</p>
              <Link href="/login" className="btn-primary inline-flex items-center gap-2 px-6 py-2.5">
                Go to Login
              </Link>
            </>
          )}

          {status === 'error' && (
            <>
              <div className="w-16 h-16 rounded-full bg-red-100 flex items-center justify-center mx-auto mb-5">
                <XCircle className="w-8 h-8 text-red-600" />
              </div>
              <h1 className="text-xl font-bold text-gray-900 mb-2">Verification Failed</h1>
              <p className="text-gray-600 text-sm mb-6">{message}</p>
              <form onSubmit={handleResend} className="space-y-3 mb-4 text-left">
                <label className="block text-xs font-medium text-gray-600">
                  Resend verification link
                </label>
                <input
                  type="email"
                  required
                  value={resendEmail}
                  onChange={(e) => setResendEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="input-field text-sm"
                />
                {resendFeedback && (
                  <p className="text-xs text-green-700 bg-green-50 border border-green-200 px-3 py-2 rounded-lg">
                    {resendFeedback}
                  </p>
                )}
                {resendError && (
                  <p className="text-xs text-red-700 bg-red-50 border border-red-200 px-3 py-2 rounded-lg">
                    {resendError}
                  </p>
                )}
                <button
                  type="submit"
                  disabled={resending || resendCooldown > 0}
                  className="btn-primary w-full inline-flex items-center justify-center gap-2 px-6 py-2.5 disabled:opacity-50"
                >
                  <RefreshCw className={`w-4 h-4 ${resending ? 'animate-spin' : ''}`} />
                  {resendCooldown > 0
                    ? `Resend in ${resendCooldown}s`
                    : resending
                      ? 'Sending...'
                      : 'Resend Verification Email'}
                </button>
              </form>
              <div className="flex flex-col gap-2 pt-2 border-t border-gray-100">
                <Link href="/login" className="text-sm text-indigo-600 hover:underline">
                  Back to Login
                </Link>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export default function VerifyEmailPage() {
  return (
    <Suspense fallback={
      <div className="min-h-screen flex items-center justify-center">
        <Loader className="w-8 h-8 text-indigo-600 animate-spin" />
      </div>
    }>
      <VerifyEmailContent />
    </Suspense>
  );
}
