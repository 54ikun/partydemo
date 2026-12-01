import * as THREE from 'three';
import { bindAssetRenderer } from '../game/assetSlots';
import { GAME_CONFIG } from '../game/config';
import { setupGoldenHourEnvironment } from '../game/realisticEnv';

export function createGameScene(canvas: HTMLCanvasElement) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  bindAssetRenderer(renderer);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(GAME_CONFIG.background);
  scene.fog = new THREE.FogExp2(0xcfa57b, 0.0082);
  const camera = new THREE.PerspectiveCamera(46, 1, 0.2, 260);
  camera.position.set(0, 15, 20);
  const menuScene = new THREE.Scene();
  menuScene.background = new THREE.Color(0x101c24);
  let environment: ReturnType<typeof setupGoldenHourEnvironment> | null = null;
  const lights: THREE.Light[] = [];
  const normalFog = new THREE.Color(0xcfa57b);
  const bloodFog = new THREE.Color(0x6e3136);

  function prepareEnvironment(): THREE.Vector3 {
    if (environment) return environment.sunDirection;
    environment = setupGoldenHourEnvironment(renderer, scene);
    const hemi = new THREE.HemisphereLight(0x9bc4e8, 0x6b5138, 0.92);
    const sun = new THREE.DirectionalLight(0xffcf94, 3.35);
    sun.position.copy(environment.sunDirection).multiplyScalar(38);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { near: 4, far: 96, left: -24, right: 24, top: 24, bottom: -24 });
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.03;
    const bounce = new THREE.DirectionalLight(0x6da4cc, 0.72);
    bounce.position.set(18, 9, -16);
    lights.push(hemi, sun, bounce);
    scene.add(...lights);
    return environment.sunDirection;
  }

  return {
    renderer, scene, camera, prepareEnvironment,
    draw(showWorld: boolean, elapsedTime: number, bloodTide: boolean): void {
      if (showWorld && environment) {
        environment.update(elapsedTime, bloodTide);
        if (scene.fog instanceof THREE.FogExp2) scene.fog.color.lerp(bloodTide ? bloodFog : normalFog, 0.05);
        environment.skyDome.position.copy(camera.position);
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
