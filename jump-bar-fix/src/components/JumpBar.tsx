/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { MapPin, ChevronLeft, ChevronRight } from 'lucide-react';
import { ParkDefinition } from '../data/parks.ts';
import { jumpLabel, isSummitLandmark, MAX_HOTKEY_LANDMARKS } from '../data/parkStructure.ts';

/**
 * The "Jump to" landmark bar.
 *
 * Every landmark stays in the bar (no item limit). When they do not fit the available width the row
 * scrolls sideways: by finger or trackpad (native scrolling), by the two edge arrow buttons (shown
 * only while there is more to see in that direction), and by keyboard focus (the browser scrolls a
 * focused button into view). The arrows are laid over faded edges, so the row never changes width
 * when they appear. The buttons, their labels, number badges, tooltips and what a click does are
 * unchanged from the old bar.
 */
interface JumpBarProps {
  park: ParkDefinition;
  onTeleport: (x: number, y: number, z: number, yaw: number) => void;
}

export const JumpBar: React.FC<JumpBarProps> = ({ park, onTeleport }) => {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const updateEdges = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    // 2 px of tolerance for sub-pixel scroll positions
    setCanScrollLeft(el.scrollLeft > 2);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
  }, []);

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    updateEdges();
    el.addEventListener('scroll', updateEdges, { passive: true });
    window.addEventListener('resize', updateEdges);
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(updateEdges);
      ro.observe(el);
    }
    return () => {
      el.removeEventListener('scroll', updateEdges);
      window.removeEventListener('resize', updateEdges);
      ro?.disconnect();
    };
  }, [updateEdges, park.id]);

  const scrollByPage = (dir: -1 | 1) => {
    const el = scrollerRef.current;
    if (!el) return;
    el.scrollBy({ left: dir * Math.max(120, el.clientWidth * 0.7), behavior: 'smooth' });
  };

  // When a marker takes keyboard focus the browser scrolls it just into view, which can leave it under an
  // edge arrow. Nudge it clear of the arrow on any side that still has hidden markers.
  const keepFocusedClearOfArrows = (target: HTMLElement) => {
    window.setTimeout(() => {
      const el = scrollerRef.current;
      if (!el || !el.contains(target)) return;
      const margin = 38; // arrow width (32 px) plus a little clearance
      const t = target.getBoundingClientRect();
      const g = el.getBoundingClientRect();
      let delta = 0;
      if (t.left < g.left + margin && el.scrollLeft > 2) {
        delta = t.left - (g.left + margin);
      } else if (t.right > g.right - margin && el.scrollLeft + el.clientWidth < el.scrollWidth - 2) {
        delta = t.right - (g.right - margin);
      }
      if (delta !== 0) el.scrollBy({ left: delta });
    }, 0);
  };

  return (
    <div className="flex items-center gap-1.5 bg-stone-900/65 backdrop-blur-md p-1.5 rounded-xl border border-stone-700/50 shadow-lg pointer-events-auto max-w-full min-w-0">
      <span className="shrink-0 text-[11px] font-semibold text-stone-400 px-2 uppercase tracking-wider flex items-center gap-1">
        <MapPin size={12} /> Jump to:
      </span>

      <div className="relative min-w-0">
        <div
          ref={scrollerRef}
          role="group"
          aria-label="Jump to a landmark"
          className="flex items-center gap-1.5 overflow-x-auto overflow-y-hidden"
          onFocus={(e) => keepFocusedClearOfArrows(e.target as HTMLElement)}
          style={{ scrollbarWidth: 'none', touchAction: 'pan-x', scrollPaddingInline: '2rem' }}
        >
          {park.landmarks.map((lm, idx) => (
            <button
              key={lm.id}
              type="button"
              onClick={() => onTeleport(lm.x, lm.y, lm.z, lm.yaw)}
              className={`shrink-0 whitespace-nowrap px-2.5 py-1 text-xs rounded-lg transition cursor-pointer border flex items-center gap-1.5 ${
                isSummitLandmark(park, lm)
                  ? 'text-amber-200 font-medium hover:text-white hover:bg-amber-900/50 border-amber-700/40'
                  : 'text-stone-300 hover:text-white hover:bg-stone-800/80 border-transparent hover:border-stone-700/60'
              }`}
              title={idx < MAX_HOTKEY_LANDMARKS ? `${lm.name} (Press ${idx + 1}): ${lm.description}` : `${lm.name}: ${lm.description}`}
            >
              {idx < MAX_HOTKEY_LANDMARKS && (
                <span className="font-mono text-[10px] bg-stone-800/90 text-amber-300 px-1 py-0.2 rounded border border-stone-700">
                  {idx + 1}
                </span>
              )}
              <span>{jumpLabel(lm)}</span>
            </button>
          ))}
        </div>

        {canScrollLeft && (
          <button
            type="button"
            onClick={() => scrollByPage(-1)}
            className="absolute inset-y-0 left-0 w-8 flex items-center justify-start pl-0.5 rounded-l-lg text-amber-300 hover:text-white bg-gradient-to-r from-stone-900 via-stone-900/90 to-transparent cursor-pointer"
            aria-label="Show earlier landmarks"
            title="Show earlier landmarks"
          >
            <ChevronLeft size={16} />
          </button>
        )}
        {canScrollRight && (
          <button
            type="button"
            onClick={() => scrollByPage(1)}
            className="absolute inset-y-0 right-0 w-8 flex items-center justify-end pr-0.5 rounded-r-lg text-amber-300 hover:text-white bg-gradient-to-l from-stone-900 via-stone-900/90 to-transparent cursor-pointer"
            aria-label="Show more landmarks"
            title="Show more landmarks"
          >
            <ChevronRight size={16} />
          </button>
        )}
      </div>
    </div>
  );
};
