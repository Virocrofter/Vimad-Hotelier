import { apiClient } from './client';
import type { PaginatedResponse, PaginationParams } from './types';
import type { Reservation } from '../types';

export type { Reservation };

export interface ReservationListParams extends PaginationParams {
  status?: string;
  source?: string;
  propertyId?: string;
  guestId?: string;
  search?: string;
  arrivalFrom?: string;
  arrivalTo?: string;
  departureFrom?: string;
  departureTo?: string;
  /** Overlap filter: reservations active anywhere in [from, to) — used by the room plan */
  from?: string;
  to?: string;
}

export interface CreateReservationInput {
  propertyId: string;
  guestId: string;
  arrivalDate: string;
  departureDate: string;
  nights: number;
  rate?: number;
  adults?: number;
  children?: number;
  roomTypeId?: string;
  roomId?: string;
  /** F6-04 multi-room: book several concrete rooms on one reservation. */
  roomIds?: string[];
  source?: string;
  notes?: string;
  ratePlanId?: string;
  eta?: string;
  specialRequests?: string;
  marketSegment?: string;
  guaranteed?: boolean;
  houseUse?: boolean;
  /** F6-04 double-submit replay key. */
  clientMutationId?: string;
}

export interface UpdateReservationInput {
  arrivalDate?: string;
  departureDate?: string;
  nights?: number;
  adults?: number;
  children?: number;
  notes?: string;
  source?: string;
  roomId?: string;
  rate?: number;
  ratePlanId?: string;
  eta?: string;
  specialRequests?: string;
  marketSegment?: string;
  guaranteed?: boolean;
  houseUse?: boolean;
  doNotMove?: boolean;
  fixedRoom?: boolean;
}

export interface AssignRoomInput {
  roomId: string;
  rate?: number;
}

export interface ReservationTrace {
  id: string;
  reservationId: string;
  body: string;
  department: string;
  dueAt?: string | null;
  resolvedAt?: string | null;
  resolvedBy?: string | null;
  createdById?: string | null;
  createdAt: string;
}

export interface ReservationCompanion {
  id: string;
  reservationId: string;
  guestId?: string | null;
  firstName: string;
  lastName: string;
  relationship?: string | null;
  sharesFolio: boolean;
  createdAt: string;
}

export interface CreateTraceInput {
  body: string;
  department?: string;
  dueAt?: string;
}

export interface AddCompanionInput {
  guestId?: string;
  firstName: string;
  lastName: string;
  relationship?: string;
  sharesFolio?: boolean;
}

export async function listReservations(
  params?: ReservationListParams
): Promise<PaginatedResponse<Reservation>> {
  const response = await apiClient.get<PaginatedResponse<Reservation>>('/reservations', {
    params,
  });
  return response.data;
}

export async function getReservation(id: string): Promise<{ data: Reservation }> {
  const response = await apiClient.get<{ data: Reservation }>(`/reservations/${id}`);
  return response.data;
}

export async function createReservation(
  input: CreateReservationInput
): Promise<{ data: Reservation }> {
  const response = await apiClient.post<{ data: Reservation }>('/reservations', input);
  return response.data;
}

export async function updateReservation(
  id: string,
  input: UpdateReservationInput
): Promise<{ data: Reservation }> {
  const response = await apiClient.patch<{ data: Reservation }>(`/reservations/${id}`, input);
  return response.data;
}

export async function deleteReservation(id: string): Promise<void> {
  await apiClient.delete(`/reservations/${id}`);
}

export async function assignRoom(
  id: string,
  input: AssignRoomInput
): Promise<{ data: Reservation }> {
  const response = await apiClient.post<{ data: Reservation }>(
    `/reservations/${id}/assign-room`,
    input
  );
  return response.data;
}

export async function getReservationWorkspace(id: string): Promise<{ data: any }> {
  const response = await apiClient.get<{ data: any }>(`/reservation-workspace/${id}`);
  return response.data;
}

