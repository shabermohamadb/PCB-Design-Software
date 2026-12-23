/**
 * FLOZ ECA - 3D view of the board
 *
 * The picture is only drawn again when something changes, and an edit of the board never moves the
 * camera.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Box, Compass, Eye, EyeOff, Layers, RotateCcw } from 'lucide-react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { MASK_COLORS } from '@core/pcb/boardColors';
import { PCBData } from '@core/types';
import { AppThemeId, getCanvasColors } from '../../theme/themeManager';
import { BoardGeometry, buildBoardGeometry, disposeBoardGeometry } from './boardGeometry';
import { bodyGeometry, bodyOutline, courtyardBox, loadModel, modelMatrix, partMatrix, resolveModel } from './parts';

interface Props {
  pcb: PCBData;
  theme?: AppThemeId;
  onMaskColorChange?: (color: string) => void;
}

type Toggle = 'components' | 'silkscreen' | 'mask' | 'copper' | 'xray';
type ViewName = 'fit' | 'top' | 'bottom';

const LAMINATE = '#6f6941';
const FLEX = '#c2791b';
const FINISH = '#d9a441';
const FIELD_OF_VIEW = 35;
/** Near vertical, because the camera cannot turn around the vertical axis when it looks along it */
const ALMOST = 0.001;

interface Stage {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  materials: Record<'body' | 'copper' | 'mask' | 'silkscreen', THREE.MeshStandardMaterial>;
  render: () => void;
}

/** Everything that lasts as long as the view is open */
function createStage(container: HTMLElement, onLost: () => void): { stage: Stage; dispose: () => void } {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.domElement.setAttribute('aria-label', '3D view of the board');
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const generator = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const environment = generator.fromScene(room, 0.04);
  room.dispose();
  generator.dispose();
  scene.environment = environment.texture;
  scene.environmentIntensity = 0.55;
  scene.environmentRotation.x = Math.PI / 2;
  const lights = [
    [60, -80, 140, 1.5],
    [-80, 70, -120, 1.1],
  ] as const;
  lights.forEach(([x, y, z, strength]) => {
    const light = new THREE.DirectionalLight('#ffffff', strength);
    light.position.set(x, y, z);
    scene.add(light);
  });

  const camera = new THREE.PerspectiveCamera(FIELD_OF_VIEW, 1, 1, 2000);
  camera.up.set(0, 0, 1);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.PAN };
  controls.zoomToCursor = true;

  let frame = 0;
  const render = () => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const distance = camera.position.distanceTo(controls.target);
      camera.near = distance / 50;
      camera.far = distance * 20;
      camera.updateProjectionMatrix();
      renderer.render(scene, camera);
    });
  };
  controls.addEventListener('change', render);

  const resize = new ResizeObserver(() => {
    const { clientWidth: width, clientHeight: height } = container;
    if (width === 0 || height === 0) return;
    renderer.setSize(width, height);
    camera.aspect = width / height;
    render();
  });
  resize.observe(container);

  const lost = (e: Event) => {
    e.preventDefault();
    onLost();
  };
  renderer.domElement.addEventListener('webglcontextlost', lost);

  const surface = (options: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, ...options });
  const materials = {
    body: surface({ color: LAMINATE, roughness: 0.85 }),
    copper: surface({ color: FINISH, roughness: 0.35, metalness: 0.85 }),
    mask: surface({ transparent: true, roughness: 0.35 }),
    silkscreen: surface({ color: '#ffffff', roughness: 0.8 }),
  };

  return {
    stage: { renderer, scene, camera, controls, materials, render },
    dispose: () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      renderer.domElement.removeEventListener('webglcontextlost', lost);
      controls.dispose();
      environment.dispose();
      Object.values(materials).forEach((m) => m.dispose());
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    },
  };
}

function lookAt({ camera, controls, render }: Stage, board: BoardGeometry, view: ViewName) {
  const direction = { fit: new THREE.Vector3(0.35, -0.75, 0.85), top: new THREE.Vector3(0, -ALMOST, 1), bottom: new THREE.Vector3(0, ALMOST, -1) }[view].normalize();
  // Nearest distance from which every corner of the board, with room for tall parts, is in the picture
  const right = new THREE.Vector3().crossVectors(camera.up, direction).normalize();
  const up = new THREE.Vector3().crossVectors(direction, right);
  const slope = Math.tan((FIELD_OF_VIEW * Math.PI) / 360);
  let distance = 8;
  [-0.5, 0.5].forEach((x) =>
    [-0.5, 0.5].forEach((y) =>
      [-board.thickness, 8].forEach((z) => {
        const corner = new THREE.Vector3(x * board.size.width, y * board.size.height, view === 'fit' ? z : 0);
        const across = Math.max(Math.abs(corner.dot(up)), Math.abs(corner.dot(right)) / Math.max(camera.aspect, 0.2));
        distance = Math.max(distance, (across * 1.08) / slope + corner.dot(direction));
      })
    )
  );
  controls.minDistance = Math.min(3, distance / 10);
  controls.maxDistance = distance * 8;
  controls.target.set(0, 0, 0);
  camera.position.copy(direction.multiplyScalar(distance));
  controls.update();
  render();
}

