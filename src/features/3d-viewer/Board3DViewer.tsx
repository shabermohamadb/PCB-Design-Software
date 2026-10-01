/**
 * FloZ ECA — WebGL 3D Board Viewer (Three.js)
 * Professional KiCad/Altium-class 3D PCB visualization engine.
 * Renders physically accurate solid FR4 core, top/bottom solder masks, copper traces,
 * through-hole drill barrels, SMD/THT pads, silkscreen, and procedural 3D component packages.
 */

import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import * as THREE from 'three';
import { ApexProject, PCBFootprintInstance, PCBPad, PCBTrackSegment, PCBVia, Point2D } from '@core/types';
import { Layers, Eye, EyeOff, RotateCcw, Box, Compass, RefreshCw, ZoomIn, ZoomOut } from 'lucide-react';
import { AppThemeId, getCanvasColors } from '../../theme/themeManager';
import { createSilkscreenTextMesh } from './silkscreenHelper';
import { kicad3DModelResolver } from '@services/kicad/kicad3DModelResolver';

interface Props {
  project: ApexProject;
  onSelectComponent?: (reference: string) => void;
  theme?: AppThemeId;
}

export const Board3DViewer: React.FC<Props> = ({ project, onSelectComponent, theme = 'dark' }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const animFrameRef = useRef<number | null>(null);

  // View Settings & Toggles
  const [soldermaskColor, setSoldermaskColor] = useState<string>(
    project.pcb.solderMaskColor || '#15803d'
  );
  const [showComponents, setShowComponents] = useState<boolean>(true);
  const [showSilkscreen, setShowSilkscreen] = useState<boolean>(true);
  const [showCopper, setShowCopper] = useState<boolean>(true);
  const [isTransparent, setIsTransparent] = useState<boolean>(false);

  // Camera Orbit State
  const orbitStateRef = useRef({
    targetRotX: 0.55,
    targetRotZ: -0.65,
    panX: 0,
    panY: 0,
    zoomDist: 90,
    minDist: 15,
    maxDist: 400,
  });

  // Re-fit camera to board bounds
  const fitBoardView = useCallback(() => {
    const pcb = project.pcb;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;

    if (pcb.boardOutline && pcb.boardOutline.length >= 3) {
      pcb.boardOutline.forEach((p) => {
        if (Number.isFinite(p.x)) {
          minX = Math.min(minX, p.x);
          maxX = Math.max(maxX, p.x);
        }
        if (Number.isFinite(p.y)) {
          minY = Math.min(minY, p.y);
          maxY = Math.max(maxY, p.y);
        }
      });
    }

    if (pcb.footprints && pcb.footprints.length > 0) {
      pcb.footprints.forEach((fp) => {
        if (Number.isFinite(fp.x)) {
          minX = Math.min(minX, fp.x - 5);
          maxX = Math.max(maxX, fp.x + 5);
        }
        if (Number.isFinite(fp.y)) {
          minY = Math.min(minY, fp.y - 5);
          maxY = Math.max(maxY, fp.y + 5);
        }
      });
    }

    if (!Number.isFinite(minX) || !Number.isFinite(maxX)) {
      minX = 0; maxX = 80; minY = 0; maxY = 60;
    }

    const spanX = Math.max(10, maxX - minX);
    const spanY = Math.max(10, maxY - minY);
    const maxDim = Math.max(spanX, spanY);

    const targetDist = maxDim * 1.55;
    orbitStateRef.current.zoomDist = Math.max(25, targetDist);
    orbitStateRef.current.minDist = Math.max(10, maxDim * 0.25);
    orbitStateRef.current.maxDist = Math.max(200, maxDim * 6);
    orbitStateRef.current.panX = 0;
    orbitStateRef.current.panY = 0;
    orbitStateRef.current.targetRotX = 0.55;
    orbitStateRef.current.targetRotZ = -0.65;
  }, [project]);

  const setTopView = useCallback(() => {
    orbitStateRef.current.targetRotX = 0.05;
    orbitStateRef.current.targetRotZ = 0;
    orbitStateRef.current.panX = 0;
    orbitStateRef.current.panY = 0;
  }, []);

  const setBottomView = useCallback(() => {
    orbitStateRef.current.targetRotX = Math.PI - 0.05;
    orbitStateRef.current.targetRotZ = Math.PI;
    orbitStateRef.current.panX = 0;
    orbitStateRef.current.panY = 0;
  }, []);

  useEffect(() => {
    if (!containerRef.current) return;
    const container = containerRef.current;
    const width = container.clientWidth || 800;
    const height = container.clientHeight || 600;

    const colors = getCanvasColors(theme);

    // -------------------------------------------------------------
    // 1. Scene, Camera, Renderer Initialization
    // -------------------------------------------------------------
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(colors.canvasBg || '#111418');
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.5, 2000);
    camera.up.set(0, 0, 1); // Z-axis is physically UP
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;

    container.innerHTML = '';
    container.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    // Real-time ResizeObserver: keeps Three.js viewport, aspect ratio, and board centering 100% stable
    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width: newWidth, height: newHeight } = entry.contentRect;
        if (newWidth > 0 && newHeight > 0 && rendererRef.current && cameraRef.current) {
          cameraRef.current.aspect = newWidth / newHeight;
          cameraRef.current.updateProjectionMatrix();
          rendererRef.current.setSize(newWidth, newHeight);
        }
      }
    });
    resizeObserver.observe(container);

    // -------------------------------------------------------------
    // 2. Realistic Studio CAD Lighting (Double-Sided PCB Inspection)
    // -------------------------------------------------------------
    const ambientLight = new THREE.AmbientLight(0xffffff, 0.9);
    scene.add(ambientLight);

    // Top Key Light
    const topKeyLight = new THREE.DirectionalLight(0xffffff, 1.4);
    topKeyLight.position.set(80, -90, 150);
    topKeyLight.castShadow = true;
    topKeyLight.shadow.mapSize.width = 2048;
    topKeyLight.shadow.mapSize.height = 2048;
    topKeyLight.shadow.camera.near = 10;
    topKeyLight.shadow.camera.far = 450;
    topKeyLight.shadow.bias = -0.0005;
    scene.add(topKeyLight);

    // Top Fill Light (Soft cool ambient bounce)
    const topFillLight = new THREE.DirectionalLight(0xdbeafe, 0.6);
    topFillLight.position.set(-90, 90, 100);
    scene.add(topFillLight);

    // Top Rim / Glint Light
    const topRimLight = new THREE.DirectionalLight(0xfef9c3, 0.4);
    topRimLight.position.set(0, 120, 80);
    scene.add(topRimLight);

    // Dedicated Bottom Inspection Key Light
    const bottomKeyLight = new THREE.DirectionalLight(0xffffff, 1.3);
    bottomKeyLight.position.set(60, -80, -140);
    bottomKeyLight.castShadow = false;
    scene.add(bottomKeyLight);

    // Dedicated Bottom Fill Light
    const bottomFillLight = new THREE.DirectionalLight(0xbfdbfe, 0.6);
    bottomFillLight.position.set(-70, 70, -120);
    scene.add(bottomFillLight);

    // -------------------------------------------------------------
    // 3. Coordinate Transformation & Board Bounding Box
    // -------------------------------------------------------------
    const pcb = project.pcb;
    const boardThickness = Number.isFinite(pcb.boardThickness) && pcb.boardThickness! > 0
      ? pcb.boardThickness!
      : 1.6; // Standard 1.6mm thickness

    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;

    if (pcb.boardOutline && pcb.boardOutline.length >= 3) {
      pcb.boardOutline.forEach((p) => {
        if (Number.isFinite(p.x)) {
          minX = Math.min(minX, p.x);
          maxX = Math.max(maxX, p.x);
        }
        if (Number.isFinite(p.y)) {
          minY = Math.min(minY, p.y);
          maxY = Math.max(maxY, p.y);
        }
      });
    }

    if (pcb.footprints && pcb.footprints.length > 0) {
      pcb.footprints.forEach((fp) => {
        if (Number.isFinite(fp.x)) {
          minX = Math.min(minX, fp.x - 4);
          maxX = Math.max(maxX, fp.x + 4);
        }
        if (Number.isFinite(fp.y)) {
          minY = Math.min(minY, fp.y - 4);
          maxY = Math.max(maxY, fp.y + 4);
        }
      });
    }

    // Safe fallback if outline or footprints are empty
    if (!Number.isFinite(minX) || !Number.isFinite(maxX)) {
      minX = 0; maxX = 75; minY = 0; maxY = 55;
    }

    const boardCenterX = (minX + maxX) / 2;
    const boardCenterY = (minY + maxY) / 2;

    // Canonical coordinate conversion helper:
    // Maps 2D PCB (x, y) into 3D World (worldX, worldY) centered at (0, 0)
    // Note: PCB Y is inverted (-Y) so that +Y on screen corresponds to standard 3D orientation
    const pcbTo3D = (x: number, y: number) => ({
      x: (x - boardCenterX),
      y: -(y - boardCenterY),
    });

    const masterBoardGroup = new THREE.Group();
    scene.add(masterBoardGroup);

    // -------------------------------------------------------------
    // 4. Materials Library (PBR Engineering Finishes)
    // -------------------------------------------------------------
    const isFlex = pcb.stackup?.some((l) => l.isFlex) || false;
    const fr4CoreColor = isFlex ? 0xd97706 : 0x5a5538; // Realistic raw fiberglass core laminate
    const maskHex = isFlex ? 0xf59e0b : parseInt(soldermaskColor.replace('#', '0x'), 16) || 0x15803d;

    const fr4EdgeMat = new THREE.MeshStandardMaterial({
      color: fr4CoreColor,
      roughness: 0.88,
      metalness: 0.04,
      transparent: isTransparent,
      opacity: isTransparent ? 0.5 : 1.0,
    });

    const soldermaskMat = new THREE.MeshStandardMaterial({
      color: maskHex,
      roughness: 0.32,
      metalness: 0.08,
      transparent: isTransparent,
      opacity: isTransparent ? 0.45 : 0.98,
    });

    const goldFinishMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b, // ENIG Immersion Gold
      metalness: 0.95,
      roughness: 0.18,
    });

    const tinFinishMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0, // HASL Lead-Free Silver/Tin
      metalness: 0.92,
      roughness: 0.22,
    });

    const copperTopMat = new THREE.MeshStandardMaterial({
      color: 0xc87d55, // Authentic warm metallic copper (F.Cu)
      metalness: 0.92,
      roughness: 0.22,
    });

    const copperBottomMat = new THREE.MeshStandardMaterial({
      color: 0xb87333, // Rich warm metallic copper (B.Cu)
      metalness: 0.92,
      roughness: 0.22,
    });

    const silkscreenWhiteMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.96,
    });

    const icPlasticBlackMat = new THREE.MeshStandardMaterial({
      color: 0x1e222a, // Epoxy molding compound
      roughness: 0.45,
      metalness: 0.1,
    });

    const metallicShieldMat = new THREE.MeshStandardMaterial({
      color: 0xd1d5db, // Stainless steel / Nickel-silver RF shield
      metalness: 0.95,
      roughness: 0.15,
    });

    const holeInteriorDarkMat = new THREE.MeshBasicMaterial({
      color: 0x090b0e,
    });

    // -------------------------------------------------------------
    // 5. Build Solid PCB Substrate (FR4 Core + Solder Masks)
    // -------------------------------------------------------------
    const outlineShape = new THREE.Shape();
    const effectiveOutline: Point2D[] = (pcb.boardOutline && pcb.boardOutline.length >= 3)
      ? pcb.boardOutline
      : [
          { x: minX, y: minY },
          { x: maxX, y: minY },
          { x: maxX, y: maxY },
          { x: minX, y: maxY },
        ];

    const p0 = pcbTo3D(effectiveOutline[0].x, effectiveOutline[0].y);
    outlineShape.moveTo(p0.x, p0.y);
    for (let i = 1; i < effectiveOutline.length; i++) {
      const pt = pcbTo3D(effectiveOutline[i].x, effectiveOutline[i].y);
      outlineShape.lineTo(pt.x, pt.y);
    }
    outlineShape.closePath();

    // Add mounting hole cutouts from Edge.Cuts graphics
    if (pcb.graphics) {
      pcb.graphics.forEach((g) => {
        if (g.layer === 'Edge.Cuts' && g.type === 'circle' && Number.isFinite(g.x) && Number.isFinite(g.y) && Number.isFinite(g.radius) && g.radius! > 0) {
          const hp = pcbTo3D(g.x!, g.y!);
          const holePath = new THREE.Path();
          holePath.absarc(hp.x, hp.y, g.radius!, 0, Math.PI * 2, true);
          outlineShape.holes.push(holePath);
        }
      });
    }

    // Extrude solid PCB substrate:
    // In Three.js ExtrudeGeometry, material[0] coats top/bottom faces, material[1] coats edge perimeter
    const boardExtrudeSettings: THREE.ExtrudeGeometryOptions = {
      depth: boardThickness,
      bevelEnabled: false,
      steps: 1,
    };

    const boardGeometry = new THREE.ExtrudeGeometry(outlineShape, boardExtrudeSettings);
    // Center Z so that bottom is at -boardThickness/2 and top is at +boardThickness/2
    boardGeometry.translate(0, 0, -boardThickness / 2);

    const boardMesh = new THREE.Mesh(boardGeometry, [soldermaskMat, fr4EdgeMat]);
    boardMesh.receiveShadow = true;
    boardMesh.castShadow = true;
    masterBoardGroup.add(boardMesh);

    // -------------------------------------------------------------
    // 6. Render Vias & Plated Through-Hole Barrels
    // -------------------------------------------------------------
    if (pcb.vias && pcb.vias.length > 0) {
      pcb.vias.forEach((via) => {
        if (!Number.isFinite(via.x) || !Number.isFinite(via.y)) return;
        const vPos = pcbTo3D(via.x, via.y);
        const diameter = Number.isFinite(via.diameter) && via.diameter > 0 ? via.diameter : 0.8;
        const drill = Number.isFinite(via.drillDiameter) && via.drillDiameter > 0 ? via.drillDiameter : diameter * 0.5;

        // Top Copper Annular Ring
        const topRingGeo = new THREE.RingGeometry(drill / 2, diameter / 2, 16);
        const topRing = new THREE.Mesh(topRingGeo, goldFinishMat);
        topRing.position.set(vPos.x, vPos.y, boardThickness / 2 + 0.022);
        masterBoardGroup.add(topRing);

        // Bottom Copper Annular Ring
        const btmRingGeo = new THREE.RingGeometry(drill / 2, diameter / 2, 16);
        const btmRing = new THREE.Mesh(btmRingGeo, goldFinishMat);
        btmRing.position.set(vPos.x, vPos.y, -boardThickness / 2 - 0.022);
        btmRing.rotation.x = Math.PI;
        masterBoardGroup.add(btmRing);

        // Plated Copper Barrel Cylinder
        const barrelGeo = new THREE.CylinderGeometry(drill / 2 + 0.02, drill / 2 + 0.02, boardThickness + 0.02, 16, 1, true);
        const barrel = new THREE.Mesh(barrelGeo, goldFinishMat);
        barrel.rotation.x = Math.PI / 2;
        barrel.position.set(vPos.x, vPos.y, 0);
        masterBoardGroup.add(barrel);

        // Dark Hollow Hole Interior
        const holeGeo = new THREE.CylinderGeometry(drill / 2 - 0.005, drill / 2 - 0.005, boardThickness + 0.05, 12);
        const hole = new THREE.Mesh(holeGeo, holeInteriorDarkMat);
        hole.rotation.x = Math.PI / 2;
        hole.position.set(vPos.x, vPos.y, 0);
        masterBoardGroup.add(hole);
      });
    }

    // -------------------------------------------------------------
    // 7a. Render Copper Tracks (F.Cu and B.Cu)
    // -------------------------------------------------------------
    if (showCopper && pcb.tracks && pcb.tracks.length > 0) {
      pcb.tracks.forEach((track) => {
        if (!Number.isFinite(track.x1) || !Number.isFinite(track.y1) || !Number.isFinite(track.x2) || !Number.isFinite(track.y2)) return;
        const p1 = pcbTo3D(track.x1, track.y1);
        const p2 = pcbTo3D(track.x2, track.y2);
        const isTop = track.layer !== 'B.Cu';
        const zPos = isTop ? boardThickness / 2 + 0.02 : -boardThickness / 2 - 0.02;

        const dx = p2.x - p1.x;
        const dy = p2.y - p1.y;
        const len = Math.hypot(dx, dy);
        if (len < 0.01) return;

        const width = Number.isFinite(track.width) && track.width > 0 ? track.width : 0.25;
        const angle = Math.atan2(dy, dx);

        // Main track strip
        const trackGeo = new THREE.BoxGeometry(len, width, 0.035);
        const trackMesh = new THREE.Mesh(trackGeo, isTop ? copperTopMat : copperBottomMat);
        trackMesh.position.set((p1.x + p2.x) / 2, (p1.y + p2.y) / 2, zPos);
        trackMesh.rotation.z = angle;
        trackMesh.receiveShadow = true;
        masterBoardGroup.add(trackMesh);

        // Rounded track joints/caps to eliminate gaps at 45-degree bends
        const capGeo = new THREE.CylinderGeometry(width / 2, width / 2, 0.035, 12);
        const cap1 = new THREE.Mesh(capGeo, isTop ? copperTopMat : copperBottomMat);
        cap1.rotation.x = Math.PI / 2;
        cap1.position.set(p1.x, p1.y, zPos);
        cap1.receiveShadow = true;
        masterBoardGroup.add(cap1);

        const cap2 = new THREE.Mesh(capGeo, isTop ? copperTopMat : copperBottomMat);
        cap2.rotation.x = Math.PI / 2;
        cap2.position.set(p2.x, p2.y, zPos);
        cap2.receiveShadow = true;
        masterBoardGroup.add(cap2);
      });
    }

    // -------------------------------------------------------------
    // 7b. Render Copper Pour Zones (F.Cu and B.Cu)
    // -------------------------------------------------------------
    if (showCopper && pcb.zones && pcb.zones.length > 0) {
      pcb.zones.forEach((zone) => {
        if (zone.isFilled === false) return;
        if (!zone.points || zone.points.length < 3) return;

        const isTop = zone.layer !== 'B.Cu';
        const zoneShape = new THREE.Shape();
        const zp0 = pcbTo3D(zone.points[0].x, zone.points[0].y);
        zoneShape.moveTo(zp0.x, zp0.y);
        for (let i = 1; i < zone.points.length; i++) {
          const zp = pcbTo3D(zone.points[i].x, zone.points[i].y);
          zoneShape.lineTo(zp.x, zp.y);
        }
        zoneShape.closePath();

        // Punch through mounting holes from Edge.Cuts with clearance
        if (pcb.graphics) {
          pcb.graphics.forEach((g) => {
            if (g.layer === 'Edge.Cuts' && g.type === 'circle' && Number.isFinite(g.x) && Number.isFinite(g.y) && Number.isFinite(g.radius) && g.radius! > 0) {
              const hp = pcbTo3D(g.x!, g.y!);
              const holePath = new THREE.Path();
              holePath.absarc(hp.x, hp.y, g.radius! + (zone.clearance || 0.3), 0, Math.PI * 2, true);
              zoneShape.holes.push(holePath);
            }
          });
        }

        const zoneThickness = 0.025;
        const zoneGeo = new THREE.ExtrudeGeometry(zoneShape, {
          depth: zoneThickness,
          bevelEnabled: false,
          steps: 1,
        });

        const zOffset = isTop
          ? boardThickness / 2 + 0.005
          : -boardThickness / 2 - zoneThickness - 0.005;
        zoneGeo.translate(0, 0, zOffset);

        const zoneMesh = new THREE.Mesh(zoneGeo, isTop ? copperTopMat : copperBottomMat);
        zoneMesh.receiveShadow = true;
        masterBoardGroup.add(zoneMesh);
      });
    }

    // -------------------------------------------------------------
    // 8. Render Footprints, Pads, Silkscreen, and 3D Models
    // -------------------------------------------------------------
    if (pcb.footprints && pcb.footprints.length > 0) {
      pcb.footprints.forEach((fp) => {
        if (!Number.isFinite(fp.x) || !Number.isFinite(fp.y)) return;
        const fpPos = pcbTo3D(fp.x, fp.y);
        const isBottom = fp.layer === 'B.Cu';
        const fpZ = isBottom ? -boardThickness / 2 : boardThickness / 2;
        const rotDeg = Number.isFinite(fp.rotation) ? fp.rotation : 0;
        const rotRad = (rotDeg * Math.PI) / 180;

        const fpGroup = new THREE.Group();
        fpGroup.position.set(fpPos.x, fpPos.y, fpZ);
        // Note: Y is inverted in 3D, so rotation direction is inverted (-rotRad)
        fpGroup.rotation.z = -rotRad;
        if (isBottom) {
          fpGroup.rotation.x = Math.PI; // Flip for bottom components
        }

        // --- Render Pads ---
        let maxLocalY = 1.5;
        if (fp.pads && fp.pads.length > 0) {
          let calculatedMaxY = -Infinity;
          fp.pads.forEach((pad) => {
            if (!Number.isFinite(pad.x) || !Number.isFinite(pad.y)) return;
            const padX = pad.x;
            const padY = -pad.y; // Invert local Y
            const padW = Number.isFinite(pad.width) && pad.width > 0 ? pad.width : 1.0;
            const padH = Number.isFinite(pad.height) && pad.height > 0 ? pad.height : 1.0;
            calculatedMaxY = Math.max(calculatedMaxY, padY + padH / 2);

            const isTHT = pad.type === 'through_hole';
            const padMat = isTHT ? tinFinishMat : goldFinishMat;

            if (isTHT) {
              // Through-hole pad: Top annular ring + Bottom ring + Barrel + Drill hole
              const drill = Number.isFinite(pad.drillDiameter) && pad.drillDiameter! > 0
                ? pad.drillDiameter!
                : Math.min(padW, padH) * 0.5;

              // Top & Bottom Annular Copper Rings
              const ringGeo = new THREE.RingGeometry(drill / 2, Math.min(padW, padH) / 2, 16);
              const topRing = new THREE.Mesh(ringGeo, padMat);
              topRing.position.set(padX, padY, 0.022);
              topRing.receiveShadow = true;
              fpGroup.add(topRing);

              const btmRing = new THREE.Mesh(ringGeo, padMat);
              btmRing.position.set(padX, padY, -boardThickness - 0.022);
              btmRing.rotation.x = Math.PI;
              btmRing.receiveShadow = true;
              fpGroup.add(btmRing);

              // Plated Tube Barrel
              const barrelGeo = new THREE.CylinderGeometry(drill / 2 + 0.02, drill / 2 + 0.02, boardThickness + 0.04, 16, 1, true);
              const barrel = new THREE.Mesh(barrelGeo, padMat);
              barrel.rotation.x = Math.PI / 2;
              barrel.position.set(padX, padY, -boardThickness / 2);
              fpGroup.add(barrel);

              // Dark Drill Hole Core
              const holeGeo = new THREE.CylinderGeometry(drill / 2 - 0.005, drill / 2 - 0.005, boardThickness + 0.06, 12);
              const hole = new THREE.Mesh(holeGeo, holeInteriorDarkMat);
              hole.rotation.x = Math.PI / 2;
              hole.position.set(padX, padY, -boardThickness / 2);
              fpGroup.add(hole);
            } else {
              // Surface Mount Pad (SMD)
              if (pad.shape === 'circle') {
                const padGeo = new THREE.CylinderGeometry(padW / 2, padW / 2, 0.035, 16);
                const padMesh = new THREE.Mesh(padGeo, padMat);
                padMesh.rotation.x = Math.PI / 2;
                padMesh.position.set(padX, padY, 0.02);
                padMesh.castShadow = true;
                padMesh.receiveShadow = true;
                fpGroup.add(padMesh);
              } else {
                const padGeo = new THREE.BoxGeometry(padW, padH, 0.035);
                const padMesh = new THREE.Mesh(padGeo, padMat);
                padMesh.position.set(padX, padY, 0.02);
                padMesh.castShadow = true;
                padMesh.receiveShadow = true;
                fpGroup.add(padMesh);
              }
            }
          });
          if (Number.isFinite(calculatedMaxY)) {
            maxLocalY = calculatedMaxY;
          }
        }

        // --- Render Silkscreen Graphic Outlines ---
        if (showSilkscreen && fp.shapes && fp.shapes.length > 0) {
          fp.shapes.forEach((shape) => {
            if (shape.type === 'rect' && Number.isFinite(shape.width) && Number.isFinite(shape.height)) {
              const sw = shape.width!;
              const sh = shape.height!;
              const sx = Number.isFinite(shape.x) ? shape.x! : 0;
              const sy = Number.isFinite(shape.y) ? -shape.y! : 0;
              const stroke = Number.isFinite(shape.strokeWidth) ? shape.strokeWidth! : 0.15;

              // Border outline using 4 line strips
              const topBar = new THREE.Mesh(new THREE.BoxGeometry(sw, stroke, 0.02), silkscreenWhiteMat);
              topBar.position.set(sx, sy + sh / 2, 0.038);
              fpGroup.add(topBar);

              const btmBar = new THREE.Mesh(new THREE.BoxGeometry(sw, stroke, 0.02), silkscreenWhiteMat);
              btmBar.position.set(sx, sy - sh / 2, 0.038);
              fpGroup.add(btmBar);

              const leftBar = new THREE.Mesh(new THREE.BoxGeometry(stroke, sh, 0.02), silkscreenWhiteMat);
              leftBar.position.set(sx - sw / 2, sy, 0.038);
              fpGroup.add(leftBar);

              const rightBar = new THREE.Mesh(new THREE.BoxGeometry(stroke, sh, 0.02), silkscreenWhiteMat);
              rightBar.position.set(sx + sw / 2, sy, 0.038);
              fpGroup.add(rightBar);
            } else if (shape.type === 'circle' && Number.isFinite(shape.radius)) {
              const r = shape.radius!;
              const sx = Number.isFinite(shape.x) ? shape.x! : 0;
              const sy = Number.isFinite(shape.y) ? -shape.y! : 0;
              const dotGeo = new THREE.CircleGeometry(r, 16);
              const dotMesh = new THREE.Mesh(dotGeo, silkscreenWhiteMat);
              dotMesh.position.set(sx, sy, 0.038);
              fpGroup.add(dotMesh);
            }
          });
        }

        // --- Render Crisp Silkscreen Reference Text (e.g. R1, C1, U1, J1, D1) ---
        if (showSilkscreen && fp.reference) {
          const textMesh = createSilkscreenTextMesh(fp.reference, 0.85);
          if (textMesh) {
            textMesh.position.set(0, maxLocalY + 0.85, 0.038);
            fpGroup.add(textMesh);
          }
        }

        // --- Render 3D Component Body (Official KiCad 3D Models) ---
        if (showComponents) {
          const resolved = kicad3DModelResolver.resolve3DModel(fp.model3D, fp.footprintDefId, fp.reference, fp);
          if (resolved.status === 'resolved' && resolved.buildGeometry) {
            const compBodyGroup = resolved.buildGeometry({
              icMat: icPlasticBlackMat,
              metalMat: metallicShieldMat,
              tinMat: tinFinishMat,
              goldMat: goldFinishMat,
              silkMat: silkscreenWhiteMat,
              ceramicMat: new THREE.MeshStandardMaterial({
                color: 0xb45309,
                roughness: 0.35,
                metalness: 0.05,
              }),
            });

            // Apply KiCad footprint 3D transform (offset, scale, rotation)
            compBodyGroup.position.set(
              resolved.transform.offset.x,
              -resolved.transform.offset.y, // Y inverted in 3D canvas
              resolved.transform.offset.z
            );
            compBodyGroup.rotation.set(
              resolved.transform.rotation.x,
              resolved.transform.rotation.y,
              resolved.transform.rotation.z
            );
            compBodyGroup.scale.set(
              resolved.transform.scale.x,
              resolved.transform.scale.y,
              resolved.transform.scale.z
            );

            compBodyGroup.traverse((child) => {
              if ((child as THREE.Mesh).isMesh) {
                child.castShadow = true;
                child.receiveShadow = true;
              }
            });
            fpGroup.add(compBodyGroup);
          } else if (resolved.status === 'source_available') {
            // Source Available / Model Missing State
            // STRICT EDA QUALITY: Do NOT invent fake geometry or random shapes.
            // Display distinct cyan dashed boundary and "Source" indicator badge
            const srcGroup = buildSourceAvailableModelIndicator(fp);
            fpGroup.add(srcGroup);
          } else if (resolved.status === 'validation_error') {
            // Pre-Render Validation Error State
            const errGroup = buildValidationErrorIndicator(fp);
            fpGroup.add(errGroup);
          } else {
            // Unresolved 3D Model State:
            // STRICT EDA QUALITY: Do NOT invent fake geometry or random shapes.
            // Display clean courtyard boundary outline and subtle "No 3D Model" indicator
            const unresGroup = buildUnresolvedModelIndicator(fp);
            fpGroup.add(unresGroup);
          }
        }

        masterBoardGroup.add(fpGroup);
      });
    }

    // -------------------------------------------------------------
    // 9. Interactive Mouse / Touch Orbit & Pan Controls
    // -------------------------------------------------------------
    let isDragging = false;
    let isPanning = false;
    let prevMouseX = 0;
    let prevMouseY = 0;

    const onMouseDown = (e: MouseEvent) => {
      if (e.button === 0 && !e.shiftKey) {
        isDragging = true;
      }
      if (e.button === 1 || e.button === 2 || (e.button === 0 && e.shiftKey)) {
        isPanning = true;
        if (e.button === 1) e.preventDefault();
      }
      prevMouseX = e.clientX;
      prevMouseY = e.clientY;
    };

    const onMouseMove = (e: MouseEvent) => {
      const dx = e.clientX - prevMouseX;
      const dy = e.clientY - prevMouseY;
      prevMouseX = e.clientX;
      prevMouseY = e.clientY;

      const st = orbitStateRef.current;
      if (isDragging && !isPanning) {
        st.targetRotZ += dx * 0.008;
        st.targetRotX += dy * 0.008;
        st.targetRotX = Math.max(0.02, Math.min(Math.PI - 0.02, st.targetRotX));
      } else if (isPanning) {
        const panSpeed = st.zoomDist * 0.0012;
        st.panX -= dx * panSpeed;
        st.panY += dy * panSpeed;
      }
    };

    const onMouseUp = () => {
      isDragging = false;
      isPanning = false;
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const st = orbitStateRef.current;
      const zoomFactor = e.deltaY * 0.0015;
      st.zoomDist = Math.max(st.minDist, Math.min(st.maxDist, st.zoomDist * (1 + zoomFactor)));
    };

    const canvasDom = renderer.domElement;
    canvasDom.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    canvasDom.addEventListener('wheel', onWheel, { passive: false });
    canvasDom.addEventListener('contextmenu', (e) => e.preventDefault());

    // -------------------------------------------------------------
    // 10. Animation Render Loop
    // -------------------------------------------------------------
    const animate = () => {
      animFrameRef.current = requestAnimationFrame(animate);

      const st = orbitStateRef.current;
      // Spherical coordinate system around board center target (panX, panY, 0)
      const cx = st.panX + st.zoomDist * Math.sin(st.targetRotX) * Math.sin(st.targetRotZ);
      const cy = st.panY - st.zoomDist * Math.sin(st.targetRotX) * Math.cos(st.targetRotZ);
      const cz = st.zoomDist * Math.cos(st.targetRotX);

      camera.position.set(cx, cy, cz);
      camera.lookAt(st.panX, st.panY, 0);

      renderer.render(scene, camera);
    };
    animate();

    // Auto fit camera view once at startup
    fitBoardView();

    // -------------------------------------------------------------
    // 11. Cleanup and Safe Resource Disposal
    // -------------------------------------------------------------
    return () => {
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
      canvasDom.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      canvasDom.removeEventListener('wheel', onWheel);

      // Recursive disposal of geometries and materials to avoid memory leaks
      resizeObserver.disconnect();
      masterBoardGroup.traverse((obj) => {
        if ((obj as THREE.Mesh).geometry) {
          (obj as THREE.Mesh).geometry.dispose();
        }
        if ((obj as THREE.Mesh).material) {
          const mat = (obj as THREE.Mesh).material;
          if (Array.isArray(mat)) {
            mat.forEach((m) => {
              if ((m as THREE.MeshBasicMaterial).map) (m as THREE.MeshBasicMaterial).map!.dispose();
              m.dispose();
            });
          } else {
            if ((mat as THREE.MeshBasicMaterial).map) (mat as THREE.MeshBasicMaterial).map!.dispose();
            mat.dispose();
          }
        }
      });

      renderer.dispose();
    };
  }, [project, soldermaskColor, showComponents, showSilkscreen, showCopper, isTransparent, theme, fitBoardView]);

  const modelStats = useMemo(() => {
    let rendered = 0;
    let sourceOnly = 0;
    let missing = 0;
    (project.pcb.footprints || []).forEach((fp) => {
      const res = kicad3DModelResolver.resolve3DModel(fp.model3D, fp.footprintDefId, fp.reference, fp);
      if (res.status === 'resolved') {
        rendered++;
      } else if (res.status === 'source_available') {
        sourceOnly++;
      } else {
        missing++;
      }
    });
    return { rendered, sourceOnly, missing };
  }, [project.pcb.footprints]);

  return (
    <div className="relative w-full h-full bg-cad-bg flex flex-col select-none overflow-hidden font-sans min-w-0 min-h-0">
      {/* 3D Top CAD Control Toolbar */}
      <header className="h-8 bg-cad-panel border-b border-cad-border px-2.5 flex items-center justify-between z-10 shrink-0 text-xs min-w-0 overflow-x-auto no-scrollbar">
        <div className="flex items-center space-x-2 shrink-0">
          <span className="font-semibold text-cad-textHeading flex items-center gap-1.5">
            <Box size={14} className="text-blue-500 dark:text-blue-400" />
            3D Board Viewer
          </span>

          <div className="h-3.5 w-px bg-cad-border mx-0.5" />

          {/* Soldermask Color Selector */}
          <div className="flex items-center space-x-1.5">
            <span className="text-[11px] text-cad-textMuted mr-0.5">Mask:</span>
            {[
              { name: 'KiCad Green', color: '#15803d' },
              { name: 'Matte Black', color: '#18181b' },
              { name: 'Royal Blue', color: '#1d4ed8' },
              { name: 'Signal Red', color: '#b91c1c' },
              { name: 'OSH Purple', color: '#6b21a8' },
              { name: 'Studio White', color: '#e2e8f0' },
            ].map((c) => (
              <button
                key={c.name}
                title={c.name}
                onClick={() => setSoldermaskColor(c.color)}
                className={`w-3.5 h-3.5 rounded-xs border transition-all ${
                  soldermaskColor === c.color ? 'border-blue-500 ring-2 ring-blue-500/40 scale-105' : 'border-cad-border opacity-75 hover:opacity-100'
                }`}
                style={{ backgroundColor: c.color }}
              />
            ))}
          </div>

          <div className="h-3.5 w-px bg-cad-border mx-0.5" />

          {/* Layer Visibility Toggles */}
          <button
            onClick={() => setShowComponents(!showComponents)}
            className={`px-2 py-0.5 rounded-xs text-[11px] font-medium flex items-center gap-1 transition-colors duration-fast ${
              showComponents ? 'bg-blue-600/15 text-blue-600 dark:text-blue-400 border border-blue-500/30 font-semibold' : 'bg-cad-subpanel text-cad-textMuted border border-cad-border hover:text-cad-text'
            }`}
          >
            {showComponents ? <Eye size={12} /> : <EyeOff size={12} />}
            Components
          </button>

          <button
            onClick={() => setShowSilkscreen(!showSilkscreen)}
            className={`px-2 py-0.5 rounded-xs text-[11px] font-medium flex items-center gap-1 transition-colors duration-fast ${
              showSilkscreen ? 'bg-blue-600/15 text-blue-600 dark:text-blue-400 border border-blue-500/30 font-semibold' : 'bg-cad-subpanel text-cad-textMuted border border-cad-border hover:text-cad-text'
            }`}
          >
            <Layers size={12} />
            Silkscreen
          </button>

          <button
            onClick={() => setShowCopper(!showCopper)}
            className={`px-2 py-0.5 rounded-xs text-[11px] font-medium flex items-center gap-1 transition-colors duration-fast ${
              showCopper ? 'bg-blue-600/15 text-blue-600 dark:text-blue-400 border border-blue-500/30 font-semibold' : 'bg-cad-subpanel text-cad-textMuted border border-cad-border hover:text-cad-text'
            }`}
          >
            <Layers size={12} />
            Copper
          </button>

          <button
            onClick={() => setIsTransparent(!isTransparent)}
            className={`px-2 py-0.5 rounded-xs text-[11px] font-medium flex items-center gap-1 transition-colors duration-fast ${
              isTransparent ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30 font-semibold' : 'bg-cad-subpanel text-cad-textMuted border border-cad-border hover:text-cad-text'
            }`}
          >
            <Layers size={12} />
            X-Ray
          </button>
        </div>

        {/* Camera Preset Quick Actions */}
        <div className="flex items-center space-x-1.5 text-[11px] text-cad-textMuted shrink-0 ml-2">
          <button
            onClick={setTopView}
            className="px-2 py-0.5 bg-cad-subpanel hover:bg-cad-surfaceHover text-cad-text rounded-xs border border-cad-border transition-colors duration-fast"
            title="View Top Surface"
          >
            Top
          </button>
          <button
            onClick={setBottomView}
            className="px-2 py-0.5 bg-cad-subpanel hover:bg-cad-surfaceHover text-cad-text rounded-xs border border-cad-border transition-colors duration-fast"
            title="View Bottom Surface"
          >
            Bottom
          </button>
          <button
            onClick={fitBoardView}
            className="px-2 py-0.5 bg-blue-600 hover:bg-blue-500 text-white rounded-xs font-medium flex items-center gap-1 shadow-xs transition-colors duration-fast"
            title="Re-fit Isometric Board View"
          >
            <Compass size={12} />
            Fit Board
          </button>
        </div>
      </header>

      {/* 3D Canvas Container */}
      <main className="flex-1 w-full h-full relative cursor-grab active:cursor-grabbing min-w-0 min-h-0 overflow-hidden">
        <div ref={containerRef} className="w-full h-full min-w-0 min-h-0 block" />
      </main>

      {/* Bottom Controls Info Banner */}
      <footer className="h-6 bg-cad-header border-t border-cad-border px-3 flex items-center justify-between text-[10px] text-cad-textMuted font-mono select-none shrink-0 min-w-0 overflow-x-auto no-scrollbar">
        <div className="flex items-center space-x-3 shrink-0">
          <span>Dimensions: {project.pcb.boardOutline.length >= 3 ? `${Math.round(Math.max(10, Math.max(...project.pcb.boardOutline.map(p=>p.x)) - Math.min(...project.pcb.boardOutline.map(p=>p.x))))}×${Math.round(Math.max(10, Math.max(...project.pcb.boardOutline.map(p=>p.y)) - Math.min(...project.pcb.boardOutline.map(p=>p.y))))}mm` : 'Auto'}</span>
          <span>Thickness: {project.pcb.boardThickness || 1.6}mm</span>
          <span className="text-blue-500 dark:text-blue-400 font-medium">
            3D Models: {modelStats.rendered} Rendered, {modelStats.sourceOnly} Source Only, {modelStats.missing} Missing
          </span>
        </div>
        <div className="flex items-center space-x-3 shrink-0 ml-4">
          <span>Left-Drag: Rotate</span>
          <span>Middle/Right-Drag: Pan</span>
          <span>Wheel: Zoom</span>
        </div>
      </footer>
    </div>
  );
};

