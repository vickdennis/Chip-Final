import React, { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Maximize2, X, Image as ImageIcon } from 'lucide-react';

export interface ShowcaseImageItem {
  id?: string | number;
  url: string;
  label?: string;
}

interface HolographicGalleryShowcaseProps {
  images: ShowcaseImageItem[];
  accentColor?: string;
  isLightSurface?: boolean;
  onImageInspect?: (img: ShowcaseImageItem, index: number) => void;
}

const HOLD_ACTIVATE_MS = 220;
const HOLD_EXPAND_MS = 460;
const SWIPE_THRESHOLD_PX = 42;

function clamp(val: number, min: number, max: number) {
  return Math.max(min, Math.min(max, val));
}

function formatIndex(index: number, total: number) {
  const pad = total >= 10 ? 2 : 2;
  return `${String(index + 1).padStart(pad, '0')} / ${String(total).padStart(pad, '0')}`;
}

function getCleanCaption(label?: string): string | null {
  if (!label) return null;
  const trimmed = label.trim();
  if (!trimmed || trimmed.toLowerCase() === 'gallery image') return null;
  return trimmed;
}

export default function HolographicGalleryShowcase({
  images,
  accentColor,
  isLightSurface = false,
  onImageInspect,
}: HolographicGalleryShowcaseProps) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [isExpanded, setIsExpanded] = useState(false);
  const [failedUrls, setFailedUrls] = useState<Record<string, boolean>>({});
  const [reducedMotion, setReducedMotion] = useState(false);

  // Inline stage pointer / holographic tilt / slide state
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [tilt, setTilt] = useState({ rx: 0, ry: 0, px: 50, py: 50, active: false });
  const [isHolding, setIsHolding] = useState(false);
  const [dragX, setDragX] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  // Lightbox pointer / holographic tilt / slide state
  const modalCardRef = useRef<HTMLDivElement | null>(null);
  const [modalTilt, setModalTilt] = useState({ rx: 0, ry: 0, px: 50, py: 50, active: false });
  const [modalHolding, setModalHolding] = useState(false);
  const [modalDragX, setModalDragX] = useState(0);
  const [modalDragging, setModalDragging] = useState(false);

  // Gesture refs (inline)
  const pointerState = useRef({
    pointerId: -1,
    startX: 0,
    startY: 0,
    startTime: 0,
    moved: false,
    axisLocked: null as 'x' | 'y' | null,
    holdTimer: null as number | null,
    expandTimer: null as number | null,
    expandedDuringPress: false,
    slidDuringHold: false,
  });

  // Gesture refs (modal)
  const modalPointerState = useRef({
    pointerId: -1,
    startX: 0,
    startY: 0,
    startTime: 0,
    moved: false,
    holdTimer: null as number | null,
  });

  const total = images.length;

  useEffect(() => {
    if (activeIndex >= total && total > 0) {
      setActiveIndex(0);
    }
  }, [activeIndex, total]);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReducedMotion(mq.matches);
    const handler = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener?.('change', handler);
    return () => mq.removeEventListener?.('change', handler);
  }, []);

  const clearInlineTimers = useCallback(() => {
    if (pointerState.current.holdTimer !== null) {
      window.clearTimeout(pointerState.current.holdTimer);
      pointerState.current.holdTimer = null;
    }
    if (pointerState.current.expandTimer !== null) {
      window.clearTimeout(pointerState.current.expandTimer);
      pointerState.current.expandTimer = null;
    }
  }, []);

  const clearModalTimers = useCallback(() => {
    if (modalPointerState.current.holdTimer !== null) {
      window.clearTimeout(modalPointerState.current.holdTimer);
      modalPointerState.current.holdTimer = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearInlineTimers();
      clearModalTimers();
    };
  }, [clearInlineTimers, clearModalTimers]);

  const goToIndex = useCallback(
    (nextIdx: number) => {
      if (total <= 1) return;
      const wrapped = ((nextIdx % total) + total) % total;
      setActiveIndex(wrapped);
    },
    [total]
  );

  const goNext = useCallback(() => goToIndex(activeIndex + 1), [activeIndex, goToIndex]);
  const goPrev = useCallback(() => goToIndex(activeIndex - 1), [activeIndex, goToIndex]);

  const openExpanded = useCallback(
    (idx: number) => {
      setActiveIndex(idx);
      setIsExpanded(true);
      setIsHolding(false);
      setIsDragging(false);
      setDragX(0);
      if (images[idx] && onImageInspect) {
        onImageInspect(images[idx], idx);
      }
    },
    [images, onImageInspect]
  );

  // Keyboard navigation when enlarged viewer is open
  useEffect(() => {
    if (!isExpanded) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsExpanded(false);
      } else if (e.key === 'ArrowRight') {
        goNext();
      } else if (e.key === 'ArrowLeft') {
        goPrev();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isExpanded, goNext, goPrev]);

  const updateTiltFromClientPoint = (
    el: HTMLDivElement | null,
    clientX: number,
    clientY: number,
    setter: React.Dispatch<React.SetStateAction<{ rx: number; ry: number; px: number; py: number; active: boolean }>>,
    maxAngle: number
  ) => {
    if (!el || reducedMotion) return;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const nx = clamp((clientX - rect.left) / rect.width, 0, 1);
    const ny = clamp((clientY - rect.top) / rect.height, 0, 1);
    const ry = (nx - 0.5) * (maxAngle * 2);
    const rx = (0.5 - ny) * (maxAngle * 2);
    setter({
      rx,
      ry,
      px: Math.round(nx * 100),
      py: Math.round(ny * 100),
      active: true,
    });
  };

  // --- Inline Stage Pointer Handlers (Tap & Hold + Slide Left/Right + Tap to Expand) ---
  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    clearInlineTimers();
    const ps = pointerState.current;
    ps.pointerId = e.pointerId;
    ps.startX = e.clientX;
    ps.startY = e.clientY;
    ps.startTime = Date.now();
    ps.moved = false;
    ps.axisLocked = null;
    ps.expandedDuringPress = false;
    ps.slidDuringHold = false;

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore capture errors on synthetic events
    }

    updateTiltFromClientPoint(stageRef.current, e.clientX, e.clientY, setTilt, 11);

    ps.holdTimer = window.setTimeout(() => {
      setIsHolding(true);
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        try {
          navigator.vibrate(12);
        } catch {}
      }
    }, HOLD_ACTIVATE_MS);

    ps.expandTimer = window.setTimeout(() => {
      if (!ps.moved && !ps.slidDuringHold) {
        ps.expandedDuringPress = true;
        openExpanded(activeIndex);
      }
    }, HOLD_EXPAND_MS);
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const ps = pointerState.current;
    if (ps.pointerId !== e.pointerId) {
      if (e.pointerType === 'mouse') {
        updateTiltFromClientPoint(stageRef.current, e.clientX, e.clientY, setTilt, 9);
      }
      return;
    }

    const dx = e.clientX - ps.startX;
    const dy = e.clientY - ps.startY;
    const absX = Math.abs(dx);
    const absY = Math.abs(dy);

    if (!ps.axisLocked && (absX > 8 || absY > 8)) {
      ps.axisLocked = absX >= absY ? 'x' : 'y';
      if (ps.axisLocked === 'y') {
        clearInlineTimers();
        setIsHolding(false);
        return;
      }
    }

    if (absX > 10 || absY > 10) {
      ps.moved = true;
      if (ps.expandTimer !== null) {
        window.clearTimeout(ps.expandTimer);
        ps.expandTimer = null;
      }
    }

    updateTiltFromClientPoint(stageRef.current, e.clientX, e.clientY, setTilt, isHolding ? 15 : 11);

    if (ps.axisLocked === 'x' && total > 1) {
      ps.slidDuringHold = true;
      setIsDragging(true);
      const damped = clamp(dx, -180, 180);
      setDragX(damped);
    }
  };

  const finishStagePointer = (e: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const ps = pointerState.current;
    if (ps.pointerId !== e.pointerId) return;
    clearInlineTimers();
    ps.pointerId = -1;

    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {}

    const dx = e.clientX - ps.startX;
    const elapsed = Math.max(1, Date.now() - ps.startTime);
    const velocity = Math.abs(dx) / elapsed;

    if (!cancelled && !ps.expandedDuringPress) {
      if (ps.axisLocked === 'x' && total > 1 && (Math.abs(dx) >= SWIPE_THRESHOLD_PX || velocity > 0.45)) {
        if (dx < 0) goNext();
        else goPrev();
      } else if (!ps.moved && elapsed < HOLD_EXPAND_MS) {
        openExpanded(activeIndex);
      }
    }

    setIsHolding(false);
    setIsDragging(false);
    setDragX(0);
    if (e.pointerType !== 'mouse') {
      setTilt({ rx: 0, ry: 0, px: 50, py: 50, active: false });
    }
  };

  const handleStagePointerLeave = () => {
    if (pointerState.current.pointerId === -1) {
      setTilt({ rx: 0, ry: 0, px: 50, py: 50, active: false });
    }
  };

  // --- Enlarged Lightbox Pointer Handlers (Tap & Hold 3D Holo Tilt + Slide Left/Right) ---
  const handleModalPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    clearModalTimers();
    const mp = modalPointerState.current;
    mp.pointerId = e.pointerId;
    mp.startX = e.clientX;
    mp.startY = e.clientY;
    mp.startTime = Date.now();
    mp.moved = false;

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}

    updateTiltFromClientPoint(modalCardRef.current, e.clientX, e.clientY, setModalTilt, 13);

    mp.holdTimer = window.setTimeout(() => {
      setModalHolding(true);
    }, 140);
  };

  const handleModalPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const mp = modalPointerState.current;
    if (mp.pointerId !== e.pointerId) {
      if (e.pointerType === 'mouse') {
        updateTiltFromClientPoint(modalCardRef.current, e.clientX, e.clientY, setModalTilt, 10);
      }
      return;
    }

    const dx = e.clientX - mp.startX;
    const dy = e.clientY - mp.startY;

    if (Math.abs(dx) > 10 || Math.abs(dy) > 10) {
      mp.moved = true;
    }

    updateTiltFromClientPoint(modalCardRef.current, e.clientX, e.clientY, setModalTilt, modalHolding ? 16 : 12);

    if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 10 && total > 1) {
      setModalDragging(true);
      setModalDragX(clamp(dx, -240, 240));
    }
  };

  const finishModalPointer = (e: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const mp = modalPointerState.current;
    if (mp.pointerId !== e.pointerId) return;
    clearModalTimers();
    mp.pointerId = -1;

    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {}

    const dx = e.clientX - mp.startX;
    const elapsed = Math.max(1, Date.now() - mp.startTime);
    const velocity = Math.abs(dx) / elapsed;

    if (!cancelled && total > 1 && (Math.abs(dx) >= SWIPE_THRESHOLD_PX || velocity > 0.45)) {
      if (dx < 0) goNext();
      else goPrev();
    }

    setModalHolding(false);
    setModalDragging(false);
    setModalDragX(0);
    if (e.pointerType !== 'mouse') {
      setModalTilt({ rx: 0, ry: 0, px: 50, py: 50, active: false });
    }
  };

  const handleModalPointerLeave = () => {
    if (modalPointerState.current.pointerId === -1) {
      setModalTilt({ rx: 0, ry: 0, px: 50, py: 50, active: false });
    }
  };

  if (total === 0) return null;

  const currentItem = images[activeIndex] || images[0];
  const prevIndex = (activeIndex - 1 + total) % total;
  const nextIndex = (activeIndex + 1) % total;
  const prevItem = total > 1 ? images[prevIndex] : null;
  const nextItem = total > 1 ? images[nextIndex] : null;

  // Holographic dynamic calculations for inline card
  const dragAngleOffset = isDragging ? clamp(dragX / 12, -14, 14) : 0;
  const inlineRx = reducedMotion ? 0 : tilt.rx;
  const inlineRy = reducedMotion ? 0 : clamp(tilt.ry + dragAngleOffset, -18, 18);
  const holoShiftX = clamp(tilt.px + dragX * 0.25, 0, 100);
  const holoShiftY = tilt.py;
  const inlineScale = isHolding ? 1.03 : 1;
  const holoIntensity = isHolding ? 0.92 : isDragging || tilt.active ? 0.68 : 0.34;

  // Holographic dynamic calculations for enlarged lightbox card
  const modalDragAngle = modalDragging ? clamp(modalDragX / 14, -14, 14) : 0;
  const fullRx = reducedMotion ? 0 : modalTilt.rx;
  const fullRy = reducedMotion ? 0 : clamp(modalTilt.ry + modalDragAngle, -18, 18);
  const fullHoloX = clamp(modalTilt.px + modalDragX * 0.2, 0, 100);
  const fullHoloY = modalTilt.py;
  const fullHoloIntensity = modalHolding ? 0.95 : modalDragging || modalTilt.active ? 0.72 : 0.36;

  const caption = getCleanCaption(currentItem.label);
  const mutedTextClass = isLightSurface ? 'text-neutral-600' : 'text-white/60';
  const controlBtnClass = isLightSurface
    ? 'bg-black/5 hover:bg-black/10 text-neutral-900 border-black/10'
    : 'bg-white/10 hover:bg-white/15 text-white border-white/15';

  const renderFallbackFrame = (label?: string) => (
    <div className="w-full h-full flex flex-col items-center justify-center gap-2 bg-gradient-to-br from-neutral-900 via-neutral-800 to-neutral-950 text-white/70 p-6 text-center">
      <ImageIcon className="w-8 h-8 opacity-50" />
      <span className="text-xs font-medium tracking-wide opacity-75">
        {getCleanCaption(label) || 'Portfolio Visual'}
      </span>
    </div>
  );

  const renderHolographicOverlays = (
    shiftX: number,
    shiftY: number,
    intensity: number,
    isActiveHold: boolean
  ) => (
    <>
      {/* Prismatic Iridescent Foil Layer */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-10 transition-opacity duration-200"
        style={{
          opacity: intensity,
          mixBlendMode: 'color-dodge',
          backgroundImage: `linear-gradient(${112 + (shiftX - 50) * 0.65}deg, transparent 14%, rgba(56, 239, 178, 0.28) 32%, rgba(125, 211, 252, 0.34) 46%, rgba(232, 168, 255, 0.3) 60%, rgba(253, 224, 71, 0.22) 72%, transparent 88%)`,
          backgroundSize: '220% 220%',
          backgroundPosition: `${100 - shiftX}% ${100 - shiftY}%`,
        }}
      />

      {/* Secondary Spectral Refraction Sweep */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-10 transition-opacity duration-200"
        style={{
          opacity: isActiveHold ? 0.55 : intensity * 0.45,
          mixBlendMode: 'overlay',
          backgroundImage: `repeating-linear-gradient(125deg, rgba(255,255,255,0.06) 0px, rgba(255,255,255,0.06) 1px, transparent 1px, transparent 5px)`,
        }}
      />

      {/* Specular Light Glare Tracking Pointer/Touch */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-20 transition-opacity duration-200"
        style={{
          opacity: isActiveHold ? 0.85 : intensity * 0.7,
          background: `radial-gradient(circle at ${shiftX}% ${shiftY}%, rgba(255,255,255,0.42) 0%, rgba(255,255,255,0.12) 26%, transparent 62%)`,
        }}
      />

      {/* Luminous Optical Edge Bevel */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-20 rounded-[inherit] transition-opacity duration-200"
        style={{
          boxShadow: isActiveHold
            ? `inset 0 0 0 1.5px rgba(255,255,255,0.55), inset 0 0 28px rgba(125,211,252,0.22)`
            : `inset 0 0 0 1px rgba(255,255,255,0.24)`,
        }}
      />
    </>
  );

  const expandedModal =
    isExpanded && typeof document !== 'undefined'
      ? createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Enlarged Holographic Portfolio Display"
            className="fixed inset-0 z-[140] bg-black/92 backdrop-blur-xl flex flex-col items-center justify-between p-4 sm:p-6 select-none animate-in fade-in duration-200"
            onClick={(e) => {
              if (e.target === e.currentTarget) setIsExpanded(false);
            }}
          >
            {/* Top Bar */}
            <div className="w-full max-w-4xl flex items-center justify-between gap-4 z-30">
              <div className="flex items-center gap-2.5 text-xs text-white/80 min-w-0">
                <span className="font-mono font-semibold tabular-nums whitespace-nowrap shrink-0">
                  {formatIndex(activeIndex, total)}
                </span>
                {caption && (
                  <>
                    <span aria-hidden="true" className="opacity-40">·</span>
                    <span className="font-sans font-medium truncate text-white">{caption}</span>
                  </>
                )}
              </div>

              <button
                type="button"
                onClick={() => setIsExpanded(false)}
                aria-label="Close enlarged image"
                className="w-11 h-11 rounded-full bg-white/10 hover:bg-white/20 text-white border border-white/15 flex items-center justify-center transition-colors cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Enlarged Center Holographic Stage */}
            <div className="relative w-full max-w-4xl flex-1 flex items-center justify-center my-3 sm:my-5 min-h-0">
              {total > 1 && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    goPrev();
                  }}
                  aria-label="Previous portfolio image"
                  className="hidden sm:flex absolute left-0 md:left-2 z-30 w-11 h-11 rounded-full bg-white/10 hover:bg-white/20 text-white border border-white/15 items-center justify-center transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-white"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
              )}

              <div
                ref={modalCardRef}
                onPointerDown={handleModalPointerDown}
                onPointerMove={handleModalPointerMove}
                onPointerUp={(e) => finishModalPointer(e, false)}
                onPointerCancel={(e) => finishModalPointer(e, true)}
                onPointerLeave={handleModalPointerLeave}
                style={{
                  touchAction: 'none',
                  perspective: '1200px',
                }}
                className="relative flex items-center justify-center max-w-[92vw] sm:max-w-[760px] max-h-[70vh] cursor-grab active:cursor-grabbing"
              >
                <div
                  className="relative rounded-3xl overflow-hidden bg-neutral-950 shadow-[0_32px_90px_rgba(0,0,0,0.85)] will-change-transform"
                  style={{
                    transform: `translate3d(${modalDragX}px, 0, 0) rotateX(${fullRx}deg) rotateY(${fullRy}deg) scale(${modalHolding ? 1.025 : 1})`,
                    transition:
                      modalDragging || modalTilt.active
                        ? 'transform 90ms cubic-bezier(0.16, 1, 0.3, 1)'
                        : 'transform 380ms cubic-bezier(0.16, 1, 0.3, 1)',
                    transformStyle: 'preserve-3d',
                  }}
                >
                  {failedUrls[currentItem.url] ? (
                    <div className="w-[300px] sm:w-[460px] h-[360px] sm:h-[520px]">
                      {renderFallbackFrame(currentItem.label)}
                    </div>
                  ) : (
                    <img
                      src={currentItem.url}
                      alt={caption || `Portfolio item ${activeIndex + 1}`}
                      referrerPolicy="no-referrer"
                      draggable={false}
                      onError={() =>
                        setFailedUrls((prev) => ({ ...prev, [currentItem.url]: true }))
                      }
                      className="block max-w-[90vw] sm:max-w-[720px] max-h-[68vh] w-auto h-auto object-contain select-none"
                    />
                  )}

                  {renderHolographicOverlays(fullHoloX, fullHoloY, fullHoloIntensity, modalHolding)}
                </div>
              </div>

              {total > 1 && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    goNext();
                  }}
                  aria-label="Next portfolio image"
                  className="hidden sm:flex absolute right-0 md:right-2 z-30 w-11 h-11 rounded-full bg-white/10 hover:bg-white/20 text-white border border-white/15 items-center justify-center transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-white"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              )}
            </div>

            {/* Bottom Controls & Thumbnail Strip */}
            <div className="w-full max-w-3xl flex flex-col items-center gap-3 z-30">
              <div className="flex items-center gap-3 text-[12px] text-white/60">
                <span>Hold and tilt for holographic sheen</span>
                {total > 1 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>Slide left or right to browse</span>
                  </>
                )}
              </div>

              {total > 1 && (
                <div className="flex items-center gap-2 overflow-x-auto max-w-full py-1 px-2 scrollbar-hide">
                  {images.map((item, idx) => {
                    const isCurrent = idx === activeIndex;
                    return (
                      <button
                        key={item.id ?? `${item.url}-${idx}`}
                        type="button"
                        onClick={() => setActiveIndex(idx)}
                        aria-label={`View portfolio image ${idx + 1}`}
                        className={`relative w-12 h-12 rounded-xl overflow-hidden shrink-0 transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-white ${
                          isCurrent
                            ? 'ring-2 ring-white opacity-100 scale-105'
                            : 'opacity-45 hover:opacity-80'
                        }`}
                      >
                        {failedUrls[item.url] ? (
                          <div className="w-full h-full bg-neutral-800 flex items-center justify-center text-white/50">
                            <ImageIcon className="w-4 h-4" />
                          </div>
                        ) : (
                          <img
                            src={item.url}
                            alt={getCleanCaption(item.label) || `Thumbnail ${idx + 1}`}
                            referrerPolicy="no-referrer"
                            draggable={false}
                            className="w-full h-full object-cover"
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <div className="w-full mb-8 flex flex-col gap-3 select-none">
      {/* Header Row: Clean Unboxed Metadata & Controls */}
      <div className="flex items-center justify-between gap-3 px-1">
        <div className="flex items-center gap-2 min-w-0">
          <h3 className="font-sans text-[13px] font-semibold tracking-tight text-current whitespace-nowrap shrink-0">
            Portfolio Showcase
          </h3>
          <span aria-hidden="true" className={`text-xs ${mutedTextClass}`}>
            ·
          </span>
          <span className={`font-mono text-xs font-medium tabular-nums whitespace-nowrap shrink-0 ${mutedTextClass}`}>
            {formatIndex(activeIndex, total)}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {total > 1 && (
            <>
              <button
                type="button"
                onClick={goPrev}
                aria-label="Previous image"
                className={`w-10 h-10 rounded-full border flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-current ${controlBtnClass}`}
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={goNext}
                aria-label="Next image"
                className={`w-10 h-10 rounded-full border flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-current ${controlBtnClass}`}
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </>
          )}
        </div>
      </div>

      {/* Interactive 3D Holographic Stage */}
      <div
        className="relative w-full py-2 overflow-hidden"
        style={{ perspective: '1100px' }}
      >
        {/* Subtle Ambient Holographic Halo Behind Active Card */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-8 top-6 bottom-6 rounded-[28px] blur-2xl transition-opacity duration-300"
          style={{
            opacity: isHolding ? 0.55 : isDragging || tilt.active ? 0.35 : 0.18,
            background: `linear-gradient(125deg, ${accentColor || '#16a34a'}55, rgba(125,211,252,0.35), rgba(232,168,255,0.32))`,
          }}
        />

        <div className="relative flex items-center justify-center">
          {/* Peeking Previous Card (3D Depth Cue) */}
          {prevItem && (
            <button
              type="button"
              onClick={goPrev}
              aria-label="Slide to previous image"
              className="block absolute left-0 w-[68%] aspect-[4/4.5] rounded-2xl overflow-hidden border border-white/10 bg-neutral-950/60 cursor-pointer transition-all duration-300 opacity-35 hover:opacity-55"
              style={{
                transform: `translate3d(${-44 + clamp(dragX * 0.25, -18, 28)}%, 0, -90px) scale(0.84) rotateY(16deg)`,
              }}
            >
              {failedUrls[prevItem.url] ? (
                renderFallbackFrame(prevItem.label)
              ) : (
                <img
                  src={prevItem.url}
                  alt=""
                  referrerPolicy="no-referrer"
                  draggable={false}
                  className="w-full h-full object-cover"
                />
              )}
              <div className="absolute inset-0 bg-black/35" />
            </button>
          )}

          {/* Peeking Next Card (3D Depth Cue) */}
          {nextItem && (
            <button
              type="button"
              onClick={goNext}
              aria-label="Slide to next image"
              className="block absolute right-0 w-[68%] aspect-[4/4.5] rounded-2xl overflow-hidden border border-white/10 bg-neutral-950/60 cursor-pointer transition-all duration-300 opacity-35 hover:opacity-55"
              style={{
                transform: `translate3d(${44 + clamp(dragX * 0.25, -28, 18)}%, 0, -90px) scale(0.84) rotateY(-16deg)`,
              }}
            >
              {failedUrls[nextItem.url] ? (
                renderFallbackFrame(nextItem.label)
              ) : (
                <img
                  src={nextItem.url}
                  alt=""
                  referrerPolicy="no-referrer"
                  draggable={false}
                  className="w-full h-full object-cover"
                />
              )}
              <div className="absolute inset-0 bg-black/35" />
            </button>
          )}

          {/* Active Primary Holographic Display Card (Large Format) */}
          <div
            ref={stageRef}
            onPointerDown={handleStagePointerDown}
            onPointerMove={handleStagePointerMove}
            onPointerUp={(e) => finishStagePointer(e, false)}
            onPointerCancel={(e) => finishStagePointer(e, true)}
            onPointerLeave={handleStagePointerLeave}
            onContextMenu={(e) => e.preventDefault()}
            style={{
              touchAction: 'pan-y',
              transform: `translate3d(${dragX}px, 0, 0) rotateX(${inlineRx}deg) rotateY(${inlineRy}deg) scale(${inlineScale})`,
              transition:
                isDragging || tilt.active
                  ? 'transform 90ms cubic-bezier(0.16, 1, 0.3, 1)'
                  : 'transform 380ms cubic-bezier(0.16, 1, 0.3, 1)',
              transformStyle: 'preserve-3d',
            }}
            className="relative z-10 w-[88%] sm:w-[86%] aspect-[4/4.6] rounded-[24px] overflow-hidden bg-neutral-950 shadow-[0_24px_60px_rgba(0,0,0,0.65)] cursor-grab active:cursor-grabbing will-change-transform"
          >
            {failedUrls[currentItem.url] ? (
              renderFallbackFrame(currentItem.label)
            ) : (
              <img
                src={currentItem.url}
                alt={caption || `Portfolio image ${activeIndex + 1}`}
                referrerPolicy="no-referrer"
                draggable={false}
                onError={() =>
                  setFailedUrls((prev) => ({ ...prev, [currentItem.url]: true }))
                }
                className="w-full h-full object-cover select-none"
              />
            )}

            {/* Holographic Prism + Specular Foil Overlays */}
            {renderHolographicOverlays(holoShiftX, holoShiftY, holoIntensity, isHolding)}

            {/* Measured Bottom Scrim + Expand Action */}
            <div className="absolute inset-x-0 bottom-0 z-30 bg-gradient-to-t from-black/80 via-black/35 to-transparent pt-10 pb-3.5 px-4 flex items-end justify-between gap-3">
              <div className="min-w-0">
                {caption && (
                  <p className="font-sans text-[13px] font-semibold text-white truncate">
                    {caption}
                  </p>
                )}
                <p className="font-sans text-[11px] text-white/75 truncate">
                  {isHolding
                    ? 'Holographic view active · Release or slide'
                    : total > 1
                    ? 'Hold & slide left or right · Tap to enlarge'
                    : 'Hold to inspect · Tap to enlarge'}
                </p>
              </div>

              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  openExpanded(activeIndex);
                }}
                aria-label="Open larger holographic image"
                className="w-10 h-10 rounded-full bg-black/55 hover:bg-black/80 text-white border border-white/20 backdrop-blur-md flex items-center justify-center transition-colors cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-white"
              >
                <Maximize2 className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Segment Progress Indicators (Clickable when > 1 image) */}
      {total > 1 && (
        <div className="flex items-center justify-center gap-1.5 px-2 pt-0.5" role="tablist" aria-label="Showcase slides">
          {images.map((item, idx) => {
            const isCurrent = idx === activeIndex;
            return (
              <button
                key={item.id ?? `${item.url}-${idx}`}
                type="button"
                role="tab"
                aria-selected={isCurrent}
                aria-label={`Show image ${idx + 1}`}
                onClick={() => setActiveIndex(idx)}
                className="py-2 px-0.5 cursor-pointer flex items-center focus-visible:outline-2 focus-visible:outline-current"
              >
                <span
                  className="block h-1 rounded-full transition-all duration-200"
                  style={{
                    width: isCurrent ? '24px' : '8px',
                    backgroundColor: isCurrent
                      ? accentColor || (isLightSurface ? '#111827' : '#ffffff')
                      : isLightSurface
                      ? 'rgba(0,0,0,0.18)'
                      : 'rgba(255,255,255,0.25)',
                  }}
                />
              </button>
            );
          })}
        </div>
      )}

      {expandedModal}
    </div>
  );
}
