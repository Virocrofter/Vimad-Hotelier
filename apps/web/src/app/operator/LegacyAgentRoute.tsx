import { Suspense, lazy } from 'react';
import { LegacyAgentRedirect } from './OperatorAuthGuard';

const AgentPage = lazy(() => import('../app/agent/page'));

export default function LegacyAgentRoute() {
  return (
    <LegacyAgentRedirect>
      <Suspense fallback={<p className="p-6 text-sm text-text-muted">Loading agent view…</p>}>
        <AgentPage />
      </Suspense>
    </LegacyAgentRedirect>
  );
}
