'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { AddForm } from '@/components/add-form';
import { useSession } from '@/components/shell';
import { Button, Card, Empty, Loading, Pager, Problem, Status, Table } from '@/components/ui';
import { api, type List, money } from '@/lib/api';

export default function Admin() {
  const me = useSession().user!;
  const client = useQueryClient();
  const [page, setPage] = useState(1);
  const stats = useQuery({ queryKey: ['stats'], queryFn: () => api('/admin/analytics'), refetchInterval: 15_000 });
  const hotels = useQuery({ queryKey: ['my-hotels'], queryFn: () => api('/manage/properties') });
  const users = useQuery({ queryKey: ['users', page], queryFn: () => api<List>(`/admin/users?page=${page}`) });
  const coupons = useQuery({ queryKey: ['coupons'], queryFn: () => api('/admin/coupons') });
  const change = useMutation({ mutationFn: ([path, body]: [string, object]) => api(path, 'PATCH', body), onSettled: () => client.invalidateQueries() });
  const of = (s: string) => stats.data?.byStatus.find((x: any) => x.status === s);
  const wrong = stats.data?.mismatches.length;
  return (
    <>
      <h1 className="text-4xl">Admin</h1>
      <Problem error={stats.error ?? hotels.error ?? users.error ?? coupons.error ?? change.error} />
      {stats.isPending ? <Loading /> : stats.data && (
        <>
          <dl className="grid grid-cols-2 divide-line rounded-xl border border-line bg-white md:grid-cols-4 md:divide-x">
            {[['Confirmed', of('confirmed')?.count ?? 0], ['Confirmed value', money(of('confirmed')?.total ?? 0)], ['Cancelled', of('cancelled')?.count ?? 0], ['Room count check', wrong ? `${wrong} wrong` : 'All correct']].map(([n, v]) => <div key={n} className="p-5"><dt className="text-soft">{n}</dt><dd className="font-head text-3xl font-semibold">{v}</dd></div>)}
          </dl>
          <Card title="Cities, last 30 days">
            {stats.data.cities ? <Table head={['City', 'Hotels', 'Bookings', 'Value', 'Filled, next 30 days']}>{stats.data.cities.map((c: any) => <tr key={c.city}><td className="font-semibold">{c.city}</td><td>{c.hotels}</td><td>{c.bookings}</td><td>{money(c.revenue)}</td><td>{Number(c.filled_percent)}%</td></tr>)}</Table> : <Empty>The pricing service is not answering, so city numbers are missing. Other numbers are correct.</Empty>}
          </Card>
        </>
      )}
      <Card title="Hotels">
        {hotels.isPending ? <Loading /> : <Table head={['Hotel', 'City', 'Manager', 'Status', '']}>{hotels.data?.data.map((p: any) => <tr key={p.id}><td><Link className="font-semibold text-sea underline" href={`/hotel-manage?id=${p.id}`}>{p.name}</Link></td><td>{p.city}</td><td>{p.manager_name}</td><td><Status value={p.status} /></td><td><Button tone={p.status === 'published' ? 'danger' : 'main'} onClick={() => change.mutate([`/admin/properties/${p.id}`, { status: p.status === 'published' ? 'suspended' : 'published' }])}>{p.status === 'published' ? 'Suspend' : 'Publish'}</Button></td></tr>)}</Table>}
      </Card>
      <Card title="People">
        {users.data && <><Table head={['Name', 'Email', 'Role', 'Status', '']}>{users.data.data.map((u) => <tr key={u.id}><td className="font-semibold">{u.name}</td><td>{u.email}</td><td className="capitalize">{u.role}</td><td>{u.active ? 'Active' : 'Blocked'}</td><td>{u.id !== me.id && <Button tone="plain" onClick={() => change.mutate([`/admin/users/${u.id}`, { active: !u.active }])}>{u.active ? 'Block' : 'Unblock'}</Button>}</td></tr>)}</Table><Pager {...users.data} go={setPage} /></>}
        <div className="mt-5"><AddForm title="Add a staff account" path="/admin/users" inputs={[{ name: 'name', label: 'Name' }, { name: 'email', label: 'Email', type: 'email' }, { name: 'password', label: 'First password', type: 'password' }, { name: 'role', label: 'Role', options: [['manager', 'Hotel manager'], ['support', 'Support agent'], ['admin', 'Administrator']] }]} /></div>
      </Card>
      <Card title="Coupons">
        {coupons.data && <Table head={['Code', 'Discount', 'Valid until']}>{coupons.data.data.map((c: any) => <tr key={c.code}><td className="font-semibold">{c.code}</td><td>{Number(c.percent)}%</td><td>{c.valid_until}</td></tr>)}</Table>}
        <div className="mt-5"><AddForm title="Add a coupon" path="/admin/coupons" inputs={[{ name: 'code', label: 'Code' }, { name: 'percent', label: 'Discount %', type: 'number' }, { name: 'validUntil', label: 'Valid until', type: 'date' }]} /></div>
      </Card>
    </>
  );
}
