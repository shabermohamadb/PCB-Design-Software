/**
 * FLOZ ECA - Circuit simulator panel
 *
 * Analysis settings, waveform plot with a cursor, operating point table, and the models and
 * assumptions the result rests on.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ApexProject, SimulationConfig, SimulationResults, SimulationType } from '@core/types';
import { parseComponentValue } from '@core/simulation/values';
import { MNASimulationEngine } from './mnaSolver';
import { Play, Activity, AlertTriangle, Info } from 'lucide-react';

interface Props {
  project: ApexProject;
}

const COLORS = ['#ef4444', '#3b82f6', '#10b981', '#f59e0b', '#a855f7', '#06b6d4', '#ec4899', '#84cc16', '#f97316', '#94a3b8'];
const ANALYSES: Array<{ type: SimulationType; label: string }> = [
  { type: 'transient', label: 'Transient' },
  { type: 'dc_operating_point', label: 'Operating Point' },
  { type: 'dc_sweep', label: 'DC Sweep' },
  { type: 'ac_frequency', label: 'AC Response' },
];

/** 0.0033 as '3.3 m' */
function engineering(value: number, unit: string, digits = 4): string {
  if (value === 0 || Math.abs(value) < 1e-15) return `0 ${unit}`;
  const prefixes = ['f', 'p', 'n', 'µ', 'm', '', 'k', 'M', 'G'];
  const step = Math.max(-5, Math.min(3, Math.floor(Math.log10(Math.abs(value)) / 3 + 1e-9)));
  return `${Number((value / 1000 ** step).toPrecision(digits))} ${prefixes[step + 5]}${unit}`;
}

/** Round numbers that cover a range with about `count` steps */
function ticks(min: number, max: number, count: number): number[] {
  const raw = (max - min) / count;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * magnitude).find((s) => s >= raw - 1e-12)!;
  const out: number[] = [];
  for (let v = Math.ceil(min / step - 1e-9) * step; v <= max + step * 1e-6; v += step) out.push(Math.abs(v) < step * 1e-6 ? 0 : v);
  return out;
}

const isCurrent = (trace: string): boolean => trace.startsWith('I(');

/** Named nets first, then nets the program had to name itself */
function defaultTraces(results: SimulationResults): string[] {
  const nets = Object.keys(results.traces).filter((t) => !isCurrent(t));
  const named = nets.filter((t) => !/^(Net-|N\$|unconnected)|\.\w+$/i.test(t));
  return (named.length > 0 ? named : nets).slice(0, 6);
}

