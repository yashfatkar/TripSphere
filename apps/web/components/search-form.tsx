'use client';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { addDays, api, nights, plural, today } from '@/lib/api';
import { Button, Field } from './ui';

export type Trip = { destination: string; checkIn: string; checkOut: string; guests: string; rooms: string };
export const firstTrip = (p?: URLSearchParams): Trip => ({
  destination: p?.get('destination') ?? '', checkIn: p?.get('checkIn') ?? addDays(today(), 14), checkOut: p?.get('checkOut') ?? addDays(today(), 16),
  guests: p?.get('guests') ?? '2', rooms: p?.get('rooms') ?? '1',
});

export function SearchForm({ start, to = '/search', extra = {} }: { start: Trip; to?: string; extra?: Record<string, string> }) {
  const router = useRouter();
  const [v, setV] = useState(start);
  const cities = useQuery({ queryKey: ['destinations'], queryFn: () => api('/destinations'), staleTime: 60_000 });
  const n = nights(v.checkIn, v.checkOut);
  const set = (k: keyof Trip) => (e: { target: { value: string } }) => setV((old) => {
    const next = { ...old, [k]: e.target.value };
    // Check-out always stays after check-in.
    if (k === 'checkIn' && e.target.value && next.checkOut <= next.checkIn) next.checkOut = addDays(next.checkIn, 1);
    return next;
  });
  const submit = (e: FormEvent) => { e.preventDefault(); router.push(`${to}?${new URLSearchParams({ ...extra, ...v })}`); };
  const withPlace = to === '/search';
  return (
    <form onSubmit={submit} className={`grid items-end gap-4 rounded-xl border border-line bg-white p-5 sm:grid-cols-2 ${withPlace ? 'lg:grid-cols-[2fr_1.3fr_1.3fr_.8fr_.8fr_auto]' : 'lg:grid-cols-[1.3fr_1.3fr_1fr_1fr_auto]'}`}>
      {withPlace && <div><Field label="Where to?"><input list="cities" placeholder="City or hotel" value={v.destination} onChange={set('destination')} /></Field><datalist id="cities">{cities.data?.data.map((c: any) => <option key={c.city} value={c.city} />)}</datalist></div>}
      <Field label="Check-in"><input type="date" required min={today()} max={addDays(today(), 330)} value={v.checkIn} onChange={set('checkIn')} /></Field>
      <Field label={`Check-out${n > 0 ? ` (${plural(n, 'night')})` : ''}`}><input type="date" required min={v.checkIn ? addDays(v.checkIn, 1) : today()} max={v.checkIn ? addDays(v.checkIn, 30) : undefined} value={v.checkOut} onChange={set('checkOut')} /></Field>
      <Field label="Guests"><input type="number" required min={1} max={20} value={v.guests} onChange={set('guests')} /></Field>
      <Field label="Rooms"><input type="number" required min={1} max={5} value={v.rooms} onChange={set('rooms')} /></Field>
      <Button type="submit" tone={withPlace ? 'book' : 'main'}>{withPlace ? 'Search' : 'Update'}</Button>
    </form>
  );
}
