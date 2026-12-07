import * as THREE from 'three';
import { bindAssetRenderer } from '../game/assetSlots';
import type { BoardMapId } from '../game/boardMaps';
import { GAME_CONFIG } from '../game/config';
import { setupGoldenHourEnvironment } from '../game/realisticEnv';

export function createGameScene(canvas: HTMLCanvasElement, touch: boolean) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: !touch });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  bindAssetRenderer(renderer);

  const scene = new THREE.Scene();
  const defaultBackground = new THREE.Color(GAME_CONFIG.background);
  const defaultFog = new THREE.FogExp2(0xcfa57b, 0.0082);
  // PostApocMap_Scene uses linear fog from 40 to 100 units. Color and
  // light intensities are adapted for the web materials and ACES exposure.
  const ruinsFog = new THREE.Fog(0xdba17d, 40, 100);
  // Direction toward Unity's sun (-Z of its transform), reflected in X like the GLB.
  const ruinsSunDirection = new THREE.Vector3(0.803734, 0.520983, 0.287383).normalize();
  scene.background = defaultBackground;
  scene.fog = defaultFog;
  const camera = new THREE.PerspectiveCamera(46, 1, 0.2, 260);
  camera.position.set(0, 15, 20);
  const menuScene = new THREE.Scene();
  menuScene.background = new THREE.Color(0x101c24);
  let environment: ReturnType<typeof setupGoldenHourEnvironment> | null = null;
  let sun: THREE.DirectionalLight | null = null;
  let hemi: THREE.HemisphereLight | null = null;
  let bounce: THREE.DirectionalLight | null = null;
  let ruinsLighting = false;
  let shadowSize = 0;
  const lights: THREE.Light[] = [];
  const normalFog = new THREE.Color(0xcfa57b);
  const bloodFog = new THREE.Color(0x6e3136);

  function setShadowSize(size: number): void {
    shadowSize = size;
    renderer.shadowMap.enabled = size > 0;
    if (!sun) return;
    sun.castShadow = size > 0;
    if (sun.shadow.mapSize.x !== size) {
      sun.shadow.map?.dispose();
      sun.shadow.map = null;
      sun.shadow.mapSize.setScalar(size);
      sun.shadow.needsUpdate = true;
    }
  }

  function prepareEnvironment(): void {
    if (environment) return;
    environment = setupGoldenHourEnvironment(renderer, scene);
    hemi = new THREE.HemisphereLight();
    sun = new THREE.DirectionalLight();
    bounce = new THREE.DirectionalLight(0x6da4cc);
    bounce.position.set(18, 9, -16);
    lights.push(hemi, sun, bounce);
    scene.add(...lights);
    applyLighting(false);
    setShadowSize(shadowSize);
  }

  function applyLighting(ruins: boolean): void {
    if (!environment || !sun || !hemi || !bounce) return;
    ruinsLighting = ruins;
    scene.fog = ruins ? ruinsFog : defaultFog;
    scene.background = ruins ? ruinsFog.color : defaultBackground;
    environment.skyDome.visible = !ruins;
    scene.environmentIntensity = ruins ? 0.31 : 0.95;
    renderer.toneMappingExposure = ruins ? 1 : 1.06;
    hemi.color.setHex(ruins ? 0xc0c2c6 : 0x9bc4e8);
    hemi.groundColor.setHex(ruins ? 0x6b5544 : 0x6b5138);
    hemi.intensity = ruins ? 0.72 : 0.92;
    sun.color.setHex(ruins ? 0xffdc99 : 0xffcf94);
    sun.intensity = 3.35;
    sun.position.copy(ruins ? ruinsSunDirection : environment.sunDirection).multiplyScalar(ruins ? 55 : 38);
    bounce.intensity = ruins ? 0.22 : 0.72;
    // Keep the full ruins board inside the light frustum, including overview.
    const extent = ruins ? 34 : 24;
    Object.assign(sun.shadow.camera, { near: 4, far: ruins ? 114 : 96, left: -extent, right: extent, top: extent, bottom: -extent });
    sun.shadow.camera.updateProjectionMatrix();
    sun.shadow.radius = ruins ? 1.65 : 1;
    sun.shadow.bias = ruins ? -0.0018 : -0.0005;
    sun.shadow.normalBias = ruins ? 0.055 : 0.03;
    sun.shadow.intensity = ruins ? 0.88 : 1;
    sun.shadow.needsUpdate = true;
    if (!ruins) defaultFog.color.copy(normalFog);
  }

  return {
    renderer, scene, camera, prepareEnvironment, setShadowSize,
    draw(showWorld: boolean, elapsedTime: number, bloodTide: boolean, overview: boolean, boardMap: BoardMapId | null): void {
      const ruins = showWorld && boardMap === 'wreck';
      if (ruins !== ruinsLighting) applyLighting(ruins);
      if (showWorld && environment) {
        if (ruins) {
          // The web overview camera sits higher than the normal board view.
          ruinsFog.near = overview ? 82 : 40;
          ruinsFog.far = overview ? 150 : 100;
        } else {
          environment.update(elapsedTime, bloodTide);
          defaultFog.color.lerp(bloodTide ? bloodFog : normalFog, 0.05);
          defaultFog.density = overview ? 0.0046 : 0.0082;
          environment.skyDome.position.copy(camera.position);
        }
      }
      renderer.render(showWorld ? scene : menuScene, camera);
    },
    dispose(): void {
      environment?.dispose();
      for (const light of lights) {
        if (light instanceof THREE.DirectionalLight) light.shadow.dispose();
        scene.remove(light);
      }
      renderer.dispose();
    },
  };
}