export async function checkInReservation(
  id: string,
  opts?: { idDocType?: string; idDocNumber?: string; force?: boolean; idempotencyKey?: string }
): Promise<{ data: Reservation }> {
  const response = await apiClient.post<{ data: Reservation }>(
    `/reservations/${id}/check-in`,
    { idDocType: opts?.idDocType, idDocNumber: opts?.idDocNumber, force: opts?.force },
    { headers: opts?.idempotencyKey ? { 'Idempotency-Key': opts.idempotencyKey } : undefined }
  );
  return response.data;
}

export async function checkOutReservation(id: string): Promise<{ data: Reservation }> {
  const response = await apiClient.post<{ data: Reservation }>(`/reservations/${id}/check-out`);
  return response.data;
}

export async function cancelReservation(
  id: string,
  reason?: string
): Promise<{ data: Reservation }> {
  const response = await apiClient.post<{ data: Reservation }>(`/reservations/${id}/cancel`, {
    reason,
  });
  return response.data;
}

export async function noShowReservation(id: string): Promise<{ data: Reservation }> {
  const response = await apiClient.post<{ data: Reservation }>(`/reservations/${id}/no-show`);
  return response.data;
}

export async function resendConfirmation(id: string): Promise<{ success: boolean }> {
  const response = await apiClient.post<{ success: boolean }>(
    `/reservations/${id}/resend-confirmation`
  );
  return response.data;
}

export async function updateStayRate(stayId: string, rate: number): Promise<{ data: Reservation }> {
  const response = await apiClient.patch<{ data: Reservation }>(`/reservations/stays/${stayId}`, {
    rate,
  });
  return response.data;
}

export interface DateChangeQuoteResult {
  quoteId: string;
  version: number;
  [key: string]: unknown;
}

export async function quoteReservationDateChange(
  id: string,
  input: { arrivalDate: string; departureDate: string }
): Promise<DateChangeQuoteResult> {
  const response = await apiClient.post<{ data: DateChangeQuoteResult }>(
    `/reservations/${id}/date-change/quote`,
    input
  );
  return response.data.data;
}

export async function commitReservationDateChange(
  id: string,
  input: { quoteId: string; version: number }
): Promise<unknown> {
  const response = await apiClient.post<{ data: unknown }>(
    `/reservations/${id}/date-change/commit`,
    input
  );
  return response.data.data;
}

export async function listTraces(reservationId: string): Promise<{ data: ReservationTrace[] }> {
  const response = await apiClient.get<{ data: ReservationTrace[] }>(
    `/reservations/${reservationId}/traces`
  );
  return response.data;
}

export async function createTrace(
  reservationId: string,
  input: CreateTraceInput
): Promise<{ data: ReservationTrace }> {
  const response = await apiClient.post<{ data: ReservationTrace }>(
    `/reservations/${reservationId}/traces`,
    input
  );
  return response.data;
}

export async function resolveTrace(traceId: string): Promise<{ data: ReservationTrace }> {
  const response = await apiClient.post<{ data: ReservationTrace }>(
    `/reservations/traces/${traceId}/resolve`
  );
  return response.data;
}

export async function listCompanions(
  reservationId: string
): Promise<{ data: ReservationCompanion[] }> {
  const response = await apiClient.get<{ data: ReservationCompanion[] }>(
    `/reservations/${reservationId}/companions`
  );
  return response.data;
}

export async function addCompanion(
  reservationId: string,
  input: AddCompanionInput
): Promise<{ data: ReservationCompanion }> {
  const response = await apiClient.post<{ data: ReservationCompanion }>(
    `/reservations/${reservationId}/companions`,
    input
  );
  return response.data;
}

export async function removeCompanion(companionId: string): Promise<{ success: boolean }> {
  const response = await apiClient.delete<{ success: boolean }>(
    `/reservations/companions/${companionId}`
  );
  return response.data;
}

/* ─── F6-04 front desk: keys, folios, till ─── */

export interface KeyIssuance {
  id: string;
  roomId: string;
  reservationId?: string | null;
  guestName?: string | null;
  status: string;
  issuedAt: string;
}

export async function issueKey(input: {
  roomId: string;
  reservationId?: string;
  guestName?: string;
  idempotencyKey?: string;
}): Promise<{ data: KeyIssuance }> {
  const { idempotencyKey, ...body } = input;
  const response = await apiClient.post<{ data: KeyIssuance }>('/keys/issue', body, {
    headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
  });
  return response.data;
}

