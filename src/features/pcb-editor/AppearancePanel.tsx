/**
 * FLOZ ECA - Layers, objects and nets of the board
 */

import React, { useMemo, useState } from 'react';
import { PCBData, PCBLayerId } from '@core/types';
import { STANDARD_PCB_LAYERS } from '@core/pcb/layers';
import { boardCopperLayers, normalizeNet } from '@core/pcb/boardItems';
import { canonicalLayer } from '@core/pcb/layerPlot';
import { RatsnestLine } from '@core/pcb/ratsnest';
import { Box, CheckSquare, Eye, EyeOff, Layers, Search, Share2, Square } from 'lucide-react';

interface Props {
  pcb: PCBData;
  unrouted: RatsnestLine[];
  activeLayer: PCBLayerId;
  onSelectActiveLayer: (layer: PCBLayerId) => void;
  isLayerVisible: (layer: PCBLayerId) => boolean;
  onSetLayersVisible: (layers: PCBLayerId[], visible: boolean) => void;
  objectVisibility: Record<string, boolean>;
  onToggleObjectVisibility: (objType: string) => void;
  dimInactiveLayers: boolean;
  onToggleDimInactiveLayers: () => void;
  highlightedNet: string | null;
  onSelectHighlightNet: (netName: string | null) => void;
}

/** Layers that only exist on flexible boards */
const FLEX_ONLY = /Coverlay|Stiffener|Bend/;

