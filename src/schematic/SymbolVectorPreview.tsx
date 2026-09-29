/**
 * FloZ ECA — Symbol Vector Preview Component
 * Renders high-fidelity, resolution-independent SVG thumbnails and previews of schematic symbols.
 */

import React, { useMemo } from 'react';
import { SymbolDefinition, SymbolGraphicShape, SchematicPin } from '../core/types';

interface SymbolVectorPreviewProps {
  symbolDef: SymbolDefinition;
  size?: number | string;
  className?: string;
  showPinDots?: boolean;
  strokeColor?: string;
  fillColor?: string;
  pinDotColor?: string;
}

export const SymbolVectorPreview: React.FC<SymbolVectorPreviewProps> = ({
  symbolDef,
  size = 48,
  className = '',
  showPinDots = true,
  strokeColor = 'currentColor',
  fillColor = 'currentColor',
  pinDotColor = '#ef4444',
}) => {
  const { shapes, pins, viewBox } = useMemo(() => {
    const rawShapes: SymbolGraphicShape[] =
      symbolDef.units && symbolDef.units.length > 0 && symbolDef.units[0].shapes?.length
        ? symbolDef.units[0].shapes
        : symbolDef.shapes || [];

    const rawPins: SchematicPin[] =
      symbolDef.units && symbolDef.units.length > 0 && symbolDef.units[0].pins?.length
        ? symbolDef.units[0].pins
        : symbolDef.pins || [];

    let minX = -10;
    let maxX = 10;
    let minY = -10;
    let maxY = 10;
    let hasCoords = false;

    const includePoint = (x: number, y: number) => {
      if (!hasCoords) {
        minX = x;
        maxX = x;
        minY = y;
        maxY = y;
        hasCoords = true;
      } else {
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
      }
    };

    // Calculate bounds from shapes
    rawShapes.forEach((s) => {
      if (s.type === 'rectangle' && s.width && s.height) {
        const sx = s.x || 0;
        const sy = s.y || 0;
        includePoint(sx - s.width / 2, sy - s.height / 2);
        includePoint(sx + s.width / 2, sy + s.height / 2);
      } else if (s.type === 'circle' && s.radius) {
        const sx = s.x || 0;
        const sy = s.y || 0;
        includePoint(sx - s.radius, sy - s.radius);
        includePoint(sx + s.radius, sy + s.radius);
      } else if (s.points && s.points.length > 0) {
        s.points.forEach((p) => includePoint(p.x, p.y));
      }
    });

    // Calculate bounds from pins (both base and tip)
    rawPins.forEach((pin) => {
      includePoint(pin.x, pin.y);
      const orient = pin.orientation || 0;
      const rad = (orient * Math.PI) / 180;
      const len = pin.length !== undefined ? pin.length : 2.54;
      const tipX = pin.x + Math.cos(rad) * len;
      const tipY = pin.y + Math.sin(rad) * len;
      includePoint(tipX, tipY);
    });

    // Add margin / padding
    const padding = 2.5;
    const width = Math.max(maxX - minX + padding * 2, 8);
    const height = Math.max(maxY - minY + padding * 2, 8);
    const vbX = minX - padding;
    const vbY = minY - padding;

    return {
      shapes: rawShapes,
      pins: rawPins,
      viewBox: `${vbX} ${vbY} ${width} ${height}`,
    };
  }, [symbolDef]);

  return (
    <svg
      viewBox={viewBox}
      width={size}
      height={size}
      className={`shrink-0 overflow-visible ${className}`}
      style={{ strokeLinecap: 'round', strokeLinejoin: 'round' }}
    >
      {/* 1. Shapes */}
      {shapes.map((shape, idx) => {
        if (shape.type === 'rectangle' && shape.width && shape.height) {
          const sx = shape.x || 0;
          const sy = shape.y || 0;
          return (
            <rect
              key={idx}
              x={sx - shape.width / 2}
              y={sy - shape.height / 2}
              width={shape.width}
              height={shape.height}
              fill={shape.filled ? fillColor : 'none'}
              fillOpacity={shape.filled ? 0.15 : 0}
              stroke={strokeColor}
              strokeWidth={0.8}
            />
          );
        }

        if (shape.type === 'line' && shape.points && shape.points.length >= 2) {
          const d = shape.points
            .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`)
            .join(' ');
          return (
            <path
              key={idx}
              d={d}
              fill="none"
              stroke={strokeColor}
              strokeWidth={0.8}
            />
          );
        }

        if (shape.type === 'polygon' && shape.points && shape.points.length >= 3) {
          const pointsStr = shape.points.map((p) => `${p.x},${p.y}`).join(' ');
          return (
            <polygon
              key={idx}
              points={pointsStr}
              fill={shape.filled ? fillColor : 'none'}
              fillOpacity={shape.filled ? 0.15 : 0}
              stroke={strokeColor}
              strokeWidth={0.8}
            />
          );
        }

        if (shape.type === 'circle' && shape.radius) {
          return (
            <circle
              key={idx}
              cx={shape.x || 0}
              cy={shape.y || 0}
              r={shape.radius}
              fill={shape.filled ? fillColor : 'none'}
              fillOpacity={shape.filled ? 0.15 : 0}
              stroke={strokeColor}
              strokeWidth={0.8}
            />
          );
        }

        return null;
      })}

      {/* 2. Pins with distinct leads and connection dots */}
      {pins.map((pin) => {
        const orient = pin.orientation || 0;
        const rad = (orient * Math.PI) / 180;
        const len = pin.length !== undefined ? pin.length : 2.54;
        const tipX = pin.x + Math.cos(rad) * len;
        const tipY = pin.y + Math.sin(rad) * len;

        return (
          <g key={pin.id || pin.number}>
            {/* Pin lead line */}
            <line
              x1={pin.x}
              y1={pin.y}
              x2={tipX}
              y2={tipY}
              stroke={strokeColor}
              strokeWidth={0.8}
              strokeOpacity={0.85}
            />
            {/* Pin connection terminal point */}
            {showPinDots && (
              <circle
                cx={tipX}
                cy={tipY}
                r={0.65}
                fill={pinDotColor}
                stroke={pinDotColor}
                strokeWidth={0.2}
              />
            )}
          </g>
        );
      })}
    </svg>
  );
};