// ============================================================================
// UNRESOLVED 3D MODEL INDICATOR (Clean Courtyard Envelope — No Fake Geometry)
// ============================================================================

function buildUnresolvedModelIndicator(fp: PCBFootprintInstance): THREE.Group {
  const group = new THREE.Group();
  let minX = -1.5, maxX = 1.5, minY = -1.5, maxY = 1.5;

  if (fp.courtyard && Number.isFinite(fp.courtyard.minX) && Number.isFinite(fp.courtyard.maxX)) {
    minX = fp.courtyard.minX;
    maxX = fp.courtyard.maxX;
    minY = fp.courtyard.minY;
    maxY = fp.courtyard.maxY;
  } else if (fp.pads && fp.pads.length > 0) {
    minX = Math.min(...fp.pads.map((p) => p.x - p.width / 2 - 0.3));
    maxX = Math.max(...fp.pads.map((p) => p.x + p.width / 2 + 0.3));
    minY = Math.min(...fp.pads.map((p) => p.y - p.height / 2 - 0.3));
    maxY = Math.max(...fp.pads.map((p) => p.y + p.height / 2 + 0.3));
  }

  const w = Math.max(1.8, maxX - minX);
  const h = Math.max(1.8, maxY - minY);
  const cx = (minX + maxX) / 2;
  const cy = -(minY + maxY) / 2;

  // Thin dashed boundary envelope on courtyard plane
  const boundaryMat = new THREE.LineDashedMaterial({
    color: 0xf59e0b, // Amber indicator
    dashSize: 0.4,
    gapSize: 0.25,
    depthWrite: false,
    transparent: true,
    opacity: 0.85,
  });

  const points = [
    new THREE.Vector3(cx - w / 2, cy - h / 2, 0.04),
    new THREE.Vector3(cx + w / 2, cy - h / 2, 0.04),
    new THREE.Vector3(cx + w / 2, cy + h / 2, 0.04),
    new THREE.Vector3(cx - w / 2, cy + h / 2, 0.04),
    new THREE.Vector3(cx - w / 2, cy - h / 2, 0.04),
  ];

  const lineGeo = new THREE.BufferGeometry().setFromPoints(points);
  const line = new THREE.Line(lineGeo, boundaryMat);
  line.computeLineDistances();
  group.add(line);

  // Subtle "No 3D Model" indicator text
  const no3dText = createSilkscreenTextMesh('No 3D', Math.min(0.65, Math.max(0.35, h * 0.25)));
  if (no3dText) {
    no3dText.position.set(cx, cy, 0.042);
    group.add(no3dText);
  }

  return group;
}

