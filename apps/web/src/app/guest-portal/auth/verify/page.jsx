/* src/app/guest-portal/auth/verify/page.jsx */
import { useState, useEffect, useRef } from 'react';
import { useNavigate, useLocation, useSearchParams } from 'react-router-dom';
import {
  ShieldCheck,
  Mail,
  ArrowRight,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
} from 'lucide-react';
import { cn } from '../../../../lib/utils';
import { Button } from '../../../../components/ui/button';
import { setGuestToken } from '../../../../hooks/guestPortalApi';

const API_BASE = (
  import.meta.env.VITE_API_BASE_URL ??
  import.meta.env.VITE_API_URL ??
  'http://localhost:3001'
).replace(/\/$/, '');

export default function GuestVerifyPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const method = searchParams.get('method') || 'email'; // 'email' | 'sms'

  const [challenge, setChallenge] = useState(location.state ?? null);
  const [otp, setOtp] = useState(['', '', '', '', '', '']);
  const [isVerifying, setIsVerifying] = useState(false);
  const [isVerified, setIsVerified] = useState(false);
  const [error, setError] = useState('');
  const [resendTimer, setResendTimer] = useState(60);
  const [canResend, setCanResend] = useState(false);
  const timerRef = useRef(null);

  const startTimer = () => {
    clearInterval(timerRef.current);
    timerRef.current = setInterval(() => {
      setResendTimer((prev) => {
        if (prev <= 1) {
          setCanResend(true);
          clearInterval(timerRef.current);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
  };

  useEffect(() => {
    startTimer();
    return () => clearInterval(timerRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleChange = (index, value) => {
    if (value.length > 1) return;
    if (!/^\d*$/.test(value)) return;

    const newOtp = [...otp];
    newOtp[index] = value;
    setOtp(newOtp);
    setError('');

    if (value && index < 5) {
      const nextInput = document.getElementById(`otp-${index + 1}`);
      nextInput?.focus();
    }
  };

  const handleKeyDown = (index, e) => {
    if (e.key === 'Backspace' && !otp[index] && index > 0) {
      const prevInput = document.getElementById(`otp-${index - 1}`);
      prevInput?.focus();
    }
    if (e.key === 'Enter') handleVerify();
  };

  const describeError = (body) => {
    const code = body?.error?.code;
    if (code === 'CHALLENGE_EXPIRED') return 'This code expired — request a new one below.';
    if (code === 'CHALLENGE_LOCKED') return 'Too many attempts — request a new code below.';
    if (code === 'VERIFY_FAILED') return 'Invalid verification code. Please try again.';
    return body?.error?.message ?? 'Verification failed — contact the front desk.';
  };

  const requestCode = async (current) => {
    const res = await fetch(`${API_BASE}/v1/guest-portal/challenge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        confirmationNumber: current.confirmationNumber,
        lastName: current.lastName,
      }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body?.data?.challengeId) {
      setError(body?.error?.message ?? 'Could not issue a new code — contact the front desk.');
      return null;
    }
    return {
      ...current,
      challengeId: body.data.challengeId,
      delivery: body.data.delivery ?? 'email',
      expiresAt: body.data.expiresAt ?? null,
    };
  };

  const handleVerify = async () => {
    const code = otp.join('');
    if (code.length !== 6) {
      setError('Please enter all 6 digits');
      return;
    }
    if (!challenge) {
      setError('Sign in first to receive a verification code.');
      return;
    }
    setIsVerifying(true);
    setError('');
    try {
      const res = await fetch(`${API_BASE}/v1/guest-portal/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          confirmationNumber: challenge.confirmationNumber,
          lastName: challenge.lastName,
          challengeId: challenge.challengeId,
          code,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body?.data?.token) {
        setError(describeError(body));
        setIsVerifying(false);
        return;
      }
      setGuestToken(body.data.token);
      setIsVerified(true);
      setTimeout(() => navigate('/guest-portal'), 1500);
    } catch {
      setError('Could not reach the server — try again in a moment.');
      setIsVerifying(false);
    }
  };

  const handleResend = async () => {
    if (!challenge) return;
    const next = await requestCode(challenge);
    if (!next) return;
    setChallenge(next);
    setOtp(['', '', '', '', '', '']);
    setError('');
    setCanResend(false);
    setResendTimer(60);
    startTimer();
  };

  if (!challenge) {
    return (
      <div className="text-center space-y-4 py-8">
        <AlertTriangle className="mx-auto h-8 w-8 text-text-muted" />
        <p className="text-sm text-text-secondary">
          Start from the sign-in screen to receive a verification code.
        </p>
        <button
          onClick={() => navigate('/guest-portal/auth/login')}
          className="text-xs text-secondary hover:underline"
        >
          Back to Sign In
        </button>
      </div>
    );
  }

  if (isVerified) {
    return (
      <div className="text-center space-y-6 py-8">
        <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-accent/10">
          <CheckCircle2 className="h-10 w-10 text-accent" />
        </div>
        <div>
          <h1 className="text-xl font-bold text-text-primary">Verification Successful</h1>
          <p className="mt-1 text-sm text-text-secondary">
            Your stay is verified. Taking you to your dashboard...
          </p>
        </div>
        <div className="flex justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-secondary" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="text-center">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-secondary/10 mb-4">
          {method === 'sms' ? (
            <Mail className="h-8 w-8 text-secondary" />
          ) : (
            <Mail className="h-8 w-8 text-secondary" />
          )}
        </div>
        <h1 className="text-xl font-bold text-text-primary">Check Your Email</h1>
        <p className="mt-1 text-sm text-text-secondary">
          We sent a 6-digit code to the{' '}
          {challenge.delivery === 'email' ? 'email address' : 'contact details'} on your reservation
        </p>
        {challenge.expiresAt && (
          <p className="mt-0.5 text-xs text-text-muted">
            The code expires at{' '}
            {new Date(challenge.expiresAt).toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
            })}
          </p>
        )}
      </div>

      {/* OTP Input */}
      <div className="space-y-4">
        <div className="flex justify-center gap-2">
          {otp.map((digit, index) => (
            <input
              key={index}
              id={`otp-${index}`}
              type="text"
              inputMode="numeric"
              autoComplete={index === 0 ? 'one-time-code' : 'off'}
              maxLength={1}
              value={digit}
              onChange={(e) => handleChange(index, e.target.value)}
              onKeyDown={(e) => handleKeyDown(index, e)}
              className={cn(
                'h-12 w-12 rounded-xl border bg-surface text-center text-xl font-bold text-text-primary transition-all',
                error
                  ? 'border-danger focus:border-danger focus:ring-2 focus:ring-danger/20'
                  : 'border-border focus:border-secondary focus:ring-2 focus:ring-secondary/20'
              )}
            />
          ))}
        </div>

        {error && (
          <div className="flex items-center justify-center gap-1.5 text-xs text-danger">
            <AlertTriangle className="h-3.5 w-3.5" />
            {error}
          </div>
        )}

        <Button
          className="w-full"
          onClick={handleVerify}
          disabled={isVerifying || otp.join('').length !== 6}
        >
          {isVerifying ? (
            <>
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              Verifying...
            </>
          ) : (
            <>
              Verify <ArrowRight className="ml-2 h-4 w-4" />
            </>
          )}
        </Button>
      </div>

      {/* Resend */}
      <div className="text-center space-y-3">
        <p className="text-xs text-text-muted">
          Didn't receive the code?{' '}
          {canResend ? (
            <button
              onClick={handleResend}
              className="text-secondary hover:underline font-medium inline-flex items-center gap-1"
            >
              <RotateCcw className="h-3 w-3" /> Resend
            </button>
          ) : (
            <span className="text-text-muted">Resend in {resendTimer}s</span>
          )}
        </p>
        <button
          onClick={() => navigate('/guest-portal/auth/login')}
          className="text-xs text-text-secondary hover:text-text-primary transition-colors"
        >
          Back to Sign In
        </button>
      </div>

      {/* Security Note */}
      <div className="rounded-lg border border-border bg-surface p-3 flex items-start gap-2">
        <ShieldCheck className="h-4 w-4 text-secondary shrink-0 mt-0.5" />
        <p className="text-xs text-text-muted">
          For your security, this verification code expires in 10 minutes and stops working after 5
          wrong attempts. Never share your code with anyone.
        </p>
      </div>
    </div>
  );
}
