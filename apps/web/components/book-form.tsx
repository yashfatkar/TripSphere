'use client';
import { useMutation } from '@tanstack/react-query';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { type FormEvent, useRef, useState } from 'react';
import { z } from 'zod';
import { api, ApiError, type Row } from '@/lib/api';
import { PriceLines } from './price-lines';
import type { Trip } from './search-form';
import { useSession } from './shell';
import { Button, Card, Field, Problem } from './ui';

export const Guest = z.object({
  name: z.string().trim().min(1, 'Enter the main guest’s name').max(100),
  phone: z.string().trim().regex(/^\+?[0-9 ]{8,15}$/, 'Enter a phone number like +91 90000 00001'),
});

export function BookForm({ option, trip, coupon, refresh }: { option: Row; trip: Trip; coupon: string; refresh: () => void }) {
  const { user } = useSession();
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const key = useRef(crypto.randomUUID()); // the same key on every retry, so one click makes one booking
  const [v, setV] = useState({ name: user?.name ?? '', phone: '' });
  const [others, setOthers] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: () => api('/reservations', 'POST', {
      ratePlanId: option.rate_plan_id, checkIn: trip.checkIn, checkOut: trip.checkOut, rooms: Number(trip.rooms), guests: Number(trip.guests),
      names: [v.name, ...others.split(',')].map((n) => n.trim()).filter(Boolean), phone: v.phone, coupon: coupon || undefined, expectedTotal: option.quote.total,
    }, { 'idempotency-key': key.current }),
    onSuccess: (r) => router.push(`/booking?id=${r.id}`),
    onError: (e) => { key.current = crypto.randomUUID(); if (e instanceof ApiError) { setErrors(e.fields); if (e.status === 409) refresh(); } },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const r = Guest.safeParse(v);
    setErrors(r.success ? {} : Object.fromEntries(r.error.issues.map((i) => [String(i.path[0]), i.message])));
    if (r.success) save.mutate();
  };
  return (
    <Card title={`${option.room_name}, ${option.plan_name}`}>
      <div className="grid gap-8 md:grid-cols-2">
        <PriceLines quote={option.quote} rooms={Number(trip.rooms)} />
        {!user ? (
          <div className="space-y-4"><p>Sign in to book this room. Your choice of dates stays.</p><Link className="inline-block rounded-lg bg-sea px-4 py-2 font-semibold text-white hover:bg-sea-dark" href={`/login?next=${encodeURIComponent(`${path}?${params}`)}`}>Sign in to book</Link></div>
        ) : user.role !== 'traveler' ? <p className="text-soft">Only travelers can book. Sign in with a traveler account.</p> : (
          <form noValidate onSubmit={submit} className="space-y-4">
            <Field label="Main guest" error={errors.name ?? errors.names}><input autoComplete="name" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></Field>
            {Number(trip.guests) > 1 && <Field label="Other guests (optional, with commas)"><input value={others} onChange={(e) => setOthers(e.target.value)} /></Field>}
            <Field label="Phone" error={errors.phone}><input type="tel" autoComplete="tel" value={v.phone} onChange={(e) => setV({ ...v, phone: e.target.value })} /></Field>
            <Problem error={save.error} />
            <Button type="submit" tone="book" busy={save.isPending}>Hold this room</Button>
            <p className="text-sm text-soft">We keep the room for 10 minutes while you pay.</p>
          </form>
        )}
      </div>
    </Card>
  );
}
