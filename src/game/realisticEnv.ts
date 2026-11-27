import * as THREE from 'three';

export interface GoldenHourEnvironment {
  sunDirection: THREE.Vector3;
  skyDome: THREE.Mesh;
  envRT: THREE.WebGLRenderTarget;
  update(time: number, bloodTide: boolean): void;
  dispose(): void;
}

const SKY_VERT = /* glsl */ `
  varying vec3 vWorldDir;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldDir = normalize(position);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const SKY_FRAG = /* glsl */ `
  uniform vec3 uSunDir;
  uniform float uTime;
  uniform float uBlood;
  varying vec3 vWorldDir;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }
  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
      f.y
    );
  }
  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * noise(p);
      p = p * 2.05 + vec2(11.3, 5.7);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 dir = normalize(vWorldDir);
    float elev = clamp(dir.y, -0.25, 1.0);
    float tZenith = pow(max(elev, 0.0), 0.52);

    // Golden Hour Caribbean sky gradient
    vec3 horizonGold = mix(vec3(0.96, 0.72, 0.48), vec3(0.58, 0.24, 0.25), uBlood);
    vec3 midSky = mix(vec3(0.46, 0.66, 0.82), vec3(0.32, 0.22, 0.28), uBlood);
    vec3 zenithBlue = mix(vec3(0.14, 0.34, 0.58), vec3(0.14, 0.11, 0.18), uBlood);

    vec3 col = mix(horizonGold, midSky, smoothstep(0.0, 0.34, tZenith));
    col = mix(col, zenithBlue, smoothstep(0.28, 0.92, tZenith));

    // Below horizon reflection haze
    if (dir.y < 0.0) {
      vec3 deepSeaBounce = mix(vec3(0.12, 0.25, 0.34), vec3(0.2, 0.08, 0.1), uBlood);
      col = mix(horizonGold * 0.72, deepSeaBounce, clamp(-dir.y * 4.0, 0.0, 1.0));
    }

    // Mie sun scattering & warm solar disk
    float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
    col += vec3(1.0, 0.66, 0.34) * pow(sunDot, 5.0) * 0.42;
    col += vec3(1.0, 0.84, 0.56) * pow(sunDot, 42.0) * 0.75;
    col += vec3(1.0, 0.97, 0.88) * smoothstep(0.9965, 0.9992, sunDot) * 2.4;

    // Soft realistic sunset cloud bands in upper hemisphere
    if (dir.y > 0.03) {
      vec2 uv = dir.xz / (dir.y + 0.18) * 0.42 + vec2(uTime * 0.004, -uTime * 0.002);
      float c = fbm(uv * 2.4);
      float cloudMask = smoothstep(0.47, 0.74, c) * smoothstep(0.03, 0.2, dir.y) * smoothstep(0.92, 0.35, dir.y);
      vec3 cloudDark = mix(vec3(0.55, 0.52, 0.58), vec3(0.32, 0.18, 0.22), uBlood);
      vec3 cloudLit = mix(vec3(1.0, 0.82, 0.62), vec3(0.88, 0.46, 0.42), uBlood);
      vec3 cloudCol = mix(cloudDark, cloudLit, clamp(0.35 + pow(sunDot, 2.5) * 0.95, 0.0, 1.0));
      col = mix(col, cloudCol, cloudMask * 0.72);
    }

    gl_FragColor = vec4(col, 1.0);
  }
