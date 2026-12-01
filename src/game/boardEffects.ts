import * as THREE from 'three';

export type BoardEffectTask = (dt: number) => boolean;

interface TimedFx {
  mesh: THREE.Mesh;
  elapsed: number;
  duration: number;
  update: (t: number, dt: number) => void;
}

export class BoardEffects {
  private fxList: TimedFx[] = [];
  private readonly owned = new Set<THREE.Mesh>();
  private activeFx: THREE.Mesh | null = null;

  constructor(
    private readonly getGroup: () => THREE.Group,
    private readonly setActiveTask: (task: BoardEffectTask | null) => void,
  ) {}

  private removeAndDispose(mesh: THREE.Mesh): void {
    if (!this.owned.delete(mesh)) return;
    mesh.removeFromParent();
    mesh.geometry.dispose();
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const material of materials) material.dispose();
  }

  public clear(): void {
    if (this.activeFx) {
      this.activeFx = null;
      this.setActiveTask(null);
    }
    for (const mesh of this.owned) {
      this.removeAndDispose(mesh);
    }
    this.fxList = [];
  }

  public update(dt: number): void {
    for (let i = this.fxList.length - 1; i >= 0; i--) {
      const f = this.fxList[i];
      f.elapsed += dt;
      const t = Math.min(1, f.elapsed / f.duration);
      f.update(t, dt);
      if (t >= 1) {
        this.removeAndDispose(f.mesh);
        this.fxList.splice(i, 1);
      }
    }
  }

  public spawnRingBurst(pos: THREE.Vector3, colorHex: number): void {
    const mesh = new THREE.Mesh(
      new THREE.RingGeometry(0.25, 0.52, 20),
      new THREE.MeshBasicMaterial({ color: colorHex, side: THREE.DoubleSide, transparent: true, opacity: 0.9 }),
    );
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(pos.x, pos.y + 0.14, pos.z);
    this.owned.add(mesh);
    this.getGroup().add(mesh);
    this.fxList.push({
      mesh,
      elapsed: 0,
      duration: 0.45,
      update: (t) => {
        const s = 1 + t * 3.4;
        mesh.scale.set(s, s, 1);
        (mesh.material as THREE.MeshBasicMaterial).opacity = 1 - t;
      },
    });
  }

  public spawnWreckingBallFx(targetPos: THREE.Vector3, onImpact: () => void): void {
    const ball = new THREE.Mesh(
      new THREE.SphereGeometry(0.65, 16, 14),
      new THREE.MeshStandardMaterial({ color: 0x343942, roughness: 0.3, metalness: 0.78 }),
    );
    ball.castShadow = true;
    ball.position.set(targetPos.x, targetPos.y + 9.5, targetPos.z);
    this.owned.add(ball);
    this.activeFx = ball;
    this.getGroup().add(ball);

    let elapsed = 0;
    const dur = 0.45;
    this.setActiveTask((dt) => {
      if (!this.owned.has(ball)) return false;
      elapsed += dt;
      const t = Math.min(1, elapsed / dur);
      ball.position.y = THREE.MathUtils.lerp(targetPos.y + 9.5, targetPos.y + 0.65, t * t);
      if (t >= 1) {
        this.removeAndDispose(ball);
        this.activeFx = null;
        this.setActiveTask(null);
        onImpact();
        return false;
      }
      return false;
    });
  }

  public spawnGloveProjectileFx(fromPos: THREE.Vector3, toPos: THREE.Vector3, onImpact: () => void): void {
    const glove = new THREE.Mesh(
      new THREE.SphereGeometry(0.48, 14, 12),
      new THREE.MeshStandardMaterial({ color: 0xd93831, roughness: 0.42 }),
    );
    glove.scale.set(1.0, 0.9, 1.3);
    glove.position.set(fromPos.x, fromPos.y + 0.9, fromPos.z);
    this.owned.add(glove);
    this.activeFx = glove;
    this.getGroup().add(glove);

    let elapsed = 0;
    const dur = 0.42;
    this.setActiveTask((dt) => {
      if (!this.owned.has(glove)) return false;
      elapsed += dt;
      const t = Math.min(1, elapsed / dur);
      glove.position.lerpVectors(
        new THREE.Vector3(fromPos.x, fromPos.y + 0.9, fromPos.z),
        new THREE.Vector3(toPos.x, toPos.y + 0.9, toPos.z),
        t,
      );
      if (t >= 1) {
        this.removeAndDispose(glove);
        this.activeFx = null;
        this.setActiveTask(null);
        onImpact();
        return false;
      }
      return false;
    });
  }

  public spawnLaserFx(targetPos: THREE.Vector3, onImpact: () => void): void {
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.38, 0.48, 16, 14),
      new THREE.MeshBasicMaterial({ color: 0xff304f, transparent: true, opacity: 0.92 }),
    );
    beam.position.set(targetPos.x, targetPos.y + 8, targetPos.z);
    this.owned.add(beam);
    this.activeFx = beam;
    this.getGroup().add(beam);

    let elapsed = 0;
    const dur = 0.5;
    this.setActiveTask((dt) => {
      if (!this.owned.has(beam)) return false;
      elapsed += dt;
      const t = Math.min(1, elapsed / dur);
      const pulse = 1 + Math.sin(t * Math.PI * 5) * 0.28;
      beam.scale.set(pulse, 1, pulse);
      if (t >= 1) {
        this.removeAndDispose(beam);
        this.activeFx = null;
        this.setActiveTask(null);
        onImpact();
        return false;
      }
      return false;
    });
  }
}
