/**
 * FloZ ECA — Professional Component Palette / Symbol Library Sidebar
 * KiCad / Altium-grade component browser with real-time vector previews,
 * category filtering with live counts, pin details, and drag-and-drop placement.
 */

import React, { useState, useMemo, useEffect, useRef } from 'react';
import { SymbolDefinition } from '@core/types';
import { libraryRegistry } from '@services/libraries/libraryRegistry';
import { SymbolVectorPreview } from './SymbolVectorPreview';
import {
  Search,
  Cpu,
  ChevronLeft,
  ChevronRight,
  X,
  Plus,
  Layers,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';

interface Props {
  isCollapsed: boolean;
  onToggleCollapse: () => void;
  onSelectSymbol: (symbol: SymbolDefinition) => void;
  onArmPlacement: (symbol: SymbolDefinition) => void;
}

export const SymbolLibrarySidebar: React.FC<Props> = ({
  isCollapsed,
  onToggleCollapse,
  onSelectSymbol,
  onArmPlacement,
}) => {
  const [allSymbols, setAllSymbols] = useState<SymbolDefinition[]>(() =>
    libraryRegistry.getAllSymbols()
  );
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [selectedSymbolId, setSelectedSymbolId] = useState<string>(
    () => libraryRegistry.getAllSymbols()[0]?.id || ''
  );
  const [previewExpanded, setPreviewExpanded] = useState<boolean>(true);
  const [displayLimit, setDisplayLimit] = useState<number>(30);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const listContainerRef = useRef<HTMLDivElement>(null);

  // Keep synchronized with dynamic library registry updates
  useEffect(() => {
    const unsub = libraryRegistry.subscribe(() => {
      const syms = libraryRegistry.getAllSymbols();
      setAllSymbols(syms);
      if (!selectedSymbolId && syms.length > 0) {
        setSelectedSymbolId(syms[0].id);
      }
    });
    return unsub;
  }, [selectedSymbolId]);

  // Categories list with item counts
  const { categories, categoryCounts } = useMemo(() => {
    const counts: Record<string, number> = { All: allSymbols.length };
    const catsSet = new Set<string>();

    allSymbols.forEach((s) => {
      const cat = s.category || s.library || 'General';
      catsSet.add(cat);
      counts[cat] = (counts[cat] || 0) + 1;
    });

    const orderedCats = ['All', ...Array.from(catsSet).sort()];
    return { categories: orderedCats, categoryCounts: counts };
  }, [allSymbols]);

  // Reset pagination limit on search or category filter change
  useEffect(() => {
    setDisplayLimit(30);
  }, [searchQuery, selectedCategory]);

  // Filtered symbols matching query and active category
  const filteredSymbols = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return allSymbols.filter((s) => {
      const cat = s.category || s.library || 'General';
      const matchesCat = selectedCategory === 'All' || cat === selectedCategory;
      if (!matchesCat) return false;
      if (!q) return true;

      const nameMatch = s.name.toLowerCase().includes(q);
      const descMatch = s.description?.toLowerCase().includes(q);
      const prefixMatch = s.defaultPrefix?.toLowerCase().startsWith(q);
      const libMatch = s.library?.toLowerCase().includes(q);
      const keywordMatch = s.keywords?.some((k) => k.toLowerCase().includes(q));
      const footprintMatch = s.defaultFootprint?.toLowerCase().includes(q);

      return nameMatch || descMatch || prefixMatch || libMatch || keywordMatch || footprintMatch;
    });
  }, [allSymbols, searchQuery, selectedCategory]);

  // Ensure a valid selectedSymbol exists in filtered list
  useEffect(() => {
    if (filteredSymbols.length > 0) {
      const exists = filteredSymbols.some((s) => s.id === selectedSymbolId);
      if (!exists) {
        setSelectedSymbolId(filteredSymbols[0].id);
      }
    }
  }, [filteredSymbols, selectedSymbolId]);

  const visibleSymbols = useMemo(() => {
    return filteredSymbols.slice(0, displayLimit);
  }, [filteredSymbols, displayLimit]);

  const selectedSymbol = useMemo(() => {
    return (
      filteredSymbols.find((s) => s.id === selectedSymbolId) ||
      allSymbols.find((s) => s.id === selectedSymbolId) ||
      filteredSymbols[0] ||
      null
    );
  }, [filteredSymbols, allSymbols, selectedSymbolId]);

  // Keyboard navigation for arrow keys and enter
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (filteredSymbols.length === 0) return;

    const currentIndex = filteredSymbols.findIndex((s) => s.id === selectedSymbolId);

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const nextIndex = Math.min(currentIndex + 1, filteredSymbols.length - 1);
      const nextSym = filteredSymbols[nextIndex];
      setSelectedSymbolId(nextSym.id);
      onSelectSymbol(nextSym);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const prevIndex = Math.max(currentIndex - 1, 0);
      const prevSym = filteredSymbols[prevIndex];
      setSelectedSymbolId(prevSym.id);
      onSelectSymbol(prevSym);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (selectedSymbol) {
        onArmPlacement(selectedSymbol);
      }
    }
  };

  if (isCollapsed) {
    return (
      <div className="w-10 h-full bg-cad-panel border-r border-cad-border flex flex-col items-center py-2.5 select-none z-10 text-cad-text shrink-0">
        <button
          onClick={onToggleCollapse}
          title="Expand Component Palette"
          className="p-1.5 hover:bg-cad-surfaceHover rounded text-cad-textMuted hover:text-cad-text transition-colors"
        >
          <ChevronRight size={16} />
        </button>
        <div className="mt-8 [writing-mode:vertical-lr] text-[11px] font-semibold uppercase tracking-wider text-cad-textMuted font-mono flex items-center gap-2">
          <Cpu size={13} className="text-blue-600 dark:text-blue-400 rotate-90" />
          <span>Component Palette</span>
        </div>
      </div>
    );
  }

  return (
    <div
      className="w-72 h-full bg-cad-panel border-r border-cad-border flex flex-col select-none z-10 text-cad-text shrink-0 overflow-hidden font-sans"
      onKeyDown={handleKeyDown}
      tabIndex={0}
    >
      {/* Header */}
      <div className="h-9 bg-cad-header border-b border-cad-border px-3 flex items-center justify-between shrink-0">
        <div className="flex items-center space-x-2">
          <Cpu size={14} className="text-blue-600 dark:text-blue-400" />
          <span className="text-xs font-semibold text-cad-textHeading uppercase font-mono tracking-wider">
            Components
          </span>
          <span className="px-1.5 py-0.2 bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20 text-[10px] font-mono rounded-full font-medium">
            {allSymbols.length}
          </span>
        </div>
        <button
          onClick={onToggleCollapse}
          title="Collapse Component Palette"
          className="p-1 hover:bg-cad-surfaceHover rounded text-cad-textMuted hover:text-cad-text transition-colors"
        >
          <ChevronLeft size={15} />
        </button>
      </div>

      {/* Search Bar & Category Chips */}
      <div className="p-2.5 bg-cad-subpanel border-b border-cad-border space-y-2 shrink-0">
        {/* Search Input */}
        <div className="relative flex items-center">
          <Search size={13} className="absolute left-2.5 text-cad-textMuted pointer-events-none" />
          <input
            ref={searchInputRef}
            type="text"
            placeholder="Search name, prefix (R, C, U)..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full bg-cad-inputBg border border-cad-inputBorder rounded pl-7 pr-7 py-1 text-xs text-cad-inputText font-mono placeholder:text-cad-textMuted focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500/30 transition-all"
          />
          {searchQuery && (
            <button
              onClick={() => setSearchQuery('')}
              className="absolute right-2 text-cad-textMuted hover:text-cad-text p-0.5 rounded"
              title="Clear search"
            >
              <X size={12} />
            </button>
          )}
        </div>

        {/* Category Filter Chips */}
        <div className="flex items-center gap-1.5 overflow-x-auto py-0.5 no-scrollbar text-[11px]">
          {categories.map((cat) => {
            const count = categoryCounts[cat] || 0;
            const isCatActive = selectedCategory === cat;
            return (
              <button
                key={cat}
                onClick={() => setSelectedCategory(cat)}
                className={`px-2 py-0.5 rounded-full whitespace-nowrap font-mono text-[10px] font-medium transition-all duration-150 border shrink-0 flex items-center gap-1 ${
                  isCatActive
                    ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                    : 'bg-cad-panel text-cad-textMuted hover:text-cad-text border-cad-border hover:bg-cad-surfaceHover'
                }`}
              >
                <span>{cat}</span>
                <span
                  className={`text-[9px] px-1 rounded-full ${
                    isCatActive ? 'bg-blue-700/60 text-white' : 'bg-cad-subpanel text-cad-textMuted'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Component Cards List */}
      <div
        ref={listContainerRef}
        className="flex-1 overflow-y-auto p-2 space-y-1.5 bg-cad-bg min-h-0"
      >
        {visibleSymbols.map((sym) => {
          const isSelected = selectedSymbolId === sym.id;
          const pinCount = sym.pins?.length || 0;

          return (
            <div
              key={sym.id}
              draggable={true}
              onDragStart={(e) => {
                e.dataTransfer.setData('application/floz-symbol-id', sym.id);
                e.dataTransfer.effectAllowed = 'copy';
              }}
              onClick={() => {
                setSelectedSymbolId(sym.id);
                onSelectSymbol(sym);
              }}
              onDoubleClick={() => {
                onArmPlacement(sym);
              }}
              title="Click to inspect, double-click or drag onto canvas to place"
              className={`group p-2 rounded border cursor-grab active:cursor-grabbing transition-all duration-150 flex items-center gap-2.5 select-none ${
                isSelected
                  ? 'bg-blue-500/12 border-blue-500 shadow-xs ring-1 ring-blue-500/20'
                  : 'bg-cad-panel hover:bg-cad-surfaceHover border-cad-border hover:border-cad-borderHover'
              }`}
            >
              {/* Vector Symbol Preview Box */}
              <div
                className={`w-11 h-11 rounded border flex items-center justify-center shrink-0 p-0.5 transition-colors ${
                  isSelected
                    ? 'bg-cad-subpanel border-blue-500/40 text-blue-500'
                    : 'bg-cad-subpanel border-cad-border text-cad-textMuted group-hover:text-cad-text'
                }`}
              >
                <SymbolVectorPreview
                  symbolDef={sym}
                  size={36}
                  strokeColor="currentColor"
                  fillColor="currentColor"
                  pinDotColor="#ef4444"
                />
              </div>

              {/* Component Info */}
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-1">
                  <span className="font-semibold text-xs text-cad-textHeading truncate">
                    {sym.name}
                  </span>
                  <span className="text-[10px] font-mono px-1 py-0.2 bg-cad-subpanel border border-cad-border text-cad-text rounded shrink-0 font-medium">
                    {sym.defaultPrefix}?
                  </span>
                </div>

                <p className="text-[11px] text-cad-textMuted truncate mt-0.5 leading-snug">
                  {sym.description || sym.category}
                </p>

                <div className="flex items-center justify-between text-[10px] font-mono mt-1 pt-0.5 border-t border-cad-border/40">
                  <span className="text-cad-textMuted truncate max-w-[100px]">
                    {sym.category || sym.library}
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                      {pinCount} {pinCount === 1 ? 'pin' : 'pins'}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          );
        })}

        {filteredSymbols.length > displayLimit && (
          <button
            onClick={() => setDisplayLimit((prev) => prev + 30)}
            className="w-full py-1.5 bg-cad-subpanel hover:bg-cad-surfaceHover border border-cad-border text-blue-600 dark:text-blue-400 rounded text-xs font-mono font-medium transition-colors"
          >
            Show More ({filteredSymbols.length - displayLimit} remaining)...
          </button>
        )}

        {filteredSymbols.length === 0 && (
          <div className="text-center py-12 px-4 space-y-2">
            <Cpu size={24} className="mx-auto text-cad-textMuted opacity-50" />
            <div className="text-xs font-mono text-cad-textMuted">
              No matching components found
            </div>
            {searchQuery && (
              <button
                onClick={() => setSearchQuery('')}
                className="text-xs text-blue-600 dark:text-blue-400 hover:underline font-mono"
              >
                Clear search filter
              </button>
            )}
          </div>
        )}
      </div>

      {/* Selected Component Inspector & Preview Pane */}
      {selectedSymbol && (
        <div className="border-t border-cad-border bg-cad-subpanel shrink-0 flex flex-col">
          {/* Collapsible Inspector Header */}
          <div
            onClick={() => setPreviewExpanded(!previewExpanded)}
            className="h-7 px-3 flex items-center justify-between cursor-pointer hover:bg-cad-surfaceHover text-cad-textMuted hover:text-cad-text transition-colors select-none"
          >
            <div className="flex items-center space-x-1.5">
              <Layers size={12} className="text-blue-600 dark:text-blue-400" />
              <span className="text-[11px] font-semibold text-cad-textHeading uppercase font-mono tracking-wider">
                Preview & Specs
              </span>
            </div>
            <div className="flex items-center space-x-1">
              <span className="text-[10px] font-mono font-medium text-cad-textMuted">
                {selectedSymbol.name}
              </span>
              {previewExpanded ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
            </div>
          </div>

          {previewExpanded && (
            <div className="p-3 space-y-2.5 border-t border-cad-border/60">
              {/* Large Vector Symbol Preview Box */}
              <div className="w-full h-24 bg-cad-bg border border-cad-border rounded flex items-center justify-center p-2 relative overflow-hidden group">
                {/* Engineering Dot Grid Background */}
                <div
                  className="absolute inset-0 opacity-15 pointer-events-none"
                  style={{
                    backgroundImage: 'radial-gradient(circle, currentColor 1px, transparent 1px)',
                    backgroundSize: '10px 10px',
                  }}
                />

                <SymbolVectorPreview
                  symbolDef={selectedSymbol}
                  size={84}
                  className="text-blue-600 dark:text-blue-400 relative z-10"
                  strokeColor="currentColor"
                  fillColor="currentColor"
                  pinDotColor="#ef4444"
                />

                <div className="absolute top-1.5 left-2 text-[9px] font-mono text-cad-textMuted/70">
                  {selectedSymbol.defaultPrefix}?
                </div>
                <div className="absolute bottom-1.5 right-2 text-[9px] font-mono text-emerald-600 dark:text-emerald-400 font-medium">
                  {selectedSymbol.pins?.length || 0} pins
                </div>
              </div>

              {/* Pin Details & Footprint Spec */}
              <div className="space-y-1 text-[11px] font-mono">
                <div className="flex items-center justify-between text-cad-textMuted">
                  <span>Footprint:</span>
                  <span
                    className="text-cad-text font-medium truncate max-w-[150px]"
                    title={selectedSymbol.defaultFootprint || 'None'}
                  >
                    {selectedSymbol.defaultFootprint
                      ? selectedSymbol.defaultFootprint.split(':').pop()
                      : 'None'}
                  </span>
                </div>

                <div className="flex items-center justify-between text-cad-textMuted">
                  <span>Category:</span>
                  <span className="text-cad-text font-medium truncate max-w-[150px]">
                    {selectedSymbol.category || selectedSymbol.library}
                  </span>
                </div>

                {selectedSymbol.pins && selectedSymbol.pins.length > 0 && (
                  <div className="pt-1 border-t border-cad-border/50">
                    <div className="text-[10px] text-cad-textMuted mb-1">
                      Pins ({selectedSymbol.pins.length}):
                    </div>
                    <div className="flex flex-wrap gap-1 max-h-12 overflow-y-auto no-scrollbar">
                      {selectedSymbol.pins.map((p) => (
                        <span
                          key={p.id || p.number}
                          className="px-1.5 py-0.2 bg-cad-panel border border-cad-border rounded text-[9px] text-cad-text flex items-center gap-1"
                        >
                          <span className="text-red-500 font-bold">•</span>
                          <span className="font-semibold">{p.number}</span>
                          {p.name && p.name !== p.number && p.name !== '~' && (
                            <span className="text-cad-textMuted">({p.name})</span>
                          )}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Quick Place Button */}
              <button
                onClick={() => onArmPlacement(selectedSymbol)}
                className="w-full py-1.5 bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white rounded text-xs font-semibold flex items-center justify-center gap-1.5 shadow-xs transition-colors"
                title="Arm placement onto schematic canvas (or press Enter)"
              >
                <Plus size={14} />
                <span>Place Symbol</span>
                <span className="text-[10px] opacity-75 font-mono ml-1">(Enter)</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Footer Info */}
      <div className="h-6 px-3 bg-cad-header border-t border-cad-border text-[10px] text-cad-textMuted font-mono flex items-center justify-between shrink-0">
        <span>{filteredSymbols.length} Components</span>
        <span className="text-blue-600 dark:text-blue-400 font-medium">Drag or Click Place</span>
      </div>
    </div>
  );
};