`;

export function setupGoldenHourEnvironment(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
): GoldenHourEnvironment {
  // Low golden Caribbean sunset sun coming from front-left/west-southwest
  const sunDirection = new THREE.Vector3(-0.62, 0.42, 0.66).normalize();

  const skyUniforms = {
    uSunDir: { value: sunDirection.clone() },
    uTime: { value: 0 },
    uBlood: { value: 0 },
  };

  const skyMat = new THREE.ShaderMaterial({
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    uniforms: skyUniforms,
    side: THREE.BackSide,
    depthWrite: false,
  });

  const skyGeo = new THREE.SphereGeometry(185, 32, 20);
  const skyDome = new THREE.Mesh(skyGeo, skyMat);
  skyDome.frustumCulled = false;
  scene.add(skyDome);

  // Build PMREM IBL environment map from the same golden hour sky for authentic metallic & water reflections
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const envScene = new THREE.Scene();
  const envSkyMat = new THREE.ShaderMaterial({
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    uniforms: {
      uSunDir: { value: sunDirection.clone() },
      uTime: { value: 0 },
      uBlood: { value: 0 },
    },
    side: THREE.BackSide,
  });
  const envMesh = new THREE.Mesh(new THREE.SphereGeometry(40, 24, 16), envSkyMat);
  envScene.add(envMesh);
  const envRT = pmrem.fromScene(envScene, 0.02);
  scene.environment = envRT.texture;
  scene.environmentIntensity = 0.95;

  envMesh.geometry.dispose();
  envSkyMat.dispose();
  pmrem.dispose();

  return {
    sunDirection,
    skyDome,
    envRT,
    update(time: number, bloodTide: boolean) {
      skyUniforms.uTime.value = time;
      const targetBlood = bloodTide ? 1 : 0;
      skyUniforms.uBlood.value = THREE.MathUtils.lerp(skyUniforms.uBlood.value, targetBlood, 0.05);
    },
    dispose() {
      scene.remove(skyDome);
      skyGeo.dispose();
      skyMat.dispose();
      envRT.dispose();
      if (scene.environment === envRT.texture) {
        scene.environment = null;
      }
    },
  };
}

const OCEAN_VERT = /* glsl */ `
  uniform float uTime;
  uniform float uWaveAmp;
  varying vec3 vWorldPos;
  varying float vWaveH;

  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    float w1 = sin(wp.x * 0.24 + uTime * 1.15) * cos(wp.z * 0.19 - uTime * 0.85);
    float w2 = sin((wp.x * 0.42 - wp.z * 0.36) + uTime * 1.55) * 0.55;
    float w3 = cos((wp.x * 0.14 + wp.z * 0.48) - uTime * 0.95) * 0.45;
    float h = (w1 + w2 + w3) * 0.085 * uWaveAmp;
    wp.y += h;
    vWaveH = h;
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const OCEAN_FRAG = /* glsl */ `
  uniform float uTime;
  uniform vec3 uSunDir;
  uniform float uBlood;
  uniform vec3 uFogColor;
  uniform float uFogDensity;
  varying vec3 vWorldPos;
  varying float vWaveH;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }
  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
      f.y
    );
  }

  // Elliptical SDF to island footprints for authentic shallow turquoise & shoreline surf foam
  float ellipseSdf(vec2 p, vec2 c, vec2 r) {
    vec2 q = (p - c) / r;
    return (length(q) - 1.0) * min(r.x, r.y);
  }

  float shoreDist(vec2 xz) {
    float d = ellipseSdf(xz, vec2(-2.0, 5.4), vec2(12.3, 4.4));
    d = min(d, ellipseSdf(xz, vec2(-9.6, 1.6), vec2(3.7, 5.7)));
    d = min(d, ellipseSdf(xz, vec2(9.8, -1.6), vec2(3.7, 5.3)));
    d = min(d, ellipseSdf(xz, vec2(-1.5, -6.5), vec2(9.6, 3.5)));
    d = min(d, ellipseSdf(xz, vec2(1.4, -0.2), vec2(5.4, 4.2)));
    // Podium & Minigame circular islands
    d = min(d, length(xz - vec2(0.0, 60.0)) - 7.8);
    d = min(d, length(xz - vec2(0.0, -64.0)) - 7.2);
    return d;
  }

  float waveHeight(vec2 p) {
    float a = noise(p * 0.42 + vec2(uTime * 0.24, uTime * 0.16));
    float b = noise(p * 1.15 - vec2(uTime * 0.36, -uTime * 0.22));
    float c = noise(p * 2.6 + vec2(-uTime * 0.48, uTime * 0.34));
    return a * 0.55 + b * 0.3 + c * 0.15;
  }

  void main() {
    vec2 p = vWorldPos.xz;
    float eps = 0.22;
    float hC = waveHeight(p);
    float hX = waveHeight(p + vec2(eps, 0.0));
    float hZ = waveHeight(p + vec2(0.0, eps));
    vec3 N = normalize(vec3((hC - hX) * 1.35, 1.0, (hC - hZ) * 1.35));

    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(uSunDir);

    // Depth-based Caribbean water absorption (turquoise shallows -> deep sapphire ocean)
    float distShore = shoreDist(p);
    float shallow = 1.0 - smoothstep(-0.4, 5.2, distShore);

    vec3 deepCol = mix(vec3(0.04, 0.19, 0.31), vec3(0.22, 0.05, 0.08), uBlood);
    vec3 shallowCol = mix(vec3(0.11, 0.52, 0.54), vec3(0.46, 0.12, 0.15), uBlood);
    vec3 waterBase = mix(deepCol, shallowCol, shallow);

    // Subsurface turquoise scatter on wave crests facing sun
    float sss = pow(max(dot(V, -L + N * 0.6), 0.0), 3.0) * (0.35 + shallow * 0.65);
    waterBase += mix(vec3(0.08, 0.44, 0.42), vec3(0.32, 0.07, 0.07), uBlood) * sss * 0.6;

    // Fresnel golden-hour sky reflection
    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 4.0);
    vec3 skyReflect = mix(vec3(0.95, 0.72, 0.48), vec3(0.36, 0.54, 0.72), clamp(N.y * 0.7, 0.0, 1.0));
    skyReflect = mix(skyReflect, vec3(0.55, 0.2, 0.22), uBlood);

    vec3 col = mix(waterBase, skyReflect, clamp(0.14 + fresnel * 0.72, 0.0, 0.88));

    // Crisp sun specular glitter path across ripples
    vec3 H = normalize(L + V);
    float specBroad = pow(max(dot(N, H), 0.0), 42.0) * 0.45;
    float specSharp = pow(max(dot(N, H), 0.0), 260.0) * 2.1;
    vec3 sunTint = mix(vec3(1.0, 0.84, 0.56), vec3(1.0, 0.45, 0.35), uBlood);
    col += sunTint * (specBroad + specSharp);

    // Animated organic shoreline foam rings
    float foamNoise = noise(p * 1.45 + vec2(uTime * 0.22, -uTime * 0.18));
    float surfWave = sin(distShore * 3.8 - uTime * 2.4 + foamNoise * 3.5) * 0.5 + 0.5;
    float nearEdge = 1.0 - smoothstep(-0.35, 1.65, distShore);
    float foam = smoothstep(0.45, 0.82, nearEdge * (0.65 + surfWave * 0.55) + (foamNoise - 0.5) * 0.35);
    vec3 foamCol = mix(vec3(0.96, 0.94, 0.88), vec3(0.86, 0.62, 0.6), uBlood);
    col = mix(col, foamCol, foam * 0.78);

    // Exponential atmospheric perspective fog matching golden sunset horizon
    float distCam = length(cameraPosition - vWorldPos);
    float fogFactor = 1.0 - exp(-pow(distCam * uFogDensity, 2.0));
    col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

    gl_FragColor = vec4(col, 1.0);
  }
`;

