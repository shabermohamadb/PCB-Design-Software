/**
 * FLOZ ECA - Frame shared by all dialogs
 * Escape closes the top dialog, Tab stays inside it, and the focus returns to where it was.
 */

import React, { useLayoutEffect, useRef } from 'react';

interface Props extends React.HTMLAttributes<HTMLDivElement> {
  /** Id of the element that holds the title */
  labelledBy: string;
  onClose: () => void;
  /** Work that must not be interrupted keeps the dialog open */
  busy?: boolean;
}

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]):not(.hidden), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';
const openDialogs: symbol[] = [];

export const Dialog: React.FC<Props> = ({ labelledBy, onClose, busy = false, className = '', children, ...rest }) => {
  const ref = useRef<HTMLDivElement | null>(null);
  const state = useRef({ onClose, busy });
  state.current = { onClose, busy };

  // A layout effect: a key pressed right after a dialog closed must reach the one below it
  useLayoutEffect(() => {
    const id = Symbol(labelledBy);
    const before = document.activeElement as HTMLElement | null;
    openDialogs.push(id);
    // An input with autoFocus already has the focus
    if (!ref.current?.contains(document.activeElement)) ref.current?.focus();

    const onKey = (e: KeyboardEvent) => {
      if (openDialogs[openDialogs.length - 1] !== id || e.defaultPrevented) return;
      if (e.key === 'Escape') {
        if (!state.current.busy) state.current.onClose();
        return;
      }
      if (e.key !== 'Tab' || !ref.current) return;
      const items = Array.from(ref.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null);
      const active = document.activeElement;
      const edge = e.shiftKey ? items[0] : items[items.length - 1];
      if (items.length > 0 && (active === edge || active === ref.current || !ref.current.contains(active)) && (active !== ref.current || e.shiftKey)) {
        e.preventDefault();
        (e.shiftKey ? items[items.length - 1] : items[0]).focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      openDialogs.splice(openDialogs.indexOf(id), 1);
      if (before?.isConnected) before.focus();
    };
  }, [labelledBy]);

  return (
    <div
      {...rest}
      ref={ref}
      role="dialog"
      aria-modal="true"
      aria-labelledby={labelledBy}
      tabIndex={-1}
      className={`fixed inset-0 z-50 flex items-center justify-center bg-theme-modalBackdrop p-3 sm:p-4 outline-none ${className}`}
    >
      {children}
    </div>
  );
};
