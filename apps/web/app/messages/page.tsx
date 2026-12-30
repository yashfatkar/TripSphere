'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useSession } from '@/components/shell';
import { Button, Card, Empty, Loading, Pager, Problem, Status } from '@/components/ui';
import { api, type List, time } from '@/lib/api';

export default function Messages() {
  const { user } = useSession();
  const staff = user!.role !== 'traveler';
  const client = useQueryClient();
  const [page, setPage] = useState(1);
  const list = useQuery({ queryKey: ['messages', page], queryFn: () => api<List>(`/notifications?page=${page}`), refetchInterval: 5000 });
  const retry = useMutation({ mutationFn: (id: string) => api(`/notifications/${id}/retry`, 'POST'), onSettled: () => client.invalidateQueries({ queryKey: ['messages'] }) });
  return (
    <>
      <h1 className="text-4xl">Messages</h1>
      <Card>
        <Problem error={list.error ?? retry.error} />
        {list.isPending ? <Loading /> : !list.data?.data.length ? <Empty>No messages yet.</Empty> : (
          <>
            <ul className="divide-y divide-line">
              {list.data.data.map((n) => (
                <li key={n.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div><p className="font-medium">{n.message}</p><p className="text-sm text-soft">{staff && `To ${n.user_name}. `}{time(n.created_at)}{n.last_error && `. ${n.last_error} (${n.attempts} tries)`}</p></div>
                  {staff && <div className="flex items-center gap-3"><Status value={n.status} />{n.status === 'failed' && <Button tone="plain" onClick={() => retry.mutate(n.id)}>Send again</Button>}</div>}
                </li>
              ))}
            </ul>
            <Pager {...list.data} go={setPage} />
          </>
        )}
      </Card>
    </>
  );
}
