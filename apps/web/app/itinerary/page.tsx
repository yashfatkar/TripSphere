'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { AddForm } from '@/components/add-form';
import { Card, Empty, Loading, Problem } from '@/components/ui';
import { api, date } from '@/lib/api';

type Line = { key: string; at: string; title: string; note?: string; href?: string; id?: string };

export default function Itinerary() {
  const client = useQueryClient();
  const q = useQuery({ queryKey: ['itinerary'], queryFn: () => api('/itinerary') });
  const remove = useMutation({ mutationFn: (id: string) => api(`/itinerary/${id}`, 'DELETE'), onSettled: () => client.invalidateQueries({ queryKey: ['itinerary'] }) });
  const days: Record<string, Line[]> = {};
  const add = (day: string, line: Line) => { (days[day] ??= []).push(line); };
  for (const s of q.data?.stays ?? []) {
    add(s.check_in, { key: `${s.id}i`, at: '14:00', title: `Check in at ${s.property_name}`, note: `${s.room_name}. ${s.address}`, href: `/booking?id=${s.id}` });
    add(s.check_out, { key: `${s.id}o`, at: '11:00', title: `Check out of ${s.property_name}`, href: `/booking?id=${s.id}` });
  }
  for (const i of q.data?.items ?? []) add(i.day, { key: i.id, id: i.id, at: i.at_time ?? '', title: i.title, note: i.note });
  return (
    <>
      <h1 className="text-4xl">My plan</h1>
      <Card><AddForm title="Add something to my plan" path="/itinerary" inputs={[{ name: 'title', label: 'What' }, { name: 'day', label: 'Day', type: 'date' }, { name: 'atTime', label: 'Time (optional)', type: 'time', optional: true }, { name: 'note', label: 'Note (optional)', optional: true }]} /></Card>
      <Problem error={q.error ?? remove.error} />
      {q.isPending ? <Loading /> : !Object.keys(days).length ? <Empty>Nothing here yet. Confirmed bookings show up by themselves.</Empty> : Object.keys(days).sort().map((day) => (
        <Card key={day} title={date(day)}>
          <ul className="divide-y divide-line">
            {days[day]!.sort((a, b) => a.at.localeCompare(b.at)).map((l) => (
              <li key={l.key} className="flex items-start gap-4 py-3"><span className="w-14 text-soft">{l.at || 'Any time'}</span><span className="grow">{l.href ? <Link className="font-semibold text-sea underline" href={l.href}>{l.title}</Link> : <b className="font-semibold">{l.title}</b>}{l.note && <><br /><span className="text-soft">{l.note}</span></>}</span>{l.id && <button type="button" className="text-stop underline" onClick={() => remove.mutate(l.id!)}>Remove<span className="sr-only"> {l.title}</span></button>}</li>
            ))}
          </ul>
        </Card>
      ))}
    </>
  );
}
