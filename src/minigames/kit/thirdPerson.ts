import { Vector3 } from 'three';
import type { MinigameCameraPose } from '../sdk';

interface CameraOptions {
  distance?: number;
  height?: number;
  pitch?: number;
}

/** One local orbit per session. Yaw zero places the eye on +Z looking towards -Z. */
export class ThirdPersonCamera {
  private readonly pose = { position: new Vector3(), lookAt: new Vector3() };
  private basis = 0;
  private heading = 0;
  private manualYaw?: number;
  private pitch: number;

  constructor(private readonly options: CameraOptions = {}) {
    this.pitch = options.pitch ?? .46;
    this.follow(0, 0, 0);
  }

  /** The input basis may turn with a track. An independent heading can follow a character. */
  follow(x: number, y: number, z: number, basisYaw = 0, heading = basisYaw): void {
    this.pose.lookAt.set(x, y + (this.options.height ?? 1.1), z);
    this.basis = basisYaw;
    this.heading = heading;
  }

  get yaw(): number { return this.manualYaw ?? this.heading; }
  get movementYaw(): number { return this.yaw - this.basis; }

  /** Drag distances are fractions of the short screen edge, independent of rendering scale. */
  drag(dx: number, dy: number): void {
    if (dx) this.manualYaw = this.yaw - dx * Math.PI * 1.4;
    this.pitch = Math.max(.12, Math.min(1.1, this.pitch + dy * 1.65));
  }

  recenter(): void {
    this.manualYaw = undefined;
    this.pitch = this.options.pitch ?? .46;
  }

  getPose(aspect: number): MinigameCameraPose {
    const distance = (this.options.distance ?? 5.65) * Math.max(1, Math.min(1.3, 1.1 / aspect));
    const back = Math.cos(this.pitch) * distance;
    this.pose.position.set(Math.sin(this.yaw) * back, Math.sin(this.pitch) * distance, Math.cos(this.yaw) * back)
      .add(this.pose.lookAt);
    return this.pose;
  }
}
