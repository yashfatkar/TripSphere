'use client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, type ReactNode, useContext, useEffect, useState } from 'react';
import { ApiError, home, logout, renew, type Role, type User } from '@/lib/api';
import { Loading } from './ui';

const Session = createContext<{ user: User | null; setUser: (u: User | null) => void }>({ user: null, setUser: () => {} });
export const useSession = () => useContext(Session);

const PAGES: [path: string, name: string, roles: Role[]][] = [
  ['/manage', 'My hotels', ['manager']],
  ['/bookings', 'Bookings', ['traveler', 'manager', 'support', 'admin']],
  ['/itinerary', 'My plan', ['traveler']],
  ['/problems', 'Problems', ['support', 'admin']],
  ['/admin', 'Admin', ['admin']],
  ['/messages', 'Messages', ['traveler', 'support', 'admin']],
];
// Everyone may open these without signing in.
const OPEN = ['/', '/search', '/hotel', '/login'];
const EXTRA: Record<string, Role[]> = { '/booking': ['traveler', 'manager', 'support', 'admin'], '/hotel-manage': ['manager', 'admin'] };

export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(() => new QueryClient({
    defaultOptions: { queries: { retry: (n, e) => n < 2 && !(e instanceof ApiError && e.status < 500), staleTime: 2000 } },
  }));
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => { renew().then((u) => { setUser(u); setReady(true); }); }, []);
  return (
    <QueryClientProvider client={client}>
      <Session.Provider value={{ user, setUser }}><Frame ready={ready}>{children}</Frame></Session.Provider>
    </QueryClientProvider>
  );
}

function Frame({ ready, children }: { ready: boolean; children: ReactNode }) {
  const { user } = useSession();
  const path = usePathname().replace(/\/$/, '') || '/';
  const router = useRouter();
  const roles = PAGES.find(([p]) => p === path)?.[2] ?? EXTRA[path];
  const allowed = OPEN.includes(path) || !roles || (!!user && roles.includes(user.role));

  useEffect(() => {
    if (ready && !allowed) router.replace(user ? home[user.role] : `/login?next=${encodeURIComponent(path + location.search)}`);
  }, [ready, allowed, user, path, router]);

  const active = ({ '/booking': '/bookings', '/hotel-manage': user?.role === 'admin' ? '/admin' : '/manage' } as Record<string, string>)[path] ?? path;
  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only">Skip to content</a>
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3">
          <Link href="/" className="flex items-center gap-2 font-head text-2xl font-semibold text-sea">
            <svg width="30" height="30" viewBox="0 0 30 30" aria-hidden="true"><path d="M3 13 13 3h12a2 2 0 0 1 2 2v12L17 27a2 2 0 0 1-3 0L3 16a2 2 0 0 1 0-3z" fill="#d63d1f" /><circle cx="21" cy="9" r="3" fill="#fff" /></svg>
            TripSphere
          </Link>
          <nav aria-label="Main" className="order-3 flex w-full gap-5 overflow-x-auto md:order-none md:w-auto">
            {user && PAGES.filter(([, , r]) => r.includes(user.role)).map(([p, name]) => (
              <Link key={p} href={p} aria-current={active === p ? 'page' : undefined} className="whitespace-nowrap border-b-2 border-transparent py-1 text-soft hover:text-sea aria-[current=page]:border-coral aria-[current=page]:font-semibold aria-[current=page]:text-sea">{name}</Link>
            ))}
          </nav>
          <div className="flex items-center gap-4">
            {user ? (
              <><span>{user.name} <span className="text-soft">({user.role})</span></span><button type="button" className="text-sea underline underline-offset-4" onClick={async () => { await logout(); location.href = '/'; }}>Sign out</button></>
            ) : ready && path !== '/login' && <Link href="/login" className="rounded-lg border border-sea px-4 py-2 font-semibold text-sea hover:bg-sea/10">Sign in</Link>}
          </div>
        </div>
      </header>
      <main id="main" className="mx-auto max-w-6xl space-y-6 px-4 py-8">{ready && allowed ? children : <Loading />}</main>
    </>
  );
}
