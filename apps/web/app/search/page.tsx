'use client';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { Map } from '@/components/map';
import { Scene } from '@/components/scene';
import { firstTrip, SearchForm } from '@/components/search-form';
import { Button, Empty, Field, Loading, Problem } from '@/components/ui';
import { api, money, nights, plural, time } from '@/lib/api';

const AMENITIES = ['wifi', 'pool', 'parking', 'breakfast', 'spa', 'gym', 'beach', 'pets'];

function Results() {
  const params = useSearchParams();
  const trip = firstTrip(new URLSearchParams(params));
  const [f, setF] = useState({ sort: 'recommended', maxPrice: '', minStars: '', amenities: [] as string[] });
  const [map, setMap] = useState(false);
  const [filters, setFilters] = useState(false); // on a phone they are closed at first
  const query = new URLSearchParams({ ...trip, sort: f.sort, ...(f.maxPrice && { maxPrice: f.maxPrice }), ...(f.minStars && { minStars: f.minStars }), ...(f.amenities.length && { amenities: f.amenities.join(',') }) });
  const found = useQuery({ queryKey: ['search', query.toString()], queryFn: () => api(`/search?${query}`), placeholderData: (old) => old });
  const n = nights(trip.checkIn, trip.checkOut);
  const stay = new URLSearchParams(trip);
  return (
    <>
      <SearchForm key={params.toString()} start={trip} />
      <div className="grid gap-6 lg:grid-cols-[15rem_1fr]">
        <Button tone="plain" className="lg:hidden" aria-expanded={filters} onClick={() => setFilters(!filters)}>{filters ? 'Hide filters' : 'Sort and filter'}</Button>
        <aside className={`${filters ? '' : 'hidden lg:block'} space-y-5 self-start rounded-xl border border-line bg-white p-5`} aria-label="Filters">
          <Field label="Sort by"><select value={f.sort} onChange={(e) => setF({ ...f, sort: e.target.value })}><option value="recommended">Recommended</option><option value="price">Lowest price</option><option value="score">Best guest score</option></select></Field>
          <Field label="Highest total price"><input type="number" min={1} placeholder="No limit" value={f.maxPrice} onChange={(e) => setF({ ...f, maxPrice: e.target.value })} /></Field>
          <Field label="Stars"><select value={f.minStars} onChange={(e) => setF({ ...f, minStars: e.target.value })}><option value="">Any</option><option value="3">3 or more</option><option value="4">4 or more</option><option value="5">5</option></select></Field>
          <fieldset><legend className="mb-2 font-medium">Must have</legend>{AMENITIES.map((a) => <label key={a} className="flex items-center gap-2 py-1 capitalize"><input type="checkbox" className="size-5 accent-sea" checked={f.amenities.includes(a)} onChange={(e) => setF({ ...f, amenities: e.target.checked ? [...f.amenities, a] : f.amenities.filter((x) => x !== a) })} />{a}</label>)}</fieldset>
        </aside>
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3"><h1 className="text-3xl">{trip.destination || 'All places'}{found.data && `: ${plural(found.data.total, 'hotel')}`}</h1>{!!found.data?.total && <Button tone="plain" onClick={() => setMap(!map)}>{map ? 'Hide map' : 'Show map'}</Button>}</div>
          <Problem error={found.error} retry={found.refetch} />
          {found.isPending && <Loading />}
          {map && found.data && <Map pins={found.data.data.map((h: any) => ({ lat: h.lat, lng: h.lng, label: h.name }))} />}
          {found.data?.total === 0 && <Empty>No free rooms for these dates. Try other dates or fewer filters.</Empty>}
          <ul className="space-y-4">
            {!found.error && found.data?.data.map((h: any) => (
              <li key={h.id} className="grid overflow-hidden rounded-xl border border-line bg-white sm:grid-cols-[13rem_1fr]">
                <Scene kind={h.scene} id={h.id} className="h-44 w-full sm:h-full" />
                <div className="flex flex-wrap justify-between gap-4 p-5">
                  <div className="max-w-sm">
                    <h2 className="text-2xl"><Link className="hover:underline" href={`/hotel?id=${h.id}&${stay}`}>{h.name}</Link></h2>
                    <p className="text-soft">{h.city}, {plural(h.stars, 'star')}{h.guest_score && <>, guest score <b className="font-semibold text-ink">{h.guest_score}</b> of 5</>}</p>
                    <p className="mt-2">{h.description}</p>
                    <p className="mt-2 text-sm text-soft">{h.best.room_name}, {h.best.plan_name}. {h.best.free_until && new Date(h.best.free_until) > new Date() ? `Free to cancel until ${time(h.best.free_until)}` : 'Cancellation fee applies'}</p>
                    {h.best.rooms_left <= 3 && <p className="text-sm font-semibold text-stop">Only {h.best.rooms_left} left</p>}
                  </div>
                  <div className="flex flex-col justify-end gap-2 sm:items-end sm:text-right"><p><span className="font-head text-2xl font-semibold">{money(h.best.quote.total, h.best.quote.currency)}</span><br /><span className="text-sm text-soft">{plural(n, 'night')}, with tax</span></p><Link href={`/hotel?id=${h.id}&${stay}`} className="rounded-lg bg-sea px-4 py-2 font-semibold text-white hover:bg-sea-dark">See rooms</Link></div>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </>
  );
}
export default function Page() { return <Suspense><Results /></Suspense>; }
