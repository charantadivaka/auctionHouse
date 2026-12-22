"use client";

import { useState, useRef, useEffect, Suspense } from 'react';
import { useAuth } from '@/context/AuthContext';
import { api, getApiErrorMessage } from '@/lib/api';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Eye, EyeOff, Mail, Lock, AlertCircle, Gavel, ShieldCheck, ArrowLeft, RefreshCw } from 'lucide-react';
import GoogleOAuthButton from '@/components/GoogleOAuthButton';

// ─── Step 1: Credentials Form ───────────────────────────────────────────────
function CredentialsStep({
  onSuccess,
  initialError = '',
}: {
  onSuccess: (email: string, challengeToken: string, rememberMe: boolean) => void;
  initialError?: string;
}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState(initialError);
  const [loading, setLoading] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const [needsVerification, setNeedsVerification] = useState(false);
  const [resendingVerify, setResendingVerify] = useState(false);
  const [verifyMessage, setVerifyMessage] = useState('');
  const [verifyCooldown, setVerifyCooldown] = useState(0);

  useEffect(() => {
    if (initialError) {
      setError(initialError);
    }
  }, [initialError]);

  useEffect(() => {
    if (verifyCooldown <= 0) return;
    const timer = setInterval(() => setVerifyCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearInterval(timer);
  }, [verifyCooldown]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setVerifyMessage('');
    setNeedsVerification(false);
    setLoading(true);
    try {
      const res = await api.post('/auth/login', { email, password });
      onSuccess(email, res.data?.challengeToken || '', rememberMe);
    } catch (err: any) {
      const text = getApiErrorMessage(err, 'Failed to login. Please check your credentials.');
      setError(text);
      if (text.toLowerCase().includes('verify your email')) {
        setNeedsVerification(true);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleResendVerification = async () => {
    if (!email || resendingVerify || verifyCooldown > 0) return;
    setResendingVerify(true);
    setVerifyMessage('');
    try {
      const res = await api.post('/auth/resend-verification', { email });
      setVerifyMessage(res.data?.message || 'Verification link sent. Please check your inbox.');
      setVerifyCooldown(60);
    } catch (err: any) {
      setError(getApiErrorMessage(err, 'Failed to resend verification email.'));
    } finally {
      setResendingVerify(false);
    }
  };

  return (
    <>
      <div className="mb-8">
        <h1 className="text-3xl font-extrabold text-gray-900">Sign in</h1>
        <p className="mt-2 text-sm text-gray-600">
          Don&apos;t have an account?{' '}
          <Link href="/register" className="font-semibold text-indigo-600 hover:text-indigo-500">
            Create one free
          </Link>
        </p>
      </div>

      {error && (
        <div className="mb-6 bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-xl text-sm animate-fade-in space-y-2">
          <div className="flex items-start gap-3">
            <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
            <span>{error}</span>
          </div>
          {needsVerification && (
            <button
              type="button"
              onClick={handleResendVerification}
              disabled={resendingVerify || verifyCooldown > 0}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-700 hover:text-indigo-800 underline disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${resendingVerify ? 'animate-spin' : ''}`} />
              {verifyCooldown > 0
                ? `Resend verification email (${verifyCooldown}s)`
                : resendingVerify
                  ? 'Sending verification email...'
                  : 'Resend verification email'}
            </button>
          )}
        </div>
      )}
      {verifyMessage && (
        <div className="mb-6 bg-green-50 border border-green-200 text-green-700 px-4 py-3 rounded-xl text-sm animate-fade-in">
          {verifyMessage}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-5">
        <div>
          <label htmlFor="login-email" className="block text-sm font-medium text-gray-700 mb-1.5">Email address</label>
          <div className="relative">
            <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" aria-hidden="true" />
            <input
              id="login-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="input-field pl-10"
              suppressHydrationWarning
            />
          </div>
        </div>

        <div>
          <label htmlFor="login-password" className="block text-sm font-medium text-gray-700 mb-1.5">Password</label>
          <div className="relative">
            <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" aria-hidden="true" />
            <input
              id="login-password"
              type={showPassword ? 'text' : 'password'}
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter your password"
              className="input-field pl-10 pr-10"
              suppressHydrationWarning
            />
            <button
              type="button"
              onClick={() => setShowPassword(v => !v)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
              suppressHydrationWarning
            >
              {showPassword ? <EyeOff className="w-4 h-4" aria-hidden="true" /> : <Eye className="w-4 h-4" aria-hidden="true" />}
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between">
          <label className="flex items-center gap-2 text-sm text-gray-600 cursor-pointer">
            <input
              type="checkbox"
              checked={rememberMe}
              onChange={(e) => setRememberMe(e.target.checked)}
              className="w-4 h-4 rounded border-gray-300 text-indigo-600 focus:ring-indigo-500"
              suppressHydrationWarning
            />
            Remember me (30 days)
          </label>
          <Link href="/forgot-password" className="text-sm font-medium text-indigo-600 hover:text-indigo-500">
            Forgot password?
          </Link>
        </div>

        <button
          id="login-submit"
          type="submit"
          disabled={loading}
          className="btn-primary w-full py-3 text-sm"
          suppressHydrationWarning
        >
          {loading ? (
            <span className="flex items-center justify-center gap-2">
              <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
              Sending code...
            </span>
          ) : 'Continue'}
        </button>

        <GoogleOAuthButton label="Sign in with Google" />
      </form>
    </>
  );
}

// ─── Step 2: OTP Verification ────────────────────────────────────────────────
const OTP_LENGTH = 6;
const RESEND_SECONDS = 60;

function OtpStep({
  email,
  challengeToken,
  rememberMe,
  redirectTo,
  onBack,
}: {
  email: string;
  challengeToken: string;
  rememberMe: boolean;
  redirectTo: string;
  onBack: () => void;
}) {
  const [digits, setDigits] = useState<string[]>(Array(OTP_LENGTH).fill(''));
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [countdown, setCountdown] = useState(RESEND_SECONDS);
  const [resending, setResending] = useState(false);
  const inputRefs = useRef<(HTMLInputElement | null)[]>([]);
  const { login } = useAuth();
  const router = useRouter();

  // Focus first box on mount
  useEffect(() => {
    inputRefs.current[0]?.focus();
  }, []);

  // Countdown timer
  useEffect(() => {
    if (countdown <= 0) return;
    const id = setInterval(() => setCountdown(c => c - 1), 1000);
    return () => clearInterval(id);
  }, [countdown]);

  const handleDigitChange = (index: number, value: string) => {
    if (!/^\d*$/.test(value)) return;
    const char = value.slice(-1);
    const next = [...digits];
    next[index] = char;
    setDigits(next);
    if (char && index < OTP_LENGTH - 1) {
      inputRefs.current[index + 1]?.focus();
    }
  };

  const handleKeyDown = (index: number, e: React.KeyboardEvent) => {
    if (e.key === 'Backspace' && !digits[index] && index > 0) {
      inputRefs.current[index - 1]?.focus();
    }
  };

  const handlePaste = (e: React.ClipboardEvent) => {
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, OTP_LENGTH);
    if (!pasted) return;
    e.preventDefault();
    const next = Array(OTP_LENGTH).fill('');
    pasted.split('').forEach((ch, i) => { next[i] = ch; });
    setDigits(next);
    inputRefs.current[Math.min(pasted.length, OTP_LENGTH - 1)]?.focus();
  };

  const handleVerify = async () => {
    const otp = digits.join('');
    if (otp.length < OTP_LENGTH) {
      setError('Please enter all 6 digits.');
      return;
    }
    setError('');
    setLoading(true);
    try {
      const res = await api.post('/auth/verify-otp', { email, otp, challengeToken });
      login(res.data.token, res.data.user, rememberMe);
      router.push(redirectTo);
    } catch (err: any) {
      setError(getApiErrorMessage(err, 'Invalid code. Please try again.'));
      setDigits(Array(OTP_LENGTH).fill(''));
      inputRefs.current[0]?.focus();
    } finally {
      setLoading(false);
    }
  };

  const handleResend = async () => {
    setResending(true);
    setError('');
    try {
      await api.post('/auth/resend-otp', { email, challengeToken });
      setCountdown(RESEND_SECONDS);
    } catch (err: any) {
      setError(getApiErrorMessage(err, 'Failed to resend code'));
    } finally {
      setResending(false);
    }
  };

  return (
    <>
      {/* Header */}
      <button
        onClick={onBack}
        className="flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-700 mb-6 transition-colors"
        suppressHydrationWarning
      >
        <ArrowLeft className="w-4 h-4" />
        Back
      </button>

      <div className="flex flex-col items-center text-center mb-8">
        <div className="w-16 h-16 rounded-2xl bg-indigo-50 flex items-center justify-center mb-4">
          <ShieldCheck className="w-8 h-8 text-indigo-600" />
        </div>
        <h1 className="text-3xl font-extrabold text-gray-900">Check your email</h1>
        <p className="mt-2 text-sm text-gray-500 max-w-xs">
          We&apos;ve sent a 6-digit verification code to{' '}
          <span className="font-semibold text-gray-800 break-all">{email}</span>
        </p>
      </div>

      {error && (
        <div className="mb-6 flex items-start gap-3 bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-xl text-sm animate-fade-in">
          <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
          {error}
        </div>
      )}

      {/* OTP boxes */}
      <div className="flex justify-center gap-2 mb-6" onPaste={handlePaste} role="group" aria-label="6-digit verification code">
        {digits.map((digit, i) => (
          <input
            key={i}
            id={`otp-digit-${i}`}
            ref={el => { inputRefs.current[i] = el; }}
            type="text"
            inputMode="numeric"
            autoComplete={i === 0 ? 'one-time-code' : 'off'}
            aria-label={`Verification digit ${i + 1} of ${OTP_LENGTH}`}
            maxLength={1}
            value={digit}
            onChange={e => handleDigitChange(i, e.target.value)}
            onKeyDown={e => handleKeyDown(i, e)}
            suppressHydrationWarning
            className={`
              w-11 h-14 text-center text-xl font-bold rounded-xl border-2 outline-none
              transition-all duration-150 bg-white
              ${digit
                ? 'border-indigo-500 text-indigo-700 shadow-sm shadow-indigo-100'
                : 'border-gray-200 text-gray-900'}
              focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100
            `}
          />
        ))}
      </div>

      <button
        id="otp-verify-btn"
        onClick={handleVerify}
        disabled={loading || digits.join('').length < OTP_LENGTH}
        className="btn-primary w-full py-3 text-sm mb-4"
        suppressHydrationWarning
      >
        {loading ? (
          <span className="flex items-center justify-center gap-2">
            <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
            Verifying...
          </span>
        ) : 'Verify & Sign in'}
      </button>

      {/* Resend / countdown */}
      <div className="text-center text-sm text-gray-500">
        {countdown > 0 ? (
          <span>
            Resend code in{' '}
            <span className="font-semibold text-gray-700">
              {Math.floor(countdown / 60)}:{String(countdown % 60).padStart(2, '0')}
            </span>
          </span>
        ) : (
          <button
            onClick={handleResend}
            disabled={resending}
            className="flex items-center gap-1.5 mx-auto text-indigo-600 hover:text-indigo-700 font-medium transition-colors"
            suppressHydrationWarning
          >
            <RefreshCw className={`w-3.5 h-3.5 ${resending ? 'animate-spin' : ''}`} />
            Resend code
          </button>
        )}
      </div>
    </>
  );
}

// ─── Page Shell ──────────────────────────────────────────────────────────────
function LoginContent() {
  const searchParams = useSearchParams();
  const [step, setStep] = useState<'credentials' | 'otp'>('credentials');
  const [otpEmail, setOtpEmail] = useState('');
  const [challengeToken, setChallengeToken] = useState('');
  const [rememberMe, setRememberMe] = useState(false);

  useEffect(() => {
    document.title = step === 'otp' ? 'Verify Code | AuctionHouse' : 'Sign In | AuctionHouse';
    return () => {
      document.title = 'AuctionHouse | Premium Online Auctions';
    };
  }, [step]);

  const rawRedirect = searchParams.get('redirect') || '';
  const safeRedirect =
    rawRedirect.startsWith('/') && !rawRedirect.startsWith('//') ? rawRedirect : '/dashboard';
  const oauthErrorParam = searchParams.get('error');
  const initialError =
    oauthErrorParam === 'FailedToFetchProfile'
      ? 'Could not load your profile after Google sign in. Please try again.'
      : oauthErrorParam === 'OAuthFailed'
        ? 'Google sign in failed. Please try again.'
        : '';

  const handleCredentialsSuccess = (email: string, token: string, remember: boolean) => {
    setOtpEmail(email);
    setChallengeToken(token);
    setRememberMe(remember);
    setStep('otp');
  };

  return (
    <div className="min-h-screen flex">
      {/* Left panel — decorative */}
      <div className="hidden lg:flex lg:w-1/2 bg-gradient-to-br from-indigo-600 via-indigo-700 to-purple-800 relative overflow-hidden flex-col justify-between p-12">
        <div className="absolute inset-0 opacity-20">
          <div className="absolute top-20 left-20 w-72 h-72 rounded-full bg-white/20 blur-3xl" />
          <div className="absolute bottom-20 right-10 w-96 h-96 rounded-full bg-purple-300/20 blur-3xl" />
        </div>
        <div className="relative z-10">
          <Link href="/" className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-white/20 backdrop-blur flex items-center justify-center">
              <Gavel className="w-5 h-5 text-white" />
            </div>
            <span className="text-2xl font-bold text-white">AuctionHouse</span>
          </Link>
        </div>
        <div className="relative z-10">
          <h2 className="text-4xl font-extrabold text-white leading-tight mb-4">
            {step === 'otp' ? (
              <>Secure login<br />in two steps</>
            ) : (
              <>Welcome back to<br />the marketplace</>
            )}
          </h2>
          <p className="text-indigo-200 text-lg">
            {step === 'otp'
              ? 'Your account is protected with a one-time code sent to your inbox.'
              : 'Sign in to bid on live auctions, track your listings, and manage your account.'}
          </p>
          {step === 'credentials' && (
            <div className="mt-10 grid grid-cols-3 gap-4">
              {[
                { label: 'Live Auctions', value: '2,400+' },
                { label: 'Happy Sellers', value: '18K+' },
                { label: 'Items Sold', value: '94K+' },
              ].map(s => (
                <div key={s.label} className="bg-white/10 backdrop-blur rounded-xl p-4 border border-white/20">
                  <p className="text-2xl font-bold text-white">{s.value}</p>
                  <p className="text-indigo-200 text-xs mt-1">{s.label}</p>
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="relative z-10 text-indigo-300 text-sm">
          © 2025 AuctionHouse. All rights reserved.
        </div>
      </div>

      {/* Right panel — form */}
      <div className="flex-1 flex items-center justify-center px-6 py-12 bg-gray-50">
        <div className="w-full max-w-md">
          {/* Mobile logo */}
          <Link href="/" className="flex items-center gap-2 mb-8 lg:hidden">
            <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center">
              <Gavel className="w-4 h-4 text-white" />
            </div>
            <span className="text-xl font-bold gradient-text">AuctionHouse</span>
          </Link>

          {step === 'credentials' ? (
            <CredentialsStep onSuccess={handleCredentialsSuccess} initialError={initialError} />
          ) : (
            <OtpStep
              email={otpEmail}
              challengeToken={challengeToken}
              rememberMe={rememberMe}
              redirectTo={safeRedirect}
              onBack={() => setStep('credentials')}
            />
          )}

          <p className="mt-6 text-center text-xs text-gray-400">
            By signing in, you agree to our{' '}
            <span className="underline cursor-pointer">Terms of Service</span> and{' '}
            <span className="underline cursor-pointer">Privacy Policy</span>.
          </p>
        </div>
      </div>
    </div>
  );
}

export default function Login() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-gray-50 flex items-center justify-center"><div className="w-10 h-10 rounded-full border-4 border-indigo-600 border-t-transparent animate-spin" /></div>}>
      <LoginContent />
    </Suspense>
  );
}
