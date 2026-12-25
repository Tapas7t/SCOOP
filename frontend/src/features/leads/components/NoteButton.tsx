// A small "Note" button beside a lead in the admin Leads list. The list stays compact however many
// notes agents write; clicking shows the latest note in a popover. Notes from the last 24 hours
// read "New note" in the accent colour (words, not colour alone).
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router';
import { NoteIcon } from '../../../components/icons';
import { formatRelative } from '../../../lib/format';
import { isRecentNote } from '../rules';
import type { Lead } from '../types';

const WIDTH = 288; // w-72
const GAP = 6;

export function NoteButton({ note, leadHref }: { note: Lead['lastNote']; leadHref: string }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; above: boolean } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const popId = useId();
  const close = useCallback(() => {
    setOpen(false);
  }, []);

  // The list sits in a scrolling table, so the popover is placed on the page (portal, fixed),
  // under the button, or above it when there is no room below.
  useLayoutEffect(() => {
    if (!open || !button.current) return;
    const r = button.current.getBoundingClientRect();
    const height = pop.current?.offsetHeight ?? 160;
    const above = r.bottom + GAP + height > window.innerHeight && r.top - GAP - height > 0;
    setPos({
      top: above ? r.top - GAP - height : r.bottom + GAP,
      left: Math.max(8, Math.min(r.left, window.innerWidth - WIDTH - 8)),
      above,
    });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        close();
        button.current?.focus();
      }
    };
    const onPointer = (e: PointerEvent) => {
      const t = e.target;
      if (!(t instanceof Node)) return;
      if (button.current?.contains(t) || pop.current?.contains(t)) return;
      close();
    };
    // Fixed position goes stale when the page or the table scrolls: close instead.
    const onScroll = (e: Event) => {
      if (e.target instanceof Node && pop.current?.contains(e.target)) return;
      close();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', close);
    };
  }, [open, close]);

  if (!note) return null;
  const recent = isRecentNote(note.at);
  const who = note.by?.name ?? 'Someone';
  const when = formatRelative(note.at);

  return (
    <>
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={open ? popId : undefined}
        aria-label={`${recent ? 'New note' : 'Note'} by ${who}, ${when}. Show it`}
        onClick={() => {
          setOpen((o) => !o);
        }}
        className={`inline-flex min-h-6 shrink-0 cursor-pointer items-center gap-1 rounded-full px-2 text-xs max-md:min-h-11 max-md:px-3 font-semibold whitespace-nowrap transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 ${
          recent
            ? 'bg-accent-50 text-accent-800 ring-1 ring-accent-200 ring-inset hover:bg-accent-100'
            : 'bg-gray-100 text-gray-600 hover:bg-gray-200 hover:text-gray-800'
        } ${open ? (recent ? 'bg-accent-100' : 'bg-gray-200') : ''}`}
      >
        <NoteIcon className="size-3.5" />
        {recent ? 'New note' : 'Note'}
      </button>
      {open &&
        createPortal(
          <div
            ref={pop}
            id={popId}
            role="dialog"
            aria-label={`Latest note by ${who}`}
            style={{
              top: pos?.top ?? -9999,
              left: pos?.left ?? -9999,
              width: WIDTH,
              maxWidth: 'calc(100vw - 16px)',
            }}
            className="fixed z-50 animate-pop-in rounded-xl border border-gray-200 bg-white p-4 text-left shadow-overlay"
          >
            <p className="flex items-center justify-between gap-2 text-xs text-gray-500">
              <span className="truncate">
                <span className="font-semibold text-gray-900">{who}</span>, {when}
              </span>
              {recent && (
                <span className="shrink-0 rounded-full bg-accent-50 px-2 py-0.5 font-semibold text-accent-800">
                  New
                </span>
              )}
            </p>
            <p className="mt-2 text-sm break-words whitespace-pre-line text-gray-800">
              {note.text}
            </p>
            <Link
              to={leadHref}
              onClick={close}
              className="mt-3 inline-block text-sm font-semibold text-brand-700 hover:underline"
            >
              Open lead and all notes
            </Link>
          </div>,
          document.body,
        )}
    </>
  );
}
