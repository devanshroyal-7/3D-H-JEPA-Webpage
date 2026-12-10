import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

const INIT_POS = new THREE.Vector3(1.15, -0.72, 0.68);
const INIT_TARGET = new THREE.Vector3(0.42, 0.0, 0.14);

const POINT_VERT = `
  attribute vec3 aColor;
  varying vec3 vColor;
  uniform float uSize;
  uniform float uScale;
  void main() {
    vColor = aColor;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPos;
    gl_PointSize = clamp(uSize * uScale / max(0.1, -mvPos.z), 1.5, 28.0);
  }
`;

const POINT_FRAG = `
  varying vec3 vColor;
  void main() {
    vec2 c = gl_PointCoord - vec2(0.5);
    float r2 = dot(c, c);
    if (r2 > 0.25) discard;
    float alpha = 1.0 - smoothstep(0.20, 0.25, r2);
    gl_FragColor = vec4(vColor, alpha);
  }
`;

function buildBoundsGeometry(bounds) {
  const [[x0, x1], [y0, y1], [z0, z1]] = bounds;
  const c = [
    [x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0],
    [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1],
  ];
  const edges = [
    [0, 1], [1, 2], [2, 3], [3, 0],
    [4, 5], [5, 6], [6, 7], [7, 4],
    [0, 4], [1, 5], [2, 6], [3, 7],
  ];
  const pts = new Float32Array(edges.length * 6);
  edges.forEach(([a, b], i) => {
    pts.set(c[a], i * 6);
    pts.set(c[b], i * 6 + 3);
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pts, 3));
  return geo;
}

class ViserViewport {
  constructor(container, bounds, opts = {}) {
    this.container = container;
    this.cubeColor = opts.cubeColor ?? 0xf59e0b;
    this.cubeTrailColor = opts.cubeTrailColor ?? 0xf59e0b;

    const w = Math.max(200, container.clientWidth || 640);
    const h = Math.max(200, container.clientHeight || 460);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xffffff);

    this.camera = new THREE.PerspectiveCamera(45, w / h, 0.02, 40);
    this.camera.up.set(0, 0, 1);
    this.camera.position.copy(INIT_POS);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h);
    container.innerHTML = "";
    container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.copy(INIT_TARGET);
    this.controls.enableDamping = false;
    this.controls.screenSpacePanning = true;
    this.controls.update();

    // XY table grid (Z-up)
    const grid = new THREE.GridHelper(2.0, 20, 0xcbd5e1, 0xe5e7eb);
    grid.rotation.x = Math.PI / 2;
    grid.position.set(0.42, 0.0, 0.0);
    this.scene.add(grid);

    // Workspace bounds wireframe
    const boundsLine = new THREE.LineSegments(
      buildBoundsGeometry(bounds),
      new THREE.LineBasicMaterial({ color: 0x94a3b8, transparent: true, opacity: 0.75 })
    );
    this.scene.add(boundsLine);

    // Point cloud
    this.ptGeo = new THREE.BufferGeometry();
    this.ptMat = new THREE.ShaderMaterial({
      vertexShader: POINT_VERT,
      fragmentShader: POINT_FRAG,
      transparent: true,
      uniforms: {
        uSize: { value: 0.011 },
        uScale: { value: h * 0.75 },
      },
    });
    this.points = new THREE.Points(this.ptGeo, this.ptMat);
    this.points.frustumCulled = false;
    this.scene.add(this.points);

    // EE & Cube spheres
    const eeGeo = new THREE.SphereGeometry(0.015, 16, 12);
    this.eeMesh = new THREE.Mesh(eeGeo, new THREE.MeshBasicMaterial({ color: 0x06b6d4 }));
    this.scene.add(this.eeMesh);

    const cubeGeo = new THREE.SphereGeometry(0.018, 16, 12);
    this.cubeMesh = new THREE.Mesh(cubeGeo, new THREE.MeshBasicMaterial({ color: this.cubeColor }));
    this.scene.add(this.cubeMesh);

    // Trails
    this.eeTrailGeo = new THREE.BufferGeometry();
    this.eeTrail = new THREE.Line(
      this.eeTrailGeo,
      new THREE.LineBasicMaterial({ color: 0x06b6d4, transparent: true, opacity: 0.9 })
    );
    this.eeTrail.frustumCulled = false;
    this.scene.add(this.eeTrail);

    this.cubeTrailGeo = new THREE.BufferGeometry();
    this.cubeTrail = new THREE.Line(
      this.cubeTrailGeo,
      new THREE.LineBasicMaterial({ color: this.cubeTrailColor, transparent: true, opacity: 0.95 })
    );
    this.cubeTrail.frustumCulled = false;
    this.scene.add(this.cubeTrail);

    this.showTrails = true;
    this.controls.addEventListener("change", () => this.render());

    this._ro = new ResizeObserver(() => this.resize());
    this._ro.observe(container);
    this.render();
  }

  resize() {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (!w || !h) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.ptMat.uniforms.uScale.value = h * 0.75;
    this.render();
  }

  resetCamera() {
    this.camera.position.copy(INIT_POS);
    this.controls.target.copy(INIT_TARGET);
    this.controls.update();
    this.render();
  }

  setCloud(xyzFloat32, rgbFloat32, pointSize = 0.011) {
    this.ptGeo.setAttribute("position", new THREE.BufferAttribute(xyzFloat32, 3));
    this.ptGeo.setAttribute("aColor", new THREE.BufferAttribute(rgbFloat32, 3));
    this.ptGeo.computeBoundingSphere();
    this.ptMat.uniforms.uSize.value = pointSize;
  }

  setMarkersAndTrails(eePts, cubePts, showEE = true, showTrails = true) {
    const last = eePts.length - 1;
    this.eeMesh.position.set(eePts[last][0], eePts[last][1], eePts[last][2]);
    this.cubeMesh.position.set(cubePts[last][0], cubePts[last][1], cubePts[last][2]);
    this.eeMesh.visible = showEE;
    this.cubeMesh.visible = true;

    if (showTrails && eePts.length >= 2) {
      if (showEE) {
        const eeFlat = new Float32Array(eePts.length * 3);
        eePts.forEach((p, i) => eeFlat.set(p, i * 3));
        this.eeTrailGeo.setAttribute("position", new THREE.BufferAttribute(eeFlat, 3));
        this.eeTrail.visible = true;
      } else {
        this.eeTrail.visible = false;
      }
      const cFlat = new Float32Array(cubePts.length * 3);
      cubePts.forEach((p, i) => cFlat.set(p, i * 3));
      this.cubeTrailGeo.setAttribute("position", new THREE.BufferAttribute(cFlat, 3));
      this.cubeTrail.visible = true;
    } else {
      this.eeTrail.visible = false;
      this.cubeTrail.visible = false;
    }
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }
}

