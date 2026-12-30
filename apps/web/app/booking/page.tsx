'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';
import { type FormEvent, Suspense, useEffect, useState } from 'react';
import { PriceLines } from '@/components/price-lines';
import { Scene } from '@/components/scene';
import { useSession } from '@/components/shell';
import { Button, Card, Field, Loading, Problem, Status } from '@/components/ui';
import { api, date, money, nights, plural, type Row, time } from '@/lib/api';

function Pay({ booking, refresh }: { booking: Row; refresh: () => void }) {
  const [left, setLeft] = useState(() => Date.parse(booking.held_until) - Date.now());
  const [note, setNote] = useState('');
  useEffect(() => {
    const t = setInterval(() => setLeft(Date.parse(booking.held_until) - Date.now()), 1000);
    return () => clearInterval(t);
  }, [booking.held_until]);
  const pay = useMutation({
    mutationFn: async (outcome: string) => {
      const p = await api(`/reservations/${booking.id}/payments`, 'POST');
      return api(`/sandbox/payments/${p.id}`, 'POST', { outcome });
    },
    onSuccess: (r) => setNote(({ failed: 'The payment was declined. You can try again.', pending: 'Paid, but the message from the bank is late. We check again within a minute or two.' } as Record<string, string>)[r.status] ?? ''),
    onSettled: refresh,
  });
  if (left <= 0) return <Card title="Time is over"><p>The room was not paid in time, so we gave it back. Please search again.</p></Card>;
  const min = Math.floor(left / 60_000), sec = Math.floor(left / 1000) % 60;
  return (
    <Card title={`Pay ${money(booking.total, booking.currency)}`} action={<p className="rounded-lg bg-sun px-3 py-1 font-semibold" role="timer">{min}:{String(sec).padStart(2, '0')} left</p>}>
      <p className="mb-4">This is a practice payment. No real money moves and no card number is needed. Choose what the bank should answer:</p>
      <div className="flex flex-wrap gap-3">
        <Button tone="book" busy={pay.isPending} onClick={() => pay.mutate('success')}>Pay now</Button>
        <Button tone="plain" disabled={pay.isPending} onClick={() => pay.mutate('declined')}>Test: card declined</Button>
        <Button tone="plain" disabled={pay.isPending} onClick={() => pay.mutate('lost_callback')}>Test: late bank message</Button>
      </div>
      <p role="status" className="mt-4 font-medium">{note}</p>
      <Problem error={pay.error} />
    </Card>
  );
}

function CancelBox({ booking, refresh }: { booking: Row; refresh: () => void }) {
  const { user } = useSession();
  const [reason, setReason] = useState('');
  const [waive, setWaive] = useState(false);
  const cost = useQuery({ queryKey: ['cancel', booking.id, booking.status], queryFn: () => api(`/reservations/${booking.id}/cancellation`) });
  const q = cost.data;
  const refund = q && (waive ? q.paid : q.refund);
  const cancel = useMutation({
    mutationFn: () => api(`/reservations/${booking.id}/cancel`, 'POST', { expectedRefund: refund, reason, waiveFee: waive }),
    onSuccess: refresh, onError: () => { cost.refetch(); },
  });
  return (
    <Card title="Cancel this booking">
      {cost.error ? <Problem error={cost.error} /> : !q ? <Loading /> : (
        <form className="space-y-4" onSubmit={(e: FormEvent) => { e.preventDefault(); cancel.mutate(); }}>
          {Number(q.paid) > 0 && <p>You paid {money(q.paid, q.currency)}. Fee: <b className="font-semibold">{money(waive ? 0 : q.fee, q.currency)}</b>. Money back: <b className="font-semibold">{money(refund, q.currency)}</b>.</p>}
          {q.free_until && new Date(q.free_until) > new Date() && <p className="text-soft">Free until {time(q.free_until)}.</p>}
          {user!.role === 'support' && Number(q.fee) > 0 && <label className="flex items-center gap-2"><input type="checkbox" className="size-5 accent-sea" checked={waive} onChange={(e) => setWaive(e.target.checked)} />Remove the fee for this traveler</label>}
          <Field label="Reason"><input required maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
          <Problem error={cancel.error} />
          <Button type="submit" tone="danger" busy={cancel.isPending}>Cancel booking</Button>
        </form>
      )}
    </Card>
  );
}

function Booking() {
  const id = useSearchParams().get('id') ?? '';
  const { user } = useSession();
  const client = useQueryClient();
  const b = useQuery({ queryKey: ['booking', id], queryFn: () => api(`/reservations/${id}`), refetchInterval: 5000 });
  const refresh = () => { client.invalidateQueries(); };
  if (b.isPending) return <Loading />;
  if (b.error) return <Problem error={b.error} retry={b.refetch} />;
  const r = b.data;
  const canCancel = ['traveler', 'support'].includes(user!.role) && ['held', 'confirmed'].includes(r.status);
  return (
    <>
      <div className="grid overflow-hidden rounded-xl border border-line bg-white sm:grid-cols-[16rem_1fr]">
        <Scene kind={r.scene} id={r.id} className="h-40 w-full sm:h-full" />
        <div className="space-y-2 p-6">
          <div className="flex flex-wrap items-center gap-3"><h1 className="text-4xl">{r.property_name}</h1><Status value={r.status} /></div>
          <p className="text-soft">{r.address}</p>
          <p className="text-lg">{date(r.check_in)} to {date(r.check_out)} ({plural(nights(r.check_in, r.check_out), 'night')}), {plural(r.guests, 'guest')}, {plural(r.rooms, 'room')}</p>
          <p>Booking code: <b className="font-semibold tracking-wide">{r.code}</b></p>
        </div>
      </div>
      {r.status === 'held' && user!.role === 'traveler' && <Pay booking={r} refresh={refresh} />}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Room and guests">
          <dl className="grid grid-cols-[7rem_1fr] gap-y-3 [&_dt]:text-soft">
            <dt>Room</dt><dd>{r.room_name}</dd><dt>Plan</dt><dd>{r.plan_name}{r.breakfast && ', breakfast included'}</dd><dt>Guests</dt><dd>{r.names.join(', ')}</dd>
            {r.phone && <><dt>Phone</dt><dd>{r.phone}</dd></>}
            <dt>Cancel rule</dt><dd>{r.free_days === null ? 'No money back' : `Free until ${plural(r.free_days, 'day')} before check-in, then ${Number(r.fee_percent)}% fee`}</dd>
          </dl>
        </Card>
        <Card title="Price"><PriceLines quote={r.quote} rooms={r.rooms} /></Card>
        <Card title="History">
          <ol className="space-y-3">{r.history.map((h: any, i: number) => <li key={i} className="flex flex-wrap items-center gap-3"><Status value={h.status} /><span className="text-soft">{time(h.at)}</span>{h.note && <span>{h.note}</span>}</li>)}</ol>
          {!!r.payments.length && <ul className="mt-5 space-y-2 border-t border-line pt-4">{r.payments.map((p: any) => <li key={p.id}>Payment {money(p.amount, r.currency)}: <Status value={p.status} /> {p.note}</li>)}</ul>}
          {r.refund && <p className="mt-2">Money back {money(r.refund.amount, r.currency)}: <b className="font-semibold">{({ pending: 'on the way', succeeded: 'done', failed: 'delayed, support is working on it' } as Record<string, string>)[r.refund.status]}</b></p>}
        </Card>
        {canCancel && <CancelBox booking={r} refresh={refresh} />}
      </div>
    </>
  );
}
export default function Page() { return <Suspense><Booking /></Suspense>; }
