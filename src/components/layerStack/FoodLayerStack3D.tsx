/* Live WebGL "3D Layer Stack": the dish rebuilt from its real ingredients (see recipes.ts),
 * stacked in assembly order on a gold studio pedestal. The layers lift apart with the
 * "3D Pop Layers" slider, the stack spins 360° (drag / speed controls from the parent), and each
 * callout's leader line tracks its own layer. */
import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { MenuItem } from '../../utils/deliveryLogic';
import { buildStack, disposeObject, type StackLayer } from './foodKit';
import { recipeFor } from './recipes';

export interface FoodLayerStack3DProps {
  dish: MenuItem;
  /** 0 = assembled, 1 = fully exploded */
  explode: number;
  /** 0 = stopped; 1 = normal turntable speed */
  spinSpeed: number;
  /** while the user drags, the angle (degrees) the stack should follow */
  dragAngle: number | null;
  onAngle?: (deg: number) => void;
  preset: 'hero' | 'top' | 'front';
  tilt: { x: number; y: number };
}

interface LabelItem {
  key: string;
  num: number;
  text: string;
}


interface AnchorRef {
  layer: StackLayer;
  at: THREE.Vector3;
  radius: number;
}

const ELEVATION: Record<string, number> = { hero: 0.33, top: 0.8, front: 0.08 };
const FOV = 30;
const DEG_PER_SEC = 24;

