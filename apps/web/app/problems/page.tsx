'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useSession } from '@/components/shell';
import { Button, Card, Empty, Loading, Problem, Table } from '@/components/ui';
import { api, money, time } from '@/lib/api';

export default function Problems() {
  const support = useSession().user!.role === 'support';
  const client = useQueryClient();
  const q = useQuery({ queryKey: ['problems'], queryFn: () => api('/payments/problems'), refetchInterval: 8000 });
  const act = useMutation({ mutationFn: ([path, body]: [string, object?]) => api(path, 'POST', body), onSettled: () => client.invalidateQueries() });
  const code = (r: any) => <Link className="font-semibold text-sea underline" href={`/booking?id=${r.reservation_id}`}>{r.code}</Link>;
  if (q.isPending) return <Loading />;
  if (q.error) return <Problem error={q.error} retry={q.refetch} />;
  return (
    <>
      <h1 className="text-4xl">Problems to fix</h1>
      <Problem error={act.error} />
      <Card title="Refunds that failed">
        {!q.data.refunds.length ? <Empty>None. All refunds went through.</Empty> : <Table head={['Booking', 'Amount', 'Tries', 'Reason', '']}>{q.data.refunds.map((r: any) => <tr key={r.id}><td>{code(r)}</td><td>{money(r.amount)}</td><td>{r.attempts}</td><td>{r.last_error}</td><td>{support && <Button busy={act.isPending} onClick={() => act.mutate([`/refunds/${r.id}/retry`])}>Try again</Button>}</td></tr>)}</Table>}
      </Card>
      <Card title="Payments with a wrong amount">
        {!q.data.review.length ? <Empty>None. All payments match.</Empty> : <Table head={['Booking', 'We asked for', 'Note', 'Time', '']}>{q.data.review.map((r: any) => <tr key={r.id}><td>{code(r)}</td><td>{money(r.amount)}</td><td>{r.note}</td><td>{time(r.created_at)}</td><td>{support && <Button busy={act.isPending} onClick={() => act.mutate([`/payments/${r.id}/close-review`, { note: 'Checked by support' }])}>Mark as checked</Button>}</td></tr>)}</Table>}
      </Card>
    </>
  );
}
