import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import modelUrl from '../assets/amelia.glb?url';
import { MIN_VIEWPORT_WIDTH } from '../backgroundModelConfig';
import { getTheme, subscribeTheme } from '../themeState';
import './BackgroundModel.css';

// The model only appears on Contact. Screen-space spot (x/y as fractions
// of the viewport, 0-1), converted to world space via unproject() each
// frame so it still tracks the same relative spot when the window
// resizes. y and scale are set so only the head/shoulders remain in view,
// the rest extending off-screen at the bottom like a portrait close-up.
const CONTACT_TARGET = { x: 0.50, y: 0.70, depth: 0, scale: 0.9 };
const VISIBLE_ROUTES = new Set(['/contact']);

// Maximum tilt (radians) toward the cursor on Contact: yaw follows the
// cursor's horizontal position, pitch its vertical one.
const MAX_TILT_Y = 0.35;
const MAX_TILT_X = 0.18;

// Matches the canvas opacity transition in BackgroundModel.css — once a
// hide has had this long to fade out, rendering stops until it's shown
// again.
const FADE_MS = 600;

// Per-theme lighting: the key light takes the theme's accent red, and
// exposure is raised on the light theme so the model doesn't read muddy
// against the paper background (dark keeps the original moody read).
const THEME_LIGHTING = {
  light: { key: 0x9a4938, exposure: 0.8 },
  dark: { key: 0xda5e57, exposure: 0.5 },
};

function isVisibleRoute(pathname) {
  return VISIBLE_ROUTES.has(pathname);
}

function targetToWorld(camera, target) {
  const ndcX = target.x * 2 - 1;
  const ndcY = -(target.y * 2 - 1);
  const point = new THREE.Vector3(ndcX, ndcY, 0.5).unproject(camera);
  const direction = point.sub(camera.position).normalize();
  const distance = (target.depth - camera.position.z) / direction.z;
  return camera.position.clone().add(direction.multiplyScalar(distance));
}

