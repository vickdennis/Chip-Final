import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { MapContainer, Marker, Popup, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import { LocateFixed, Loader2 } from 'lucide-react';
import markerIconUrl from 'leaflet/dist/images/marker-icon.png';
import markerIcon2xUrl from 'leaflet/dist/images/marker-icon-2x.png';
import markerShadowUrl from 'leaflet/dist/images/marker-shadow.png';

export const DEFAULT_LAGOS_CENTER: [number, number] = [6.5244, 3.3792]; // [lat, lng] Lagos, Nigeria
export const DEFAULT_MAP_ZOOM = 11;
export const OSM_TILE_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
export const OSM_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors';

// Explicit icon instance fixes Leaflet's default marker path resolution in Vite/modern bundlers
const defaultMarkerIcon = L.icon({
  iconUrl: markerIconUrl,
  iconRetinaUrl: markerIcon2xUrl,
  shadowUrl: markerShadowUrl,
  iconSize: [25, 41],
  iconAnchor: [12, 41],
  popupAnchor: [1, -34],
  tooltipAnchor: [16, -28],
  shadowSize: [41, 41],
});

export interface LeafletMapViewProps {
  latitude?: number | null;
  longitude?: number | null;
  zoom?: number;
  height?: number | string;
  popupTitle?: string;
  popupSubtitle?: string;
  editable?: boolean;
  className?: string;
  onLocationChange?: (coords: { lat: number; lng: number }) => void;
}

interface MapSyncControllerProps {
  center: [number, number];
  zoom: number;
}

const MapSyncController: React.FC<MapSyncControllerProps> = ({ center, zoom }) => {
  const map = useMap();
  const prevCenterRef = useRef<[number, number]>(center);

  useEffect(() => {
    const invalidate = () => {
      try {
        map.invalidateSize({ animate: false });
      } catch {
        // Ignore if map is already torn down
      }
    };

    const rafId = requestAnimationFrame(invalidate);
    const timerId = window.setTimeout(invalidate, 250);

    const container = map.getContainer();
    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && container) {
      resizeObserver = new ResizeObserver(invalidate);
      resizeObserver.observe(container);
    }

    return () => {
      cancelAnimationFrame(rafId);
      window.clearTimeout(timerId);
      resizeObserver?.disconnect();
    };
  }, [map]);

  useEffect(() => {
    const [prevLat, prevLng] = prevCenterRef.current;
    const [nextLat, nextLng] = center;
    const moved =
      Math.abs(prevLat - nextLat) > 0.00001 || Math.abs(prevLng - nextLng) > 0.00001;

    if (moved) {
      prevCenterRef.current = center;
      map.flyTo(center, Math.max(map.getZoom(), zoom), { duration: 0.65 });
    }
  }, [center, zoom, map]);

  return null;
};

interface MapClickHandlerProps {
  enabled: boolean;
  onSelect: (coords: { lat: number; lng: number }) => void;
}

const MapClickHandler: React.FC<MapClickHandlerProps> = ({ enabled, onSelect }) => {
  useMapEvents({
    click(event) {
      if (!enabled) return;
      onSelect({ lat: event.latlng.lat, lng: event.latlng.lng });
    },
  });
  return null;
};

interface LocateButtonProps {
  onLocate: (coords: { lat: number; lng: number }) => void;
}

const LocateButton: React.FC<LocateButtonProps> = ({ onLocate }) => {
  const map = useMap();
  const [locating, setLocating] = useState(false);
  const [geoError, setGeoError] = useState<string | null>(null);

  const handleLocate = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    e.preventDefault();
    setGeoError(null);

    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGeoError('Geolocation unavailable');
      return;
    }

    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        map.flyTo([coords.lat, coords.lng], 15, { duration: 0.65 });
        onLocate(coords);
      },
      () => {
        setLocating(false);
        setGeoError('Location permission denied');
        window.setTimeout(() => setGeoError(null), 3000);
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  return (
    <div className="leaflet-top leaflet-right pointer-events-auto" style={{ marginTop: '10px', marginRight: '10px' }}>
      <div className="flex flex-col items-end gap-1.5">
        <button
          type="button"
          onClick={handleLocate}
          disabled={locating}
          title="Use my current location"
          aria-label="Use my current location"
          className="flex h-8 w-8 items-center justify-center rounded-md border-2 border-black/20 bg-white text-neutral-800 shadow-sm transition-colors hover:bg-neutral-100 disabled:opacity-60 cursor-pointer"
        >
          {locating ? (
            <Loader2 className="h-4 w-4 animate-spin text-[#16a34a]" />
          ) : (
            <LocateFixed className="h-4 w-4" />
          )}
        </button>
        {geoError && (
          <span className="rounded-md bg-neutral-900/90 px-2 py-1 text-[10px] font-medium text-white shadow">
            {geoError}
          </span>
        )}
      </div>
    </div>
  );
};

export const LeafletMapView: React.FC<LeafletMapViewProps> = ({
  latitude,
  longitude,
  zoom = DEFAULT_MAP_ZOOM,
  height = 480,
  popupTitle,
  popupSubtitle,
  editable = false,
  className = '',
  onLocationChange,
}) => {
  const markerRef = useRef<L.Marker | null>(null);

  const resolvedLat =
    typeof latitude === 'number' && Number.isFinite(latitude) ? latitude : DEFAULT_LAGOS_CENTER[0];
  const resolvedLng =
    typeof longitude === 'number' && Number.isFinite(longitude) ? longitude : DEFAULT_LAGOS_CENTER[1];

  const center: [number, number] = useMemo(() => [resolvedLat, resolvedLng], [resolvedLat, resolvedLng]);
  const resolvedHeight = typeof height === 'number' ? `${height}px` : height;

  const markerEventHandlers = useMemo(
    () => ({
      dragend() {
        const marker = markerRef.current;
        if (marker && onLocationChange) {
          const { lat, lng } = marker.getLatLng();
          onLocationChange({ lat, lng });
        }
      },
    }),
    [onLocationChange]
  );

  return (
    <div
      className={`relative isolate z-0 w-full overflow-hidden rounded-2xl border border-neutral-200/80 dark:border-white/10 bg-[#f2efe9] dark:bg-[#151821] ${className}`}
      style={{ height: resolvedHeight, width: '100%' }}
    >
      <MapContainer
        center={center}
        zoom={zoom}
        scrollWheelZoom={false}
        style={{ height: resolvedHeight, width: '100%' }}
        className="z-0"
      >
        <TileLayer attribution={OSM_ATTRIBUTION} url={OSM_TILE_URL} maxZoom={19} />

        <Marker
          ref={markerRef}
          position={center}
          icon={defaultMarkerIcon}
          draggable={editable}
          eventHandlers={editable ? markerEventHandlers : undefined}
        >
          <Popup>
            <div className="min-w-[140px] max-w-[220px] font-sans">
              <div className="text-[13px] font-bold text-neutral-900 leading-snug">
                {popupTitle || 'Lagos, Nigeria'}
              </div>
              <div className="mt-0.5 text-[11px] text-neutral-600 leading-snug">
                {popupSubtitle || `${resolvedLat.toFixed(4)}° N, ${resolvedLng.toFixed(4)}° E`}
              </div>
            </div>
          </Popup>
        </Marker>

        <MapSyncController center={center} zoom={zoom} />

        {editable && onLocationChange && (
          <>
            <MapClickHandler enabled={editable} onSelect={onLocationChange} />
            <LocateButton onLocate={onLocationChange} />
          </>
        )}
      </MapContainer>
    </div>
  );
};

export default LeafletMapView;