export default function FoodLayerStack3D(props: FoodLayerStack3DProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const live = useRef(props);
  live.current = props;
  const [labels, setLabels] = useState<LabelItem[]>([]);
  const [compact, setCompact] = useState<boolean>(false);
  const compactRef = useRef(false);
  const [legendOn, setLegendOn] = useState<boolean>(false);
  const legendRef = useRef(false);
  const labelEls = useRef<(HTMLDivElement | null)[]>([]);
  const lineEls = useRef<(SVGPolylineElement | null)[]>([]);
  const dotEls = useRef<(SVGCircleElement | null)[]>([]);
  const setDishRef = useRef<((dish: MenuItem) => void) | null>(null);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;

    // ---------------------------------------------------------------- renderer / scene
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.setClearColor(0x000000, 0);
    renderer.domElement.style.position = 'absolute';
    renderer.domElement.style.inset = '0';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    wrap.insertBefore(renderer.domElement, wrap.firstChild);

    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    scene.environmentIntensity = 0.42;

    const camera = new THREE.PerspectiveCamera(FOV, 1, 0.05, 200);

    scene.add(new THREE.HemisphereLight(0xfff1df, 0x2a1d14, 0.55));
    const key = new THREE.DirectionalLight(0xfff0dc, 2.7);
    key.position.set(-3.2, 6.5, 4.2);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.bias = -0.0005;
    key.shadow.normalBias = 0.02;
    key.shadow.radius = 4;
    scene.add(key, key.target);
    const rim = new THREE.DirectionalLight(0xffb066, 1.3);
    rim.position.set(3.5, 3.0, -4.5);
    scene.add(rim);
    const fill = new THREE.DirectionalLight(0xbfd6ff, 0.45);
    fill.position.set(4, 2, 3);
    scene.add(fill);

    // ---------------------------------------------------------------- turntable pedestal
    const turntable = new THREE.Group();
    scene.add(turntable);
    const pedestal = new THREE.Group();
    const pedTop = new THREE.Mesh(
      new THREE.CylinderGeometry(1, 1.05, 0.1, 96),
      new THREE.MeshPhysicalMaterial({ color: 0x141922, roughness: 0.38, metalness: 0.15, clearcoat: 0.5, clearcoatRoughness: 0.3 })
    );
    pedTop.position.y = -0.05;
    pedTop.receiveShadow = true;
    pedestal.add(pedTop);
    const gold = new THREE.MeshStandardMaterial({ color: 0xe3b55a, metalness: 0.9, roughness: 0.28 });
    const rimRing = new THREE.Mesh(new THREE.TorusGeometry(1.0, 0.018, 10, 160), gold);
    rimRing.rotation.x = Math.PI / 2;
    rimRing.position.y = -0.002;
    pedestal.add(rimRing);
    const tickGeo = new THREE.BoxGeometry(0.012, 0.004, 0.045);
    const longTickGeo = new THREE.BoxGeometry(0.018, 0.004, 0.08);
    for (let i = 0; i < 72; i++) {
      const a = (i / 72) * Math.PI * 2;
      const t = new THREE.Mesh(i % 9 === 0 ? longTickGeo : tickGeo, gold);
      t.position.set(Math.sin(a) * 0.93, 0.001, Math.cos(a) * 0.93);
      t.rotation.y = a;
      pedestal.add(t);
    }
    turntable.add(pedestal);
    const plinth = new THREE.Mesh(
      new THREE.CylinderGeometry(1.12, 1.2, 0.06, 96),
      new THREE.MeshPhysicalMaterial({ color: 0x0b0e15, roughness: 0.55, metalness: 0.1 })
    );
    plinth.position.y = -0.13;
    plinth.receiveShadow = true;
    scene.add(plinth);

    // ---------------------------------------------------------------- stack state
    let stackRoot: THREE.Group | null = null;
    let layers: StackLayer[] = [];
    let anchors: AnchorRef[] = [];
    let boxes: { min: number; max: number }[] = [];
    let footR = 1;
    let gap = 0.3;
    let explodeCur = 0;
    let angleDeg = 0;
    let lastReported = -1;
    let camDist = 6;
    let camY = 0.8;
    let firstFrame = true;

    const setDish = (dish: MenuItem) => {
      if (stackRoot) {
        turntable.remove(stackRoot);
        disposeObject(stackRoot);
      }
      const built = buildStack(dish.id, recipeFor(dish));
      stackRoot = built.root;
      layers = built.layers;
      turntable.add(stackRoot);
      // per-layer vertical extents (local), footprint and explode gap
      boxes = layers.map((L) => {
        const b = new THREE.Box3().setFromObject(L.object);
        L.object.updateMatrixWorld(true);
        return { min: b.min.y - L.object.position.y, max: b.max.y - L.object.position.y };
      });
      footR = Math.max(1, ...layers.map((L) => L.radius));
      const assembled = layers.length ? Math.max(...layers.map((L, i) => L.base + boxes[i].max)) : 1;
      gap = Math.min(0.62, Math.max(0.38, (assembled * 1.4) / Math.max(1, layers.length - 1)));
      pedestal.scale.set(footR * 1.12, 1, footR * 1.12);
      plinth.scale.set(footR * 1.12, 1, footR * 1.12);
      const sh = key.shadow.camera as THREE.OrthographicCamera;
      const ext = Math.max(2.4, footR * 1.6, assembled * 1.4);
      sh.left = -ext;
      sh.right = ext;
      sh.top = ext;
      sh.bottom = -ext;
      sh.far = 30;
      sh.updateProjectionMatrix();
      explodeCur = 0;
      firstFrame = true;
      // callouts: one per ingredient, in ingredient order
      anchors = [];
      const items: LabelItem[] = [];
      layers.forEach((L) => {
        L.anchors.forEach((a) => {
          if (items.some((it) => it.num === a.label)) return;
          const text = dish.ingredients[a.label];
          if (!text) return;
          items.push({
            key: `${dish.id}-${a.label}`,
            num: a.label,
            text: L.times ? `${text} ${L.times}` : text,
          });
          anchors.push({ layer: L, at: a.at, radius: a.radius });
        });
      });
      labelEls.current = [];
      lineEls.current = [];
      dotEls.current = [];
      setLabels(items);
    };
    setDishRef.current = setDish;
    setDish(live.current.dish);

    // ---------------------------------------------------------------- sizing
    let W = 1;
    let H = 1;
    const resize = () => {
      W = Math.max(1, wrap.clientWidth);
      H = Math.max(1, wrap.clientHeight);
      const isCompact = W < 440;
      if (isCompact !== compactRef.current) {
        compactRef.current = isCompact;
        setCompact(isCompact);
      }
      renderer.setSize(W, H, false);
      camera.aspect = W / H;
      // shift the stack left so the callouts have room on the right
      // wide: shift the stack left so the callouts fit on the right; compact: keep it centred
      camera.setViewOffset(W, H, W < 440 ? 0 : W * 0.14, 0, W, H);
      camera.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(wrap);

    let visible = true;
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
    });
    io.observe(wrap);

    // ---------------------------------------------------------------- frame loop
    const right = new THREE.Vector3();
    const tmp = new THREE.Vector3();
    let last = performance.now();
    let raf = 0;
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      // rAF timestamps can precede the time captured at mount: never step backwards
      const dt = Math.max(0, Math.min(0.05, (now - last) / 1000));
      last = now;
      if (!visible || document.hidden) return;
      const p = live.current;

      // explode / assemble (springy approach)
      explodeCur += (Math.max(0, Math.min(1, p.explode)) - explodeCur) * (1 - Math.exp(-dt * 5.5));
      layers.forEach((L, i) => {
        L.object.position.y = L.base + i * gap * explodeCur;
      });

      // 360° spin
      if (p.dragAngle !== null && p.dragAngle !== undefined) {
        let d = p.dragAngle - angleDeg;
        d = ((d + 540) % 360) - 180;
        angleDeg += d * Math.min(1, dt * 14);
      } else {
        angleDeg += dt * DEG_PER_SEC * (p.spinSpeed || 0);
      }
      angleDeg = ((angleDeg % 360) + 360) % 360;
      turntable.rotation.y = (angleDeg * Math.PI) / 180;
      const rounded = Math.round(angleDeg) % 360;
      if (p.onAngle && rounded !== lastReported && p.dragAngle === null) {
        lastReported = rounded;
        p.onAngle(rounded);
      }

      // camera framing: fit the exploded stack
      let top = 0.4;
      layers.forEach((L, i) => {
        top = Math.max(top, L.object.position.y + boxes[i].max);
      });
      const bottom = -0.16;
      const el = (ELEVATION[p.preset] ?? 0.4) + (p.tilt?.y ?? 0) * 0.012;
      const az = (p.tilt?.x ?? 0) * 0.012;
      const half = Math.tan(((FOV / 2) * Math.PI) / 180);
      const projH = (top - bottom) * Math.cos(el) + 2 * footR * Math.sin(el);
      // compact stages reserve the bottom part for the legend
      const usable = W < 440 ? 0.66 : 1;
      const dV = (projH * 0.5 * 1.16) / (half * usable) + footR * Math.cos(el) * 0.35;
      const dH = (footR * 1.12) / (half * camera.aspect * (W < 440 ? 0.92 : 0.6)) + footR * 0.3;
      const targetDist = Math.max(dV, dH, 3);
      // shift the aim point down so the stack sits in the upper (usable) band of the frame
      const targetY = (top + bottom) / 2 - footR * Math.sin(el) * 0.15 - (1 - usable) * projH * 0.5;
      const k = firstFrame ? 1 : 1 - Math.exp(-dt * 4);
      camDist += (targetDist - camDist) * k;
      camY += (targetY - camY) * k;
      firstFrame = false;
      camera.position.set(Math.sin(az) * Math.cos(el) * camDist, camY + Math.sin(el) * camDist, Math.cos(az) * Math.cos(el) * camDist);
      camera.lookAt(0, camY, 0);
      camera.updateMatrixWorld();

      renderer.render(scene, camera);

      // callouts: anchor at the layer's right-hand silhouette, labels stacked in a column
      right.setFromMatrixColumn(camera.matrixWorld, 0);
      const colX = W * (W < 520 ? 0.58 : 0.64);
      const pts = anchors.map((a) => {
        tmp.copy(a.at);
        a.layer.object.localToWorld(tmp);
        tmp.addScaledVector(right, a.radius);
        tmp.project(camera);
        return { x: ((tmp.x + 1) / 2) * W, y: ((1 - tmp.y) / 2) * H };
      });
      const order = pts.map((_, i) => i).sort((a, b) => pts[a].y - pts[b].y);
      const ys: number[] = new Array(pts.length);
      const minGap = 34;
      let prev = -Infinity;
      order.forEach((i) => {
        const y = Math.max(pts[i].y, prev + minGap, 16);
        ys[i] = y;
        prev = y;
      });
      let overflow = prev - (H - 16);
      if (overflow > 0) {
        for (let j = order.length - 1; j >= 0 && overflow > 0; j--) {
          const i = order[j];
          ys[i] -= overflow;
          const nextI = order[j - 1];
          if (nextI === undefined) break;
          overflow = ys[nextI] + minGap - ys[i];
        }
      }
      const fade = Math.max(0, Math.min(1, (explodeCur - 0.22) / 0.25));
      const showLegend = fade > 0.5;
      if (showLegend !== legendRef.current) {
        legendRef.current = showLegend;
        setLegendOn(showLegend);
      }
      const isCompact = compactRef.current;
      pts.forEach((pt, i) => {
        const lab = labelEls.current[i];
        const line = lineEls.current[i];
        const dot = dotEls.current[i];
        if (isCompact) {
          // numbered pin beside the layer; the names are listed in the legend below
          const px = Math.min(W - 14, pt.x + 16);
          if (lab) {
            lab.style.transform = `translate(${px.toFixed(1)}px, ${pt.y.toFixed(1)}px) translate(-50%, -50%)`;
            lab.style.opacity = String(fade);
          }
          if (line) {
            line.setAttribute('points', `${pt.x.toFixed(1)},${pt.y.toFixed(1)} ${(px - 9).toFixed(1)},${pt.y.toFixed(1)}`);
            line.style.opacity = String(fade);
          }
          if (dot) {
            dot.setAttribute('cx', pt.x.toFixed(1));
            dot.setAttribute('cy', pt.y.toFixed(1));
            dot.style.opacity = String(fade);
          }
          return;
        }
        const lx = Math.max(colX, pt.x + 28);
        if (lab) {
          lab.style.transform = `translate(${lx.toFixed(1)}px, ${ys[i].toFixed(1)}px) translateY(-50%)`;
          lab.style.opacity = String(fade);
        }
        if (line) {
          line.setAttribute('points', `${pt.x.toFixed(1)},${pt.y.toFixed(1)} ${(lx - 14).toFixed(1)},${ys[i].toFixed(1)} ${(lx - 3).toFixed(1)},${ys[i].toFixed(1)}`);
          line.style.opacity = String(fade);
        }
        if (dot) {
          dot.setAttribute('cx', pt.x.toFixed(1));
          dot.setAttribute('cy', pt.y.toFixed(1));
          dot.style.opacity = String(fade);
        }
      });
    };
    raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      if (stackRoot) disposeObject(stackRoot);
      disposeObject(pedestal);
      disposeObject(plinth);
      envTex.dispose();
      pmrem.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      setDishRef.current = null;
    };
  }, []);

  useEffect(() => {
    setDishRef.current?.(props.dish);
  }, [props.dish.id]);

  return (
    <div
      ref={wrapRef}
      className={`relative w-full select-none ${compact ? 'h-[520px]' : 'h-[400px] sm:h-[440px]'}`}
      aria-label={`3D layer stack of ${props.dish.name}`}
    >
      <svg className="absolute inset-0 w-full h-full pointer-events-none" aria-hidden="true">
        {labels.map((l, i) => (
          <g key={l.key}>
            <polyline
              ref={(el) => {
                lineEls.current[i] = el;
              }}
              fill="none"
              stroke="rgba(245, 180, 70, 0.75)"
              strokeWidth={1}
              style={{ opacity: 0 }}
            />
            <circle
              ref={(el) => {
                dotEls.current[i] = el;
              }}
              r={2.6}
              fill="#f5b445"
              style={{ opacity: 0 }}
            />
          </g>
        ))}
      </svg>
      <div className="absolute inset-0 pointer-events-none overflow-hidden">
        {labels.map((l, i) =>
          compact ? (
            <div
              key={l.key}
              ref={(el) => {
                labelEls.current[i] = el;
              }}
              className="absolute left-0 top-0 min-w-[22px] h-[18px] px-1 rounded-full bg-amber-500 text-slate-950 text-[9px] font-mono font-extrabold flex items-center justify-center shadow-md"
              style={{ opacity: 0, willChange: 'transform' }}
              title={l.text}
            >
              L{l.num + 1}
            </div>
          ) : (
            <div
              key={l.key}
              ref={(el) => {
                labelEls.current[i] = el;
              }}
              className="absolute left-0 top-0 max-w-[35%] px-2 py-1 rounded-md bg-[#0A0F1D]/90 border border-amber-400/50 text-[10px] sm:text-[11px] leading-tight font-mono font-bold text-amber-200 shadow-md line-clamp-2"
              style={{ opacity: 0, willChange: 'transform' }}
              title={l.text}
            >
              <span className="text-amber-400">L{String(l.num + 1).padStart(2, '0')}</span> · {l.text}
            </div>
          )
        )}
      </div>
      {compact && (
        <ol
          className={`absolute left-2 right-2 bottom-1 grid grid-cols-1 gap-0.5 rounded-lg bg-[#0A0F1D]/85 border border-amber-400/30 px-2 py-1.5 text-[10px] font-mono font-bold text-amber-200 pointer-events-none transition-opacity duration-300 ${
            legendOn ? 'opacity-100' : 'opacity-0'
          }`}
        >
          {[...labels]
            .sort((a, b) => a.num - b.num)
            .map((l) => (
              <li key={l.key} className="truncate">
                <span className="text-amber-400">L{String(l.num + 1).padStart(2, '0')}</span> · {l.text}
              </li>
            ))}
        </ol>
      )}
    </div>
  );
}
