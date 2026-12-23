/**
 * FLOZ ECA - Menu bar of the workspace
 */

import React, { useEffect, useState } from 'react';
import type { LucideIcon } from 'lucide-react';

export interface MenuEntry {
  label: string;
  icon?: LucideIcon;
  shortcut?: string;
  disabled?: boolean;
  action: () => void;
}

export interface Menu {
  id: string;
  label: string;
  items: Array<MenuEntry | 'separator'>;
}

export const MenuBar: React.FC<{ menus: Menu[] }> = ({ menus }) => {
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('click', close);
    window.addEventListener('blur', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('blur', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div role="menubar" className="flex items-center space-x-0.5">
      {menus.map((menu) => (
        <div key={menu.id} className="relative">
          <button
            role="menuitem"
            aria-haspopup="true"
            aria-expanded={open === menu.id}
            onClick={(e) => {
              e.stopPropagation();
              setOpen(open === menu.id ? null : menu.id);
            }}
            onMouseEnter={() => open && setOpen(menu.id)}
            className={`px-2 py-0.5 rounded-xs text-[11px] font-medium transition-colors duration-fast ${
              open === menu.id ? 'bg-cad-surfaceActive text-cad-textHeading' : 'text-cad-text hover:bg-cad-surfaceHover'
            }`}
          >
            {menu.label}
          </button>
          {open === menu.id && (
            <div
              role="menu"
              aria-label={menu.label}
              onClick={(e) => e.stopPropagation()}
              className="absolute left-0 top-full mt-0.5 w-72 bg-cad-panel border border-cad-border rounded-sm shadow-lg py-0.5 z-50 text-[11px] font-sans animate-in fade-in zoom-in-95 duration-75"
            >
              {menu.items.map((item, i) => {
                if (item === 'separator') return <div key={i} role="separator" className="h-px bg-cad-border my-0.5" />;
                const Icon = item.icon;
                return (
                  <button
                    key={i}
                    role="menuitem"
                    disabled={item.disabled}
                    onClick={() => {
                      setOpen(null);
                      item.action();
                    }}
                    className="w-full px-2.5 py-1 text-left flex items-center justify-between hover:bg-blue-600 hover:text-white transition-colors duration-fast text-cad-text disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-cad-text"
                  >
                    <span className="flex items-center gap-2 truncate">
                      {Icon && <Icon size={12} className="shrink-0" />}
                      <span className="truncate">{item.label}</span>
                    </span>
                    {item.shortcut && <span className="text-[10px] opacity-60 font-mono ml-2 shrink-0">{item.shortcut}</span>}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      ))}
    </div>
  );
};