function syncPair(vpA, vpB) {
  let syncing = false;
  function copyCam(src, dst) {
    if (syncing) return;
    syncing = true;
    dst.camera.position.copy(src.camera.position);
    dst.controls.target.copy(src.controls.target);
    dst.camera.quaternion.copy(src.camera.quaternion);
    dst.camera.zoom = src.camera.zoom;
    dst.controls.update();
    dst.render();
    syncing = false;
  }
  vpA.controls.addEventListener("change", () => copyCam(vpA, vpB));
  vpB.controls.addEventListener("change", () => copyCam(vpB, vpA));
}

function decodeFrames(meta, arrayBuffer) {
  const scale = meta.xyz_scale || 10000.0;
  const invScale = 1.0 / scale;
  const u8 = new Uint8Array(arrayBuffer);

  function toF32Xyz(off, n) {
    const i16 = new Int16Array(arrayBuffer, off, n * 3);
    const f32 = new Float32Array(n * 3);
    for (let i = 0; i < i16.length; i++) f32[i] = i16[i] * invScale;
    return f32;
  }

  function toF32Rgb(off, n) {
    const f32 = new Float32Array(n * 3);
    const inv255 = 1.0 / 255.0;
    for (let i = 0; i < n * 3; i++) f32[i] = u8[off + i] * inv255;
    return f32;
  }

  return meta.frames.map((fr) => ({
    ...fr,
    raw_xyz: toF32Xyz(fr.off_raw_xyz, fr.n_raw),
    raw_rgb: toF32Rgb(fr.off_raw_rgb, fr.n_raw),
    raw_slot: toF32Rgb(fr.off_raw_slot, fr.n_raw),
    thin_xyz: toF32Xyz(fr.off_thin_xyz, fr.n_thin),
    thin_rgb: toF32Rgb(fr.off_thin_rgb, fr.n_thin),
    thin_slot: toF32Rgb(fr.off_thin_slot, fr.n_thin),
  }));
}

