/* src/app/guest-portal/auth/register/page.jsx */
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, CheckCircle2, Loader2, AlertTriangle, Link2 } from 'lucide-react';
import { cn } from '../../../../lib/utils';
import { Button } from '../../../../components/ui/button';
import { setGuestToken } from '../../../../hooks/guestPortalApi';

const API_BASE = (
  import.meta.env.VITE_API_BASE_URL ??
  import.meta.env.VITE_API_URL ??
  'http://localhost:3001'
).replace(/\/$/, '');

export default function GuestRegisterPage() {
  const navigate = useNavigate();
  const [step, setStep] = useState(1);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [challenge, setChallenge] = useState(null);
  const [otp, setOtp] = useState(['', '', '', '', '', '']);
  const [form, setForm] = useState({ bookingRef: '', lastName: '' });

  const update = (key, value) => setForm((p) => ({ ...p, [key]: value }));

  const describeError = (body) => {
    const code = body?.error?.code;
    if (code === 'CHALLENGE_EXPIRED') return 'This code expired — go back and request a new one.';
    if (code === 'CHALLENGE_LOCKED') return 'Too many attempts — go back and request a new code.';
    if (code === 'VERIFY_FAILED') return 'Invalid code. Please try again.';
    return body?.error?.message ?? 'Could not verify your reservation — contact the front desk.';
  };

  const handleFindReservation = async (e) => {
    e.preventDefault();
    setIsLoading(true);
    setError('');
    try {
      const res = await fetch(`${API_BASE}/v1/guest-portal/challenge`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          confirmationNumber: form.bookingRef.trim(),
          lastName: form.lastName.trim(),
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body?.data?.challengeId) {
        setError(describeError(body));
        setIsLoading(false);
        return;
      }
      setChallenge({
        confirmationNumber: form.bookingRef.trim(),
        lastName: form.lastName.trim(),
        challengeId: body.data.challengeId,
        delivery: body.data.delivery ?? 'email',
      });
      setStep(2);
    } catch {
      setError('Could not reach the server — try again in a moment.');
    }
    setIsLoading(false);
  };

  const handleChange = (index, value) => {
    if (!/^\d*$/.test(value)) return;
    const next = [...otp];
    next[index] = value;
    setOtp(next);
    setError('');
    if (value && index < 5) document.getElementById(`reg-otp-${index + 1}`)?.focus();
  };

  const handleKeyDown = (index, e) => {
    if (e.key === 'Backspace' && !otp[index] && index > 0) {
      document.getElementById(`reg-otp-${index - 1}`)?.focus();
    }
    if (e.key === 'Enter') handleVerify(e);
  };

  const handleVerify = async (e) => {
    e.preventDefault();
    const code = otp.join('');
    if (code.length !== 6) {
      setError('Please enter all 6 digits');
      return;
    }
    setIsLoading(true);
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
        setIsLoading(false);
        return;
      }
      setGuestToken(body.data.token);
      setStep(3);
    } catch {
      setError('Could not reach the server — try again in a moment.');
    }
    setIsLoading(false);
  };

  return (
    <div className="space-y-6">
      {/* Progress */}
      <div className="flex items-center gap-2">
        {[1, 2, 3].map((s) => (
          <div
            key={s}
            className={cn('h-1.5 flex-1 rounded-full', s <= step ? 'bg-secondary' : 'bg-border')}
          />
        ))}
      </div>

      {step === 1 && (
        <>
          <div className="text-center">
            <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-secondary/10">
              <Link2 className="h-8 w-8 text-secondary" />
            </div>
            <h1 className="text-xl font-bold text-text-primary">Link Your Stay</h1>
            <p className="mt-1 text-sm text-text-secondary">
              We'll verify your booking with a one-time code before linking it to this device
            </p>
          </div>
          {error && (
            <div className="flex items-center justify-center gap-1.5 text-xs text-danger">
              <AlertTriangle className="h-3.5 w-3.5" />
              {error}
            </div>
          )}
          <form onSubmit={handleFindReservation} className="space-y-4">
            <div>
              <label className="mb-1 block text-xs font-medium text-text-secondary">
                Booking Reference
              </label>
              <input
                type="text"
                value={form.bookingRef}
                onChange={(e) => update('bookingRef', e.target.value)}
                placeholder="e.g. VMD-8X2K9P"
                className="h-10 w-full rounded-md border border-border bg-surface px-4 text-sm text-text-primary placeholder:text-text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-text-secondary">
                Last Name
              </label>
              <input
                type="text"
                value={form.lastName}
                onChange={(e) => update('lastName', e.target.value)}
                placeholder="As on reservation"
                className="h-10 w-full rounded-md border border-border bg-surface px-4 text-sm text-text-primary placeholder:text-text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>
            <Button type="submit" className="w-full" isLoading={isLoading}>
              Send Verification Code <ArrowRight className="h-4 w-4" />
            </Button>
          </form>
        </>
      )}

      {step === 2 && (
        <>
          <div className="text-center">
            <h1 className="text-xl font-bold text-text-primary">Enter Your Code</h1>
            <p className="mt-1 text-sm text-text-secondary">
              We sent a 6-digit code to the{' '}
              {challenge?.delivery === 'email' ? 'email address' : 'contact details'} on your
              reservation
            </p>
          </div>
          {error && (
            <div className="flex items-center justify-center gap-1.5 text-xs text-danger">
              <AlertTriangle className="h-3.5 w-3.5" />
              {error}
            </div>
          )}
          <form onSubmit={handleVerify} className="space-y-4">
            <div className="flex justify-center gap-2">
              {otp.map((digit, index) => (
                <input
                  key={index}
                  id={`reg-otp-${index}`}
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
            <Button type="submit" className="w-full" isLoading={isLoading}>
              {isLoading ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Verifying...
                </>
              ) : (
                <>
                  Verify & Link Stay <ArrowRight className="ml-2 h-4 w-4" />
                </>
              )}
            </Button>
          </form>
          <div className="text-center">
            <button
              onClick={() => {
                setStep(1);
                setOtp(['', '', '', '', '', '']);
                setError('');
              }}
              className="text-xs text-text-secondary hover:text-text-primary transition-colors"
            >
              Back
            </button>
          </div>
        </>
      )}

      {step === 3 && (
        <div className="text-center space-y-4">
          <div className="flex justify-center">
            <div className="flex h-16 w-16 items-center justify-center rounded-full bg-accent/10">
              <CheckCircle2 className="h-8 w-8 text-accent" />
            </div>
          </div>
          <h1 className="text-xl font-bold text-text-primary">Stay Linked!</h1>
          <p className="text-sm text-text-secondary">
            Your reservation is verified and linked to this device. No password needed — your
            booking reference and one-time codes keep your stay secure.
          </p>
          <Button onClick={() => navigate('/guest-portal')} className="w-full">
            Go to My Stay <ArrowRight className="ml-2 h-4 w-4" />
          </Button>
        </div>
      )}

      <div className="text-center">
        <a href="/guest-portal/auth/login" className="text-xs text-secondary hover:underline">
          Already verified? Sign in
        </a>
      </div>
    </div>
  );
}
