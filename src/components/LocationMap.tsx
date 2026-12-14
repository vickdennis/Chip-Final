import React, { useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';

export const DEFAULT_MAP_CENTER: [number, number] = [3.3792, 6.5244]; // Lagos, Nigeria [lng, lat]
export const DEFAULT_MAP_ZOOM = 11;
export const OPENFREEMAP_LIBERTY_STYLE = 'https://tiles.openfreemap.org/styles/liberty';

const RASTER_FALLBACK_STYLE: maplibregl.StyleSpecification = {
  version: 8,
  sources: {
    osm: {
      type: 'raster',
      tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
      tileSize: 256,
      attribution: '© OpenStreetMap contributors',
    },
  },
  layers: [
    {
      id: 'osm-tiles',
      type: 'raster',
      source: 'osm',
      minzoom: 0,
      maxzoom: 19,
    },
  ],
};

export interface LocationMapProps {
  longitude?: number | null;
  latitude?: number | null;
  zoom?: number;
  height?: number | string;
  popupTitle?: string;
  popupSubtitle?: string;
  editable?: boolean;
  className?: string;
  onLocationChange?: (coords: { lng: number; lat: number }) => void;
}

function createPopupContent(title?: string, subtitle?: string): HTMLElement {
  const wrapper = document.createElement('div');
  wrapper.style.padding = '2px 4px';
  wrapper.style.fontFamily = 'inherit';
  wrapper.style.maxWidth = '220px';

  const heading = document.createElement('div');
  heading.style.fontWeight = '700';
  heading.style.fontSize = '13px';
  heading.style.color = '#111827';
  heading.textContent = title || 'CHIP NG Location';
  wrapper.appendChild(heading);

  if (subtitle) {
    const sub = document.createElement('div');
    sub.style.fontSize = '11px';
    sub.style.color = '#4b5563';
    sub.style.marginTop = '2px';
    sub.textContent = subtitle;
    wrapper.appendChild(sub);
  }

  return wrapper;
}

function configureMapLibreWorker() {
  if (typeof window === 'undefined') return;
  try {
    const workerUrl = `${window.location.origin}/maplibre-gl-worker.mjs`;
    if (typeof maplibregl.setWorkerUrl === 'function') {
      maplibregl.setWorkerUrl(workerUrl);
    }
  } catch (err) {
    console.warn('[LocationMap] Could not configure worker URL:', err);
  }
}

export const LocationMap: React.FC<LocationMapProps> = ({
  longitude,
  latitude,
  zoom = DEFAULT_MAP_ZOOM,
  height = 300,
  popupTitle,
  popupSubtitle,
  editable = false,
  className = '',
  onLocationChange,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markerRef = useRef<maplibregl.Marker | null>(null);
  const popupRef = useRef<maplibregl.Popup | null>(null);
  const usedFallbackRef = useRef(false);
  const onLocationChangeRef = useRef(onLocationChange);
  onLocationChangeRef.current = onLocationChange;

  const [isMapLoaded, setIsMapLoaded] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);

  const resolvedLng =
    typeof longitude === 'number' && Number.isFinite(longitude) ? longitude : DEFAULT_MAP_CENTER[0];
  const resolvedLat =
    typeof latitude === 'number' && Number.isFinite(latitude) ? latitude : DEFAULT_MAP_CENTER[1];

  useEffect(() => {
    const container = containerRef.current;
    if (!container || mapRef.current) return;

    configureMapLibreWorker();
    container.innerHTML = '';
    usedFallbackRef.current = false;
    setMapError(null);

    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container,
        style: OPENFREEMAP_LIBERTY_STYLE,
        center: [resolvedLng, resolvedLat],
        zoom,
      });
    } catch (err: any) {
      console.error('[LocationMap] Failed to initialize WebGL map:', err);
      setMapError('Interactive map requires WebGL support.');
      return;
    }

    map.addControl(new maplibregl.NavigationControl(), 'top-right');

    const geolocate = new maplibregl.GeolocateControl({
      positionOptions: { enableHighAccuracy: true },
      trackUserLocation: true,
    });
    map.addControl(geolocate, 'top-right');

    const popup = new maplibregl.Popup({ offset: 25 }).setDOMContent(
      createPopupContent(popupTitle, popupSubtitle || `${resolvedLat.toFixed(4)}, ${resolvedLng.toFixed(4)}`)
    );

    const marker = new maplibregl.Marker({
      color: '#16a34a',
      draggable: editable,
    })
      .setLngLat([resolvedLng, resolvedLat])
      .setPopup(popup)
      .addTo(map);

    mapRef.current = map;
    markerRef.current = marker;
    popupRef.current = popup;

    const forceResize = () => {
      try {
        map.resize();
      } catch {}
    };

    map.on('load', () => {
      setIsMapLoaded(true);
      forceResize();
      if ((popupTitle || popupSubtitle) && !popup.isOpen()) {
        marker.togglePopup();
      }
    });

    map.once('render', () => {
      setIsMapLoaded(true);
    });

    map.on('error', (e: any) => {
      const msg = String(e?.error?.message || '');
      console.warn('[LocationMap] Map error:', e?.error || e);
      // Only fall back to OSM raster tiles if OpenFreeMap style/glyphs itself failed to load
      if (
        !usedFallbackRef.current &&
        (msg.includes('Failed to fetch') || msg.includes('styles/liberty') || msg.includes('NetworkError'))
      ) {
        usedFallbackRef.current = true;
        try {
          map.setStyle(RASTER_FALLBACK_STYLE);
        } catch {}
      }
    });

    if (editable) {
      map.getCanvas().style.cursor = 'crosshair';

      map.on('click', (e) => {
        const { lng, lat } = e.lngLat;
        marker.setLngLat([lng, lat]);
        onLocationChangeRef.current?.({ lng, lat });
      });

      marker.on('dragend', () => {
        const lngLat = marker.getLngLat();
        onLocationChangeRef.current?.({ lng: lngLat.lng, lat: lngLat.lat });
      });

      geolocate.on('geolocate', (pos: any) => {
        const lng = pos?.coords?.longitude;
        const lat = pos?.coords?.latitude;
        if (typeof lng === 'number' && typeof lat === 'number') {
          marker.setLngLat([lng, lat]);
          onLocationChangeRef.current?.({ lng, lat });
        }
      });
    }

    const rafId = requestAnimationFrame(forceResize);
    const timeoutId = window.setTimeout(forceResize, 300);

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(forceResize);
      resizeObserver.observe(container);
    }

    return () => {
      cancelAnimationFrame(rafId);
      window.clearTimeout(timeoutId);
      resizeObserver?.disconnect();
      marker.remove();
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
      popupRef.current = null;
    };
    // Initialize map once per editable mode
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editable]);

  // Keep marker, popup, and camera synchronized when props update
  useEffect(() => {
    const map = mapRef.current;
    const marker = markerRef.current;
    const popup = popupRef.current;
    if (!map || !marker) return;

    const current = marker.getLngLat();
    const coordsChanged =
      Math.abs(current.lng - resolvedLng) > 0.00001 ||
      Math.abs(current.lat - resolvedLat) > 0.00001;

    if (coordsChanged) {
      marker.setLngLat([resolvedLng, resolvedLat]);
      map.flyTo({
        center: [resolvedLng, resolvedLat],
        essential: true,
        duration: 700,
      });
    }

    if (popup) {
      popup.setDOMContent(
        createPopupContent(popupTitle, popupSubtitle || `${resolvedLat.toFixed(4)}, ${resolvedLng.toFixed(4)}`)
      );
    }
  }, [resolvedLng, resolvedLat, popupTitle, popupSubtitle]);

  const resolvedHeight = typeof height === 'number' ? `${height}px` : height;

  return (
    <div
      className={`relative w-full overflow-hidden rounded-2xl border border-neutral-200/80 dark:border-white/10 bg-[#f8f4f0] dark:bg-[#151821] ${className}`}
      style={{ height: resolvedHeight, minHeight: '260px' }}
    >
      <div
        ref={containerRef}
        className="relative w-full h-full"
        style={{ position: 'relative', height: resolvedHeight, minHeight: '260px', width: '100%' }}
        aria-label={popupTitle ? `Map showing ${popupTitle}` : 'Interactive location map'}
      />

      {!isMapLoaded && !mapError && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-neutral-100/70 dark:bg-[#151821]/70 text-xs font-medium text-neutral-600 dark:text-neutral-300">
          Loading map...
        </div>
      )}

      {mapError && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 p-4 text-center bg-neutral-100 dark:bg-[#151821] text-xs text-neutral-600 dark:text-neutral-300">
          <span className="font-semibold">{mapError}</span>
          <span>{popupSubtitle || `${resolvedLat.toFixed(4)}° N, ${resolvedLng.toFixed(4)}° E`}</span>
        </div>
      )}
    </div>
  );
};

export default LocationMap;
