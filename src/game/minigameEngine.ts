import { createLobbyCharacter, type CharacterRig } from './lobbyCharacter';
import * as THREE from 'three';
import { getRealisticTextureBank } from './pbrTextures';
import { sound } from './sound';
import type { MinigameId, MinigameStanding, PlayerState } from './types';

export type MinigameTouchControl = 'up' | 'left' | 'down' | 'right' | 'jump';

interface RunnerState {
  playerId: number;
  isHuman: boolean;
  rig: CharacterRig;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  alive: boolean;
  eliminatedAt: number;
  jumpCooldown: number;
  aiTargetX: number;
  aiTargetZ: number;
  aiTimer: number;
}

interface CannonBall {
  mesh: THREE.Mesh;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  life: number;
}

interface FallingBlock {
  gx: number;
  gz: number;
  x: number;
  z: number;
  mesh: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
  state: 'solid' | 'shaking' | 'fallen';
  timer: number;
}

export class MinigameEngine {
  public readonly group = new THREE.Group();
  public readonly origin = new THREE.Vector3(0, 0, -64);

  private activeId: MinigameId | null = null;
  private running = false;
  private elapsed = 0;
  private duration = 16;

  private runners: RunnerState[] = [];
  private arenaContent = new THREE.Group();
  private cannonBalls: CannonBall[] = [];
  private cannonSpawnTimer = 0;
  private cannonMeshes: THREE.Group[] = [];

  private blocks: FallingBlock[] = [];
  private blockWaveTimer = 0;

  private readonly arenaGeometries = new Set<THREE.BufferGeometry>();
  private readonly arenaMaterials = new Set<THREE.Material>();
  private readonly keysDown = new Set<string>();
  private readonly touchControls = new Set<MinigameTouchControl>();
  private onCompleteCallback: ((standings: MinigameStanding[]) => void) | null = null;

  private hasControlFocus(target: EventTarget | null): boolean {
    return target instanceof Element && !!target.closest(
      'input, textarea, select, button, [role="button"], [contenteditable]:not([contenteditable="false"])',
    );
  }

