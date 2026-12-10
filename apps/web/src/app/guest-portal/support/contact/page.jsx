/* src/app/guest-portal/support/contact/page.jsx */
import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ChevronLeft,
  Phone,
  Mail,
  MapPin,
  Clock,
  MessageSquare,
  Loader2,
  AlertTriangle,
} from 'lucide-react';
import { Button } from '../../../../components/ui/button';
import { getGuestToken, guestPortalApi } from '../../../../hooks/guestPortalApi';

export default function GuestContactPage() {
  const navigate = useNavigate();
  const [info, setInfo] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    const token = getGuestToken();
    if (!token) {
      Promise.resolve().then(() => {
        setError('Sign in to see this property’s contact details.');
        setLoading(false);
      });
      return;
    }
    guestPortalApi
      .stay(token)
      .then((data) => setInfo(data))
      .catch((e) => setError(e?.message ?? 'Could not load property details.'))
      .finally(() => setLoading(false));
  }, []);

  const contact = info?.propertyContact ?? {};
  const hasAny = contact.phone || contact.email || contact.address;

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <button
          onClick={() => navigate('/guest-portal/support')}
          className="p-2 -ml-2 rounded-lg hover:bg-surface-elevated"
        >
          <ChevronLeft className="h-5 w-5 text-text-secondary" />
        </button>
        <div className="flex-1">
          <h1 className="text-xl font-bold text-text-primary">
            Contact {info?.propertyName ?? 'the Hotel'}
          </h1>
          <p className="text-sm text-text-secondary">We’re here to help throughout your stay</p>
        </div>
      </div>

      {loading && (
        <div className="flex justify-center py-12">
          <Loader2 className="h-6 w-6 animate-spin text-secondary" />
        </div>
      )}

      {error && !loading && (
        <div className="flex items-start gap-2 rounded-lg border border-border bg-surface p-4">
          <AlertTriangle className="h-4 w-4 text-text-muted mt-0.5" />
          <p className="text-sm text-text-secondary">{error}</p>
        </div>
      )}

      {!loading && !error && !hasAny && (
        <div className="rounded-lg border border-border bg-surface p-4 text-sm text-text-secondary">
          Contact details for this property aren’t configured yet — please reach the front desk
          through the help center below.
        </div>
      )}

      {!loading && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {contact.phone && (
            <a
              href={`tel:${contact.phone}`}
              className="flex items-start gap-3 rounded-xl border border-border bg-surface p-4 transition-all hover:shadow-md hover:border-secondary/30"
            >
              <Phone className="h-5 w-5 text-secondary mt-0.5" />
              <div>
                <h3 className="font-semibold text-text-primary">Call Us</h3>
                <p className="text-sm text-text-secondary mt-1">{contact.phone}</p>
                <p className="text-xs text-text-muted mt-1">Available 24/7</p>
              </div>
            </a>
          )}
          {contact.email && (
            <a
              href={`mailto:${contact.email}`}
              className="flex items-start gap-3 rounded-xl border border-border bg-surface p-4 transition-all hover:shadow-md hover:border-secondary/30"
            >
              <Mail className="h-5 w-5 text-secondary mt-0.5" />
              <div>
                <h3 className="font-semibold text-text-primary">Email Us</h3>
                <p className="text-sm text-text-secondary mt-1">{contact.email}</p>
                <p className="text-xs text-text-muted mt-1">We reply within a few hours</p>
              </div>
            </a>
          )}
          {contact.address && (
            <div className="flex items-start gap-3 rounded-xl border border-border bg-surface p-4">
              <MapPin className="h-5 w-5 text-secondary mt-0.5" />
              <div>
                <h3 className="font-semibold text-text-primary">Visit Us</h3>
                <p className="text-sm text-text-secondary mt-1 whitespace-pre-line">
                  {contact.address}
                </p>
              </div>
            </div>
          )}
          <div className="flex items-start gap-3 rounded-xl border border-border bg-surface p-4">
            <Clock className="h-5 w-5 text-secondary mt-0.5" />
            <div>
              <h3 className="font-semibold text-text-primary">Front Desk Hours</h3>
              <p className="text-sm text-text-secondary mt-1">Open 24 hours</p>
              <p className="text-xs text-text-muted mt-1">
                Check-in from 3:00 PM · Check-out until 11:00 AM
              </p>
            </div>
          </div>
        </div>
      )}

      {!loading && (
        <>
          <div className="rounded-lg border border-border bg-surface p-4">
            <h3 className="text-sm font-semibold text-text-primary mb-1">In-Room Emergencies</h3>
            <p className="text-xs text-text-secondary">
              For emergencies requiring immediate assistance, please call the front desk
              {contact.phone ? ` at ${contact.phone}` : ''} or dial the emergency number posted in
              your room.
            </p>
          </div>

          <div className="rounded-lg border border-border bg-surface p-4">
            <h3 className="text-sm font-semibold text-text-primary mb-1">Prefer to Message Us?</h3>
            <p className="text-xs text-text-secondary mb-3">
              Send us a message through the guest portal and we’ll respond as soon as possible.
            </p>
            <Button size="sm" variant="outline" onClick={() => navigate('/guest-portal/messages')}>
              <MessageSquare className="mr-1.5 h-4 w-4" /> Open Messages
            </Button>
          </div>

          <p className="text-xs text-text-muted text-center">
            For account-specific questions, please have your booking reference ready.
          </p>
        </>
      )}
    </div>
  );
}
