/**
 * FloZ ECA — 3D Silkscreen Rasterizer & Text Mesh Generator
 * Generates crisp 2D silkscreen text rasterized to a high-resolution canvas texture
 * and mapped onto a flat planar mesh aligned with the PCB surface.
 */

import * as THREE from 'three';

export function createSilkscreenTextMesh(text: string, height: number = 0.9): THREE.Mesh | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  if (!canvas || !canvas.getContext) return null;
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.font = 'bold 56px "SF Pro Display", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.fillStyle = '#f8fafc'; // Crisp bright silkscreen white
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 128, 64);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.minFilter = THREE.LinearFilter;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;

  const aspect = canvas.width / canvas.height;
  const planeHeight = height;
  const planeWidth = planeHeight * aspect;

  const geo = new THREE.PlaneGeometry(planeWidth, planeHeight);
  const mat = new THREE.MeshBasicMaterial({
    map: texture,
    transparent: true,
    opacity: 0.96,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const mesh = new THREE.Mesh(geo, mat);
  return mesh;
}
