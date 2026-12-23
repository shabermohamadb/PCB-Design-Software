/**
 * FLOZ ECA - Results of a rule check (ERC or DRC)
 * The check runs again by itself shortly after the design changed; until then the results are marked
 * as out of date.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, Loader2, Play, ShieldAlert, Wrench, XCircle } from 'lucide-react';
import { ApexProject, DiagnosticViolation } from '../core/types';

interface Props {
  project: ApexProject;
  title: string;
  /** Short name of the check for buttons, "ERC" or "DRC" */
  name: string;
  run: (project: ApexProject) => DiagnosticViolation[];
  /** The part of the project the check depends on */
  dependsOn: unknown[];
  onLocate: (violation: DiagnosticViolation) => void;
  onAskAssistant?: (question: string) => void;
}

const RERUN_AFTER_MS = 700;

const SEVERITY = {
  error: { icon: XCircle, color: 'text-red-500 dark:text-red-400' },
  warning: { icon: AlertTriangle, color: 'text-amber-500 dark:text-amber-400' },
  info: { icon: Info, color: 'text-blue-500 dark:text-blue-400' },
};

export const CheckPanel: React.FC<Props> = ({ project, title, name, run, dependsOn, onLocate, onAskAssistant }) => {
  const [result, setResult] = useState<{ violations: DiagnosticViolation[]; failure?: string; at: unknown[] } | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const latest = useRef({ project, run, dependsOn });
  latest.current = { project, run, dependsOn };

  const runNow = useCallback(() => {
    const now = latest.current;
    try {
      setResult({ violations: now.run(now.project), at: now.dependsOn });
    } catch (err) {
      console.error(`${name} failed:`, err);
      setResult({ violations: [], failure: err instanceof Error ? err.message : String(err), at: now.dependsOn });
    }
  }, [name]);

  const current = result !== null && result.at.every((v, i) => v === dependsOn[i]);
  useEffect(() => {
    if (current) return;
    // The first run waits only until the panel is on screen
    const timer = setTimeout(runNow, result ? RERUN_AFTER_MS : 0);
    return () => clearTimeout(timer);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- follows only these values on purpose
  }, [current, runNow, result, ...dependsOn]);

  const violations = result?.violations ?? [];
  const count = (severity: string) => violations.filter((v) => v.severity === severity).length;

  return (
    <div className="w-full h-full flex flex-col bg-cad-panel border-l border-cad-border select-none" data-testid={`${name.toLowerCase()}-panel`}>
      <div className="h-8 bg-cad-header border-b border-cad-border px-2.5 flex items-center justify-between shrink-0">
        <div className="flex items-center space-x-2">
          <ShieldAlert size={14} className="text-blue-500 dark:text-blue-400" />
          <span className="text-[11px] font-semibold text-cad-text uppercase font-mono tracking-wider">{title}</span>
        </div>
        <button onClick={runNow} className="px-2 py-0.5 bg-blue-600 hover:bg-blue-500 text-white rounded-xs text-[11px] font-medium flex items-center gap-1 shadow-xs transition-colors duration-fast">
          <Play size={10} fill="currentColor" />
          Run {name}
        </button>
      </div>

      <div className="p-2 bg-cad-subpanel border-b border-cad-border flex items-center justify-between text-xs font-mono shrink-0" role="status">
        {!result ? (
          <span className="flex items-center gap-1.5 text-cad-textMuted">
            <Loader2 size={13} className="animate-spin" /> Checking...
          </span>
        ) : result.failure ? (
          <span className="flex items-center gap-1 text-red-500 dark:text-red-400">
            <XCircle size={13} /> The check did not finish
          </span>
        ) : (
          <>
            <div className="flex items-center space-x-3">
              <span className="flex items-center gap-1 text-red-500 dark:text-red-400">
                <XCircle size={13} /> {count('error')} Errors
              </span>
              <span className="flex items-center gap-1 text-amber-500 dark:text-amber-400">
                <AlertTriangle size={13} /> {count('warning')} Warnings
              </span>
            </div>
            {!current ? (
              <span className="text-cad-textMuted">Out of date</span>
            ) : (
              violations.length === 0 && (
                <span className="flex items-center gap-1 text-emerald-500 dark:text-emerald-400">
                  <CheckCircle2 size={13} /> Clean
                </span>
              )
            )}
          </>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-2 space-y-1 text-cad-text">
        {result?.failure && <div className="p-2 text-xs text-red-500">{result.failure}</div>}
        {violations.map((v) => {
          const { icon: Icon, color } = SEVERITY[v.severity];
          return (
            <div
              key={v.id}
              role="button"
              tabIndex={0}
              onClick={() => {
                setSelectedId(v.id);
                onLocate(v);
              }}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return;
                setSelectedId(v.id);
                onLocate(v);
              }}
              className={`p-2 rounded-xs cursor-pointer border transition-colors duration-fast ${
                selectedId === v.id ? 'bg-blue-600/15 border-blue-500/50 shadow-xs' : 'bg-cad-panel hover:bg-cad-surfaceHover border-cad-border'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start space-x-1.5">
                  <Icon size={13} className={`${color} shrink-0 mt-0.5`} />
                  <span className="font-semibold text-xs text-cad-text">{v.title}</span>
                </div>
                <span className="text-[10px] font-mono px-1 bg-cad-subpanel text-cad-textMuted rounded-xs border border-cad-border shrink-0">{v.code}</span>
              </div>
              <p className="text-[11px] text-cad-textMuted mt-1 leading-snug">{v.description}</p>
              <div className="text-[10px] text-blue-600 dark:text-blue-400 mt-1 font-mono flex items-center justify-between">
                <span>
                  Location: ({v.x.toFixed(2)}, {v.y.toFixed(2)}) mm
                </span>
                {onAskAssistant && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onAskAssistant(`How do I fix this ${name} result: ${v.title}. ${v.description}`);
                    }}
                    className="px-1.5 py-0.5 bg-cad-subpanel hover:bg-blue-600 hover:text-white rounded-xs font-medium flex items-center gap-1 border border-cad-border transition-colors duration-fast"
                  >
                    <Wrench size={10} />
                    <span>Ask</span>
                  </button>
                )}
              </div>
            </div>
          );
        })}
        {result && !result.failure && violations.length === 0 && <div className="text-center py-12 text-cad-textMuted text-xs font-mono">No violations found.</div>}
      </div>
    </div>
  );
};
