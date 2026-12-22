/* apps/web/src/app/app/tasks/GuestRequestsLens.jsx — F8-02 staff Guest requests lens */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  useGuestRequestList,
  useGuestRequestAction,
  useGuestRequestNotes,
} from '../../../hooks/useGuestRequestsStaff';
import { useHousekeepingStaff } from '../../../hooks/useHousekeeping';
import { usePropertyScope } from '../../../hooks/usePropertyScope';
import { Card } from '../../../components/ui/card';
import { Badge } from '../../../components/ui/badge';
import { Button } from '../../../components/ui/button';
import { Input } from '../../../components/ui/input';
import { Label } from '../../../components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../../components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../../../components/ui/table';
import { Drawer } from '../../../components/ui/drawer';
import { Textarea } from '../../../components/ui/textarea';
import { EmptyState } from '../../../components/ui/EmptyState';
import { LoadingSkeleton } from '../../../components/ui/LoadingSkeleton';
import { ErrorState } from '../../../components/ui/ErrorState';
import { toast } from '../../../hooks/use-toast';
import {
  ClipboardList,
  CheckCircle2,
  Play,
  Trash2,
  ExternalLink,
  MessageSquare,
} from 'lucide-react';

const KIND_LABEL = {
  concierge: 'Concierge',
  ticket: 'Support',
  service_request: 'Housekeeping',
  order: 'Order',
};

const KIND_STYLE = {
  concierge: 'bg-violet-500/10 text-violet-500 border-violet-500/20',
  ticket: 'bg-blue-500/10 text-blue-500 border-blue-500/20',
  service_request: 'bg-amber-500/10 text-amber-500 border-amber-500/20',
  order: 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20',
};

const TERMINAL = ['done', 'resolved', 'cancelled', 'skipped', 'closed'];

const errMsg = (e) => e?.response?.data?.error?.message ?? String(e?.message ?? e);

const rowId = (row) => row.canonicalRef?.id;
const rowKind = (row) => row.kind ?? row.canonicalRef?.kind;

const fullName = (row) =>
  [row.guest?.firstName, row.guest?.lastName].filter(Boolean).join(' ') || '—';

