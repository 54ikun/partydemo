import * as THREE from 'three';
import asset from './assets/board-dice.json';

const DICE_HEIGHT = 2.8;
const RESULT_LIFETIME = 4.5;
const INITIAL_DIGITS = [0, 1, 7, 5, 2, 2, 5, 5];
const RESULT_FONT = 'PummelDiceResult';
const RESULT_TEXTURE_SIZE = 256;
const { confetti, result: resultStyle } = asset;
let resultFont: Promise<void> | undefined;

interface ConfettiPiece {
  direction: THREE.Vector3;
  radius: number;
  speed: number;
  size: number;
  lifetime: number;
  rotation: THREE.Euler;
  spin: THREE.Vector3;
}

function loadResultFont(): Promise<void> {
  resultFont ??= new FontFace(RESULT_FONT, `url(${import.meta.env.BASE_URL}assets/props/pummel-dice/dice-result.otf)`)
    .load().then(font => { document.fonts.add(font); }).catch(() => { resultFont = undefined; });
  return resultFont;
}

function createGeometry(data: typeof asset.shell) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(data.positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(data.normals, 3));
  geometry.setIndex(data.indices);
  return geometry;
}

function spawnScale(keys: number[][], time: number): number {
  const key = keys[time < keys[1][0] ? 0 : time < keys[2][0] ? 1 : 2];
  const [start, cubic, quadratic, linear, value] = key;
  const t = time - start;
  return ((cubic * t + quadratic) * t + linear) * t + value;
}

function evaluateCurve(keys: number[][], time: number): number {
  const next = keys.findIndex(([keyTime]) => time < keyTime);
  if (next === 0) return keys[0][1];
  if (next === -1) return keys[keys.length - 1][1];
  const [start, startValue, , startSlope] = keys[next - 1];
  const [end, endValue, endSlope] = keys[next];
  const width = end - start;
  const t = (time - start) / width;
  const t2 = t * t;
  const t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * startValue + (t3 - 2 * t2 + t) * width * startSlope
    + (-2 * t3 + 3 * t2) * endValue + (t3 - t2) * width * endSlope;
}

function randomBetween([min, max]: number[]): number {
  return THREE.MathUtils.lerp(min, max, Math.random());
}