function buildSourceAvailableModelIndicator(fp: PCBFootprintInstance): THREE.Group {
  const group = new THREE.Group();
  let minX = -1.5, maxX = 1.5, minY = -1.5, maxY = 1.5;

  if (fp.courtyard && Number.isFinite(fp.courtyard.minX) && Number.isFinite(fp.courtyard.maxX)) {
    minX = fp.courtyard.minX;
    maxX = fp.courtyard.maxX;
    minY = fp.courtyard.minY;
    maxY = fp.courtyard.maxY;
  } else if (fp.pads && fp.pads.length > 0) {
    minX = Math.min(...fp.pads.map((p) => p.x - p.width / 2 - 0.3));
    maxX = Math.max(...fp.pads.map((p) => p.x + p.width / 2 + 0.3));
    minY = Math.min(...fp.pads.map((p) => p.y - p.height / 2 - 0.3));
    maxY = Math.max(...fp.pads.map((p) => p.y + p.height / 2 + 0.3));
  }

  const w = Math.max(1.8, maxX - minX);
  const h = Math.max(1.8, maxY - minY);
  const cx = (minX + maxX) / 2;
  const cy = -(minY + maxY) / 2;

  // Distinct Cyan Dashed Boundary for Source Available / Model Missing
  const boundaryMat = new THREE.LineDashedMaterial({
    color: 0x06b6d4, // Cyan indicator
    dashSize: 0.4,
    gapSize: 0.25,
    depthWrite: false,
    transparent: true,
    opacity: 0.9,
  });

  const points = [
    new THREE.Vector3(cx - w / 2, cy - h / 2, 0.04),
    new THREE.Vector3(cx + w / 2, cy - h / 2, 0.04),
    new THREE.Vector3(cx + w / 2, cy + h / 2, 0.04),
    new THREE.Vector3(cx - w / 2, cy + h / 2, 0.04),
    new THREE.Vector3(cx - w / 2, cy - h / 2, 0.04),
  ];

  const lineGeo = new THREE.BufferGeometry().setFromPoints(points);
  const line = new THREE.Line(lineGeo, boundaryMat);
  line.computeLineDistances();
  group.add(line);

  // Subtle "Source" indicator text
  const srcText = createSilkscreenTextMesh('Source', Math.min(0.65, Math.max(0.35, h * 0.25)));
  if (srcText) {
    srcText.position.set(cx, cy, 0.042);
    group.add(srcText);
  }

  return group;
}

