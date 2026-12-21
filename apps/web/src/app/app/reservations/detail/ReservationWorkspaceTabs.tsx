import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import WorkspaceBody from './ReservationWorkspace.jsx';
import {
  hashToWorkspaceTab,
  isWorkspaceTabId,
  parseWorkspaceTab,
} from '../../../../lib/workspaceTabs';

export default function ReservationWorkspaceTabs({ reservationId }: { reservationId: string }) {
  const location = useLocation();
  const navigate = useNavigate();
  const activeTab = parseWorkspaceTab(location.search, location.hash);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const currentParam = params.get('tab');
    const mapped = hashToWorkspaceTab(location.hash);
    if (isWorkspaceTabId(currentParam)) return;
    if (mapped) {
      params.set('tab', mapped);
      navigate({ pathname: location.pathname, search: `?${params.toString()}` }, { replace: true });
    }
  }, [location.search, location.hash, location.pathname, navigate]);

  const handleTabChange = (nextTab: string) => {
    if (!isWorkspaceTabId(nextTab)) return;
    const params = new URLSearchParams(location.search);
    params.set('tab', nextTab);
    navigate({ pathname: location.pathname, search: `?${params.toString()}` });
  };

  return (
    <WorkspaceBody
      reservationId={reservationId}
      activeTab={activeTab}
      onTabChange={handleTabChange}
    />
  );
}