export class BoardDice {
  readonly root = new THREE.Group();
  readonly ready = loadResultFont();
  private readonly dice = new THREE.Group();
  private readonly shell = createGeometry(asset.shell);
  private readonly digits = asset.digits.map(createGeometry);
  private readonly shellMaterial = new THREE.MeshStandardMaterial({
    color: new THREE.Color().fromArray(asset.colors[0]).convertSRGBToLinear(),
    roughness: 1,
  });
  private readonly numberMaterial = new THREE.MeshStandardMaterial({
    color: new THREE.Color().fromArray(asset.colors[1]).convertSRGBToLinear(),
    emissive: new THREE.Color().fromArray(asset.colors[2]).convertSRGBToLinear(),
    roughness: 1,
  });
  private readonly faces = INITIAL_DIGITS.map((digit, index) => {
    const face = new THREE.Mesh(this.digits[digit], this.numberMaterial);
    face.rotation.y = -(index % 4) * Math.PI / 2;
    if (index >= 4) face.scale.y = -1;
    return face;
  });
  private readonly numberCanvas = document.createElement('canvas');
  private readonly resultTexture: THREE.CanvasTexture;
  private readonly result: THREE.Sprite;
  private readonly resultPosition = new THREE.Vector3();
  private readonly pieces = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(),
    new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, toneMapped: false }),
    confetti.count,
  );
  private readonly particle = new THREE.Object3D();
  private readonly particleRotation = new THREE.Euler();
  private readonly flakes: ConfettiPiece[] = [];
  private confettiAge = 0;
  private resultAge = 0;
  private age = 0;
  private numberAge = 0;

  constructor() {
    const graphic = new THREE.Group();
    graphic.scale.setScalar(asset.faceScale);
    graphic.add(new THREE.Mesh(this.shell, this.shellMaterial), ...this.faces);
    this.dice.add(graphic);
    this.dice.visible = false;
    this.numberCanvas.width = this.numberCanvas.height = RESULT_TEXTURE_SIZE;
    this.resultTexture = new THREE.CanvasTexture(this.numberCanvas);
    this.resultTexture.colorSpace = THREE.SRGBColorSpace;
    this.result = new THREE.Sprite(new THREE.SpriteMaterial({
      map: this.resultTexture, transparent: true, depthWrite: false, depthTest: false,
      toneMapped: false, sizeAttenuation: false,
    }));
    this.result.renderOrder = 5;
    this.result.visible = false;
    this.pieces.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.pieces.frustumCulled = false;
    this.pieces.visible = false;
    this.root.add(this.dice, this.pieces, this.result);
  }

  update(dt: number, camera: THREE.PerspectiveCamera, playerPosition?: THREE.Vector3): void {
    if (this.pieces.visible) {
      this.updateConfetti(camera);
      this.confettiAge += dt;
    }
    if (this.result.visible) {
      this.resultAge += dt;
      const t = this.resultAge / RESULT_LIFETIME;
      this.result.visible = t < 1;
      this.result.position.y = this.resultPosition.y + resultStyle.rise * evaluateCurve(resultStyle.height, t);
      this.result.material.opacity = THREE.MathUtils.clamp(evaluateCurve(resultStyle.alpha, t), 0, 1);
      const scale = RESULT_TEXTURE_SIZE / (resultStyle.referenceHeight * camera.projectionMatrix.elements[5]);
      this.result.scale.setScalar(scale * Math.max(0, evaluateCurve(resultStyle.scale, t)));
    }

    if (!playerPosition) {
      this.dice.visible = false;
      return;
    }
    if (!this.dice.visible) {
      this.age = this.numberAge = 0;
      this.faces.forEach((face, index) => { face.geometry = this.digits[INITIAL_DIGITS[index]]; });
      this.dice.visible = true;
    }
    this.age += dt;
    this.numberAge += dt;
    if (this.numberAge >= asset.numberInterval) {
      this.numberAge = 0;
      for (const face of this.faces) face.geometry = this.digits[Math.floor(Math.random() * (this.digits.length - 1))];
    }
    this.dice.position.copy(playerPosition);
    this.dice.position.y += DICE_HEIGHT + asset.hoverHeight * evaluateCurve(asset.hoverKeys, this.age / asset.hoverTime);
    this.dice.rotation.y = THREE.MathUtils.degToRad(asset.rotation) * this.age;
    const [x, y, z] = asset.scaleKeys;
    this.dice.scale.set(spawnScale(x, this.age), spawnScale(y, this.age), spawnScale(z, this.age));
  }

  reveal(value: number, camera: THREE.PerspectiveCamera): void {
    this.dice.visible = false;
    this.resultPosition.copy(this.dice.position);
    this.spawnConfetti(camera);
    const context = this.numberCanvas.getContext('2d');
    if (!context) return;
    const center = RESULT_TEXTURE_SIZE / 2;
    context.clearRect(0, 0, RESULT_TEXTURE_SIZE, RESULT_TEXTURE_SIZE);
    context.font = `${resultStyle.fontSize * 2}px "${RESULT_FONT}", Georgia, serif`;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.lineJoin = 'round';
    context.lineWidth = resultStyle.outline * 4;
    context.strokeStyle = '#000';
    context.fillStyle = '#fff';
    context.strokeText(String(value), center, center);
    context.fillText(String(value), center, center);
    this.resultTexture.needsUpdate = true;
    this.result.position.copy(this.resultPosition);
    const scale = RESULT_TEXTURE_SIZE / (resultStyle.referenceHeight * camera.projectionMatrix.elements[5]);
    this.result.scale.setScalar(scale * evaluateCurve(resultStyle.scale, 0));
    this.result.material.opacity = 1;
    this.resultAge = 0;
    this.result.visible = true;
  }

  clear(): void {
    this.dice.visible = this.result.visible = this.pieces.visible = false;
  }

  private spawnConfetti(camera: THREE.PerspectiveCamera): void {
    this.flakes.length = 0;
    this.confettiAge = 0;
    const color = new THREE.Color();
    for (let i = 0; i < confetti.count; i++) {
      const t = Math.random();
      const key = confetti.colors.find(([time]) => t <= time) ?? confetti.colors[confetti.colors.length - 1];
      this.pieces.setColorAt(i, color.setRGB(key[1], key[2], key[3], THREE.SRGBColorSpace));
      this.flakes.push({
        direction: new THREE.Vector3().randomDirection(),
        radius: confetti.radius * Math.cbrt(Math.random()),
        speed: randomBetween(confetti.speed),
        size: randomBetween(confetti.size),
        lifetime: randomBetween(confetti.life),
        rotation: new THREE.Euler(Math.random() * Math.PI * 2, Math.random() * Math.PI * 2, Math.random() * Math.PI * 2),
        spin: new THREE.Vector3(randomBetween(confetti.spin), randomBetween(confetti.spin), randomBetween(confetti.spin)),
      });
    }
    if (this.pieces.instanceColor) this.pieces.instanceColor.needsUpdate = true;
    this.pieces.position.copy(this.resultPosition);
    this.updateConfetti(camera);
  }

  private updateConfetti(camera: THREE.PerspectiveCamera): void {
    const age = this.confettiAge;
    let alive = false;
    const fall = .5 * 9.81 * confetti.gravity * age * age;
    this.flakes.forEach((flake, index) => {
      const visible = age < flake.lifetime;
      alive ||= visible;
      this.particle.position.copy(flake.direction).multiplyScalar(flake.radius + flake.speed * age).y -= fall;
      this.particleRotation.set(flake.rotation.x + flake.spin.x * age, flake.rotation.y + flake.spin.y * age,
        flake.rotation.z + flake.spin.z * age);
      this.particle.quaternion.setFromEuler(this.particleRotation).premultiply(camera.quaternion);
      this.particle.scale.setScalar(visible ? flake.size : 0);
      this.particle.updateMatrix();
      this.pieces.setMatrixAt(index, this.particle.matrix);
    });
    this.pieces.visible = alive;
    this.pieces.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.root.removeFromParent();
    this.shell.dispose();
    for (const digit of this.digits) digit.dispose();
    this.shellMaterial.dispose();
    this.numberMaterial.dispose();
    this.resultTexture.dispose();
    this.result.material.dispose();
    this.pieces.dispose();
    this.pieces.geometry.dispose();
    this.pieces.material.dispose();
  }
}
