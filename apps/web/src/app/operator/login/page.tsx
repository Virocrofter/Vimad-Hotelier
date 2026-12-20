import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { useLiveFlag } from '../../../components/FlagsProvider';
import { loginOperator } from '../../../api/operator';
import { useOperatorAuthStore } from '../../../stores/operatorAuthStore';
import { OPERATOR_PORTAL_FLAG, isOperatorUserRole } from '../operatorNav';

export default function OperatorLoginPage() {
  const enabled = useLiveFlag(OPERATOR_PORTAL_FLAG, false);
  const token = useOperatorAuthStore((state) => state.token);
  const user = useOperatorAuthStore((state) => state.user);
  const setSession = useOperatorAuthStore((state) => state.setSession);
  const navigate = useNavigate();
  const [tenantSlug, setTenantSlug] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (token && isOperatorUserRole(user?.role)) {
    return <Navigate to="/operator" replace />;
  }

  if (!enabled) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background p-6">
        <section className="max-w-md rounded-xl border border-border bg-surface p-6 text-center">
          <h1 className="text-xl font-semibold text-text-primary">
            Operator portal is not enabled
          </h1>
          <p className="mt-2 text-sm text-text-secondary">
            The operator_portal feature flag is currently off.
          </p>
        </section>
      </main>
    );
  }

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    setNotice('');
    setSubmitting(true);
    try {
      const result = await loginOperator({ tenantSlug, email, password });
      if (result.twoFactorRequired) {
        setNotice(
          'This account requires two-factor verification. Operator TOTP enrolment and login arrive with Round 10A.'
        );
        return;
      }
      if (
        !result.token ||
        !result.refreshToken ||
        !result.user ||
        !isOperatorUserRole(result.user.role)
      ) {
        setError(
          'These credentials are not for a tour-operator account. Use your property operator login.'
        );
        return;
      }
      setSession({ token: result.token, refreshToken: result.refreshToken, user: result.user });
      navigate('/operator', { replace: true });
    } catch {
      setError('Sign-in failed. Check the tenant slug, email and password, then try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-4">
      <section className="w-full max-w-md rounded-2xl border border-border bg-surface p-6 shadow-sm">
        <p className="text-xs font-semibold uppercase tracking-wide text-text-muted">
          Separate operator workspace
        </p>
        <h1 className="mt-2 text-2xl font-semibold text-text-primary">Operator sign in</h1>
        <p className="mt-1 text-sm text-text-secondary">
          Use your tour-operator credentials. Staff navigation is not available here.
        </p>
        {error && (
          <p
            role="alert"
            className="mt-4 rounded-lg border border-danger/30 p-3 text-sm text-danger"
          >
            {error}
          </p>
        )}
        {notice && (
          <p
            role="status"
            className="mt-4 rounded-lg border border-border p-3 text-sm text-text-secondary"
          >
            {notice}
          </p>
        )}
        <form onSubmit={(event) => void submit(event)} className="mt-6 space-y-4">
          <div>
            <label
              htmlFor="operatorTenantSlug"
              className="block text-xs font-medium text-text-primary"
            >
              Property or company code
            </label>
            <input
              id="operatorTenantSlug"
              value={tenantSlug}
              onChange={(event) => setTenantSlug(event.target.value)}
              required
              autoComplete="organization"
              className="mt-1 h-11 w-full rounded-lg border border-input bg-surface px-3 text-sm text-text-primary"
            />
          </div>
          <div>
            <label htmlFor="operatorEmail" className="block text-xs font-medium text-text-primary">
              Email
            </label>
            <input
              id="operatorEmail"
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
              autoComplete="username"
              className="mt-1 h-11 w-full rounded-lg border border-input bg-surface px-3 text-sm text-text-primary"
            />
          </div>
          <div>
            <label
              htmlFor="operatorPassword"
              className="block text-xs font-medium text-text-primary"
            >
              Password
            </label>
            <input
              id="operatorPassword"
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
              autoComplete="current-password"
              className="mt-1 h-11 w-full rounded-lg border border-input bg-surface px-3 text-sm text-text-primary"
            />
          </div>
          <button
            type="submit"
            disabled={submitting}
            className="min-h-[44px] w-full rounded-lg bg-secondary px-4 text-sm font-medium text-secondary-foreground disabled:opacity-60"
          >
            {submitting ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
        <p className="mt-4 text-center text-xs text-text-muted">
          Support: contact your Vimad operator onboarding team.
        </p>
      </section>
    </main>
  );
}
