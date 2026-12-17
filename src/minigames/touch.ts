import type { MinigameHost } from './host';
import type { MinigameAction, MinigameManifest } from './sdk';
import { ChevronsDown, ChevronsUp, createElement } from 'lucide';

type Target = Pick<MinigameHost, 'setTouchMove' | 'setTouchControl'>;

export function leftAction(m: MinigameManifest): MinigameAction | null {
  return m.inputLayout === 'action' && m.actions?.primary && m.actions.secondary ? m.leftAction ?? 'primary' : null;
}

/** Touch controls live outside the scaled stage, so pointer and pad coordinates are both CSS pixels. */
export class MinigameTouch {
  private readonly root = document.createElement('div');
  private readonly stick: HTMLDivElement;
  private readonly knob: HTMLElement;
  private readonly buttons: Record<MinigameAction, HTMLButtonElement>;
  private readonly pointers = new Map<number, (cancelled: boolean) => void>();
  private stickPointer: number | null = null;
  private host: Target | null = null;
  private manifest: MinigameManifest | null = null;

  constructor(parent: HTMLElement) {
    this.root.className = 'pp-minigame-touch';
    this.root.hidden = true;
    this.root.setAttribute('role', 'group');
    this.root.setAttribute('aria-label', '小游戏触控');
    this.root.innerHTML = `
      <div class="pp-minigame-stick" role="group" aria-label="移动摇杆">
        <button type="button" data-control="up" aria-label="上移"></button>
        <button type="button" data-control="left" aria-label="左移"></button>
        <button type="button" data-control="down" aria-label="下移"></button>
        <button type="button" data-control="right" aria-label="右移"></button>
        <span class="pp-minigame-knob"></span>
      </div>
      <button type="button" data-control="primary" hidden></button>
      <button type="button" data-control="secondary" hidden></button>
    `;
    this.stick = this.root.querySelector('.pp-minigame-stick')!;
    this.knob = this.stick.querySelector('.pp-minigame-knob')!;
    this.buttons = {
      primary: this.root.querySelector('[data-control="primary"]')!,
      secondary: this.root.querySelector('[data-control="secondary"]')!,
    };
    this.stick.addEventListener('pointerdown', event => {
      if (this.stickPointer !== null || !this.host || this.stick.hidden || event.button !== 0) return;
      const host = this.host;
      this.stickPointer = event.pointerId;
      const target = event.target instanceof HTMLButtonElement ? event.target : this.stick;
      this.capture(event, target, () => {
        this.stickPointer = null;
        this.stick.removeAttribute('data-active');
        this.knob.style.transform = '';
        host.setTouchMove(0, 0);
      });
      this.stick.setAttribute('data-active', '');
      this.move(event);
    });
    this.stick.addEventListener('pointermove', event => {
      if (this.stickPointer === event.pointerId) this.move(event);
    });
    for (const action of ['primary', 'secondary'] as const) {
      const button = this.buttons[action];
      button.addEventListener('pointerdown', event => {
        if (!this.host || button.hidden || event.button !== 0 || button.hasAttribute('data-held')) return;
        const host = this.host;
        this.capture(event, button, cancelled => host.setTouchControl(action, false, cancelled));
        host.setTouchControl(action, true);
      });
    }
    this.root.addEventListener('pointerup', event => this.pointers.get(event.pointerId)?.(false));
    this.root.addEventListener('pointercancel', event => this.pointers.get(event.pointerId)?.(true));
    this.root.addEventListener('lostpointercapture', event => this.pointers.get(event.pointerId)?.(true));
    parent.append(this.root);
  }

  private capture(event: PointerEvent, target: HTMLElement, end: (cancelled: boolean) => void): void {
    event.preventDefault();
    const id = event.pointerId;
    target.setPointerCapture(id);
    target.setAttribute('data-held', '');
    this.pointers.set(id, cancelled => {
      this.pointers.delete(id);
      end(cancelled);
      target.removeAttribute('data-held');
      if (target.hasPointerCapture(id)) target.releasePointerCapture(id);
    });
  }

  private move(event: PointerEvent): void {
    const box = this.stick.getBoundingClientRect();
    const dx = event.clientX - box.left - box.width / 2;
    const dz = event.clientY - box.top - box.height / 2;
    const distance = Math.hypot(dx, dz);
    const radius = box.width * .31;
    const dead = radius * .12;
    const strength = distance <= dead ? 0 : Math.min(1, (distance - dead) / (radius - dead));
    const x = strength * dx / (distance || 1), z = strength * dz / (distance || 1);
    this.knob.style.transform = `translate(${x * radius}px, ${z * radius}px)`;
    this.host?.setTouchMove(x, z);
  }

  public show(manifest: MinigameManifest, host: Target): void {
    if (this.manifest === manifest && this.host === host) return;
    this.release();
    this.manifest = manifest;
    this.host = host;
    this.stick.hidden = manifest.inputLayout === 'action';
    const left = leftAction(manifest);
    this.root.classList.toggle('split', !!left);
    for (const action of ['primary', 'secondary'] as const) {
      const label = manifest.actions?.[action];
      this.buttons[action].dataset.side = action === left ? 'left' : 'right';
      this.buttons[action].textContent = label ?? '';
      if (left && (label === '跳跃' || label === '蹲下')) {
        this.buttons[action].prepend(createElement(label === '跳跃' ? ChevronsUp : ChevronsDown, { 'aria-hidden':'true' }));
      }
      this.buttons[action].hidden = manifest.inputLayout === 'move' || !label;
    }
    this.root.hidden = false;
    window.addEventListener('blur', this.release);
  }

  public readonly release = () => {
    for (const end of this.pointers.values()) end(true);
  };

  public hide(): void {
    if (!this.host) return;
    this.release();
    this.root.hidden = true;
    this.manifest = null;
    this.host = null;
    window.removeEventListener('blur', this.release);
  }

  public dispose(): void {
    this.hide();
    this.root.remove();
  }
}
