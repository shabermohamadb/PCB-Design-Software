/** FLOZ ECA - Fields of the inspector. A change is taken over on Enter or when the field is left. */

import React, { useEffect, useId, useState } from 'react';
import { LucideIcon } from 'lucide-react';

const INPUT =
  'w-full bg-cad-inputBg border border-cad-inputBorder rounded-xs px-2 py-0.5 text-cad-inputText font-mono text-xs focus:outline-none focus:border-blue-500 disabled:opacity-60';

export const Heading: React.FC<{ icon: LucideIcon; color: string; title: string; subtitle?: string; children?: React.ReactNode }> = ({ icon: Icon, color, title, subtitle, children }) => (
  <div className="flex items-center gap-2.5 p-2 bg-cad-subpanel rounded-xs border border-cad-border">
    <div className={`p-1.5 rounded-xs border ${color}`}>
      <Icon size={16} />
    </div>
    <div className="min-w-0 flex-1">
      <div className="text-xs font-semibold text-cad-textHeading truncate">{title}</div>
      {subtitle && <div className="text-[11px] text-cad-textMuted font-mono truncate">{subtitle}</div>}
    </div>
    {children}
  </div>
);

export const Row: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="flex justify-between gap-3 text-[11px]">
    <span className="text-cad-textMuted shrink-0">{label}</span>
    <span className="text-cad-text font-mono text-right break-all select-text">{children}</span>
  </div>
);

interface TextProps {
  label: string;
  value: string;
  onCommit: (value: string) => void;
  /** Reason why a value cannot be used, or null */
  check?: (value: string) => string | null;
  placeholder?: string;
  disabled?: boolean;
}

export const TextField: React.FC<TextProps> = ({ label, value, onCommit, check, placeholder, disabled }) => {
  const id = useId();
  const [text, setText] = useState(value);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setText(value);
    setError(null);
  }, [value]);
  const commit = () => {
    if (text === value) {
      setError(null);
      return;
    }
    const problem = check?.(text) ?? null;
    setError(problem);
    if (!problem) onCommit(text);
  };
  return (
    <div>
      {label && (
        <label htmlFor={id} className="text-[10px] text-cad-textMuted block mb-0.5">
          {label}
        </label>
      )}
      <input
        id={id}
        value={text}
        disabled={disabled}
        placeholder={placeholder}
        aria-invalid={error !== null}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          if (e.key === 'Escape') {
            // The first Escape takes the change back, the next one closes the dialog
            if (text !== value) e.preventDefault();
            setText(value);
            setError(null);
          }
        }}
        className={`${INPUT} ${error ? 'border-red-500' : ''}`}
      />
      {error && <p className="text-[10px] text-red-600 dark:text-red-400 mt-0.5">{error}</p>}
    </div>
  );
};

interface NumberProps {
  label: string;
  /** null when several selected items have different values */
  value: number | null;
  onCommit: (value: number) => void;
  min?: number;
  max?: number;
  disabled?: boolean;
}

const show = (v: number | null) => (v === null ? '' : String(Math.round(v * 10000) / 10000));

export const NumberField: React.FC<NumberProps> = ({ label, value, onCommit, min, max, disabled }) => (
  <TextField
    label={label}
    value={show(value)}
    disabled={disabled}
    placeholder={value === null ? 'different' : undefined}
    check={(text) => {
      const n = Number(text.replace(',', '.'));
      if (text.trim() === '' || !Number.isFinite(n)) return 'Enter a number.';
      if (min !== undefined && n < min) return `At least ${min}.`;
      if (max !== undefined && n > max) return `At most ${max}.`;
      return null;
    }}
    onCommit={(text) => onCommit(Number(text.replace(',', '.')))}
  />
);

interface SelectProps {
  label: string;
  value: string | null;
  options: Array<string | { value: string; label: string }>;
  onCommit: (value: string) => void;
  disabled?: boolean;
}

export const SelectField: React.FC<SelectProps> = ({ label, value, options, onCommit, disabled }) => {
  const id = useId();
  const all = options.map((o) => (typeof o === 'string' ? { value: o, label: o } : o));
  return (
    <div>
      <label htmlFor={id} className="text-[10px] text-cad-textMuted block mb-0.5">
        {label}
      </label>
      <select id={id} value={value ?? '\0'} disabled={disabled} onChange={(e) => onCommit(e.target.value)} className={INPUT}>
        {value === null && (
          <option value={'\0'} disabled>
            different
          </option>
        )}
        {value !== null && !all.some((o) => o.value === value) && <option value={value}>{value || 'None'}</option>}
        {all.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
};

export const CheckField: React.FC<{ label: string; checked: boolean; onCommit: (value: boolean) => void }> = ({ label, checked, onCommit }) => (
  <label className="flex items-center gap-2 text-[11px] text-cad-text cursor-pointer">
    <input type="checkbox" checked={checked} onChange={(e) => onCommit(e.target.checked)} className="rounded text-blue-600 focus:ring-0" />
    {label}
  </label>
);

export const Table: React.FC<{ title: string; head: string[]; rows: Array<{ key: string; cells: React.ReactNode[] }> }> = ({ title, head, rows }) => (
  <div>
    <div className="text-[10px] font-semibold text-cad-textMuted mb-1">
      {title} ({rows.length})
    </div>
    <div className="border border-cad-border rounded-xs max-h-44 overflow-y-auto text-[11px] font-mono bg-cad-panel">
      <table className="w-full text-left">
        <thead className="bg-cad-subpanel text-cad-textMuted border-b border-cad-border text-[10px] sticky top-0">
          <tr>
            {head.map((h) => (
              <th key={h} className="px-2 py-0.5 font-semibold">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-cad-border">
          {rows.map((r) => (
            <tr key={r.key} className="hover:bg-cad-surfaceHover">
              {r.cells.map((c, i) => (
                <td key={i} className="px-2 py-0.5 break-all">
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  </div>
);

/** The value that all items share, or null */
export function common<T, V>(items: T[], get: (item: T) => V): V | null {
  const first = get(items[0]);
  return items.every((i) => get(i) === first) ? first : null;
}
