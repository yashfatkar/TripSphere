'use client';
import 'leaflet/dist/leaflet.css';
import { latLngBounds } from 'leaflet';
import { useEffect } from 'react';
import { CircleMarker, MapContainer, TileLayer, Tooltip, useMap } from 'react-leaflet';

export type Pin = { lat: number; lng: number; label: string };

function Fit({ pins }: { pins: Pin[] }) {
  const map = useMap();
  // Zoom again only when the set of pins changes.
  const key = pins.map((p) => p.label).join('|');
  useEffect(() => {
    if (pins.length) map.fitBounds(latLngBounds(pins.map((p) => [p.lat, p.lng])), { padding: [40, 40], maxZoom: 14, animate: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, map]);
  return null;
}

export default function MapView({ pins }: { pins: Pin[] }) {
  return (
    <MapContainer center={[20, 77]} zoom={5} scrollWheelZoom={false} className="h-72 rounded-xl border border-line">
      <TileLayer url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' />
      {pins.map((p) => (
        <CircleMarker key={p.label} center={[p.lat, p.lng]} radius={10} pathOptions={{ color: '#fff', weight: 3, fillColor: '#d63d1f', fillOpacity: 1 }}>
          <Tooltip>{p.label}</Tooltip>
        </CircleMarker>
      ))}
      <Fit pins={pins} />
    </MapContainer>
  );
}