/** Building a large board takes seconds, so the message is put on the screen first */
export const Board3DViewer: React.FC<Props> = (props) => {
  const [painted, setPainted] = useState(false);
  useEffect(() => {
    let timer = 0;
    const frame = requestAnimationFrame(() => (timer = window.setTimeout(() => setPainted(true))));
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, []);
  if (painted) return <BoardStage {...props} />;
  return (
    <div role="status" className="h-full grid place-items-center text-xs text-cad-textMuted">
      Building the 3D board…
    </div>
  );
};

const BoardStage: React.FC<Props> = ({ pcb, theme = 'dark', onMaskColorChange }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState<Stage | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [show, setShow] = useState<Record<Toggle, boolean>>({ components: true, silkscreen: true, mask: true, copper: true, xray: false });
  const [unreadable, setUnreadable] = useState<string[]>([]);
  const placed = useRef(false);

  const maskColor = pcb.solderMaskColor || MASK_COLORS[0].color;
  const flexible = pcb.stackup?.some((l) => l.isFlex) ?? false;

  useEffect(() => {
    if (!containerRef.current) return;
    try {
      const { stage: next, dispose } = createStage(containerRef.current, () => setFailure('The graphics driver stopped the 3D view.'));
      setStage(next);
      setFailure(null);
      placed.current = false;
      return () => {
        setStage(null);
        dispose();
      };
    } catch (error) {
      console.error('The 3D view could not start', error);
      containerRef.current.replaceChildren();
      setFailure('This device or browser cannot show 3D graphics (WebGL is not available).');
    }
  }, [attempt]);

  // ----- Board -----

  const built = useMemo(() => {
    try {
      return { board: buildBoardGeometry(pcb), error: null };
    } catch (error) {
      console.error('The board could not be drawn in 3D', error);
      return { board: null, error: 'The board could not be drawn in 3D. Run the DRC to find invalid shapes.' };
    }
  }, [pcb]);
  const { board } = built;
  useEffect(() => () => void (board && disposeBoardGeometry(board)), [board]);

  useEffect(() => {
    if (!stage || !board) return;
    const group = new THREE.Group();
    const add = (geometry: THREE.BufferGeometry, material: THREE.Material, visible: boolean, order = 0) => {
      if (!visible) return;
      const mesh = new THREE.Mesh(geometry, material);
      mesh.renderOrder = order;
      group.add(mesh);
    };
    add(board.body, stage.materials.body, true, show.xray ? 1 : 0);
    add(board.barrels, stage.materials.copper, show.copper);
    add(board.viaBarrels, stage.materials.copper, show.copper && show.xray);
    board.copper.forEach((geometry, layer) => add(geometry, stage.materials.copper, show.copper && (show.xray || layer === 'F.Cu' || layer === 'B.Cu')));
    (['top', 'bottom'] as const).forEach((side) => {
      add(board.mask[side], stage.materials.mask, show.mask, 2);
      add(board.silkscreen[side], stage.materials.silkscreen, show.silkscreen, 3);
    });
    stage.scene.add(group);
    stage.render();
    return () => {
      stage.scene.remove(group);
    };
  }, [stage, board, show]);

  useEffect(() => {
    if (!stage) return;
    const { body, mask, silkscreen } = stage.materials;
    body.color.set(flexible ? FLEX : LAMINATE);
    body.transparent = show.xray;
    body.opacity = show.xray ? 0.18 : 1;
    body.depthWrite = !show.xray;
    body.needsUpdate = true;
    mask.color.set(maskColor);
    mask.opacity = show.xray ? 0.25 : 0.8;
    mask.depthWrite = !show.xray;
    silkscreen.color.set(pcb.silkscreenColor || '#ffffff');
    stage.scene.background = new THREE.Color(getCanvasColors(theme).canvasBg);
    stage.render();
  }, [stage, show.xray, maskColor, pcb.silkscreenColor, flexible, theme]);

  // The camera is only placed when the view opens
  useEffect(() => {
    if (!stage || !board || placed.current) return;
    placed.current = true;
    // The size of the canvas is known after the first layout
    requestAnimationFrame(() => lookAt(stage, board, 'fit'));
  }, [stage, board]);

  // ----- Parts -----

  const parts = useMemo(() => pcb.footprints.map((fp) => ({ fp, model: resolveModel(fp) })), [pcb.footprints]);
  const centerX = board?.center.x;
  const centerY = board?.center.y;
  const thickness = board?.thickness;

  useEffect(() => {
    if (!stage || centerX === undefined || centerY === undefined || thickness === undefined || !show.components) return;
    const group = new THREE.Group();
    const materials = new Map<string, THREE.Material>();
    const own: THREE.BufferGeometry[] = [];
    const failed = new Set<string>();
    let open = true;
    const material = (color: string, opacity = 1, metal = false) => {
      const key = `${color}|${opacity}|${metal}`;
      let m = materials.get(key);
      if (!m) {
        m = new THREE.MeshStandardMaterial({ color, opacity, transparent: opacity < 1, metalness: metal ? 0.75 : 0, roughness: metal ? 0.35 : 0.65, side: THREE.DoubleSide });
        materials.set(key, m);
      }
      return m;
    };
    const outlineMaterial = new THREE.LineBasicMaterial({ color: '#f59e0b' });
    materials.set('outline', outlineMaterial);

    parts.forEach(({ fp, model }) => {
      const holder = new THREE.Group();
      holder.matrixAutoUpdate = false;
      holder.matrix.copy(partMatrix(fp, { x: centerX, y: centerY }, thickness));
      group.add(holder);

      if (model.status === 'resolved' && model.modelFile) {
        const inner = new THREE.Group();
        inner.matrixAutoUpdate = false;
        inner.matrix.copy(modelMatrix(model.transform));
        holder.add(inner);
        loadModel(model.modelFile).then(
          (pieces) => {
            if (!open) return;
            pieces.forEach((p) => inner.add(new THREE.Mesh(p.geometry, material(p.color, p.opacity, p.metal))));
            stage.render();
          },
          (error) => {
            if (!open) return;
            console.error(error);
            failed.add(fp.reference);
            setUnreadable([...failed]);
          }
        );
        return;
      }
      const outline = model.status === 'simplified' ? bodyOutline(fp) : null;
      if (outline && model.bodyHeight) {
        const geometry = bodyGeometry(outline, model.bodyHeight);
        own.push(geometry);
        const metalShell = /Connector_USB/i.test(fp.footprintDefId);
        holder.add(new THREE.Mesh(geometry, metalShell ? material('#c3c6cb', 1, true) : material('#26282c')));
        return;
      }
      const c = courtyardBox(fp);
      const frame = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(c.minX, c.minY, 0.08),
        new THREE.Vector3(c.maxX, c.minY, 0.08),
        new THREE.Vector3(c.maxX, c.maxY, 0.08),
        new THREE.Vector3(c.minX, c.maxY, 0.08),
      ]);
      own.push(frame);
      holder.add(new THREE.LineLoop(frame, outlineMaterial));
    });

    setUnreadable([]);
    stage.scene.add(group);
    stage.render();
    return () => {
      open = false;
      stage.scene.remove(group);
      own.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
    };
  }, [stage, parts, centerX, centerY, thickness, show.components]);

  const counts = useMemo(() => {
    const names = (statuses: string[]) => parts.filter((p) => statuses.includes(p.model.status)).map((p) => p.fp.reference);
    return { models: names(['resolved']).length, simplified: names(['simplified']), none: names(['unresolved', 'source_available', 'validation_error']) };
  }, [parts]);

  const turn = useCallback((view: ViewName) => stage && board && lookAt(stage, board, view), [stage, board]);

  const toggle = (id: Toggle, label: string, title: string) => (
    <button
      key={id}
      type="button"
      title={title}
      aria-pressed={show[id]}
      onClick={() => setShow((s) => ({ ...s, [id]: !s[id] }))}
      className={`px-2 py-0.5 rounded-xs text-[11px] font-medium flex items-center gap-1 border transition-colors duration-fast ${
        show[id] ? 'bg-blue-600/15 text-blue-600 dark:text-blue-400 border-blue-500/30' : 'bg-cad-subpanel text-cad-textMuted border-cad-border hover:text-cad-text'
      }`}
    >
      {id === 'xray' ? <Layers size={12} /> : show[id] ? <Eye size={12} /> : <EyeOff size={12} />}
      {label}
    </button>
  );

  const viewButton = (view: ViewName, label: string, title: string) => (
    <button
      type="button"
      onClick={() => turn(view)}
      disabled={!stage || !board}
      title={title}
      className="px-2 py-0.5 bg-cad-subpanel hover:bg-cad-surfaceHover text-cad-text rounded-xs border border-cad-border flex items-center gap-1 disabled:opacity-40"
    >
      {view === 'fit' && <Compass size={12} />}
      {label}
    </button>
  );

  const message = failure ?? built.error ?? (board ? null : 'There is nothing on the board yet. Draw the board outline or place parts in the PCB editor.');

  return (
    <div className="relative w-full h-full bg-cad-bg flex flex-col select-none overflow-hidden min-w-0 min-h-0">
      <header className="bg-cad-panel border-b border-cad-border px-2.5 py-1 flex flex-wrap items-center gap-x-2 gap-y-1 shrink-0 text-xs">
        <span className="font-semibold text-cad-textHeading flex items-center gap-1.5">
          <Box size={14} className="text-blue-500 dark:text-blue-400" />
          3D Board Viewer
        </span>
        <div className="flex items-center gap-1.5" role="group" aria-label="Solder mask colour">
          <span className="text-[11px] text-cad-textMuted">Mask:</span>
          {MASK_COLORS.map((c) => (
            <button
              key={c.name}
              type="button"
              title={`${c.name} solder mask`}
              aria-label={`${c.name} solder mask`}
              aria-pressed={maskColor === c.color}
              disabled={!onMaskColorChange}
              onClick={() => maskColor !== c.color && onMaskColorChange?.(c.color)}
              className={`w-4 h-4 rounded-xs border ${maskColor === c.color ? 'border-blue-500 ring-2 ring-blue-500/40' : 'border-cad-border opacity-75 hover:opacity-100'}`}
              style={{ backgroundColor: c.color }}
            />
          ))}
        </div>
        <div className="flex items-center gap-1.5">
          {toggle('components', 'Components', 'Show the parts')}
          {toggle('silkscreen', 'Silkscreen', 'Show the printing on both sides')}
          {toggle('mask', 'Solder mask', 'Show the solder mask on both sides')}
          {toggle('copper', 'Copper', 'Show tracks, pads and copper areas')}
          {toggle('xray', 'X-Ray', 'See through the board to the inner layers')}
        </div>
        <div className="flex items-center gap-1.5 text-[11px] ml-auto">
          {viewButton('top', 'Top', 'Look at the top side')}
          {viewButton('bottom', 'Bottom', 'Look at the bottom side')}
          {viewButton('fit', 'Fit Board', 'Show the whole board from an angle')}
        </div>
      </header>

      <main className="flex-1 relative min-w-0 min-h-0 overflow-hidden">
        <div ref={containerRef} className="absolute inset-0 cursor-grab active:cursor-grabbing" onContextMenu={(e) => e.preventDefault()} />
        {message && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-cad-bg/90 text-center p-6" role="status">
            {(failure || built.error) && <AlertTriangle size={28} className="text-amber-500" />}
            <p className="text-sm text-cad-text max-w-md">{message}</p>
            {failure && (
              <button type="button" onClick={() => setAttempt((n) => n + 1)} className="px-3 py-1.5 rounded-xs bg-blue-600 hover:bg-blue-500 text-white text-xs flex items-center gap-1.5">
                <RotateCcw size={13} />
                Try again
              </button>
            )}
          </div>
        )}
        {board && !board.hasOutline && !message && (
          <p className="absolute top-2 left-2 px-2 py-1 rounded-xs bg-amber-500/15 border border-amber-500/40 text-amber-700 dark:text-amber-300 text-[11px]">
            This board has no outline yet. The area around the parts is shown.
          </p>
        )}
      </main>

      <footer className="min-h-6 bg-cad-header border-t border-cad-border px-3 py-0.5 flex flex-wrap items-center justify-between gap-x-4 text-[10px] text-cad-textMuted font-mono shrink-0">
        <div className="flex flex-wrap items-center gap-x-3">
          {board && (
            <span>
              Board: {board.size.width.toFixed(1)} × {board.size.height.toFixed(1)} × {board.thickness.toFixed(2)} mm
            </span>
          )}
          <span>KiCad models: {counts.models}</span>
          {counts.simplified.length > 0 && <span title="KiCad has no model of these parts. Their outline and height are shown.">Plain bodies: {counts.simplified.join(', ')}</span>}
          {counts.none.length > 0 && (
            <span className="text-amber-600 dark:text-amber-400" title="Only the space these parts take up is marked">
              No model: {counts.none.join(', ')}
            </span>
          )}
          {unreadable.length > 0 && <span className="text-red-600 dark:text-red-400">Model could not be loaded: {unreadable.join(', ')}</span>}
        </div>
        <span>Drag: rotate · Right drag: move · Wheel: zoom</span>
      </footer>
    </div>
  );
};