export interface FolioItem {
  id: string;
  type: string;
  description: string;
  amount: number | string;
  quantity: number;
  postedAt: string;
}

export interface Folio {
  id: string;
  reservationId: string;
  status: string;
  totalCharges: number | string;
  totalPayments: number | string;
  balance: number | string;
  items?: FolioItem[];
}

export async function listFolios(params: {
  reservationId: string;
  status?: string;
}): Promise<{ data: Folio[] }> {
  const response = await apiClient.get<{ data: Folio[] }>('/folios', { params });
  return response.data;
}

export async function getFolio(id: string): Promise<{ data: Folio }> {
  const response = await apiClient.get<{ data: Folio }>(`/folios/${id}`);
  return response.data;
}

export async function postFolioPayment(
  folioId: string,
  input: { type: 'cash' | 'card' | 'bank_transfer' | 'check' | 'voucher'; amount: number; idempotencyKey?: string }
): Promise<{ data: FolioItem }> {
  const { idempotencyKey, ...body } = input;
  const response = await apiClient.post<{ data: FolioItem }>(`/folios/${folioId}/payments`, body, {
    headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
  });
  return response.data;
}

export async function chargeToRoom(input: {
  reservationId: string;
  description: string;
  amountMinor: number;
  currency?: string;
  idempotencyKey?: string;
}): Promise<{ data: FolioItem & { amountMinor: number } }> {
  const { idempotencyKey, ...body } = input;
  const response = await apiClient.post<{ data: FolioItem & { amountMinor: number } }>(
    '/folios/charge-to-room',
    { currency: 'ZAR', ...body },
    { headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined }
  );
  return response.data;
}

export interface TillSession {
  id: string;
  propertyId: string;
  status: string;
  openingFloatMinor: number;
  openedAt: string;
  openedById: string;
}

export interface FrontDeskSummary {
  session: TillSession | null;
  todayCashMinor: number;
  todayCardMinor: number;
  paymentCount: number;
}

export async function frontDeskSummary(propertyId: string): Promise<{ data: FrontDeskSummary }> {
  const response = await apiClient.get<{ data: FrontDeskSummary }>('/till/front-desk/summary', {
    params: { propertyId },
  });
  return response.data;
}

export async function openTillSession(input: {
  propertyId: string;
  openingFloatMinor: number;
}): Promise<{ data: TillSession }> {
  const response = await apiClient.post<{ data: TillSession }>('/till/sessions/open', input);
  return response.data;
}

/* ─── F6-04 groups (group-block option on the new-reservation page) ─── */

export interface GroupBlockInput {
  roomTypeId: string;
  roomsBlocked: number;
  rate?: number;
  notes?: string;
}

export async function createGroup(input: {
  propertyId: string;
  name: string;
  blockType?: string;
  arrivalDate: string;
  departureDate: string;
  blocks: GroupBlockInput[];
}): Promise<{ data: { id: string } }> {
  const response = await apiClient.post<{ data: { id: string } }>('/groups', input);
  return response.data;
}

/* ─── F6-04 rates (quote-first create) ─── */

export interface RateQuote {
  ratePlanId: string;
  baseRate: number;
  nightly: Array<{ date: string; rate: number; source: string }>;
  total: number;
}

export async function getRateQuote(params: {
  propertyId: string;
  roomTypeId: string;
  from: string;
  to: string;
  ratePlanId: string;
}): Promise<{ data: RateQuote }> {
  const response = await apiClient.get<{ data: RateQuote }>('/rates/quote', { params });
  return response.data;
}

export interface RatePlan {
  id: string;
  name: string;
  code?: string;
  baseRate: number | string;
  status: string;
  roomTypeId?: string | null;
}

export async function listRatePlans(params: {
  propertyId: string;
  roomTypeId?: string;
}): Promise<{ data: RatePlan[] }> {
  const response = await apiClient.get<{ data: RatePlan[] }>('/rates/plans', { params });
  return response.data;
}