async function init() {
  const meta = await fetch("static/viewers/ogbench_ep14.json").then((r) => r.json());
  const binBuf = await fetch(`static/viewers/${meta.bin_file}`).then((r) => r.arrayBuffer());
  const frames = decodeFrames(meta, binBuf);
  const eeAll = frames.map((f) => f.ee_point);
  const cubeAll = frames.map((f) => f.achieved_point);
  const baseFps = meta.fps || 12;

  // =========================================================================
  // Element 1: Single OGBench Trajectory Viewer (instant Raw <-> RANSAC toggle)
  // =========================================================================
  const vp1 = new ViserViewport(document.getElementById("host-main-viewer"), meta.bounds, {
    cubeColor: 0xf59e0b,
    cubeTrailColor: 0xf59e0b,
  });
  let v1Idx = 0;
  let v1Thin = false;
  let v1Playing = true;
  let v1Speed = 1.0;
  let v1Trails = true;

  const v1Scrub = document.getElementById("v1-scrub");
  const v1PlayBtn = document.getElementById("v1-play");
  const v1Readout = document.getElementById("v1-readout");
  const v1SpeedSel = document.getElementById("v1-speed");
  const v1TrailsBtn = document.getElementById("v1-trails");
  v1Scrub.max = String(frames.length - 1);

  function renderV1() {
    const fr = frames[v1Idx];
    if (v1Thin) {
      vp1.setCloud(fr.thin_xyz, fr.thin_rgb, 0.013);
    } else {
      vp1.setCloud(fr.raw_xyz, fr.raw_rgb, 0.011);
    }
    vp1.setMarkersAndTrails(eeAll.slice(0, v1Idx + 1), cubeAll.slice(0, v1Idx + 1), true, v1Trails);
    vp1.render();
    v1Scrub.value = String(v1Idx);
    const nPts = v1Thin ? fr.n_thin : fr.n_raw;
    v1Readout.textContent = `t = ${String(fr.t).padStart(3, "0")} / ${meta.total_steps - 1} · ${nPts} pts · disp ${fr.cube_disp_cm.toFixed(1)} cm`;
  }

  document.getElementById("v1-ransac-toggle").addEventListener("change", (ev) => {
    v1Thin = ev.target.checked;
    renderV1(); // Instant in-place swap; camera & playback frame untouched!
  });

  v1PlayBtn.addEventListener("click", () => {
    v1Playing = !v1Playing;
    v1PlayBtn.textContent = v1Playing ? "Pause" : "Play";
  });
  v1Scrub.addEventListener("input", () => {
    v1Idx = Number(v1Scrub.value);
    renderV1();
  });
  v1SpeedSel.addEventListener("change", () => {
    v1Speed = Number(v1SpeedSel.value);
  });
  v1TrailsBtn.addEventListener("click", () => {
    v1Trails = !v1Trails;
    v1TrailsBtn.textContent = v1Trails ? "Trails: ON" : "Trails: OFF";
    renderV1();
  });
  document.getElementById("v1-reset-cam").addEventListener("click", () => vp1.resetCamera());

  renderV1();
  let v1LastTick = performance.now();
  function tickV1(now) {
    if (v1Playing && now - v1LastTick >= 1000 / (baseFps * v1Speed)) {
      v1LastTick = now;
      v1Idx = (v1Idx + 1) % frames.length;
      renderV1();
    }
    requestAnimationFrame(tickV1);
  }
  requestAnimationFrame(tickV1);

  // =========================================================================
  // Element 2: Locked Side-by-Side Slot Comparison + Live Precision Graphic
  // =========================================================================
  const vpNo = new ViserViewport(document.getElementById("host-no-ransac"), meta.bounds, {
    cubeColor: 0xdc2626,
    cubeTrailColor: 0x6d28d9,
  });
  const vpYes = new ViserViewport(document.getElementById("host-with-ransac"), meta.bounds, {
    cubeColor: 0xdc2626,
    cubeTrailColor: 0x6d28d9,
  });
  syncPair(vpNo, vpYes);

  let v2Idx = 0;
  let v2Playing = true;
  let v2Speed = 1.0;

  const v2Scrub = document.getElementById("v2-scrub");
  const v2PlayBtn = document.getElementById("v2-play");
  const v2Readout = document.getElementById("v2-readout");
  const v2SpeedSel = document.getElementById("v2-speed");
  v2Scrub.max = String(frames.length - 1);

  function buildPrecisionChart() {
    const n = frames.length;
    const toPts = (key) =>
      frames
        .map((fr, i) => {
          const x = n > 1 ? (i / (n - 1)) * 800 : 0;
          const y = 135 - (fr[key] / 100) * 135;
          return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
        })
        .join(" ");
    document.getElementById("path-no-ransac").setAttribute("d", toPts("no_ransac_precision_pct"));
    document.getElementById("path-with-ransac").setAttribute("d", toPts("with_ransac_precision_pct"));
    if (meta.source === "checkpoint_npz") {
      document.getElementById("prec-source-note").textContent = `Measured checkpoint precision on Episode ${meta.episode}`;
    }
  }

  function renderV2() {
    const fr = frames[v2Idx];
    const eeSlice = eeAll.slice(0, v2Idx + 1);
    const cubeSlice = cubeAll.slice(0, v2Idx + 1);

    vpNo.setCloud(fr.raw_xyz, fr.raw_slot, 0.011);
    vpNo.setMarkersAndTrails(eeSlice, cubeSlice, true, true);
    vpNo.render();

    vpYes.setCloud(fr.thin_xyz, fr.thin_slot, 0.013);
    vpYes.setMarkersAndTrails(eeSlice, cubeSlice, true, true);
    vpYes.render();

    v2Scrub.value = String(v2Idx);
    v2Readout.textContent = `t = ${String(fr.t).padStart(3, "0")} / ${meta.total_steps - 1}`;

    // Update live precision graphic
    const pNo = fr.no_ransac_precision_pct;
    const pYes = fr.with_ransac_precision_pct;
    document.getElementById("prec-step").textContent = `t = ${String(fr.t).padStart(3, "0")} / ${meta.total_steps - 1}`;
    document.getElementById("prec-disp").textContent = `Cube disp: ${fr.cube_disp_cm.toFixed(1)} cm`;
    document.getElementById("prec-ee").textContent = `Gripper\u2013cube: ${fr.gripper_cube_dist_cm.toFixed(1)} cm`;
    const apartEl = document.getElementById("prec-apart");
    apartEl.textContent = fr.is_apart ? "Apart Frame (\u226515 cm)" : "Near Gripper (<15 cm)";
    apartEl.classList.toggle("apart", fr.is_apart);

    document.getElementById("bar-no-ransac").style.width = `${Math.min(100, pNo)}%`;
    document.getElementById("val-no-ransac").textContent = `${pNo.toFixed(1)}%`;
    document.getElementById("bar-with-ransac").style.width = `${Math.min(100, pYes)}%`;
    document.getElementById("val-with-ransac").textContent = `${pYes.toFixed(1)}%`;

    const x = frames.length > 1 ? (v2Idx / (frames.length - 1)) * 800 : 0;
    const yNo = 135 - (pNo / 100) * 135;
    const yYes = 135 - (pYes / 100) * 135;
    document.getElementById("playhead-line").setAttribute("x1", x.toFixed(1));
    document.getElementById("playhead-line").setAttribute("x2", x.toFixed(1));
    document.getElementById("dot-no-ransac").setAttribute("cx", x.toFixed(1));
    document.getElementById("dot-no-ransac").setAttribute("cy", yNo.toFixed(1));
    document.getElementById("dot-with-ransac").setAttribute("cx", x.toFixed(1));
    document.getElementById("dot-with-ransac").setAttribute("cy", yYes.toFixed(1));
  }

  v2PlayBtn.addEventListener("click", () => {
    v2Playing = !v2Playing;
    v2PlayBtn.textContent = v2Playing ? "Pause" : "Play";
  });
  v2Scrub.addEventListener("input", () => {
    v2Idx = Number(v2Scrub.value);
    renderV2();
  });
  v2SpeedSel.addEventListener("change", () => {
    v2Speed = Number(v2SpeedSel.value);
  });
  document.getElementById("btn-reset-sync").addEventListener("click", () => {
    vpNo.resetCamera();
    vpYes.resetCamera();
  });
  document.getElementById("prec-svg").addEventListener("click", (ev) => {
    const rect = ev.currentTarget.getBoundingClientRect();
    const frac = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
    v2Idx = Math.round(frac * (frames.length - 1));
    renderV2();
  });

  buildPrecisionChart();
  renderV2();
  let v2LastTick = performance.now();
  function tickV2(now) {
    if (v2Playing && now - v2LastTick >= 1000 / (baseFps * v2Speed)) {
      v2LastTick = now;
      v2Idx = (v2Idx + 1) % frames.length;
      renderV2();
    }
    requestAnimationFrame(tickV2);
  }
  requestAnimationFrame(tickV2);
}

init().catch((err) => console.error("Viser web viewer init failed:", err));