export function GuestRequestsLens() {
  const [filters, setFilters] = useState({ status: '', kind: '', q: '' });
  const [openRow, setOpenRow] = useState(null);
  const { current } = usePropertyScope();

  const params = useMemo(
    () => ({
      status: filters.status || undefined,
      kind: filters.kind || undefined,
      q: filters.q || undefined,
      propertyId: current?.id || undefined,
    }),
    [filters, current]
  );

  const listQuery = useGuestRequestList(params);
  const raw = listQuery.data;
  const rows = useMemo(() => (Array.isArray(raw) ? raw : (raw?.data ?? [])), [raw]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <Select
          value={filters.status}
          onValueChange={(v) => setFilters((f) => ({ ...f, status: v }))}
        >
          <SelectTrigger className="w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="">All statuses</SelectItem>
            <SelectItem value="open">Open</SelectItem>
            <SelectItem value="in_progress">In progress</SelectItem>
            <SelectItem value="done">Done</SelectItem>
            <SelectItem value="resolved">Resolved</SelectItem>
            <SelectItem value="cancelled">Cancelled</SelectItem>
          </SelectContent>
        </Select>
        <Select value={filters.kind} onValueChange={(v) => setFilters((f) => ({ ...f, kind: v }))}>
          <SelectTrigger className="w-44">
            <SelectValue placeholder="Kind" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="">All kinds</SelectItem>
            {Object.entries(KIND_LABEL).map(([k, label]) => (
              <SelectItem key={k} value={k}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Input
          className="w-56"
          placeholder="Search title…"
          value={filters.q}
          onChange={(e) => setFilters((f) => ({ ...f, q: e.target.value }))}
        />
      </div>

      {listQuery.isLoading ? (
        <LoadingSkeleton />
      ) : listQuery.isError ? (
        <ErrorState error={listQuery.error} onRetry={() => listQuery.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={ClipboardList}
          title="No guest requests"
          description="Guest portal submissions (concierge, support, housekeeping, orders) land here in real time."
        />
      ) : (
        <Card>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Kind</TableHead>
                <TableHead>Request</TableHead>
                <TableHead>Guest</TableHead>
                <TableHead>Reservation</TableHead>
                <TableHead>Property</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Notes</TableHead>
                <TableHead>Received</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <GuestRequestRow
                  key={row.claimId ?? `${rowKind(row)}-${rowId(row) ?? row.createdAt ?? ''}`}
                  row={row}
                  onOpen={() => setOpenRow(row)}
                />
              ))}
            </TableBody>
          </Table>
        </Card>
      )}

      <GuestRequestInspector
        key={openRow ? `${rowKind(openRow)}:${rowId(openRow)}` : 'none'}
        row={openRow}
        onClose={() => setOpenRow(null)}
      />
    </div>
  );
}

function GuestRequestRow({ row, onOpen }) {
  return (
    <TableRow className="cursor-pointer" onClick={onOpen}>
      <TableCell>
        <Badge variant="outline" className={KIND_STYLE[rowKind(row)] ?? ''}>
          {KIND_LABEL[rowKind(row)] ?? rowKind(row)}
        </Badge>
      </TableCell>
      <TableCell>
        <div className="font-medium">{row.title}</div>
        {row.type && <div className="text-xs text-muted-foreground">{row.type}</div>}
      </TableCell>
      <TableCell>{fullName(row)}</TableCell>
      <TableCell>{row.confirmationNumber ?? '—'}</TableCell>
      <TableCell>{row.propertyName ?? '—'}</TableCell>
      <TableCell>
        <Badge variant="outline">{row.status}</Badge>
      </TableCell>
      <TableCell>
        {(row.internalNotesCount ?? 0) > 0 ? (
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
            <MessageSquare className="h-3 w-3" /> {row.internalNotesCount}
          </span>
        ) : (
          '—'
        )}
      </TableCell>
      <TableCell className="text-sm text-muted-foreground">
        {row.createdAt ? new Date(row.createdAt).toLocaleString() : '—'}
      </TableCell>
    </TableRow>
  );
}

function GuestRequestInspector({ row, onClose }) {
  const actionMut = useGuestRequestAction();
  const staffQuery = useHousekeepingStaff();
  const staff = Array.isArray(staffQuery.data) ? staffQuery.data : (staffQuery.data?.data ?? []);
  const notesQuery = useGuestRequestNotes(
    row ? rowKind(row) : undefined,
    row ? rowId(row) : undefined
  );
  const notes = notesQuery.data ?? [];
  const [assigneeId, setAssigneeId] = useState('');
  const [noteBody, setNoteBody] = useState('');

  if (!row) return null;

  const id = rowId(row);
  const kind = rowKind(row);
  const isOrder = kind === 'order' || !row.claimId;
  const isTerminal = TERMINAL.includes(row.status);
  const isOpen = row.status === 'open';
  const isInProgress = row.status === 'in_progress';

  const act = (action, input) =>
    actionMut.mutate(
      { kind, id, action, input },
      {
        onSuccess: () => toast({ title: `Request ${action}ed` }),
        onError: (e) =>
          toast({ title: 'Action failed', description: errMsg(e), variant: 'destructive' }),
      }
    );

  const submitNote = () => {
    if (!noteBody.trim()) return;
    actionMut.mutate(
      { kind, id, action: 'notes', input: { body: noteBody.trim() } },
      {
        onSuccess: () => {
          toast({ title: 'Note added (staff-only)' });
          setNoteBody('');
        },
        onError: (e) =>
          toast({ title: 'Note failed', description: errMsg(e), variant: 'destructive' }),
      }
    );
  };

  return (
    <Drawer open={!!row} onClose={onClose} title={row.title}>
      <div className="space-y-4">
        <div className="flex flex-wrap gap-2">
          <Badge variant="outline" className={KIND_STYLE[kind] ?? ''}>
            {KIND_LABEL[kind] ?? kind}
          </Badge>
          {row.type && <Badge variant="outline">{row.type}</Badge>}
          <Badge variant="outline">{row.status}</Badge>
        </div>

        <dl className="space-y-1 text-sm">
          <div>
            <dt className="inline text-muted-foreground">Guest: </dt>
            <dd className="inline">{fullName(row)}</dd>
          </div>
          <div>
            <dt className="inline text-muted-foreground">Reservation: </dt>
            <dd className="inline">{row.confirmationNumber ?? '—'}</dd>
          </div>
          <div>
            <dt className="inline text-muted-foreground">Property: </dt>
            <dd className="inline">{row.propertyName ?? '—'}</dd>
          </div>
          <div>
            <dt className="inline text-muted-foreground">Received: </dt>
            <dd className="inline">
              {row.createdAt ? new Date(row.createdAt).toLocaleString() : '—'}
            </dd>
          </div>
        </dl>

        {isOrder && (
          <p className="rounded-md border border-emerald-500/20 bg-emerald-500/5 p-3 text-sm">
            Orders are read-only in this lens — fulfilment runs through the commerce/kitchen flow.
          </p>
        )}

        {!isOrder && !isTerminal && (
          <div className="space-y-3 rounded-md border p-3">
            <div className="space-y-2">
              <Label>Assign to staff</Label>
              <div className="flex gap-2">
                <Select value={assigneeId} onValueChange={setAssigneeId}>
                  <SelectTrigger className="flex-1">
                    <SelectValue placeholder="Select staff…" />
                  </SelectTrigger>
                  <SelectContent>
                    {staff.map((s) => (
                      <SelectItem key={s.id} value={s.id}>
                        {s.name ??
                          [s.firstName, s.lastName].filter(Boolean).join(' ') ??
                          s.email ??
                          s.id}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  size="sm"
                  disabled={!assigneeId || actionMut.isPending}
                  onClick={() => act('assign', { assigneeId })}
                >
                  Assign
                </Button>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {isOpen && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={actionMut.isPending}
                  onClick={() => act('ack')}
                >
                  <Play className="mr-1 h-3.5 w-3.5" /> Acknowledge
                </Button>
              )}
              {(isOpen || isInProgress) && (
                <Button size="sm" disabled={actionMut.isPending} onClick={() => act('complete')}>
                  <CheckCircle2 className="mr-1 h-3.5 w-3.5" /> Complete
                </Button>
              )}
              {(isOpen || isInProgress) && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={actionMut.isPending}
                  onClick={() => {
                    const reason = window.prompt('Cancellation reason (optional)') ?? undefined;
                    act('cancel', reason ? { reason } : undefined);
                  }}
                >
                  <Trash2 className="mr-1 h-3.5 w-3.5" /> Cancel
                </Button>
              )}
              {kind === 'service_request' && (
                <Link
                  to="/app/housekeeping"
                  className="inline-flex items-center gap-1 text-sm text-primary underline-offset-4 hover:underline"
                >
                  <ExternalLink className="h-3.5 w-3.5" /> Housekeeping board
                </Link>
              )}
            </div>
          </div>
        )}

        {!isOrder && (
          <div className="space-y-2">
            <Label>Staff notes (never visible to the guest)</Label>
            <div className="max-h-48 space-y-2 overflow-y-auto rounded-md border p-3">
              {notes.length === 0 ? (
                <p className="text-sm text-muted-foreground">No internal notes yet.</p>
              ) : (
                notes.map((n) => (
                  <div key={n.id} className="space-y-0.5">
                    <p className="whitespace-pre-wrap text-sm">{n.body}</p>
                    <p className="text-xs text-muted-foreground">
                      {n.authorName ?? n.authorId ?? 'staff'} ·{' '}
                      {n.createdAt ? new Date(n.createdAt).toLocaleString() : ''}
                    </p>
                  </div>
                ))
              )}
            </div>
            <div className="flex gap-2">
              <Textarea
                rows={2}
                value={noteBody}
                onChange={(e) => setNoteBody(e.target.value)}
                placeholder="Add an internal note…"
              />
              <Button
                size="sm"
                disabled={!noteBody.trim() || actionMut.isPending}
                onClick={submitNote}
              >
                Add
              </Button>
            </div>
          </div>
        )}
      </div>
    </Drawer>
  );
}