function buildValidationErrorIndicator(fp: PCBFootprintInstance): THREE.Group {
  const group = new THREE.Group();
  let minX = -1.5, maxX = 1.5, minY = -1.5, maxY = 1.5;

  if (fp.courtyard && Number.isFinite(fp.courtyard.minX) && Number.isFinite(fp.courtyard.maxX)) {
    minX = fp.courtyard.minX;
    maxX = fp.courtyard.maxX;
    minY = fp.courtyard.minY;
    maxY = fp.courtyard.maxY;
  } else if (fp.pads && fp.pads.length > 0) {
    minX = Math.min(...fp.pads.map((p) => p.x - p.width / 2 - 0.3));
    maxX = Math.max(...fp.pads.map((p) => p.x + p.width / 2 + 0.3));
    minY = Math.min(...fp.pads.map((p) => p.y - p.height / 2 - 0.3));
    maxY = Math.max(...fp.pads.map((p) => p.y + p.height / 2 + 0.3));
  }

  const w = Math.max(1.8, maxX - minX);
  const h = Math.max(1.8, maxY - minY);
  const cx = (minX + maxX) / 2;
  const cy = -(minY + maxY) / 2;

  // Red Alert Dashed Boundary for Validation Errors
  const boundaryMat = new THREE.LineDashedMaterial({
    color: 0xef4444, // Red alert
    dashSize: 0.3,
    gapSize: 0.2,
    depthWrite: false,
    transparent: true,
    opacity: 0.95,
  });

  const points = [
    new THREE.Vector3(cx - w / 2, cy - h / 2, 0.04),
    new THREE.Vector3(cx + w / 2, cy - h / 2, 0.04),
    new THREE.Vector3(cx + w / 2, cy + h / 2, 0.04),
    new THREE.Vector3(cx - w / 2, cy + h / 2, 0.04),
    new THREE.Vector3(cx - w / 2, cy - h / 2, 0.04),
  ];

  const lineGeo = new THREE.BufferGeometry().setFromPoints(points);
  const line = new THREE.Line(lineGeo, boundaryMat);
  line.computeLineDistances();
  group.add(line);

  // Subtle "ERR" indicator text
  const errText = createSilkscreenTextMesh('ERR', Math.min(0.65, Math.max(0.35, h * 0.25)));
  if (errText) {
    errText.position.set(cx, cy, 0.042);
    group.add(errText);
  }

  return group;
}
