import Link from 'next/link';

export default function NotFound() {
  return <div className="py-16 text-center"><h1 className="text-4xl">Page not found</h1><p className="mt-3"><Link className="text-sea underline" href="/">Go to the start page</Link></p></div>;
}
