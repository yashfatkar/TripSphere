'use client';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { Scene } from '@/components/scene';
import { firstTrip, SearchForm } from '@/components/search-form';
import { Loading, Problem } from '@/components/ui';
import { api, money, plural } from '@/lib/api';

export default function Home() {
  const cities = useQuery({ queryKey: ['destinations'], queryFn: () => api('/destinations'), staleTime: 60_000 });
  return (
    <>
      <div className="pt-4 md:pt-10">
        <h1 className="max-w-2xl text-5xl md:text-6xl">Find a room for your next trip</h1>
        <p className="mb-8 mt-4 max-w-xl text-lg text-soft">Compare rooms, see the full price with tax, and book in minutes.</p>
        <SearchForm start={firstTrip()} />
      </div>
      <section className="pt-8">
        <h2 className="mb-4 text-3xl">Places to go</h2>
        <Problem error={cities.error} retry={cities.refetch} />
        {cities.isPending && <Loading />}
        <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {cities.data?.data.map((c: any) => (
            <li key={c.city}>
              <Link href={`/search?${new URLSearchParams({ ...firstTrip(), destination: c.city })}`} className="block overflow-hidden rounded-xl border border-line bg-white hover:border-sea">
                <Scene kind={c.scene} id={c.city} className="h-40 w-full" />
                <span className="flex items-baseline justify-between p-4"><b className="font-head text-xl font-semibold text-sea">{c.city}</b><span className="text-soft">{plural(c.hotels, 'hotel')}, from {money(c.from_price)}</span></span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
      <p className="pt-6 text-sm text-soft">Demo project. The hotels, scores and payments are made up.</p>
    </>
  );
}