export interface RealisticOceanHandle {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  update(time: number, bloodTide: boolean): void;
  dispose(): void;
}

export function createRealisticOcean(sunDirection: THREE.Vector3): RealisticOceanHandle {
  const normalFog = new THREE.Color(0xcfa57b);
  const bloodFog = new THREE.Color(0x6e3136);

  const uniforms = {
    uTime: { value: 0 },
    uWaveAmp: { value: 1.0 },
    uSunDir: { value: sunDirection.clone() },
    uBlood: { value: 0 },
    uFogColor: { value: normalFog.clone() },
    uFogDensity: { value: 0.0082 },
  };

  const material = new THREE.ShaderMaterial({
    vertexShader: OCEAN_VERT,
    fragmentShader: OCEAN_FRAG,
    uniforms,
  });

  const geo = new THREE.PlaneGeometry(260, 260, 110, 110);
  const mesh = new THREE.Mesh(geo, material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = -0.04;

  return {
    mesh,
    material,
    update(time: number, bloodTide: boolean) {
      uniforms.uTime.value = time;
      const targetBlood = bloodTide ? 1 : 0;
      uniforms.uBlood.value = THREE.MathUtils.lerp(uniforms.uBlood.value, targetBlood, 0.05);
      uniforms.uWaveAmp.value = THREE.MathUtils.lerp(uniforms.uWaveAmp.value, bloodTide ? 1.75 : 1.0, 0.05);
      uniforms.uFogColor.value.lerp(bloodTide ? bloodFog : normalFog, 0.05);
      const targetY = bloodTide ? 0.16 : -0.04;
      mesh.position.y = THREE.MathUtils.lerp(mesh.position.y, targetY, 0.06);
    },
    dispose() {
      geo.dispose();
      material.dispose();
    },
  };
}
