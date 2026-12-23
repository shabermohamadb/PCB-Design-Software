/**
 * FLOZ ECA - Prompt to PCB
 * Adds one of the built-in circuit templates that fits the description to the open project. It works
 * from rules on this device; no outside service is involved.
 */

import React, { useState } from 'react';
import { AlertTriangle, Sparkles, X } from 'lucide-react';

interface Props {
  /** Adds the circuit and returns a message for the user. Throws when nothing fits the description. */
  onGenerate: (prompt: string) => void;
  onClose: () => void;
}

const EXAMPLES = [
  'STM32 with USB-C and 3.3V LDO regulator',
  'ESP32 module with USB-C and status LED',
  '555 timer LED blinker',
  'I2C bus pull-up resistors with 4.7k',
];

export const PromptToPCBModal: React.FC<Props> = ({ onGenerate, onClose }) => {
  const [prompt, setPrompt] = useState('');
  const [problem, setProblem] = useState<string | null>(null);

  const generate = (text: string) => {
    if (!text.trim()) return;
    try {
      onGenerate(text.trim());
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="prompt-title"
      onKeyDown={(e) => e.key === 'Escape' && onClose()}
      className="fixed inset-0 z-50 flex items-center justify-center bg-theme-modalBackdrop p-4 animate-in fade-in duration-150"
    >
      <div className="bg-cad-panel border border-cad-border w-full max-w-lg rounded-xl shadow-2xl p-5 space-y-4 animate-in zoom-in-95 duration-150">
        <div className="flex items-center justify-between border-b border-cad-border pb-3">
          <div className="flex items-center gap-2">
            <div className="p-1 rounded bg-blue-500/15 text-blue-500">
              <Sparkles size={16} />
            </div>
            <div>
              <h3 id="prompt-title" className="text-sm font-bold text-cad-textHeading">Prompt-to-PCB Synthesizer</h3>
              <p className="text-[11px] text-cad-textMuted">Describe a circuit. The closest built-in template is added to the open project.</p>
            </div>
          </div>
          <button onClick={onClose} aria-label="Close" className="text-cad-textMuted hover:text-cad-text p-1">
            <X size={14} />
          </button>
        </div>

        {problem && (
          <div role="alert" className="p-2.5 rounded-md bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-400 text-xs flex items-start gap-2">
            <AlertTriangle size={14} className="shrink-0 mt-0.5" />
            <span>{problem}</span>
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            generate(prompt);
          }}
          className="space-y-3"
        >
          <label className="block">
            <span className="block text-[11px] font-medium text-cad-text mb-1">Hardware Description Prompt</span>
            <textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="e.g. STM32 board with USB-C power, a 3.3V regulator and an SHT31 sensor"
              rows={3}
              autoFocus
              className="w-full bg-cad-inputBg border border-cad-inputBorder rounded-md p-2.5 text-xs text-cad-inputText placeholder:text-cad-textMuted focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 resize-none transition-colors"
            />
          </label>
          <div className="space-y-1.5">
            <span className="text-[10px] uppercase font-mono text-cad-textMuted">Examples:</span>
            <div className="flex flex-wrap gap-1.5 text-[11px]">
              {EXAMPLES.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => {
                    setPrompt(p);
                    generate(p);
                  }}
                  className="px-2 py-1 bg-cad-subpanel hover:bg-cad-surfaceHover border border-cad-border rounded text-cad-text transition-colors"
                >
                  {p}
                </button>
              ))}
            </div>
          </div>
          <div className="pt-2 flex items-center justify-end gap-2">
            <button type="button" onClick={onClose} className="px-3 py-1.5 bg-cad-subpanel hover:bg-cad-surfaceHover text-cad-text rounded-md text-xs font-medium border border-cad-border transition-colors">
              Cancel
            </button>
            <button type="submit" disabled={!prompt.trim()} className="px-4 py-1.5 bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white font-semibold rounded-md text-xs shadow-xs transition-colors">
              Synthesize Circuit
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
