import { date, money } from '@/lib/api';

/** The full price, line by line, exactly as the server worked it out. */
export function PriceLines({ quote, rooms }: { quote: any; rooms: number }) {
  const show = (v: string) => money(v, quote.currency);
  return (
    <dl className="grid grid-cols-[1fr_auto] content-start gap-x-6 gap-y-2">
      {quote.nights.map((n: any) => <div key={n.night} className="contents text-soft"><dt>{date(n.night)}{rooms > 1 && ` × ${rooms} rooms`}</dt><dd className="text-right">{show(n.price)}</dd></div>)}
      {Number(quote.extra_guests) > 0 && <><dt>Extra guests</dt><dd className="text-right">{show(quote.extra_guests)}</dd></>}
      {Number(quote.discount) > 0 && <><dt className="text-sea">{quote.discount_reason} discount</dt><dd className="text-right text-sea">−{show(quote.discount)}</dd></>}
      <dt>Tax</dt><dd className="text-right">{show(quote.tax)}</dd>
      <dt className="border-t border-line pt-2 text-lg font-semibold">Total</dt><dd className="border-t border-line pt-2 text-right text-lg font-semibold">{show(quote.total)}</dd>
    </dl>
  );
}
