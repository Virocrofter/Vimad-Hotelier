/* src/app/guest-portal/check-in/page.jsx — §9.3 compatibility alias.
 * The pre-check-in flow consolidated into the online check-in session
 * (GuestCheckinSession): vehicle, stay preferences and the digital-key opt-in
 * now live in its "Stay details" step with the same preferences payload; ID
 * capture and payment run through the session's durable, verified steps.
 * This route redirects so existing links keep working.
 */
import { useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';

export default function GuestCheckInRedirect() {
  const navigate = useNavigate();
  const [params] = useSearchParams();

  useEffect(() => {
    const qs = params.toString();
    navigate('/guest-portal/check-in/online' + (qs ? `?${qs}` : ''), { replace: true });
  }, [navigate, params]);

  return null;
}
