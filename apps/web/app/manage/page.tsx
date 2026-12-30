'use client';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { AddForm } from '@/components/add-form';
import { Card, Empty, Loading, Problem, Status, Table } from '@/components/ui';
import { api, plural } from '@/lib/api';

export default function Manage() {
  const list = useQuery({ queryKey: ['my-hotels'], queryFn: () => api('/manage/properties') });
  const places = useQuery({ queryKey: ['places'], queryFn: () => api('/places'), staleTime: Infinity });
  return (
    <>
      <h1 className="text-4xl">My hotels</h1>
      <Card>
        <Problem error={list.error} retry={list.refetch} />
        {list.isPending ? <Loading /> : !list.data?.data.length ? <Empty>No hotels yet. Add your first one below.</Empty> : (
          <Table head={['Hotel', 'City', 'Rooms', 'Status']}>{list.data.data.map((p: any) => <tr key={p.id}><td><Link className="font-semibold text-sea underline" href={`/hotel-manage?id=${p.id}`}>{p.name}</Link></td><td>{p.city}</td><td>{plural(p.room_types, 'room type')}</td><td><Status value={p.status} /></td></tr>)}</Table>
        )}
      </Card>
      <Card>
        <AddForm title="Add a hotel" path="/manage/properties" extra={{ amenities: ['wifi'] }} inputs={[
          { name: 'name', label: 'Hotel name' }, { name: 'city', label: 'City', options: (places.data?.data ?? []).map((p: any) => [p.name, p.name]) }, { name: 'address', label: 'Address' }, { name: 'description', label: 'Short description' },
          { name: 'scene', label: 'Kind of place', options: [['city', 'City'], ['beach', 'Beach'], ['hills', 'Hills'], ['palace', 'Palace']] }, { name: 'stars', label: 'Stars (1 to 5)', type: 'number' }, { name: 'taxPercent', label: 'Tax %', type: 'number' },
        ]} />
        <p className="mt-3 text-sm text-soft">An administrator checks each new hotel before travelers can see it.</p>
      </Card>
    </>
  );
}
