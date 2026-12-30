'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { AddForm } from '@/components/add-form';
import { useSession } from '@/components/shell';
import { Button, Card, Loading, Problem, Status, Table } from '@/components/ui';
import { addDays, api, date, money, type Row, today } from '@/lib/api';

function Calendar({ room, canEdit }: { room: Row; canEdit: boolean }) {
  const [from, setFrom] = useState(today());
  const q = useQuery({ queryKey: ['nights', room.id, from], queryFn: () => api(`/manage/rooms/${room.id}/nights?from=${from}`) });
  return (
    <Card title={`${room.name}: next 28 nights`} action={<span className="flex gap-2"><Button tone="plain" disabled={from <= today()} onClick={() => setFrom(addDays(from, -28))}>Earlier</Button><Button tone="plain" onClick={() => setFrom(addDays(from, 28))}>Later</Button></span>}>
      <Problem error={q.error} />
      {q.isPending ? <Loading /> : (
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
          {q.data?.data.map((n: any) => {
            const free = n.rooms_total - n.held - n.booked;
            return (
              <li key={n.night} className={`rounded-lg border p-2 text-sm ${n.closed ? 'border-stop bg-red-50' : free === 0 ? 'border-line bg-line' : 'border-line'}`}>
                <b className="font-semibold">{date(n.night)}</b><br />{n.closed ? <span className="text-stop">Closed</span> : `${free} of ${n.rooms_total} free`}<br />
                <span className="text-soft">{n.booked} booked{n.held > 0 && `, ${n.held} held`}{n.price && <><br />{money(n.price)}</>}</span>
              </li>
            );
          })}
        </ul>
      )}
      {canEdit && <div className="mt-5 space-y-4">
        <AddForm title="Change some nights" path={`/manage/rooms/${room.id}/nights`} method="PUT" inputs={[
          { name: 'from', label: 'First night', type: 'date', value: from }, { name: 'to', label: 'Last night', type: 'date', value: from }, { name: 'roomsTotal', label: 'Rooms to sell (empty = no change)', type: 'number', optional: true },
          { name: 'price', label: 'Price for these nights (empty = no change)', type: 'number', optional: true }, { name: 'closed', label: 'Open or closed', optional: true, options: [['', 'No change'], ['false', 'Open'], ['true', 'Closed']] },
        ]} />
      </div>}
    </Card>
  );
}

function HotelManage() {
  const id = useSearchParams().get('id') ?? '';
  const canEdit = useSession().user!.role === 'manager';
  const client = useQueryClient();
  const [open, setOpen] = useState('');
  const q = useQuery({ queryKey: ['hotel-manage', id], queryFn: () => api(`/manage/properties/${id}`) });
  const remove = useMutation({ mutationFn: (s: string) => api(`/manage/seasons/${s}`, 'DELETE'), onSettled: () => client.invalidateQueries({ queryKey: ['hotel-manage', id] }) });
  if (q.isPending) return <Loading />;
  if (q.error) return <Problem error={q.error} retry={q.refetch} />;
  const h = q.data;
  const room = h.rooms.find((r: any) => r.id === open) ?? h.rooms[0];
  return (
    <>
      <div className="flex flex-wrap items-center gap-4"><h1 className="text-4xl">{h.name}</h1><Status value={h.status} /></div>
      <Card title="Rooms">
        <Table head={['Room', 'Guests', 'Base price', 'Rooms', 'Plans', '']}>
          {h.rooms.map((r: any) => <tr key={r.id}><td><b className="font-semibold">{r.name}</b><br /><span className="text-sm text-soft">{r.beds}</span></td><td className="whitespace-nowrap">{r.included_guests}, up to {r.max_guests}</td><td>{money(r.base_price)}</td><td>{r.rooms_total}</td><td>{r.plans.map((p: any) => `${p.name} (${Number(p.price_percent)}%)`).join(', ')}</td><td><Button tone="plain" aria-pressed={room?.id === r.id} onClick={() => setOpen(r.id)}>Calendar</Button></td></tr>)}
        </Table>
        {canEdit && <div className="mt-5 space-y-4">
          <AddForm title="Add a room type" path={`/manage/properties/${h.id}/rooms`} inputs={[{ name: 'name', label: 'Room name' }, { name: 'beds', label: 'Beds' }, { name: 'includedGuests', label: 'Guests in the price', type: 'number' }, { name: 'maxGuests', label: 'Most guests', type: 'number' }, { name: 'basePrice', label: 'Base price per night', type: 'number' }, { name: 'extraGuestPrice', label: 'Extra guest per night', type: 'number' }, { name: 'roomsTotal', label: 'Number of rooms', type: 'number' }]} />
          {room && <AddForm key={room.id} title={`Add a rate plan for ${room.name}`} path={`/manage/rooms/${room.id}/plans`} inputs={[{ name: 'name', label: 'Plan name' }, { name: 'pricePercent', label: '% of the base price', type: 'number' }, { name: 'breakfast', label: 'Breakfast', options: [['false', 'Not included'], ['true', 'Included']] }, { name: 'policyId', label: 'Cancellation rule', options: h.policies.map((p: any) => [p.id, p.name]) }]} />}
        </div>}
      </Card>
      {room && <Calendar key={room.id} room={room} canEdit={canEdit} />}
      <Card title="Season prices">
        <Problem error={remove.error} />
        {h.seasons.length ? <Table head={['Season', 'From', 'To', 'Price', ...(canEdit ? [''] : [])]}>{h.seasons.map((s: any) => <tr key={s.id}><td className="font-semibold">{s.name}</td><td>{s.start_on}</td><td>{s.end_on}</td><td>{Number(s.percent)}% of base</td>{canEdit && <td><Button tone="danger" onClick={() => remove.mutate(s.id)}>Delete</Button></td>}</tr>)}</Table> : <p className="text-soft">No seasons. The base price is used all year.</p>}
        {canEdit && <div className="mt-5"><AddForm title="Add a season" path={`/manage/properties/${h.id}/seasons`} inputs={[{ name: 'name', label: 'Name' }, { name: 'percent', label: '% of the base price', type: 'number' }, { name: 'from', label: 'First day', type: 'date' }, { name: 'to', label: 'Last day', type: 'date' }]} /></div>}
      </Card>
    </>
  );
}
export default function Page() { return <Suspense><HotelManage /></Suspense>; }