export const SimulationPanel: React.FC<Props> = ({ project }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [type, setType] = useState<SimulationType>('transient');
  const [form, setForm] = useState({ stop: '5m', step: '10u', from: '0', to: '5', increment: '0.05', fStart: '10', fStop: '1M', source: '' });
  const [powerOn, setPowerOn] = useState(true);
  const [run, setRun] = useState<{ results: SimulationResults; project: ApexProject } | null>(null);
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState<string[]>([]);
  const [cursor, setCursor] = useState<number | null>(null);
  const results = run?.results ?? null;
  const stale = !!run && run.project.schematic !== project.schematic;

  // eslint-disable-next-line react-hooks/exhaustive-deps -- follows only these values on purpose
  const sources = useMemo(() => MNASimulationEngine.listSources(project), [project.schematic]);

  const start = (analysis: SimulationType = type) => {
    const value = (text: string, name: string) => {
      const v = parseComponentValue(text);
      if (v === null) throw new RangeError(`${name}: '${text}' is not a number. Write for example 5m or 10u.`);
      return v;
    };
    let config: SimulationConfig;
    try {
      config = {
        type: analysis,
        stopTime: value(form.stop, 'Stop time'),
        timeStep: value(form.step, 'Time step'),
        powerOn,
        dcSource: sources.includes(form.source) ? form.source : undefined,
        dcStart: value(form.from, 'Start voltage'),
        dcStop: value(form.to, 'Stop voltage'),
        dcStep: value(form.increment, 'Voltage step'),
        acStartFreq: value(form.fStart, 'Start frequency'),
        acStopFreq: value(form.fStop, 'Stop frequency'),
        acPointsPerDecade: 40,
        probes: [],
      };
    } catch (error) {
      setFormError((error as Error).message);
      return;
    }
    setFormError('');
    setBusy(true);
    // Lets the busy state appear before the calculation blocks the page
    setTimeout(() => {
      try {
        const next = MNASimulationEngine.run(project, config);
        setRun({ results: next, project });
        setShown((prev) => {
          const kept = prev.filter((t) => next.traces[t]);
          return kept.length > 0 ? kept : defaultTraces(next);
        });
      } catch (error) {
        setFormError(`Simulation failed: ${error instanceof Error ? error.message : String(error)}`);
      } finally {
        setBusy(false);
      }
    }, 20);
  };

  useEffect(() => {
    start('transient');
    // Runs once when the panel opens; later runs are started by the user
  // eslint-disable-next-line react-hooks/exhaustive-deps -- follows only these values on purpose
  }, []);

  useEffect(() => {
    const parent = canvasRef.current?.parentElement;
    if (!parent) return;
    const observer = new ResizeObserver(() => setSize({ width: parent.clientWidth, height: parent.clientHeight }));
    observer.observe(parent);
    return () => observer.disconnect();
  }, []);

  const names = results ? Object.keys(results.traces) : [];
  const color = (trace: string) => COLORS[names.indexOf(trace) % COLORS.length];
  const unit = (trace: string) => (results?.type === 'ac_frequency' ? 'dB' : isCurrent(trace) ? 'A' : 'V');
  const plotted = results && results.type !== 'dc_operating_point' && results.timeline.length > 1 ? results : null;

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || size.width === 0) return;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(size.width * ratio);
    canvas.height = Math.round(size.height * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.fillStyle = '#0a0d12';
    ctx.fillRect(0, 0, size.width, size.height);
    if (!plotted) return;

    const margin = { top: 20, right: 64, bottom: 36, left: 64 };
    const plotW = size.width - margin.left - margin.right;
    const plotH = size.height - margin.top - margin.bottom;
    if (plotW < 50 || plotH < 50) return;
    const { timeline } = plotted;
    const log = plotted.type === 'ac_frequency';
    const xOf = (v: number) => (log ? Math.log10(v) : v);
    const [x0, x1] = [xOf(timeline[0]), xOf(timeline[timeline.length - 1])];
    const toX = (v: number) => margin.left + ((xOf(v) - x0) / (x1 - x0)) * plotW;

    // Voltages use the left axis and currents the right one
    const traces = shown.filter((t) => plotted.traces[t]);
    const axis = (list: string[]) => {
      let [lo, hi] = [Infinity, -Infinity];
      list.forEach((t) => plotted.traces[t].forEach((v) => { lo = Math.min(lo, v); hi = Math.max(hi, v); }));
      if (!Number.isFinite(lo)) return null;
      if (log) lo = Math.max(lo, hi - 120);
      const pad = Math.max((hi - lo) * 0.05, Math.abs(hi) * 1e-3, 1e-9);
      return { lo: lo - pad, hi: hi + pad };
    };
    const left = axis(traces.filter((t) => !isCurrent(t)));
    const right = axis(traces.filter(isCurrent));
    const toY = (v: number, a: { lo: number; hi: number }) => margin.top + (1 - (v - a.lo) / (a.hi - a.lo)) * plotH;

    ctx.font = '10px "JetBrains Mono", monospace';
    ctx.lineWidth = 1;
    const grid = (x: number, y: number, vertical: boolean) => {
      ctx.strokeStyle = '#1e2633';
      ctx.beginPath();
      if (vertical) { ctx.moveTo(x, margin.top); ctx.lineTo(x, margin.top + plotH); }
      else { ctx.moveTo(margin.left, y); ctx.lineTo(margin.left + plotW, y); }
      ctx.stroke();
    };
    ctx.textAlign = 'center';
    const xTicks = log ? Array.from({ length: Math.floor(x1 + 1e-9) - Math.ceil(x0 - 1e-9) + 1 }, (_, i) => 10 ** (Math.ceil(x0 - 1e-9) + i)) : ticks(x0, x1, Math.max(3, Math.floor(plotW / 110)));
    xTicks.forEach((v) => {
      grid(toX(v), 0, true);
      ctx.fillStyle = '#64748b';
      ctx.fillText(engineering(v, log ? 'Hz' : plotted.type === 'transient' ? 's' : 'V'), toX(v), margin.top + plotH + 16);
    });
    ([[left, 'right', margin.left - 6, log ? 'dB' : 'V'], [right, 'left', margin.left + plotW + 6, 'A']] as const).forEach(([a, align, x, u], i) => {
      if (!a) return;
      ctx.textAlign = align;
      ticks(a.lo, a.hi, Math.max(3, Math.floor(plotH / 50))).forEach((v) => {
        if (i === 0 || !left) grid(0, toY(v, a), false);
        ctx.fillStyle = '#64748b';
        ctx.fillText(u === 'dB' ? `${Number(v.toFixed(3))} dB` : engineering(v, u, 3), x, toY(v, a) + 3);
      });
    });

    ctx.save();
    ctx.beginPath();
    ctx.rect(margin.left, margin.top, plotW, plotH);
    ctx.clip();
    ctx.lineWidth = 1.75;
    ctx.lineJoin = 'round';
    traces.forEach((t) => {
      const a = isCurrent(t) ? right : left;
      if (!a) return;
      ctx.strokeStyle = color(t);
      ctx.beginPath();
      plotted.traces[t].forEach((v, i) => (i === 0 ? ctx.moveTo(toX(timeline[i]), toY(v, a)) : ctx.lineTo(toX(timeline[i]), toY(v, a))));
      ctx.stroke();
    });
    ctx.restore();

    if (cursor === null || cursor < margin.left || cursor > margin.left + plotW) return;
    const at = x0 + ((cursor - margin.left) / plotW) * (x1 - x0);
    let index = 0;
    for (let i = 1; i < timeline.length; i++) if (Math.abs(xOf(timeline[i]) - at) < Math.abs(xOf(timeline[index]) - at)) index = i;
    const px = toX(timeline[index]);
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 2]);
    ctx.beginPath();
    ctx.moveTo(px, margin.top);
    ctx.lineTo(px, margin.top + plotH);
    ctx.stroke();
    ctx.setLineDash([]);
    const lines = traces.map((t) => {
      const v = plotted.traces[t][index];
      return { t, text: log ? `${t}: ${v.toFixed(2)} dB, ${plotted.phase?.[t]?.[index].toFixed(1)}°` : `${t}: ${engineering(v, unit(t))}` };
    });
    const title = engineering(timeline[index], log ? 'Hz' : plotted.type === 'transient' ? 's' : 'V', 5);
    const boxW = Math.max(...[title, ...lines.map((l) => l.text)].map((l) => ctx.measureText(l).width)) + 18;
    const boxH = 20 + lines.length * 14;
    const boxX = px + 10 + boxW > size.width ? px - 10 - boxW : px + 10;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
    ctx.strokeStyle = '#334155';
    ctx.fillRect(boxX, margin.top + 6, boxW, boxH);
    ctx.strokeRect(boxX, margin.top + 6, boxW, boxH);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(title, boxX + 8, margin.top + 20);
    lines.forEach((l, i) => {
      ctx.fillStyle = color(l.t);
      ctx.fillText(l.text, boxX + 8, margin.top + 34 + i * 14);
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- follows only these values on purpose
  }, [plotted, shown, cursor, size]);

  const field = (key: keyof typeof form, label: string) => (
    <label className="flex items-center gap-1 text-[11px] text-cad-textMuted shrink-0">
      {label}
      <input
        value={form[key]}
        onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
        onKeyDown={(e) => e.key === 'Enter' && start()}
        className="w-16 px-1.5 py-0.5 bg-cad-subpanel border border-cad-border rounded-xs text-xs font-mono text-cad-text focus:outline-none focus:border-blue-500"
      />
    </label>
  );
  const sourcePicker = (
    <label className="flex items-center gap-1 text-[11px] text-cad-textMuted shrink-0">
      Source
      <select
        value={sources.includes(form.source) ? form.source : ''}
        onChange={(e) => setForm((f) => ({ ...f, source: e.target.value }))}
        className="px-1 py-0.5 bg-cad-subpanel border border-cad-border rounded-xs text-xs font-mono text-cad-text focus:outline-none focus:border-blue-500"
      >
        <option value="">Automatic</option>
        {sources.map((s) => <option key={s} value={s}>{s}</option>)}
      </select>
    </label>
  );
  const error = formError || results?.error;

  return (
    <div className="relative w-full h-full flex flex-col bg-cad-bg select-none min-w-0 min-h-0 overflow-hidden">
      <div className="h-9 bg-cad-panel border-b border-cad-border px-2.5 flex items-center gap-2.5 z-10 shrink-0 min-w-0 overflow-x-auto no-scrollbar">
        <span className="text-xs font-semibold text-cad-textHeading flex items-center gap-1.5 shrink-0">
          <Activity size={15} className="text-emerald-600 dark:text-emerald-400" />
          Circuit Simulator
        </span>
        <div className="flex items-center space-x-1 bg-cad-subpanel p-0.5 rounded-xs border border-cad-border shrink-0" role="tablist" aria-label="Analysis">
          {ANALYSES.map((a) => (
            <button
              key={a.type}
              role="tab"
              aria-selected={type === a.type}
              onClick={() => { setType(a.type); start(a.type); }}
              className={`px-2 py-0.5 rounded-xs text-xs font-medium transition-colors duration-fast ${type === a.type ? 'bg-blue-600 text-white font-semibold shadow-xs' : 'text-cad-text hover:bg-cad-surfaceHover'}`}
            >
              {a.label}
            </button>
          ))}
        </div>
        {type === 'transient' && (
          <>
            {field('stop', 'Stop (s)')}
            {field('step', 'Step (s)')}
            <label className="flex items-center gap-1 text-[11px] text-cad-textMuted shrink-0">
              <input type="checkbox" checked={powerOn} onChange={(e) => setPowerOn(e.target.checked)} />
              From power-on
            </label>
          </>
        )}
        {type === 'dc_sweep' && <>{sourcePicker}{field('from', 'From (V)')}{field('to', 'To (V)')}{field('increment', 'Step (V)')}</>}
        {type === 'ac_frequency' && <>{sourcePicker}{field('fStart', 'From (Hz)')}{field('fStop', 'To (Hz)')}</>}
        <button
          onClick={() => start()}
          disabled={busy}
          className="px-2.5 py-0.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white rounded-xs text-xs font-medium flex items-center gap-1 shadow-xs transition-colors duration-fast shrink-0"
        >
          <Play size={12} />
          <span>{busy ? 'Running...' : 'Run'}</span>
        </button>
        {stale && <span className="text-[11px] text-amber-600 dark:text-amber-400 shrink-0">The schematic has changed. Run again.</span>}
      </div>

      {error && (
        <div role="alert" className="px-3 py-1.5 bg-red-500/10 border-b border-red-500/30 text-xs text-red-700 dark:text-red-300 flex items-center gap-2 shrink-0">
          <AlertTriangle size={14} className="shrink-0" />
          {error}
        </div>
      )}

      <div className="flex-1 flex min-h-0">
        <div
          className="flex-1 relative min-w-0 min-h-0 overflow-hidden"
          onMouseMove={(e) => setCursor(e.clientX - e.currentTarget.getBoundingClientRect().left)}
          onMouseLeave={() => setCursor(null)}
        >
          <canvas ref={canvasRef} className="absolute inset-0 w-full h-full block" />
          {results?.type === 'dc_operating_point' && !results.error && (
            <div className="absolute inset-0 overflow-auto bg-cad-bg p-3">
              <table className="text-xs font-mono text-cad-text">
                <thead>
                  <tr className="text-left text-cad-textMuted"><th className="pr-8 pb-1 font-medium">Net or part</th><th className="pb-1 font-medium text-right">Value</th></tr>
                </thead>
                <tbody>
                  {names.map((t) => (
                    <tr key={t} className="border-t border-cad-border"><td className="pr-8 py-0.5">{t}</td><td className="py-0.5 text-right">{engineering(results.traces[t][0], unit(t))}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <aside className="w-60 bg-cad-panel border-l border-cad-border flex flex-col shrink-0 overflow-y-auto text-xs">
          {plotted && (
            <div className="p-2 border-b border-cad-border">
              <div className="text-[11px] font-semibold text-cad-textHeading mb-1">Traces</div>
              <div className="space-y-0.5 max-h-72 overflow-y-auto">
                {names.map((t) => (
                  <label key={t} className="flex items-center gap-1.5 font-mono text-[11px] text-cad-text cursor-pointer">
                    <input type="checkbox" checked={shown.includes(t)} onChange={() => setShown((s) => (s.includes(t) ? s.filter((x) => x !== t) : [...s, t]))} />
                    <span className="w-2.5 h-0.5 shrink-0" style={{ backgroundColor: color(t) }} />
                    <span className="truncate" title={t}>{t}</span>
                  </label>
                ))}
              </div>
            </div>
          )}
          {results && results.notes.length > 0 && (
            <div className="p-2">
              <div className="text-[11px] font-semibold text-cad-textHeading mb-1 flex items-center gap-1"><Info size={12} /> Models and assumptions</div>
              <ul className="space-y-1 text-[11px] text-cad-textMuted">
                {results.notes.map((note) => <li key={note} className="break-words">{note}</li>)}
              </ul>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
};
