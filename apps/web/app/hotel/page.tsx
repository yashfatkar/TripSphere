'use client';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';
import { type FormEvent, Suspense, useEffect, useRef, useState } from 'react';
import { BookForm } from '@/components/book-form';
import { Map } from '@/components/map';
import { Scene } from '@/components/scene';
import { firstTrip, SearchForm } from '@/components/search-form';
import { Button, Card, Empty, input, Loading, Problem, Table } from '@/components/ui';
import { api, money, plural, type Row, time } from '@/lib/api';

function Hotel() {
  const params = useSearchParams();
  const id = params.get('id') ?? '';
  const trip = firstTrip(new URLSearchParams(params));
  const [typed, setTyped] = useState('');
  const [coupon, setCoupon] = useState('');
  const [picked, setPicked] = useState<string>();
  const form = useRef<HTMLDivElement>(null);
  const hotel = useQuery({ queryKey: ['hotel', id], queryFn: () => api(`/properties/${id}`) });
  const query = new URLSearchParams({ checkIn: trip.checkIn, checkOut: trip.checkOut, guests: trip.guests, rooms: trip.rooms, ...(coupon && { coupon }) });
  const options = useQuery({ queryKey: ['options', id, query.toString()], queryFn: () => api(`/properties/${id}/options?${query}`) });
  useEffect(() => { if (picked) form.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }, [picked]);
  if (hotel.isPending) return <Loading />;
  if (hotel.error) return <Problem error={hotel.error} retry={hotel.refetch} />;
  const h = hotel.data;
  const list: Row[] = options.data?.data ?? [];
  const option = list.find((o) => o.rate_plan_id === picked);
  return (
    <>
      <div className="grid overflow-hidden rounded-xl border border-line bg-white md:grid-cols-2">
        <Scene kind={h.scene} id={h.id} className="h-56 w-full md:h-full" />
        <div className="space-y-3 p-6">
          <h1 className="text-4xl">{h.name}</h1>
          <p className="text-soft">{h.address}. {plural(h.stars, 'star')}{h.guest_score && `, guest score ${h.guest_score} of 5`}</p>
          <p className="text-lg">{h.description}</p>
          <ul className="flex flex-wrap gap-x-5 gap-y-1 capitalize">{h.amenities.map((a: string) => <li key={a} className="before:mr-2 before:text-sea before:content-['✓']">{a}</li>)}</ul>
          <p className="text-soft">Check-in from 2:00 pm.</p>
        </div>
      </div>
      <SearchForm key={params.toString()} start={trip} to="/hotel" extra={{ id }} />
      <Card title="Choose a room" action={
        <form className="flex gap-2" onSubmit={(e: FormEvent) => { e.preventDefault(); setCoupon(typed.trim().toUpperCase()); }}><input aria-label="Coupon" placeholder="Coupon, try WELCOME5" className={input} value={typed} onChange={(e) => { setTyped(e.target.value); if (!e.target.value) setCoupon(''); }} /><Button type="submit" tone="plain">Use</Button></form>
      }>
        <Problem error={options.error} />
        {options.isPending ? <Loading /> : !options.error && (!list.length ? <Empty>No free rooms for these dates and guests. Try other dates or more rooms.</Empty> : (
          <Table head={['Room', 'Plan', 'If you cancel', 'Total with tax', '']}>
            {list.map((o) => (
              <tr key={o.rate_plan_id} className={o.rate_plan_id === picked ? 'bg-air' : ''}>
                <td><b className="font-semibold">{o.room_name}</b><br /><span className="text-sm text-soft">{o.beds}, up to {o.max_guests} guests</span></td>
                <td>{o.plan_name}<br /><span className="text-sm text-soft">{o.breakfast ? 'Breakfast included' : 'No breakfast'}</span></td>
                <td>{o.free_until && new Date(o.free_until) > new Date() ? <>Free until {time(o.free_until)}<br /><span className="text-sm text-soft">then {Number(o.fee_percent)}% fee</span></> : Number(o.fee_percent) === 100 ? 'No money back' : `${Number(o.fee_percent)}% fee`}</td>
                <td className="whitespace-nowrap"><b className="text-lg font-semibold">{money(o.quote.total, o.quote.currency)}</b>{Number(o.quote.discount) > 0 && <><br /><span className="text-sm text-sea">{o.quote.discount_reason} discount used</span></>}{o.rooms_left <= 3 && <><br /><span className="text-sm font-semibold text-stop">Only {o.rooms_left} left</span></>}</td>
                <td><Button aria-pressed={o.rate_plan_id === picked} tone={o.rate_plan_id === picked ? 'plain' : 'main'} onClick={() => setPicked(o.rate_plan_id)}>{o.rate_plan_id === picked ? 'Chosen' : 'Choose'}</Button></td>
              </tr>
            ))}
          </Table>
        ))}
      </Card>
      <div ref={form}>{option && <BookForm key={option.rate_plan_id} option={option} trip={trip} coupon={coupon} refresh={options.refetch} />}</div>
      <Card title="Where it is"><Map pins={[{ lat: h.lat, lng: h.lng, label: h.name }]} /></Card>
    </>
  );
}
export default function Page() { return <Suspense><Hotel /></Suspense>; }
