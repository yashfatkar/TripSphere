'use client';
import dynamic from 'next/dynamic';

export type { Pin } from './map-view';
// The map library needs a browser, so it is loaded only there.
export const Map = dynamic(() => import('./map-view'), { ssr: false, loading: () => <div className="h-72 rounded-xl bg-line" /> });
