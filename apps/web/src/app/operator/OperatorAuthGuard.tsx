import type { ReactNode } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { useLiveFlag } from '../../components/FlagsProvider';
import { useAuthStore } from '../../stores/authStores';
import { useOperatorAuthStore } from '../../stores/operatorAuthStore';
import {
  OPERATOR_PORTAL_FLAG,
  isOperatorAdmin,
  isOperatorUserRole,
  shouldRedirectAgentPath,
} from './operatorNav';

export default function OperatorAuthGuard({ children }: { children: ReactNode }) {
  const enabled = useLiveFlag(OPERATOR_PORTAL_FLAG, false);
  const token = useOperatorAuthStore((state) => state.token);
  const user = useOperatorAuthStore((state) => state.user);

  if (!enabled) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background p-6">
        <section className="max-w-md rounded-xl border border-border bg-surface p-6 text-center shadow-sm">
          <h1 className="text-xl font-semibold text-text-primary">
            Operator portal is not enabled
          </h1>
          <p className="mt-2 text-sm text-text-secondary">
            The operator_portal feature flag is currently off. No operator actions are available.
          </p>
        </section>
      </main>
    );
  }

  if (!token || !user || !isOperatorUserRole(user.role)) {
    return <Navigate to="/operator/login" replace />;
  }
  return <>{children}</>;
}

export function OperatorAdminOnly({ children }: { children: ReactNode }) {
  const role = useOperatorAuthStore((state) => state.user?.role);
  if (!isOperatorAdmin(role)) {
    return (
      <section className="rounded-xl border border-border bg-surface p-6">
        <h1 className="text-xl font-semibold text-text-primary">Operator admin access required</h1>
        <p className="mt-2 text-sm text-text-secondary">
          Users management is available only to operator admins. This request was not granted.
        </p>
        <Link
          to="/operator"
          className="mt-4 inline-block text-sm font-medium text-secondary underline"
        >
          Back to Availability
        </Link>
      </section>
    );
  }
  return <>{children}</>;
}

export function LegacyAgentRedirect({ children }: { children: ReactNode }) {
  const user = useAuthStore((state) => state.user);
  if (shouldRedirectAgentPath(user?.role)) {
    return <Navigate to="/operator" replace />;
  }
  return <>{children}</>;
}
