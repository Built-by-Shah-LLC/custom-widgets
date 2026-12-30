'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import type { BeforeAfterConfig } from '@/lib/before-after-config';
import { aspectRatioPadding } from '@/lib/before-after-config';
import { resolveFontFamily } from '@/lib/widget-config';

const shadows: Record<BeforeAfterConfig['shadow'], string> = {
  none: 'none',
  default: '0 4px 12px rgba(0, 0, 0, 0.12)',
  soft: '0 2px 8px rgba(0, 0, 0, 0.08)',
  strong: '0 12px 32px rgba(0, 0, 0, 0.24)',
};

function ImageOrPlaceholder({
  url,
  alt,
  static: isStatic = false,
  loadImage = true,
}: {
  url: string;
  alt: string;
  /** Render in normal flow (aspect_ratio 'auto') so the image sets the height. */
  static?: boolean;
  loadImage?: boolean;
}) {
  const [attempt, setAttempt] = useState(0);
  if (!url || !loadImage || attempt >= 2) {
    return (
      <div
        aria-hidden={!!url && attempt < 2}
        style={
          isStatic
            ? {
              display: 'flex',
              alignItems: 'center',
              justifyContent: alt === 'Before' ? 'flex-start' : 'flex-end',
              padding: '16px',
              boxSizing: 'border-box',
              aspectRatio: '4 / 3',
              background: '#E5E7EB',
              color: '#374151',
              fontSize: '14px',
            }
            : {
              position: 'absolute',
              inset: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: alt === 'Before' ? 'flex-start' : 'flex-end',
              padding: '16px',
              boxSizing: 'border-box',
              background: '#E5E7EB',
              color: '#374151',
              fontSize: '14px',
            }
        }
      >
        <span style={{maxWidth: '40%', textAlign: alt === 'Before' ? 'left' : 'right'}}>
          {attempt >= 2 ? `${alt} image unavailable` : !url ? `${alt} image` : ''}
        </span>
      </div>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- Shared Preact embeds cannot use the Next.js image runtime.
    <img
      key={attempt}
      src={attempt === 1 ? url + (url.includes('?') ? '&' : '?') + 'bbs_retry=1' : url}
      onError={() => setAttempt(value => Math.min(2, value + 1))}
      alt={alt}
      draggable={false}
      decoding="async"
      style={
        isStatic
          ? { width: '100%', height: 'auto', display: 'block' }
          : {
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            display: 'block',
          }
      }
    />
  );
}

/**
 * Interactive before/after comparison slider. Renders with inline styles only
 * so it works inside the Shadow DOM embed bundle without Tailwind.
 */
export function BeforeAfterWidget({
  config,
  compact = false,
}: {
  config: BeforeAfterConfig;
  /** Smaller labels/handle for thumbnail previews (e.g. the home-page modal). */
  compact?: boolean;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const animationStart = config.sliderPosition >= 50 ? 75 : 25;
  const animationEnd = animationStart === 75 ? 25 : 75;
  // Configured in seconds; used for both the CSS transition and the leg
  // timers. 0 / invalid (cleared input) falls back to the 3s default.
  const animationSeconds = config.animationDuration >= 1 ? config.animationDuration : 3;
  const animationMs = animationSeconds * 1000;
  const transition = `${animationSeconds}s ease-in-out`;
  const [position, setPosition] = useState(config.sliderPosition);
  const [isAutoAnimating, setIsAutoAnimating] = useState(false);
  const [animationStarted, setAnimationStarted] = useState(false);
  const [imagesInRange, setImagesInRange] = useState(false);
  const draggingRef = useRef(false);
  const animationRunRef = useRef(0);
  const hasPlayedRef = useRef(false);

  // Auto-ratio images establish the widget's height; fixed-ratio sliders can
  // wait for the viewport because their height is already reserved.
  useEffect(() => {
    if (config.aspectRatio === 'auto' || imagesInRange) return;
    const element = containerRef.current;
    if (!element) return;
    if (!('IntersectionObserver' in window)) {
      const fallback = globalThis.setTimeout(() => setImagesInRange(true), 0);
      return () => globalThis.clearTimeout(fallback);
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        setImagesInRange(true);
        observer.disconnect();
      }
    }, { rootMargin: '600px 0px' });
    observer.observe(element);
    return () => observer.disconnect();
  }, [config.aspectRatio, imagesInRange]);

  const loadImages = config.aspectRatio === 'auto' || imagesInRange;

  useEffect(() => {
    if (!config.autoSlide) {
      const reset = window.setTimeout(() => {
        setPosition(config.sliderPosition);
        setIsAutoAnimating(false);
        setAnimationStarted(false);
        hasPlayedRef.current = false;
      }, 0);
      return () => window.clearTimeout(reset);
    }

    const element = containerRef.current;
    if (!element || hasPlayedRef.current) return;

    const startAnimation = () => {
      if (hasPlayedRef.current) return;
      hasPlayedRef.current = true;
      setAnimationStarted(true);
    };

    if (!('IntersectionObserver' in window)) {
      const fallback = globalThis.setTimeout(startAnimation, 0);
      return () => globalThis.clearTimeout(fallback);
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          startAnimation();
          observer.disconnect();
        }
      },
      { threshold: 0.15 }
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [config.autoSlide, config.sliderPosition]);

  useEffect(() => {
    if (!config.autoSlide || !animationStarted) return;

    const run = ++animationRunRef.current;
    const begin = window.setTimeout(() => {
      if (animationRunRef.current !== run) return;
      setIsAutoAnimating(true);
      setPosition(animationStart);
    }, 0);
    const outward = window.setTimeout(() => {
      if (animationRunRef.current === run) setPosition(animationEnd);
    }, 100);
    const returnTrip = window.setTimeout(() => {
      if (animationRunRef.current === run) setPosition(animationStart);
    }, animationMs + 100);
    const finish = window.setTimeout(() => {
      if (animationRunRef.current === run) setIsAutoAnimating(false);
    }, animationMs * 2 + 100);
    return () => {
      window.clearTimeout(begin);
      window.clearTimeout(outward);
      window.clearTimeout(returnTrip);
      window.clearTimeout(finish);
    };
  }, [animationEnd, animationMs, animationStart, animationStarted, config.autoSlide, config.sliderPosition]);

  const clamp = (v: number) => Math.min(100, Math.max(0, v));

  const moveTo = useCallback((clientX: number) => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0) return;
    setPosition(clamp(((clientX - rect.left) / rect.width) * 100));
  }, []);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // Tap/drag anywhere on the image moves the slider. With capture touch
    // mode off, vertical touch scrolling still works (touch-action: pan-y).
    animationRunRef.current += 1;
    setIsAutoAnimating(false);
    draggingRef.current = true;
    moveTo(e.clientX);
    try {
      // Synthetic/test pointer events may lack an active pointer id.
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Drag still works via pointermove on the element itself.
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (draggingRef.current) moveTo(e.clientX);
  };

  const endDrag = () => {
    draggingRef.current = false;
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    animationRunRef.current += 1;
    setIsAutoAnimating(false);
    setPosition(current => e.key === 'Home' ? 0 : e.key === 'End' ? 100 :
      clamp(current + (e.key === 'ArrowLeft' ? -1 : 1)));
  };

  const fontFamily = resolveFontFamily(config.fontFamily);

  const widthStyle: CSSProperties =
    config.widthType === 'fixed'
      ? { width: `${config.widthValue}px`, maxWidth: '100%' }
      : { width: `${config.widthValue}%` };

  const aspectStyle: CSSProperties =
    config.aspectRatio === 'auto'
      ? {}
      : { paddingTop: `${aspectRatioPadding(config.aspectRatio)}%` };

  const labelStyle: CSSProperties = {
    position: 'absolute',
    top: compact ? '6px' : '12px',
    background: config.labelBackgroundColor,
    color: config.labelTextColor,
    fontSize: compact ? '11px' : '15px',
    fontWeight: 500,
    opacity: 0.8,
    padding: compact ? '3px 10px' : '5px 10px',
    borderRadius: '9999px',
    border: '1px solid rgba(255, 255, 255, 0.3)',
    boxShadow: '0 2px 6px rgba(0, 0, 0, 0.3)',
    zIndex: 3,
    pointerEvents: 'none',
    userSelect: 'none',
  };

  return (
    <div
      data-bbs-widget="before-after"
      style={{
        ...widthStyle,
        margin: '0 auto',
        fontFamily,
        boxSizing: 'border-box',
        background:
          config.backgroundType === 'solid' ? config.backgroundColor : 'transparent',
        borderRadius: `${config.borderRadius}px`,
        boxShadow: shadows[config.shadow],
      }}
    >
      <div
        ref={containerRef}
        data-bbs-slider
        role="slider"
        tabIndex={0}
        aria-label="Before and after comparison"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(position)}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onKeyDown={onKeyDown}
        style={{
          position: 'relative',
          width: '100%',
          overflow: 'hidden',
          borderRadius: `${config.borderRadius}px`,
          cursor: 'ew-resize',
          userSelect: 'none',
          touchAction: config.captureTouchMode ? 'none' : 'pan-y',
          ...aspectStyle,
        }}
      >
        {/* After image (bottom layer) */}
        <ImageOrPlaceholder key={config.afterImageUrl}
          url={config.afterImageUrl}
          alt="After"
          static={config.aspectRatio === 'auto'}
          loadImage={loadImages}
        />

        {/* Before image, clipped to the slider position */}
        <div
          style={{
            position: 'absolute',
            inset: 0,
            clipPath: `inset(0 ${100 - position}% 0 0)`,
            transition: isAutoAnimating ? `clip-path ${transition}` : undefined,
            zIndex: 1,
          }}
        >
          <ImageOrPlaceholder key={config.beforeImageUrl} url={config.beforeImageUrl} alt="Before" loadImage={loadImages} />
        </div>

        {/* Divider line + handle */}
        <div
          style={{
            position: 'absolute',
            top: 0,
            bottom: 0,
            left: `${position}%`,
            width: '3px',
            marginLeft: '-1.5px',
            background: '#FFFFFF',
            zIndex: 2,
            pointerEvents: 'none',
            transition: isAutoAnimating ? `left ${transition}` : undefined,
          }}
        />
        <div
          style={{
            position: 'absolute',
            top: '50%',
            left: `${position}%`,
            transform: 'translate(-50%, -50%)',
            width: '36px',
            height: '36px',
            borderRadius: '9999px',
            background: '#FFFFFF',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            boxShadow: '0 2px 8px rgba(0, 0, 0, 0.35)',
            zIndex: 2,
            pointerEvents: 'none',
            transition: isAutoAnimating ? `left ${transition}` : undefined,
          }}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#1F2937" strokeWidth="2.5">
            <path d="M8 7l-5 5 5 5M16 7l5 5-5 5" />
          </svg>
        </div>

        {/* Labels */}
        {config.showLabels && (
          <>
            <span style={{ ...labelStyle, left: compact ? '6px' : '12px' }}>{config.beforeLabel}</span>
            <span style={{ ...labelStyle, right: compact ? '6px' : '12px' }}>{config.afterLabel}</span>
          </>
        )}

        {/* Instruction text */}
        {config.showInstructionText && config.instructionText && (
          <span
            style={{
              position: 'absolute',
              bottom: '12px',
              left: '50%',
              transform: 'translateX(-50%)',
              background: 'rgba(0, 0, 0, 0.7)',
              color: '#FFFFFF',
              fontSize: `${config.instructionSize}px`,
              padding: '6px 14px',
              borderRadius: '8px',
              zIndex: 3,
              pointerEvents: 'none',
              userSelect: 'none',
              whiteSpace: 'nowrap',
            }}
          >
            {config.instructionText}
          </span>
        )}
      </div>
    </div>
  );
}
