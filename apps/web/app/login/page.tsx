'use client';
import { useRouter, useSearchParams } from 'next/navigation';
import { type FormEvent, Suspense, useEffect, useState } from 'react';
import { useSession } from '@/components/shell';
import { Button, Card, Field, Problem } from '@/components/ui';
import { ApiError, home, login, register, type User } from '@/lib/api';

const DEMO = [['traveler', 'Traveler', 'searches and books'], ['manager', 'Hotel manager', 'sets rooms and prices'], ['support', 'Support agent', 'helps with bookings'], ['admin', 'Administrator', 'approves hotels']];

function Login() {
  const { user, setUser } = useSession();
  const router = useRouter();
  const next = useSearchParams().get('next');
  const [isNew, setNew] = useState(false);
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  // Only go to a page of this site, never to an outside address.
  useEffect(() => { if (user) router.replace(next && /^\/[a-z]/.test(next) ? next : home[user.role]); }, [user, next, router]);
  const run = async (work: Promise<User>) => {
    setBusy(true); setError(undefined);
    try { setUser(await work); } catch (e) { setError(e); setBusy(false); }
  };
  const fields = error instanceof ApiError ? error.fields : {};
  const bind = (k: keyof typeof form) => ({ value: form[k], onChange: (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value }) });
  return (
    <div className="mx-auto grid max-w-4xl gap-6 md:grid-cols-2">
      <Card title={isNew ? 'Open an account' : 'Sign in'}>
        <form className="space-y-4" onSubmit={(e: FormEvent) => { e.preventDefault(); run(isNew ? register(form.name, form.email, form.password) : login(form.email, form.password)); }}>
          {isNew && <Field label="Name" error={fields.name}><input required autoComplete="name" {...bind('name')} /></Field>}
          <Field label="Email" error={fields.email}><input type="email" required autoComplete="username" {...bind('email')} /></Field>
          <Field label="Password" error={fields.password}><input type="password" required minLength={isNew ? 8 : undefined} autoComplete={isNew ? 'new-password' : 'current-password'} {...bind('password')} /></Field>
          <Problem error={error} />
          <Button type="submit" busy={busy} className="w-full">{isNew ? 'Open account' : 'Sign in'}</Button>
          <button type="button" className="text-sea underline underline-offset-4" onClick={() => { setNew(!isNew); setError(undefined); }}>{isNew ? 'I already have an account' : 'Open a new account'}</button>
        </form>
      </Card>
      <Card title="Try it as">
        <ul className="divide-y divide-line">
          {DEMO.map(([email, name, what]) => (
            <li key={email}><button type="button" disabled={busy} className="flex w-full justify-between gap-3 py-4 text-left hover:bg-air" onClick={() => run(login(`${email}@demo.test`, 'Demo@1234'))}><b className="font-semibold text-sea">{name}</b><span className="text-soft">{what}</span></button></li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
export default function Page() { return <Suspense><Login /></Suspense>; }