  private readonly keyDownHandler = (e: KeyboardEvent) => {
    if (!this.running || e.defaultPrevented || this.hasControlFocus(e.target)
      || this.hasControlFocus(document.activeElement)) return;
    if (!['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) return;
    e.preventDefault();
    this.keysDown.add(e.code);
  };
  private readonly keyUpHandler = (e: KeyboardEvent) => {
    this.keysDown.delete(e.code);
  };
  private readonly releaseKeys = () => {
    this.keysDown.clear();
    this.touchControls.clear();
  };
  private readonly focusHandler = (e: FocusEvent) => {
    if (this.hasControlFocus(e.target)) this.releaseKeys();
  };

  constructor(scene: THREE.Scene) {
    this.group.position.copy(this.origin);
    this.group.visible = false;
    this.group.add(this.arenaContent);
    scene.add(this.group);

    window.addEventListener('keydown', this.keyDownHandler);
    window.addEventListener('keyup', this.keyUpHandler);
    window.addEventListener('blur', this.releaseKeys);
    window.addEventListener('focusin', this.focusHandler);
  }

  public getActiveId(): MinigameId | null {
    return this.activeId;
  }

  public getTimeLeft(): number {
    return Math.max(0, Number((this.duration - this.elapsed).toFixed(1)));
  }

  public getAliveCount(): number {
    return this.runners.filter((r) => r.alive).length;
  }

  public getHumanPosition(): [number, number, number] | null {
    const runner = this.runners.find((entry) => entry.isHuman);
    return runner ? [runner.x, runner.y, runner.z] : null;
  }

  public getCameraPose(aspect: number): { pos: THREE.Vector3; lookAt: THREE.Vector3 } {
    const cannon = this.activeId === 'cannon_circle';
    const lookAt = this.origin.clone().add(new THREE.Vector3(0, cannon ? 0.5 : 0.4, 0));
    const fit = Math.max(1, 0.98 / aspect);
    const pos = lookAt.clone().add(new THREE.Vector3(0, cannon ? 13 : 12.8, cannon ? 13 : 12.2).multiplyScalar(fit));
    return { pos, lookAt };
  }

  public triggerHumanJump(): void {
    if (!this.running) return;
    const human = this.runners.find((r) => r.isHuman && r.alive);
    if (human && human.y <= 0.05 && human.jumpCooldown <= 0) {
      human.vy = 8.4;
      human.jumpCooldown = 0.35;
      sound.jump();
    }
  }

  public setTouchControl(control: MinigameTouchControl, held: boolean): void {
    if (held && this.running) this.touchControls.add(control);
    else this.touchControls.delete(control);
  }

  public start(
    id: MinigameId,
    players: PlayerState[],
    onComplete: (standings: MinigameStanding[]) => void,
    durationSec = 16,
  ): void {
    this.clearArena();
    this.activeId = id;
    this.duration = durationSec;
    this.elapsed = 0;
    this.running = true;
    this.onCompleteCallback = onComplete;
    this.group.visible = true;

    if (id === 'cannon_circle') {
      this.setupCannonCircle();
    } else {
      this.setupBreakingBlocks();
    }

    this.trackArenaResources(this.arenaContent);

    players.forEach((p, idx) => {
      const rig = createLobbyCharacter(p.colorNum, p.partyLook);
      const theta = (idx / players.length) * Math.PI * 2 + Math.PI / 4;
      const pos = { x: Math.cos(theta) * 3.05, z: Math.sin(theta) * 3.05 };
      rig.root.position.set(pos.x, 0, pos.z);
      rig.setHighlight(p.isHuman);
      this.arenaContent.add(rig.root);
      this.runners.push({
        playerId: p.id,
        isHuman: p.isHuman,
        rig,
        x: pos.x,
        y: 0,
        z: pos.z,
        vx: 0,
        vy: 0,
        vz: 0,
        alive: true,
        eliminatedAt: -1,
        jumpCooldown: 0,
        aiTargetX: pos.x,
        aiTargetZ: pos.z,
        aiTimer: 0.25 + idx * 0.12,
      });
    });
  }

  private setupCannonCircle(): void {
    const tex = getRealisticTextureBank();
    const stoneMat = new THREE.MeshStandardMaterial({
      map: tex.stoneWall.map,
      normalMap: tex.stoneWall.normalMap,
      roughnessMap: tex.stoneWall.roughnessMap,
      color: 0xc2b69e,
      roughness: 0.88,
    });
    const cobbleMat = new THREE.MeshStandardMaterial({
      map: tex.cobble.map,
      normalMap: tex.cobble.normalMap,
      roughnessMap: tex.cobble.roughnessMap,
      color: 0xb0a48e,
      roughness: 0.85,
    });
    const bronzeMat = new THREE.MeshStandardMaterial({
      map: tex.goldBronze.map,
      normalMap: tex.goldBronze.normalMap,
      roughnessMap: tex.goldBronze.roughnessMap,
      color: 0xc7a35a,
      roughness: 0.4,
      metalness: 0.8,
    });

    // Weathered maritime stone fortress bastion platform
    const platform = new THREE.Mesh(new THREE.CylinderGeometry(6.5, 7.2, 2.2, 36), stoneMat);
    platform.position.y = -1.1;
    platform.receiveShadow = true;
    platform.castShadow = true;
    const innerRing = new THREE.Mesh(new THREE.CylinderGeometry(5.8, 5.8, 0.08, 36), cobbleMat);
    innerRing.position.y = 0.02;
    innerRing.receiveShadow = true;
    const rim = new THREE.Mesh(new THREE.TorusGeometry(6.15, 0.2, 10, 40), bronzeMat);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 0.05;
    this.arenaContent.add(platform, innerRing, rim);

    // 8 surrounding naval cast-iron cannons mounted on weathered oak rafts
    const ironMat = new THREE.MeshStandardMaterial({
      map: tex.castIron.map,
      normalMap: tex.castIron.normalMap,
      roughnessMap: tex.castIron.roughnessMap,
      color: 0x3b4048,
      roughness: 0.42,
      metalness: 0.86,
    });
    const woodMat = new THREE.MeshStandardMaterial({
      map: tex.wood.map,
      normalMap: tex.wood.normalMap,
      roughnessMap: tex.wood.roughnessMap,
      color: 0x734b2b,
      roughness: 0.84,
    });

    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2;
      const r = 9.0;
      const cg = new THREE.Group();
      const raft = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.42, 1.75), woodMat);
      raft.position.y = -0.15;
      raft.castShadow = true;
      raft.receiveShadow = true;
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.34, 1.55, 14), ironMat);
      barrel.rotation.x = Math.PI / 2;
      barrel.position.set(0, 0.45, 0.25);
      barrel.castShadow = true;
      cg.add(raft, barrel);
      cg.position.set(Math.cos(ang) * r, 0.15, Math.sin(ang) * r);
      cg.lookAt(0, 0.15, 0);
      this.arenaContent.add(cg);
      this.cannonMeshes.push(cg);
    }
    this.cannonSpawnTimer = 0.7;
  }

  private setupBreakingBlocks(): void {
    const tex = getRealisticTextureBank();
    const grid = 5;
    const step = 2.25;
    const offset = ((grid - 1) * step) / 2;
    for (let gx = 0; gx < grid; gx++) {
      for (let gz = 0; gz < grid; gz++) {
        const x = gx * step - offset;
        const z = gz * step - offset;
        const mat = new THREE.MeshStandardMaterial({
          map: tex.stoneWall.map,
          normalMap: tex.stoneWall.normalMap,
          roughnessMap: tex.stoneWall.roughnessMap,
          color: (gx + gz) % 2 === 0 ? 0xd0c3a8 : 0xb5a78c,
          roughness: 0.84,
          metalness: 0.06,
        });
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(2.08, 0.78, 2.08), mat);
        mesh.position.set(x, -0.39, z);
        mesh.receiveShadow = true;
        mesh.castShadow = true;
        this.arenaContent.add(mesh);
        this.blocks.push({ gx, gz, x, z, mesh, mat, state: 'solid', timer: 0 });
      }
    }
    this.blockWaveTimer = 0.9;
  }

  public stopAndHide(): void {
    this.running = false;
    this.group.visible = false;
    this.clearArena();
  }

  private trackArenaResources(root: THREE.Object3D): void {
    // 仅登记本引擎创建的场景对象，不遍历角色或释放材质引用的共享纹理。
    root.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      this.arenaGeometries.add(object.geometry);
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
        this.arenaMaterials.add(material);
      }
    });
  }

  private clearArena(): void {
    this.releaseKeys();
    for (const r of this.runners) {
      r.rig.dispose?.();
    }
    for (const geometry of this.arenaGeometries) geometry.dispose();
    for (const material of this.arenaMaterials) material.dispose();
    this.arenaGeometries.clear();
    this.arenaMaterials.clear();
    this.cannonBalls = [];
    this.cannonMeshes = [];
    this.blocks = [];
    this.runners = [];
    this.arenaContent.clear();
  }

  public update(dt: number, totalTime: number): void {
    if (!this.running || !this.activeId) return;
    const clampedDt = Math.min(dt, 0.05);
    this.elapsed += clampedDt;

    if (this.activeId === 'cannon_circle') {
      this.updateCannonCircle(clampedDt, totalTime);
    } else {
      this.updateBreakingBlocks(clampedDt, totalTime);
    }

    const aliveCount = this.getAliveCount();
    if (aliveCount <= 1 || this.elapsed >= this.duration) {
      this.finishMinigame();
    }
  }

  private updateHumanInput(speed: number): { mx: number; mz: number } {
    let mx = 0;
    let mz = 0;
    if (this.keysDown.has('KeyW') || this.keysDown.has('ArrowUp') || this.touchControls.has('up')) mz -= 1;
    if (this.keysDown.has('KeyS') || this.keysDown.has('ArrowDown') || this.touchControls.has('down')) mz += 1;
    if (this.keysDown.has('KeyA') || this.keysDown.has('ArrowLeft') || this.touchControls.has('left')) mx -= 1;
    if (this.keysDown.has('KeyD') || this.keysDown.has('ArrowRight') || this.touchControls.has('right')) mx += 1;
    if (this.keysDown.has('Space') || this.touchControls.has('jump')) this.triggerHumanJump();
    const len = Math.hypot(mx, mz);
    if (len > 0) {
      mx = (mx / len) * speed;
      mz = (mz / len) * speed;
    }
    return { mx, mz };
  }

  private updateCannonCircle(dt: number, totalTime: number): void {
    const tex = getRealisticTextureBank();
    this.cannonSpawnTimer -= dt;
    if (this.cannonSpawnTimer <= 0) {
      const interval = Math.max(0.42, 1.05 - this.elapsed * 0.038);
      this.cannonSpawnTimer = interval;
      const idx = Math.floor(Math.random() * this.cannonMeshes.length);
      const cannon = this.cannonMeshes[idx];
      const aliveList = this.runners.filter((r) => r.alive);
      const aimTarget = aliveList.length > 0 ? aliveList[Math.floor(Math.random() * aliveList.length)] : { x: 0, z: 0 };
      const jitterX = (Math.random() - 0.5) * 2.2;
      const jitterZ = (Math.random() - 0.5) * 2.2;
      const dx = aimTarget.x + jitterX - cannon.position.x;
      const dz = aimTarget.z + jitterZ - cannon.position.z;
      const len = Math.max(0.01, Math.hypot(dx, dz));
      const ballSpeed = 7.2 + this.elapsed * 0.28;

      const ballMesh = new THREE.Mesh(
        new THREE.SphereGeometry(0.42, 16, 12),
        new THREE.MeshStandardMaterial({
          map: tex.castIron.map,
          normalMap: tex.castIron.normalMap,
          color: 0x262930,
          roughness: 0.32,
          metalness: 0.85,
          emissive: 0x9e2a10,
          emissiveIntensity: 0.45,
        }),
      );
      this.trackArenaResources(ballMesh);
      ballMesh.castShadow = true;
      ballMesh.position.set(cannon.position.x * 0.86, 0.55, cannon.position.z * 0.86);
      this.arenaContent.add(ballMesh);

      this.cannonBalls.push({
        mesh: ballMesh,
        x: ballMesh.position.x,
        y: 0.55,
        z: ballMesh.position.z,
        vx: (dx / len) * ballSpeed,
        vz: (dz / len) * ballSpeed,
        life: 3.4,
      });
      sound.cannonFire();
    }

    for (let i = this.cannonBalls.length - 1; i >= 0; i--) {
      const b = this.cannonBalls[i];
      b.x += b.vx * dt;
      b.z += b.vz * dt;
      b.life -= dt;
      b.mesh.position.set(b.x, b.y, b.z);
      b.mesh.rotation.x += dt * 4;
      if (b.life <= 0) {
        this.arenaContent.remove(b.mesh);
        b.mesh.geometry.dispose();
        this.arenaGeometries.delete(b.mesh.geometry);
        for (const material of Array.isArray(b.mesh.material) ? b.mesh.material : [b.mesh.material]) {
          material.dispose();
          this.arenaMaterials.delete(material);
        }
        this.cannonBalls.splice(i, 1);
      }
    }

    const speed = 5.4;
    for (const r of this.runners) {
      if (!r.alive) {
        r.vy -= 18 * dt;
        r.x += r.vx * dt;
        r.y += r.vy * dt;
        r.z += r.vz * dt;
        r.rig.root.position.set(r.x, r.y, r.z);
        r.rig.root.rotation.x += 5 * dt;
        continue;
      }

      r.jumpCooldown = Math.max(0, r.jumpCooldown - dt);
      let mx = 0;
      let mz = 0;
      if (r.isHuman) {
        const res = this.updateHumanInput(speed);
        mx = res.mx;
        mz = res.mz;
      } else {
        let dodgeX = -r.x * 0.4;
        let dodgeZ = -r.z * 0.4;
        for (const b of this.cannonBalls) {
          const dx = r.x - b.x;
          const dz = r.z - b.z;
          const d = Math.hypot(dx, dz);
          if (d < 3.6 && d > 0.01) {
            const push = (3.6 - d) * 2.2;
            dodgeX += (dx / d) * push - (b.vz / 8) * 1.4;
            dodgeZ += (dz / d) * push + (b.vx / 8) * 1.4;
            if (d < 1.55 && r.y <= 0.05 && r.jumpCooldown <= 0 && Math.random() < 0.14) {
              r.vy = 8.2;
              r.jumpCooldown = 0.55;
            }
          }
        }
        const dl = Math.hypot(dodgeX, dodgeZ);
        if (dl > 0.15) {
          mx = (dodgeX / dl) * (speed * 0.88);
          mz = (dodgeZ / dl) * (speed * 0.88);
        }
      }

      r.x += mx * dt;
      r.z += mz * dt;
      const radial = Math.hypot(r.x, r.z);
      if (radial > 5.75) {
        r.x = (r.x / radial) * 5.75;
        r.z = (r.z / radial) * 5.75;
      }

      r.vy -= 22 * dt;
      r.y = Math.max(0, r.y + r.vy * dt);
      if (r.y === 0) r.vy = 0;

      if (Math.hypot(mx, mz) > 0.2) {
        r.rig.root.rotation.y = Math.atan2(mx, mz);
      }
      r.rig.root.position.set(r.x, r.y, r.z);
      r.rig.updateMotion(totalTime + r.playerId, r.y > 0 || r.vy > 0 ? 'jump' : Math.hypot(mx, mz) > 0.2 ? 'run' : 'idle');

      if (r.y < 0.95) {
        for (const b of this.cannonBalls) {
          if (Math.hypot(r.x - b.x, r.z - b.z) < 0.78) {
            r.alive = false;
            r.eliminatedAt = this.elapsed;
            r.vx = b.vx * 0.9;
            r.vy = 7.5;
            r.vz = b.vz * 0.9;
            sound.explosion();
            break;
          }
        }
      }
    }
  }

  private updateBreakingBlocks(dt: number, totalTime: number): void {
    this.blockWaveTimer -= dt;
    if (this.blockWaveTimer <= 0) {
      this.blockWaveTimer = Math.max(0.75, 1.55 - this.elapsed * 0.04);
      const solids = this.blocks.filter((b) => b.state === 'solid');
      const count = Math.min(Math.max(1, solids.length - 3), 4 + Math.floor(this.elapsed / 4));
      for (let i = 0; i < count && solids.length > 0; i++) {
        const pick = Math.floor(Math.random() * solids.length);
        const blk = solids.splice(pick, 1)[0];
        blk.state = 'shaking';
        blk.timer = 1.05;
        blk.mat.color.setHex(0xc95238);
        blk.mat.emissive.setHex(0x6e1a0a);
        blk.mat.emissiveIntensity = 0.45;
      }
    }

    for (const blk of this.blocks) {
      if (blk.state === 'shaking') {
        blk.timer -= dt;
        blk.mesh.position.x = blk.x + Math.sin(totalTime * 48) * 0.08;
        blk.mesh.position.z = blk.z + Math.cos(totalTime * 44) * 0.08;
        if (blk.timer <= 0) {
          blk.state = 'fallen';
          blk.timer = 2.4;
          blk.mesh.position.set(blk.x, -0.39, blk.z);
        }
      } else if (blk.state === 'fallen') {
        blk.timer -= dt;
        blk.mesh.position.y = Math.max(-4.5, blk.mesh.position.y - 10 * dt);
        if (blk.timer <= 0) {
          blk.state = 'solid';
          blk.mesh.position.set(blk.x, -0.39, blk.z);
          blk.mat.color.setHex((blk.gx + blk.gz) % 2 === 0 ? 0xd0c3a8 : 0xb5a78c);
          blk.mat.emissive.setHex(0x000000);
          blk.mat.emissiveIntensity = 0;
        }
      }
    }

    const speed = 5.4;
    for (const r of this.runners) {
      if (!r.alive) {
        r.vy -= 20 * dt;
        r.y += r.vy * dt;
        r.rig.root.position.set(r.x, r.y, r.z);
        r.rig.root.rotation.z += 4 * dt;
        continue;
      }

      r.jumpCooldown = Math.max(0, r.jumpCooldown - dt);
      let mx = 0;
      let mz = 0;

      if (r.isHuman) {
        const res = this.updateHumanInput(speed);
        mx = res.mx;
        mz = res.mz;
      } else {
        r.aiTimer -= dt;
        const under = this.findBlockUnder(r.x, r.z);
        if (r.aiTimer <= 0 || !under || under.state !== 'solid') {
          r.aiTimer = 0.22;
          const solidBlocks = this.blocks.filter((b) => b.state === 'solid');
          let best = solidBlocks[0];
          let bestD = Infinity;
          for (const sb of solidBlocks) {
            const d = Math.hypot(sb.x - r.x, sb.z - r.z);
            if (d < bestD) {
              bestD = d;
              best = sb;
            }
          }
          if (best) {
            r.aiTargetX = best.x + (Math.random() - 0.5) * 0.5;
            r.aiTargetZ = best.z + (Math.random() - 0.5) * 0.5;
          }
        }
        const dx = r.aiTargetX - r.x;
        const dz = r.aiTargetZ - r.z;
        const d = Math.hypot(dx, dz);
        if (d > 0.25) {
          mx = (dx / d) * (speed * 0.88);
          mz = (dz / d) * (speed * 0.88);
        }
      }

      r.x = THREE.MathUtils.clamp(r.x + mx * dt, -5.6, 5.6);
      r.z = THREE.MathUtils.clamp(r.z + mz * dt, -5.6, 5.6);

      const support = this.findBlockUnder(r.x, r.z);
      const hasFloor = support !== null && support.state !== 'fallen';

      r.vy -= 22 * dt;
      r.y += r.vy * dt;
      if (hasFloor && r.y <= 0 && r.vy <= 0) {
        r.y = 0;
        r.vy = 0;
      }

      if (r.y < -2.2) {
        r.alive = false;
        r.eliminatedAt = this.elapsed;
        sound.hit();
      }

      if (Math.hypot(mx, mz) > 0.2) {
        r.rig.root.rotation.y = Math.atan2(mx, mz);
      }
      r.rig.root.position.set(r.x, r.y, r.z);
      const airborne = r.y > 0 || r.vy > 0;
      const state = r.y < 0 && !hasFloor ? 'fall' : airborne ? 'jump' : Math.hypot(mx, mz) > 0.2 ? 'run' : 'idle';
      r.rig.updateMotion(totalTime + r.playerId, state);
    }
  }

  private findBlockUnder(x: number, z: number): FallingBlock | null {
    for (const blk of this.blocks) {
      if (Math.abs(x - blk.x) <= 1.08 && Math.abs(z - blk.z) <= 1.08) {
        return blk;
      }
    }
    return null;
  }

  private finishMinigame(): void {
    this.running = false;
    this.releaseKeys();
    const sorted = [...this.runners].sort((a, b) => {
      if (a.alive && !b.alive) return -1;
      if (!a.alive && b.alive) return 1;
      return b.eliminatedAt - a.eliminatedAt;
    });

    const standings: MinigameStanding[] = [];
    let currentRank = 1;
    sorted.forEach((r, idx) => {
      if (idx > 0) {
        const prev = sorted[idx - 1];
        const tied = r.alive && prev.alive;
        if (!tied) currentRank = idx + 1;
      }
      standings.push({
        playerId: r.playerId,
        rank: currentRank,
        survivedSec: Number((r.alive ? this.elapsed : r.eliminatedAt).toFixed(1)),
        eliminated: !r.alive,
        keysAwarded: 0,
        itemAwarded: null,
      });
    });

    this.onCompleteCallback?.(standings);
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.keyDownHandler);
    window.removeEventListener('keyup', this.keyUpHandler);
    window.removeEventListener('blur', this.releaseKeys);
    window.removeEventListener('focusin', this.focusHandler);
    this.stopAndHide();
    this.activeId = null;
    this.onCompleteCallback = null;
    this.group.removeFromParent();
  }
}
