'use client';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { useSession } from '@/components/shell';
import { Card, Empty, input, Loading, Pager, Problem, Status, Table } from '@/components/ui';
import { api, date, type List, money } from '@/lib/api';

export default function Bookings() {
  const { user } = useSession();
  const [f, setF] = useState({ status: '', search: '', page: 1 });
  const query = new URLSearchParams(Object.entries(f).filter(([, v]) => v).map(([k, v]) => [k, String(v)]));
  const list = useQuery({ queryKey: ['bookings', query.toString()], queryFn: () => api<List>(`/reservations?${query}`), placeholderData: (old) => old, refetchInterval: 10_000 });
  return (
    <>
      <h1 className="text-4xl">{user!.role === 'traveler' ? 'My bookings' : 'Bookings'}</h1>
      <Card>
        <div className="mb-5 flex flex-wrap gap-3">
          <input aria-label="Search" placeholder="Booking code, hotel or guest" className={`${input} sm:max-w-xs`} value={f.search} onChange={(e) => setF({ ...f, search: e.target.value, page: 1 })} />
          <select aria-label="Status" className={`${input} sm:max-w-52`} value={f.status} onChange={(e) => setF({ ...f, status: e.target.value, page: 1 })}><option value="">All</option><option value="held">Waiting for payment</option><option value="confirmed">Confirmed</option><option value="completed">Completed</option><option value="cancelled">Cancelled</option><option value="expired">Expired</option></select>
        </div>
        <Problem error={list.error} retry={list.refetch} />
        {list.isPending && <Loading />}
        {list.data && (list.data.data.length ? (
          <>
            <Table head={['Code', 'Hotel', 'Main guest', 'Dates', 'Total', 'Status']}>
              {list.data.data.map((r) => <tr key={r.id}><td><Link className="whitespace-nowrap font-semibold text-sea underline" href={`/booking?id=${r.id}`}>{r.code}</Link></td><td className="min-w-40">{r.property_name}<br /><span className="text-sm text-soft">{r.city}</span></td><td>{r.lead_guest}</td><td className="whitespace-nowrap">{date(r.check_in)} to {date(r.check_out)}</td><td className="whitespace-nowrap">{money(r.total, r.currency)}</td><td><Status value={r.status} /></td></tr>)}
            </Table>
            <Pager {...list.data} go={(page) => setF({ ...f, page })} />
          </>
        ) : <Empty>{f.search || f.status ? 'No bookings match.' : user!.role === 'traveler' ? <>No bookings yet. <Link className="text-sea underline" href="/">Find a hotel</Link></> : 'No bookings yet.'}</Empty>)}
      </Card>
    </>
  );
}