function BackgroundModel() {
  const canvasRef = useRef(null);
  const location = useLocation();
  // Renders *behind* page content (see the CSS: no explicit z-index, so
  // it stacks by DOM order behind the sections, which are positioned
  // too) — including the Home splash, which stays in front of it the
  // whole time it's covering the hero, so the model simply isn't visible
  // until the splash has faded away.
  const visible = isVisibleRoute(location.pathname);
  const visibleRef = useRef(visible);
  const hiddenAtRef = useRef(visible ? null : -Infinity);

  useEffect(() => {
    visibleRef.current = visible;
    if (visible) hiddenAtRef.current = null;
    else if (hiddenAtRef.current === null) hiddenAtRef.current = performance.now();
  }, [visible]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || window.innerWidth < MIN_VIEWPORT_WIDTH) return undefined;

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(40, window.innerWidth / window.innerHeight, 0.1, 100);
    camera.position.set(0, 0, 5);
    // A camera's matrixWorld isn't recomputed the instant .position is set
    // — it only updates during renderer.render() (or an explicit call
    // like this one). targetToWorld()'s unproject() reads matrixWorld
    // directly, so computing the model's initial position below, before
    // any render has ever happened, was unprojecting against the
    // camera's stale default (as if still at the origin) — producing a
    // much-too-small position that then visibly snapped/dragged to the
    // correct spot once real render() calls started keeping the matrix
    // in sync each frame. This call fixes that for the very first frame.
    camera.updateMatrixWorld(true);

    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(window.innerWidth, window.innerHeight);
    // Filmic tone mapping gives highlights a softer, more natural falloff
    // than the flat default.
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;

    // scene.add(new THREE.AmbientLight(0xffffff, 1.1));

    // Key: the site's accent red, cast from the front — the dominant
    // light source, so the model reads dark with a red glow rather than
    // neutral white. Also the one light that casts a shadow.
    const keyLight = new THREE.DirectionalLight(0xffffff, 1.6);
    keyLight.position.set(3, 4, 5);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.bias = -0.0015;
    keyLight.shadow.camera.near = 0.5;
    keyLight.shadow.camera.far = 20;
    keyLight.shadow.camera.left = -6;
    keyLight.shadow.camera.right = 6;
    keyLight.shadow.camera.top = 6;
    keyLight.shadow.camera.bottom = -6;
    scene.add(keyLight);
    scene.add(keyLight.target);

    // The animate loop eases the light toward these on a theme switch,
    // matching the CSS color fade (--theme-fade in index.css).
    const targetKeyColor = new THREE.Color();
    let targetExposure = 0;
    const applyTheme = () => {
      const lighting = THEME_LIGHTING[getTheme()];
      targetKeyColor.setHex(lighting.key);
      targetExposure = lighting.exposure;
    };
    applyTheme();
    keyLight.color.copy(targetKeyColor);
    renderer.toneMappingExposure = targetExposure;
    const unsubscribeTheme = subscribeTheme(applyTheme);

    // Invisible except where the model's shadow falls on it — lets the
    // shadow read against whatever the page looks like behind the canvas
    // (renderer alpha is on) instead of needing an actual visible floor.
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(12, 12), new THREE.ShadowMaterial({ opacity: 0.28 }));
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    scene.add(ground);
    let groundOffsetY = 0;

    // Fill: kept dim and neutral — just enough to keep the shadow side
    // from going fully into black, without competing with the red key.
    const fillLight = new THREE.DirectionalLight(0xffffff, 0.12);
    fillLight.position.set(-3, 1, 3);
    scene.add(fillLight);

    // Rim: a cooler, dim edge light so the silhouette still separates
    // from the background instead of the whole model melting into it.
    const rimLight = new THREE.DirectionalLight(0xffffff, 0.15);
    rimLight.position.set(-4, 2.5, -4);
    scene.add(rimLight);
    const dracoLoader = new DRACOLoader();
    dracoLoader.setDecoderPath(`${import.meta.env.BASE_URL}draco/`);

    let disposed = false;
    let rafId = null;
    let group = null;
    const currentPos = targetToWorld(camera, CONTACT_TARGET);
    const currentScale = CONTACT_TARGET.scale;

    // Cursor position normalized to -1..1 on each axis (0 = centre).
    const pointer = { x: 0, y: 0 };
    const handlePointerMove = (ev) => {
      pointer.x = (ev.clientX / window.innerWidth) * 2 - 1;
      pointer.y = (ev.clientY / window.innerHeight) * 2 - 1;
    };
    window.addEventListener('pointermove', handlePointerMove);

    const loader = new GLTFLoader();
    loader.setDRACOLoader(dracoLoader);
    loader.setMeshoptDecoder(MeshoptDecoder);
    loader.load(modelUrl, (gltf) => {
      if (disposed) return;
      group = gltf.scene;
      group.traverse((child) => {
        if (!child.isMesh) return;
        child.castShadow = true;
        // Forcing a vertexColors material onto every mesh made sense for
        // the old sculpt export (its color was baked per-vertex, no
        // material of its own worth keeping) — but this glb is a textured
        // export instead (baseColorTexture etc., no COLOR_0 attribute at
        // all), and reading vertex colors that don't exist renders solid
        // black. Only override meshes that actually have vertex colors;
        // leave textured ones with whatever material the glTF defines.
        const hasVertexColors = !!child.geometry.getAttribute('color');
        if (hasVertexColors) {
          child.material = new THREE.MeshStandardMaterial({
            vertexColors: true,
            roughness: 0.85,
            metalness: 0,
            emissive: new THREE.Color(0x000000),
            emissiveIntensity: 0,
          });
        }
      });
      groundOffsetY = new THREE.Box3().setFromObject(group).min.y;
      group.position.copy(currentPos);
      group.scale.setScalar(currentScale);
      scene.add(group);
    });

    const clock = new THREE.Clock();

    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const delta = clock.getDelta();

      const themeLerp = reduceMotion ? 1 : 1 - Math.pow(0.01, delta);
      keyLight.color.lerp(targetKeyColor, themeLerp);
      renderer.toneMappingExposure += (targetExposure - renderer.toneMappingExposure) * themeLerp;

      // Hidden (non-Contact route) and already faded out: skip the
      // render entirely rather than drawing an invisible canvas.
      const hiddenAt = hiddenAtRef.current;
      if (!visibleRef.current && hiddenAt !== null && performance.now() - hiddenAt > FADE_MS) return;

      if (group) {
        // Tilt toward the cursor: yaw follows x, pitch follows y. Eased so
        // it drifts after the pointer rather than snapping to it. Skipped
        // under reduced motion — the model just faces the camera.
        if (!reduceMotion) {
          const rotLerp = 1 - Math.pow(0.02, delta);
          group.rotation.y += (pointer.x * MAX_TILT_Y - group.rotation.y) * rotLerp;
          group.rotation.x += (pointer.y * MAX_TILT_X - group.rotation.x) * rotLerp;
        }

        currentPos.copy(targetToWorld(camera, CONTACT_TARGET));
        group.position.copy(currentPos);

        // Keep the shadow-catcher directly under the model's feet, and
        // the key light's shadow camera aimed at the same spot.
        ground.position.set(currentPos.x, currentPos.y + groundOffsetY * currentScale, currentPos.z);
        keyLight.target.position.copy(group.position);
      }

      renderer.render(scene, camera);
    };
    animate();

    const handleResize = () => {
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(window.innerWidth, window.innerHeight);
    };
    window.addEventListener('resize', handleResize);

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('pointermove', handlePointerMove);
      unsubscribeTheme();
      scene.traverse((obj) => {
        if (obj.geometry) obj.geometry.dispose();
        if (obj.material) {
          if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
          else obj.material.dispose();
        }
      });
      renderer.dispose();
      dracoLoader.dispose();
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      className={`background-model${visible ? '' : ' background-model--hidden'}`}
      aria-hidden="true"
    />
  );
}

export default BackgroundModel;