export const AppearancePanel: React.FC<Props> = ({
  pcb,
  unrouted,
  activeLayer,
  onSelectActiveLayer,
  isLayerVisible,
  onSetLayersVisible,
  objectVisibility,
  onToggleObjectVisibility,
  dimInactiveLayers,
  onToggleDimInactiveLayers,
  highlightedNet,
  onSelectHighlightNet,
}) => {
  const [activeTab, setActiveTab] = useState<'layers' | 'objects' | 'nets'>('layers');
  const [layerSearch, setLayerSearch] = useState<string>('');
  const [netSearch, setNetSearch] = useState<string>('');

  const layers = useMemo(() => {
    const copper = boardCopperLayers(pcb);
    const flex = pcb.stackup.some((l) => l.isFlex);
    const drawn = new Set([...pcb.graphics, ...pcb.texts].map((g) => canonicalLayer(g.layer)));
    return STANDARD_PCB_LAYERS.filter((l) => (l.isCopper ? copper.includes(l.id) : flex || drawn.has(l.id) || !FLEX_ONLY.test(l.id)));
  // eslint-disable-next-line react-hooks/exhaustive-deps -- follows only these values on purpose
  }, [pcb.stackup, pcb.graphics, pcb.texts]);

  const netList = useMemo(() => {
    const stats = new Map<string, { padCount: number; trackCount: number; viaCount: number; totalLength: number; open: number }>();
    const of = (name?: string) => {
      const net = normalizeNet(name);
      let entry = stats.get(net);
      if (!entry) stats.set(net, (entry = { padCount: 0, trackCount: 0, viaCount: 0, totalLength: 0, open: 0 }));
      return entry;
    };
    pcb.footprints.forEach((fp) => fp.pads.forEach((p) => p.type !== 'npth' && of(p.netName).padCount++));
    pcb.tracks.forEach((t) => {
      const entry = of(t.netName);
      entry.trackCount++;
      entry.totalLength += Math.hypot(t.x2 - t.x1, t.y2 - t.y1);
    });
    pcb.vias.forEach((v) => of(v.netName).viaCount++);
    unrouted.forEach((r) => of(r.netName).open++);
    return [...stats].filter(([name]) => name !== '').sort((a, b) => b[1].padCount - a[1].padCount || a[0].localeCompare(b[0]));
  }, [pcb.footprints, pcb.tracks, pcb.vias, unrouted]);

  const wanted = layerSearch.toLowerCase();
  const filteredLayers = layers.filter((l) => [l.name, l.id, l.category].some((t) => t.toLowerCase().includes(wanted)));

  // Filtered nets
  const filteredNets = netList.filter(([name]) =>
    name.toLowerCase().includes(netSearch.toLowerCase())
  );

  return (
    <div className="w-full h-full bg-cad-panel border-l border-cad-border flex flex-col select-none text-cad-text text-xs">
      {/* 3-Tab Header Navigation */}
      <div className="h-8 bg-cad-header border-b border-cad-border flex items-center px-1 shrink-0 gap-1">
        <button
          onClick={() => setActiveTab('layers')}
          className={`flex-1 py-1 font-medium text-xs rounded-xs flex items-center justify-center gap-1.5 transition-colors duration-fast ${
            activeTab === 'layers'
              ? 'bg-cad-panel text-blue-600 dark:text-blue-400 font-semibold border border-cad-border shadow-xs'
              : 'text-cad-textMuted hover:text-cad-text'
          }`}
        >
          <Layers size={13} />
          Layers
        </button>

        <button
          onClick={() => setActiveTab('objects')}
          className={`flex-1 py-1 font-medium text-xs rounded-xs flex items-center justify-center gap-1.5 transition-colors duration-fast ${
            activeTab === 'objects'
              ? 'bg-cad-panel text-blue-600 dark:text-blue-400 font-semibold border border-cad-border shadow-xs'
              : 'text-cad-textMuted hover:text-cad-text'
          }`}
        >
          <Box size={13} />
          Objects
        </button>

        <button
          onClick={() => setActiveTab('nets')}
          className={`flex-1 py-1 font-medium text-xs rounded-xs flex items-center justify-center gap-1.5 transition-colors duration-fast ${
            activeTab === 'nets'
              ? 'bg-cad-panel text-blue-600 dark:text-blue-400 font-semibold border border-cad-border shadow-xs'
              : 'text-cad-textMuted hover:text-cad-text'
          }`}
        >
          <Share2 size={13} />
          Nets
        </button>
      </div>

      {/* ------------------------------------------------------------- */}
      {/* 1. LAYERS TAB */}
      {/* ------------------------------------------------------------- */}
      {activeTab === 'layers' && (
        <div className="flex-1 flex flex-col overflow-hidden">
          {/* Quick Filter & Global Visibility Presets */}
          <div className="p-2 border-b border-cad-border space-y-1.5 bg-cad-panel shrink-0">
            <div className="relative">
              <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-cad-textMuted" />
              <input
                type="text"
                placeholder="Filter layers..."
                value={layerSearch}
                onChange={(e) => setLayerSearch(e.target.value)}
                className="w-full bg-cad-inputBg border border-cad-inputBorder rounded-xs pl-7 pr-2 py-0.5 text-xs text-cad-inputText placeholder:text-cad-textMuted font-mono focus:border-blue-500"
              />
            </div>

            <div className="flex items-center justify-between gap-1 text-[11px]">
              <button
                onClick={() => onSetLayersVisible(layers.map((l) => l.id), true)}
                className="px-2 py-0.5 bg-cad-panel hover:bg-cad-surfaceHover rounded-xs border border-cad-border text-cad-text font-medium transition-colors duration-fast"
              >
                All On
              </button>
              <button
                onClick={() => onSetLayersVisible(layers.map((l) => l.id), false)}
                className="px-2 py-0.5 bg-cad-panel hover:bg-cad-surfaceHover rounded-xs border border-cad-border text-cad-text font-medium transition-colors duration-fast"
              >
                All Off
              </button>
              <button
                onClick={onToggleDimInactiveLayers}
                className={`px-2 py-0.5 rounded-xs border transition-colors duration-fast ${
                  dimInactiveLayers
                    ? 'bg-blue-600 text-white border-blue-600 font-semibold shadow-xs'
                    : 'bg-cad-panel border-cad-border text-cad-text hover:bg-cad-surfaceHover'
                }`}
                title="Dim inactive layers to highlight the active working copper layer"
              >
                {dimInactiveLayers ? 'Dimmed' : 'Normal'}
              </button>
            </div>
          </div>

          {/* Layer List Table */}
          <div className="flex-1 overflow-y-auto divide-y divide-cad-border/50">
            {filteredLayers.map((layer) => {
              const isVisible = isLayerVisible(layer.id);
              const isActive = activeLayer === layer.id;
              const layerColor = layer.color;

              return (
                <div
                  key={layer.id}
                  onClick={() => onSelectActiveLayer(layer.id)}
                  className={`flex items-center justify-between px-2.5 py-1.5 cursor-pointer transition-colors ${
                    isActive
                      ? 'bg-blue-600/15 border-l-2 border-blue-500 text-cad-textHeading font-semibold'
                      : 'hover:bg-cad-surfaceHover text-cad-text'
                  }`}
                >
                  <div className="flex items-center space-x-2 truncate">
                    {/* Active Layer Radio Indicator */}
                    <div
                      className={`w-3 h-3 rounded-full flex items-center justify-center border ${
                        isActive ? 'border-blue-500 bg-blue-500' : 'border-cad-border bg-transparent'
                      }`}
                    >
                      {isActive && <div className="w-1.5 h-1.5 rounded-full bg-white" />}
                    </div>

                    {/* Color Swatch */}
                    <div
                      className="w-3.5 h-3.5 rounded-sm shrink-0 border border-cad-border shadow-xs"
                      style={{ backgroundColor: layerColor }}
                    />

                    {/* Layer Name & Type */}
                    <div className="truncate">
                      <span className={`text-xs ${isActive ? 'text-cad-textHeading font-bold' : 'text-cad-text'}`}>
                        {layer.id}
                      </span>
                      <span className="text-[10px] text-cad-textMuted ml-1.5">
                        {layer.category}
                      </span>
                    </div>
                  </div>

                  {/* Visibility Eye Toggle */}
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onSetLayersVisible([layer.id], !isVisible);
                    }}
                    title={isVisible ? 'Hide Layer' : 'Show Layer'}
                    aria-label={`${isVisible ? 'Hide' : 'Show'} ${layer.id}`}
                    className={`p-1 rounded hover:bg-cad-surfaceHover transition-colors ${
                      isVisible ? 'text-cad-text' : 'text-cad-textMuted/40'
                    }`}
                  >
                    {isVisible ? <Eye size={13} /> : <EyeOff size={13} />}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* 2. OBJECTS TAB */}
      {/* ------------------------------------------------------------- */}
      {activeTab === 'objects' && (
        <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
          <div className="text-[11px] font-bold text-cad-textMuted uppercase font-mono tracking-wider mb-2 px-1">
            Display Elements
          </div>

          {[
            { id: 'footprints', label: 'Component Footprints', count: pcb.footprints.length },
            { id: 'pads', label: 'Pads & Through-Holes', count: pcb.footprints.reduce((acc, f) => acc + f.pads.length, 0) },
            { id: 'tracks', label: 'Copper Tracks', count: pcb.tracks.length },
            { id: 'vias', label: 'Vias', count: pcb.vias.length },
            { id: 'zones', label: 'Copper Pour Zones', count: pcb.zones.length },
            { id: 'ratsnest', label: 'Ratsnest Airwires', count: unrouted.length },
            { id: 'silkscreen', label: 'Silkscreen Legends', count: pcb.footprints.length },
            { id: 'courtyard', label: 'Component Courtyards', count: pcb.footprints.length },
            { id: 'dimensions', label: 'Dimensions & Rulers', count: pcb.dimensions.length },
            { id: 'texts', label: 'Texts & Drawings', count: pcb.texts.length + pcb.graphics.length },
            { id: 'outline', label: 'Board Edge (Edge.Cuts)', count: pcb.boardOutline.length > 0 ? 'Closed' : 'None' },
          ].map((item) => {
            const isVisible = objectVisibility[item.id] !== false;

            return (
              <div
                key={item.id}
                onClick={() => onToggleObjectVisibility(item.id)}
                className="flex items-center justify-between p-1.5 rounded-xs bg-cad-panel border border-cad-border hover:bg-cad-surfaceHover cursor-pointer transition-colors duration-fast"
              >
                <div className="flex items-center space-x-2">
                  <button className="text-blue-500">
                    {isVisible ? <CheckSquare size={13} /> : <Square size={13} className="text-cad-textMuted" />}
                  </button>
                  <span className={`text-xs ${isVisible ? 'text-cad-text font-medium' : 'text-cad-textMuted'}`}>
                    {item.label}
                  </span>
                </div>

                <span className="text-[10px] font-mono text-cad-textMuted bg-cad-subpanel px-1.5 py-0.2 rounded-xs border border-cad-border">
                  {item.count}
                </span>
              </div>
            );
          })}
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* 3. NETS TAB */}
      {/* ------------------------------------------------------------- */}
      {activeTab === 'nets' && (
        <div className="flex-1 flex flex-col overflow-hidden">
          {/* Net Filter */}
          <div className="p-2 border-b border-cad-border bg-cad-panel shrink-0">
            <div className="relative">
              <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-cad-textMuted" />
              <input
                type="text"
                placeholder="Search nets (e.g. GND, VCC)..."
                value={netSearch}
                onChange={(e) => setNetSearch(e.target.value)}
                className="w-full bg-cad-inputBg border border-cad-inputBorder rounded-xs pl-7 pr-2 py-0.5 text-xs text-cad-inputText placeholder:text-cad-textMuted font-mono focus:border-blue-500"
              />
            </div>
            {highlightedNet && (
              <div className="mt-1.5 flex items-center justify-between bg-blue-600/15 border border-blue-500/40 rounded-xs px-2 py-0.5 text-[11px]">
                <span className="text-blue-600 dark:text-blue-400 font-semibold truncate">Highlighted: {highlightedNet}</span>
                <button
                  onClick={() => onSelectHighlightNet(null)}
                  className="text-cad-textMuted hover:text-cad-text font-bold ml-2"
                >
                  ×
                </button>
              </div>
            )}
          </div>

          {/* Net Items */}
          <div className="flex-1 overflow-y-auto divide-y divide-cad-border/50 font-mono text-xs">
            {filteredNets.map(([netName, stats]) => {
              const isHighlighted = highlightedNet === netName;

              return (
                <div
                  key={netName}
                  onClick={() => onSelectHighlightNet(isHighlighted ? null : netName)}
                  className={`p-2 cursor-pointer transition-colors ${
                    isHighlighted
                      ? 'bg-blue-600/20 text-blue-600 dark:text-blue-400 font-bold border-l-2 border-blue-500'
                      : 'hover:bg-cad-surfaceHover text-cad-text'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <span className="font-bold truncate text-cad-textHeading">{netName}</span>
                    <span
                      className={`text-[10px] px-1.5 py-0.2 rounded font-medium ${
                        stats.padCount > 1 ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/25' : 'bg-cad-panel text-cad-textMuted border border-cad-border'
                      }`}
                    >
                      {stats.padCount} Pads
                    </span>
                  </div>

                  <div className="flex items-center gap-3 text-[10px] text-cad-textMuted">
                    <span>Traces: {stats.trackCount}</span>
                    <span>Vias: {stats.viaCount}</span>
                    {stats.totalLength > 0 && <span>Len: {stats.totalLength.toFixed(1)}mm</span>}
                    {stats.open > 0 && <span className="text-amber-600 dark:text-amber-400 font-semibold">Open: {stats.open}</span>}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
