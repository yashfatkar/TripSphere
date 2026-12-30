'use client';
import { type ButtonHTMLAttributes, cloneElement, type ReactElement, type ReactNode, useId } from 'react';
import { ApiError } from '@/lib/api';

export function Button({ tone = 'main', busy, className = '', ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: 'main' | 'book' | 'plain' | 'danger'; busy?: boolean }) {
  const look = { main: 'bg-sea text-white hover:bg-sea-dark', book: 'bg-coral text-white hover:bg-[#b32f15]', plain: 'bg-white text-sea border border-sea hover:bg-sea/10', danger: 'bg-white text-stop border border-stop hover:bg-stop/10' }[tone];
  return <button type="button" {...p} disabled={p.disabled || busy} aria-busy={busy} className={`min-h-10 rounded-lg px-4 py-2 font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${look} ${className}`} />;
}

export function Card({ title, action, children }: { title?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-line bg-white p-5">
      {(title || action) && <div className="mb-4 flex flex-wrap items-center justify-between gap-3">{title && <h2 className="text-2xl">{title}</h2>}{action}</div>}
      {children}
    </section>
  );
}

export const input = 'w-full min-h-10 rounded border border-soft/60 bg-white px-3 py-2 aria-invalid:border-stop';
export function Field({ label, error, children }: { label: string; error?: string; children: ReactElement<any> }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1 block font-medium">{label}</label>
      {cloneElement(children, { id, className: `${input} ${children.props.className ?? ''}`, 'aria-invalid': error ? true : undefined, 'aria-describedby': error ? `${id}-e` : undefined })}
      {error && <p id={`${id}-e`} className="mt-1 text-sm text-stop">{error}</p>}
    </div>
  );
}

const LOOK: Record<string, string> = {
  held: 'bg-sun text-ink', pending: 'bg-sun text-ink', draft: 'bg-line text-ink', confirmed: 'bg-sea text-white', succeeded: 'bg-sea text-white', sent: 'bg-sea text-white', published: 'bg-sea text-white',
  completed: 'bg-sky-100 text-sky-900', cancelled: 'bg-white text-soft border border-line', expired: 'bg-white text-soft border border-line', failed: 'bg-red-100 text-stop', review: 'bg-red-100 text-stop', suspended: 'bg-red-100 text-stop',
};
const NAME: Record<string, string> = { held: 'Waiting for payment', succeeded: 'Paid', review: 'Needs a check', draft: 'Waiting for approval' };
export function Status({ value }: { value: string }) {
  return <span className={`inline-block whitespace-nowrap rounded-md px-2 py-0.5 text-sm font-semibold ${LOOK[value] ?? 'bg-line'}`}>{NAME[value] ?? value[0]!.toUpperCase() + value.slice(1)}</span>;
}

export function Problem({ error, retry }: { error: unknown; retry?: () => void }) {
  if (!error) return null;
  const message = error instanceof ApiError ? error.message : 'Cannot reach the server. Check your connection and try again.';
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded border border-stop bg-red-50 px-4 py-3 text-stop">
      <p>{message}</p>{retry && <Button tone="danger" onClick={retry}>Try again</Button>}
    </div>
  );
}
export const Loading = () => <p role="status" className="py-6 text-soft">Loading…</p>;
export const Empty = ({ children }: { children: ReactNode }) => <p className="rounded border border-dashed border-line px-4 py-8 text-center text-soft">{children}</p>;

export function Pager({ page, pageSize, total, go }: { page: number; pageSize: number; total: number; go: (page: number) => void }) {
  const last = Math.max(1, Math.ceil(total / pageSize));
  if (last === 1) return null;
  return (
    <nav aria-label="Pages" className="mt-4 flex items-center gap-3">
      <Button tone="plain" disabled={page <= 1} onClick={() => go(page - 1)}>Previous</Button>
      <span>Page {page} of {last}</span>
      <Button tone="plain" disabled={page >= last} onClick={() => go(page + 1)}>Next</Button>
    </nav>
  );
}

export function Table({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left [&_td]:border-t [&_td]:border-line [&_td]:py-3 [&_td]:pr-4 [&_th]:whitespace-nowrap [&_th]:pb-2 [&_th]:pr-4 [&_th]:font-medium [&_th]:text-soft">
        <thead><tr>{head.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}
