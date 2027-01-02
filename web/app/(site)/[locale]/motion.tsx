'use client';

import { usePathname } from 'next/navigation';
import { Component, createRef, useEffect, useLayoutEffect, type HTMLAttributes, type RefObject } from 'react';

/*
 * The public pages' motion for changes a visitor makes. The page always holds the final state at
 * once; these only play the way there, so nothing waits for an animation and none blocks a click.
 */

const EASE = 'cubic-bezier(0.2, 0, 0, 1)';
const FADE_MS = 160;
const GLIDE_MS = 240;

export const prefersReducedMotion = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Plays keyframes, or nothing under reduced motion (the stylesheet's own switch does not reach these). */
function play(node: Element, frames: Keyframe[], options: KeyframeAnimationOptions): Animation | undefined {
  if (typeof node.animate !== 'function' || prefersReducedMotion()) return undefined;
  return node.animate(frames, { easing: EASE, ...options });
}

interface GlideProps extends HTMLAttributes<HTMLDivElement> {
  /** The content's state. When it changes, the box glides from its old height to its new one. */
  watch: unknown;
  /** The part of the state that replaces the content, which then fades in. Leave out for content that only grows. */
  swap?: unknown;
}

/** A box whose content can change size without the page below it jumping. Reversing mid-way starts from what is on screen. */
export class Glide extends Component<GlideProps> {
  private readonly node = createRef<HTMLDivElement>();
  private height?: Animation;

  override getSnapshotBeforeUpdate(before: GlideProps): number | null {
    return before.watch === this.props.watch ? null : this.node.current?.getBoundingClientRect().height ?? null;
  }

  override componentDidUpdate(before: GlideProps, _state: unknown, from: number | null) {
    const node = this.node.current;
    if (!node || from === null) return;
    this.height?.cancel();
    const to = node.getBoundingClientRect().height;
    if (Math.abs(to - from) > 1) {
      const clip = { overflow: 'clip', overflowClipMargin: '6px' };
      this.height = play(node, [{ ...clip, height: `${from}px` }, { ...clip, height: `${to}px` }], { duration: GLIDE_MS });
    }
    if (before.swap !== this.props.swap) play(node, [{ opacity: 0 }, { opacity: 1 }], { duration: FADE_MS, easing: 'ease-out' });
  }

  override render() {
    const { watch: _watch, swap: _swap, ...rest } = this.props;
    return <div {...rest} ref={this.node} />;
  }
}

interface TravelProps extends HTMLAttributes<HTMLDivElement> {
  /** The state that decides where the marked elements are. */
  watch: unknown;
  /** Slower, after a beat, for a move that is itself the point. */
  staged?: boolean;
}

/**
 * Moves each `data-travel` element from where it was to where it is now, even when React rendered a new
 * element for it. `data-stretch` also carries its width, for a tab's underline.
 */
export class Travel extends Component<TravelProps> {
  private readonly node = createRef<HTMLDivElement>();
  private readonly running = new Set<Animation>();

  private places(): Map<string, DOMRect> {
    const node = this.node.current;
    if (!node) return new Map();
    const origin = node.getBoundingClientRect();
    return new Map([...node.querySelectorAll<HTMLElement>('[data-travel]')].map((element) => {
      const box = element.getBoundingClientRect();
      return [element.dataset.travel!, new DOMRect(box.x - origin.x + node.scrollLeft, box.y - origin.y, box.width, box.height)];
    }));
  }

  override getSnapshotBeforeUpdate(before: TravelProps): Map<string, DOMRect> | null {
    // jsdom has no layout, so there is nowhere to travel from.
    return before.watch === this.props.watch || typeof DOMRect === 'undefined' ? null : this.places();
  }

  override componentDidUpdate(_before: TravelProps, _state: unknown, from: Map<string, DOMRect> | null) {
    const node = this.node.current;
    if (!node || !from) return;
    for (const animation of this.running) animation.cancel();
    this.running.clear();
    const to = this.places();
    for (const element of node.querySelectorAll<HTMLElement>('[data-travel]')) {
      const a = from.get(element.dataset.travel!);
      const b = to.get(element.dataset.travel!)!;
      if (!a) continue;
      const stretch = 'stretch' in element.dataset && b.width > 0 ? a.width / b.width : 1;
      if (Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1 && stretch === 1) continue;
      const animation = play(element, [
        { transformOrigin: '0 0', transform: `translate(${a.x - b.x}px, ${a.y - b.y}px) scaleX(${stretch})` },
        { transformOrigin: '0 0', transform: 'none' },
      ], this.props.staged ? { duration: 420, delay: 220, fill: 'backwards' } : { duration: GLIDE_MS });
      if (animation) this.running.add(animation);
    }
    // A row of steps wider than a phone follows the chosen one.
    const chosen = node.scrollWidth > node.clientWidth && node.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (chosen) {
      const box = chosen.getBoundingClientRect();
      const left = node.scrollLeft + box.x - node.getBoundingClientRect().x - (node.clientWidth - box.width) / 2;
      node.scrollTo({ left, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    }
  }

  override render() {
    const { watch: _watch, staged: _staged, ...rest } = this.props;
    return <div {...rest} ref={this.node} />;
  }
}

/** The line under the chosen tab. Render it inside the pressed button of a `Travel` row. */
export function TabLine() {
  return <i className="ln-tab-line" data-travel="line" data-stretch="" aria-hidden="true" />;
}

/** Fades an element's content in when `value` changes, never on the first render. */
export function useFadeOnChange(ref: RefObject<HTMLElement | null>, value: unknown) {
  // The cleanup of the previous value's effect runs only when the value changes or the element leaves.
  useLayoutEffect(() => () => {
    if (ref.current) play(ref.current, [{ opacity: 0 }, { opacity: 1 }], { duration: FADE_MS, easing: 'ease-out' });
  }, [ref, value]);
}

let lastPath: string | undefined;

/** Marks the document after the first page change, so later pages fade in and the first one never waits. Also glides to in-page links. */
export function SiteMotion() {
  const path = usePathname();
  useLayoutEffect(() => {
    if (lastPath !== undefined && lastPath !== path) document.documentElement.dataset.turned = '';
    lastPath = path;
  }, [path]);

  useEffect(() => {
    // The browser still does the jump itself, so focus, the address and the back button stay native.
    const glide = (event: MouseEvent) => {
      const link = event.target instanceof Element && event.target.closest('a[href^="#"]:not(.lp-skip)');
      if (!link || prefersReducedMotion()) return;
      const root = document.documentElement;
      root.style.scrollBehavior = 'smooth';
      window.setTimeout(() => root.style.removeProperty('scroll-behavior'), 100);
    };
    document.addEventListener('click', glide);
    return () => document.removeEventListener('click', glide);
  }, []);
  return null;
}
