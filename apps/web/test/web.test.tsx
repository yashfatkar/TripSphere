import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BookForm } from '@/components/book-form';
import { SearchForm } from '@/components/search-form';
import { Problem, Status } from '@/components/ui';
import { api, ApiError, date, money } from '@/lib/api';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }), usePathname: () => '/hotel', useSearchParams: () => new URLSearchParams('id=1') }));
vi.mock('@/components/shell', () => ({ useSession: () => ({ user: { role: 'traveler', name: '' } }) }));
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const calls: [string, RequestInit | undefined][] = [];
let answer: (url: string, init?: RequestInit) => Response;
beforeEach(() => {
  calls.length = 0; push.mockClear(); answer = () => json({ data: [] });
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => { calls.push([url, init]); return answer(url, init); });
});
afterEach(cleanup);
const show = (el: React.ReactElement) => render(<QueryClientProvider client={new QueryClient()}>{el}</QueryClientProvider>);

const trip = { destination: 'Goa', checkIn: '2027-03-01', checkOut: '2027-03-03', guests: '2', rooms: '1' };
const option = { rate_plan_id: 'p1', room_name: 'Suite', plan_name: 'Saver', quote: { currency: 'INR', nights: [{ night: '2027-03-01', price: '1000.00' }], extra_guests: '0.00', discount: '0.00', tax: '120.00', total: '1120.00' } };

it('formats money and dates without changing them', () => {
  expect(money('1234567.5')).toBe('₹12,34,567.50');
  expect(date('2027-03-01')).toContain('1');
  render(<Status value="held" />);
  expect(screen.getByText('Waiting for payment')).toBeTruthy();
});

it('moves check-out when check-in passes it', () => {
  show(<SearchForm start={trip} />);
  fireEvent.change(screen.getByLabelText('Check-in'), { target: { value: '2027-03-10' } });
  fireEvent.click(screen.getByText('Search'));
  expect(push.mock.calls[0]![0]).toContain('checkIn=2027-03-10&checkOut=2027-03-11');
});

it('checks the guest details before sending, then sends the shown price', async () => {
  show(<BookForm option={option} trip={trip} coupon="" refresh={() => {}} />);
  fireEvent.click(screen.getByText('Hold this room'));
  expect(screen.getByText('Enter the main guest’s name')).toBeTruthy();
  expect(calls).toHaveLength(0);
  answer = () => json({ id: 'r1' }, 201);
  fireEvent.change(screen.getByLabelText('Main guest'), { target: { value: 'Riya' } });
  fireEvent.change(screen.getByLabelText('Phone'), { target: { value: '+91 90000 00001' } });
  fireEvent.click(screen.getByText('Hold this room'));
  await waitFor(() => expect(push).toHaveBeenCalledWith('/booking?id=r1'));
  expect(JSON.parse(String(calls[0]![1]!.body)).expectedTotal).toBe('1120.00');
});

it('loads new prices when the server says the room or price changed', async () => {
  const refresh = vi.fn();
  answer = () => json({ error: { code: 'PRICE_CHANGED', message: 'The price is now INR 1300.00' } }, 409);
  show(<BookForm option={option} trip={trip} coupon="" refresh={refresh} />);
  fireEvent.change(screen.getByLabelText('Main guest'), { target: { value: 'Riya' } });
  fireEvent.change(screen.getByLabelText('Phone'), { target: { value: '+91 90000 00001' } });
  fireEvent.click(screen.getByText('Hold this room'));
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('1300.00'));
  expect(refresh).toHaveBeenCalled();
});

it('shows server messages but never raw technical errors', () => {
  const { rerender } = render(<Problem error={new ApiError(409, 'CONFLICT', 'Room is taken')} />);
  expect(screen.getByRole('alert').textContent).toContain('Room is taken');
  rerender(<Problem error={new TypeError('x is undefined')} />);
  expect(screen.getByRole('alert').textContent).toContain('Cannot reach the server');
});

it('renews the session once and repeats the request', async () => {
  let expired = true;
  answer = (url) => {
    if (url.endsWith('/auth/refresh')) { expired = false; return json({ accessToken: 'new', user: {} }); }
    return expired ? json({ error: { message: 'Please sign in' } }, 401) : json({ ok: true });
  };
  expect(await Promise.all([api('/a'), api('/b')])).toEqual([{ ok: true }, { ok: true }]);
  expect(calls.filter(([u]) => u.endsWith('/auth/refresh'))).toHaveLength(1);
});
