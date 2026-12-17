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
  const islandSky = new THREE.Color(0xa9d8f9);
  const islandFog = new THREE.Fog(0xbce3fc, 32, 95);
  scene.background = defaultBackground;
  scene.fog = defaultFog;
  const camera = new THREE.PerspectiveCamera(46, 1, 0.2, 900);
  camera.position.set(0, 15, 20);
  const menuScene = new THREE.Scene();
  menuScene.background = new THREE.Color(0x101c24);
  let environment: ReturnType<typeof setupGoldenHourEnvironment> | null = null;
  let sun: THREE.DirectionalLight | null = null;
  let hemi: THREE.HemisphereLight | null = null;
  let bounce: THREE.DirectionalLight | null = null;
  let islandLighting = false;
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

  function applyLighting(islands: boolean): void {
    if (!environment || !sun || !hemi || !bounce) return;
    islandLighting = islands;
    scene.fog = islands ? islandFog : defaultFog;
    scene.background = islands ? islandSky : defaultBackground;
    environment.skyDome.visible = !islands;
    scene.environmentIntensity = islands ? .44 : .95;
    renderer.toneMappingExposure = islands ? 1 : 1.06;
    hemi.color.setHex(islands ? 0xddefff : 0x9bc4e8);
    hemi.groundColor.setHex(islands ? 0x9380a6 : 0x6b5138);
    hemi.intensity = islands ? 1.15 : .92;
    sun.color.setHex(islands ? 0xfff1da : 0xffcf94);
    sun.intensity = islands ? 2.2 : 3.35;
    if (islands) sun.position.set(-24, 48, 20);
    else sun.position.copy(environment.sunDirection).multiplyScalar(38);
    bounce.intensity = islands ? .4 : .72;
    const extent = islands ? 85 : 24;
    Object.assign(sun.shadow.camera, { near: 4, far: 105, left: -extent, right: extent, top: extent, bottom: -extent });
    sun.shadow.camera.updateProjectionMatrix();
    sun.shadow.radius = 1;
    sun.shadow.bias = -.0005;
    sun.shadow.normalBias = .03;
    sun.shadow.intensity = .88;
    sun.shadow.needsUpdate = true;
  }

  return {
    renderer, scene, camera, prepareEnvironment, setShadowSize,
    draw(showWorld: boolean, elapsedTime: number, bloodTide: boolean, overview: boolean, boardMap: BoardMapId | null, renderCamera: THREE.Camera): void {
      const islands = showWorld && boardMap === 'astral';
      if (islands !== islandLighting) applyLighting(islands);
      if (showWorld && environment) {
        if (islands) {
          islandFog.near = overview ? 780 : 38;
          islandFog.far = overview ? 890 : 125;
        } else {
          environment.update(elapsedTime, bloodTide);
          defaultFog.color.lerp(bloodTide ? bloodFog : normalFog, 0.05);
          defaultFog.density = overview ? 0.0046 : 0.0082;
          environment.skyDome.position.copy(camera.position);
        }
      }
      renderer.render(showWorld ? scene : menuScene, showWorld ? renderCamera : camera);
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
