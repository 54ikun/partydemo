import { Vector3, type Camera } from 'three';
import type { LobbyCharacterImages } from './lobbyCharacterImages';
import { ORIGINAL_CHARACTER_IDS } from '../../ds/lobby-rules.mjs';
import { PartyLobby } from './partyLobby';
import type { UiStageHandle } from '../display/ui-stage';
import type { OnlineLobbySnapshot, OnlinePartySystem } from '../multiplayer/onlinePartySystem';
import { CHARACTER_COLOR_SWATCHES, ORIGINAL_CHARACTERS } from './assetSlots';
import type { BoardController, BoardRouteChoice, ToastEvent } from './boardController';
import { ITEMS_CATALOG, MATCH_PRESETS } from './config';
import type { MinigameTouchControl } from '../minigames/input';
import { getMinigameManifest } from '../minigames/registry';
import type { MinigameAction, MinigameManifest } from '../minigames/sdk';
import { sound } from './sound';
import type { GameSnapshot, MainMenuView, PlayerState, ItemId } from './types';

const MINIGAME_ACTION_KEYS: Record<MinigameAction, string> = { primary: 'Space', secondary: 'F' };

function itemArt(id: ItemId): string {
  return `<img class="pp-item-art" src="${import.meta.env.BASE_URL}assets/items/${id}.png" alt="" draggable="false">`;
}

function describeMinigameControls(manifest: MinigameManifest, touch: boolean): string {
  const actions = (['primary', 'secondary'] as const).filter((action) => manifest.actions?.[action]);
  const parts = touch
    ? actions.length ? [`右侧按钮${actions.map((action) => manifest.actions![action]).join(' / ')}`] : []
    : actions.map((action) => `${MINIGAME_ACTION_KEYS[action]} ${manifest.actions![action]}`);
  return `${touch ? '左侧方向键移动' : 'WASD 或方向键移动'}${parts.map((part) => `，${part}`).join('')}。`;
}

function escapeHtml(raw: string): string {
  return raw
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function getOnlineStatusBadge(mp: OnlineLobbySnapshot): { label: string; cls: string } {
  switch (mp.checkStatus) {
    case 'ready':
      return { label: '联机服务就绪', cls: 'ready' };
    case 'checking':
      return { label: '检测联机中', cls: 'checking' };
    case 'no-fixed-version':
      return { label: '需固定版本试玩联机', cls: 'warn' };
    case 'unavailable':
    case 'error':
      return { label: '联机暂不可用', cls: 'error' };
    default:
      return { label: '点击进入联机大厅检测', cls: 'idle' };
  }
}

/**
 * Maritime Golden-Hour HUD, Match Loading, Full Main Menu (Start / Create Room / Model Lab / Rules),
 * and interactive board / minigame / podium overlays mounted into #ui-stage layers.
 */
export class UiController {
  private readonly controller: BoardController;
  private readonly onlineParty: OnlinePartySystem;
  private readonly partyLobby: PartyLobby;
  private readonly hudLayer: HTMLDivElement;
  private readonly panelLayer: HTMLDivElement;
  private readonly modalLayer: HTMLDivElement;
  private readonly toastLayer: HTMLDivElement;

  private readonly topBar: HTMLDivElement;
  private rosterExpanded = true;
  private rosterScroll = 0;
  private lastHudPlayer = -1;
  private readonly bottomDock: HTMLDivElement;
  private readonly bootOverlay: HTMLDivElement;
  private readonly networkStatus = document.createElement('div');
  private readonly networkStatusText = document.createTextNode('');
  private readonly networkExit = document.createElement('button');
  private inviteDraft = new URLSearchParams(location.search).get('room') || '';
  private readonly bootFillEl: HTMLDivElement;
  private readonly bootPercentEl: HTMLSpanElement;
  private readonly bootStepEl: HTMLDivElement;

  private readonly titleOverlay: HTMLDivElement;
  private readonly modalContainer: HTMLDivElement;
  private readonly routeLayer: HTMLDivElement;
  private readonly namesLayer = document.createElement('div');
  private routeChoices: readonly BoardRouteChoice[] = [];
  private routeButtons: HTMLButtonElement[] = [];
  private readonly projectedRouteChoice = new Vector3();
  private readonly minigameBanner: HTMLDivElement;
  private readonly minigameHud: HTMLDivElement;
  private readonly minigameName: HTMLSpanElement;
  private readonly minigameTime: HTMLSpanElement;
  private readonly minigameAlive: HTMLSpanElement;
  private readonly minigameTip: HTMLDivElement;
  private readonly minigameTouch: HTMLDivElement | null;
  private readonly touchReleases = new Map<number, () => void>();
  private readonly resultOverlay: HTMLDivElement;
  private readonly podiumOverlay: HTMLDivElement;

  private lastSignature = '';
  private lastMenuView: MainMenuView = 'home';

  constructor(
    ui: UiStageHandle,
    controller: BoardController,
    onlineParty: OnlinePartySystem,
    characterImages: LobbyCharacterImages,
    private readonly openSettings: () => void,
    private readonly setMuted: (muted: boolean) => void,
    private readonly touch: boolean,
  ) {
    this.controller = controller;
    this.onlineParty = onlineParty;
    this.partyLobby = new PartyLobby(onlineParty, characterImages, (match,saved) => controller.launchLocalLobby(match,saved), () => controller.setMenuView('home'));
    this.hudLayer = ui.layer('hud');
    this.panelLayer = ui.layer('panel');
    this.modalLayer = ui.layer('modal');
    this.toastLayer = ui.layer('toast');
    this.routeLayer = document.createElement('div');
    this.routeLayer.className = 'pp-route-markers';
    this.routeLayer.setAttribute('role', 'group');
    this.routeLayer.setAttribute('aria-label', '棋盘岔路');
    this.namesLayer.className = 'pp-world-names';
    ui.root.prepend(this.namesLayer);
    ui.root.append(this.routeLayer);

    // Board HUD: round, collapsible roster and camera controls.
    this.topBar = document.createElement('div');
    this.topBar.className = 'pp-top-bar hidden';
    this.hudLayer.append(this.topBar);

    // 2. Bottom Action Dock (human inventory + Roll Dice button)
    this.bottomDock = document.createElement('div');
    this.bottomDock.className = 'pp-bottom-dock hidden';
    this.hudLayer.append(this.bottomDock);

    // 3. Minigame Live HUD (top timer & controls tip)
    this.minigameHud = document.createElement('div');
    this.minigameHud.className = 'pp-mg-hud hidden';
    this.minigameHud.innerHTML = `
      <div class="pp-mg-pill">
        <span class="pp-mg-name"></span>
        <span class="pp-mg-stat"></span>
        <span class="pp-mg-stat"></span>
      </div>
      <div class="pp-mg-tip"></div>
      <button type="button" class="pp-tool-btn pp-mg-settings">设置</button>
    `;
    this.minigameName = this.minigameHud.querySelector<HTMLSpanElement>('.pp-mg-name')!;
    const stats = this.minigameHud.querySelectorAll<HTMLSpanElement>('.pp-mg-stat');
    this.minigameTime = stats[0];
    this.minigameAlive = stats[1];
    this.minigameTip = this.minigameHud.querySelector<HTMLDivElement>('.pp-mg-tip')!;
    this.minigameHud.querySelector('.pp-mg-settings')!.addEventListener('click', () => {
      this.releaseMinigameTouch();
      this.openSettings();
    });
    this.hudLayer.append(this.minigameHud);
    this.minigameTouch = touch ? this.createMinigameTouch(ui.root) : null;

    // 4. On-demand loading overlay; values come from completed preparation stages.
    this.bootOverlay = document.createElement('div');
    this.bootOverlay.className = 'pp-boot-overlay hidden';
    this.bootOverlay.innerHTML = `
      <div class="pp-boot-vignette"></div>
      <div class="pp-boot-center">
        <div class="pp-boot-emblem" aria-hidden="true">
          <svg class="pp-compass-svg" viewBox="0 0 140 140" fill="none">
            <circle cx="70" cy="70" r="62" stroke="#e6be72" stroke-width="2.5" stroke-dasharray="10 6" opacity="0.72" />
            <circle cx="70" cy="70" r="48" stroke="#f6d893" stroke-width="3" opacity="0.92" />
            <polygon points="70,12 79,56 70,64 61,56" fill="#f7d589" />
            <polygon points="70,128 79,84 70,76 61,84" fill="#c98f42" />
            <polygon points="12,70 56,61 64,70 56,79" fill="#c98f42" />
            <polygon points="128,70 84,61 76,70 84,79" fill="#f7d589" />
            <circle cx="70" cy="70" r="11" fill="#b8372e" stroke="#fce2a6" stroke-width="3" />
          </svg>
        </div>
        <div class="pp-boot-tag">CARIBBEAN GOLDEN HOUR · 3D PARTY</div>
        <h1 class="pp-boot-title">揍击派对 3D</h1>
        <p class="pp-boot-sub">正在准备对局</p>
        <div class="pp-boot-progress-wrap">
          <div class="pp-boot-progress-head">
            <span class="pp-boot-step-text" role="status"></span>
            <span class="pp-boot-percent">0%</span>
          </div>
          <div class="pp-boot-track" role="progressbar" aria-label="对局加载进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
            <div class="pp-boot-fill" style="width:0%"></div>
          </div>
        </div>
        <div class="pp-boot-dots" aria-hidden="true">
          <span></span><span></span><span></span>
        </div>
      </div>
    `;
    this.bootFillEl = this.bootOverlay.querySelector<HTMLDivElement>('.pp-boot-fill')!;
    this.bootPercentEl = this.bootOverlay.querySelector<HTMLSpanElement>('.pp-boot-percent')!;
    this.bootStepEl = this.bootOverlay.querySelector<HTMLDivElement>('.pp-boot-step-text')!;
    const actions = document.createElement('div');
    const retry = document.createElement('button');
    retry.textContent = '重试加载';
    retry.dataset.loadRetry = '';
    retry.onclick = () => this.controller.retryMatchLoad();
    const cancel = document.createElement('button');
    cancel.textContent = '退出加载';
    cancel.onclick = () => this.controller.returnToMainMenu();
    actions.append(retry, cancel);
    this.bootOverlay.querySelector('.pp-boot-center')!.append(actions);
    this.panelLayer.append(this.bootOverlay);

    // 5. Main Menu / Lobby Overlay
    this.titleOverlay = document.createElement('div');
    this.titleOverlay.className = 'pp-title-overlay hidden';
    this.panelLayer.append(this.titleOverlay);

    // 6. Minigame Intro Banner
    this.minigameBanner = document.createElement('div');
    this.minigameBanner.className = 'pp-center-modal hidden';
    this.panelLayer.append(this.minigameBanner);

    // 7. Minigame Result Overlay
    this.resultOverlay = document.createElement('div');
    this.resultOverlay.className = 'pp-center-modal hidden';
    this.panelLayer.append(this.resultOverlay);

    // 8. Podium & Pummel Awards Overlay
    this.podiumOverlay = document.createElement('div');
    this.podiumOverlay.className = 'pp-podium-overlay hidden';
    this.panelLayer.append(this.podiumOverlay);

    // 9. Interactive Decision Modal (target / branch / chest / reaper)
    this.modalContainer = document.createElement('div');
    this.modalContainer.className = 'pp-center-modal hidden';
    this.modalLayer.append(this.modalContainer);

    this.controller.onStateChange = () => this.render();
    this.controller.onToast = (ev) => this.pushToast(ev);
    this.onlineParty.onChange = () => this.render();
    this.networkExit.id = 'btn-network-exit';
    this.networkExit.onclick = () => {
      const preparation = this.onlineParty.getSnapshot().connectedRoom?.preparation;
      if (preparation) this.onlineParty.sendLobby('board_load_cancel', { generation: preparation.generation });
      else void this.onlineParty.leaveCurrentOrConflictRoom();
    };
    this.networkStatus.append(this.networkStatusText, this.networkExit);
    this.networkStatus.id = 'network-status';
    this.networkStatus.setAttribute('role', 'status');
    this.networkStatus.style.cssText = 'position:absolute;top:max(8px,env(safe-area-inset-top));left:50%;transform:translateX(-50%);z-index:100;max-width:90%;padding:8px 12px;background:#172b3eee;color:white;border-radius:8px;pointer-events:auto;font-size:14px';
    this.modalLayer.append(this.networkStatus);
    if (this.inviteDraft) this.controller.setMenuView('multiplayer');
    this.render();
  }

  private pushToast(ev: ToastEvent): void {
    const el = document.createElement('div');
    el.className = `pp-toast pp-toast-${ev.tone}`;
    el.textContent = ev.text;
    this.toastLayer.append(el);
    while (this.toastLayer.children.length > 3) {
      this.toastLayer.firstElementChild?.remove();
    }
    window.setTimeout(() => {
      el.classList.add('pp-toast-fade');
      window.setTimeout(() => el.remove(), 350);
    }, 2600);
  }

  private updateLoadingVisuals(loading: NonNullable<GameSnapshot['loading']>): void {
    const pct = Math.floor(loading.completed / loading.total * 100);
    this.bootFillEl.style.width = `${pct}%`;
    this.bootPercentEl.textContent = `${pct}%`;
    const mb = (bytes: number) => (bytes / 1_000_000).toFixed(2);
    const bytes = loading.loadedBytes ? `地图 ${mb(loading.loadedBytes)} MB${loading.totalBytes ? ` / ${mb(loading.totalBytes)} MB` : ''}；下载后仍需解析与准备角色` : '等待资源下载';
    this.bootStepEl.textContent = loading.error ? `加载失败：${loading.error}` : `${loading.label} · ${bytes}`;
    this.bootOverlay.querySelector<HTMLButtonElement>('[data-load-retry]')!.hidden = !loading.error;
    this.bootFillEl.parentElement?.setAttribute('aria-valuenow', String(pct));
  }

  private syncMultiplayerPolling(phase: string, menuView: MainMenuView): void {
    const wantLobbyOpen = phase === 'title' && menuView === 'multiplayer';
    const wasLobbyOpen = this.lastMenuView === 'multiplayer';
    // Update state BEFORE notifying onlineParty to prevent re-entrant render recursion.
    this.lastMenuView = wantLobbyOpen ? 'multiplayer' : menuView;
    if (wantLobbyOpen && !wasLobbyOpen) {
      this.onlineParty.openLobby();
    } else if (!wantLobbyOpen && wasLobbyOpen) {
      this.onlineParty.closeLobby();
    }
  }

  public getLobbySnapshot() { return this.partyLobby.snapshot(); }

  public joinLobbySeat(): void { this.partyLobby.joinFromKeyboard(); }

  private createMinigameTouch(root: HTMLElement): HTMLDivElement {
    const controls = document.createElement('div');
    controls.className = 'pp-minigame-touch';
    controls.hidden = true;
    controls.setAttribute('role', 'group');
    controls.setAttribute('aria-label', '小游戏触控');
    controls.innerHTML = `
      <div class="pp-minigame-dpad">
        <button type="button" data-control="up" aria-label="上移">↑</button>
        <button type="button" data-control="left" aria-label="左移">←</button>
        <button type="button" data-control="down" aria-label="下移">↓</button>
        <button type="button" data-control="right" aria-label="右移">→</button>
      </div>
      <button type="button" data-control="primary" hidden></button>
      <button type="button" data-control="secondary" hidden></button>
    `;
    for (const button of controls.querySelectorAll<HTMLButtonElement>('button')) {
      const control = button.dataset.control as MinigameTouchControl;
      button.addEventListener('pointerdown', (event) => {
        if (event.button !== 0 || button.hasAttribute('data-held') || controls.hidden) return;
        event.preventDefault();
        const minigame = this.controller.minigame;
        button.setPointerCapture(event.pointerId);
        button.setAttribute('data-held', '');
        minigame.setTouchControl(control, true);
        this.touchReleases.set(event.pointerId, () => {
          minigame.setTouchControl(control, false);
          button.removeAttribute('data-held');
          this.touchReleases.delete(event.pointerId);
          if (button.hasPointerCapture(event.pointerId)) button.releasePointerCapture(event.pointerId);
        });
      });
      const release = (event: PointerEvent) => this.touchReleases.get(event.pointerId)?.();
      button.addEventListener('pointerup', release);
      button.addEventListener('pointercancel', release);
      button.addEventListener('lostpointercapture', release);
    }
    root.append(controls);
    window.addEventListener('blur', this.releaseMinigameTouch);
    return controls;
  }

  public readonly releaseMinigameTouch = () => {
    for (const release of this.touchReleases.values()) release();
  };

  public render(): void {
    const snap = this.controller.getSnapshot();
    const prompt = this.controller.getActivePrompt();
    this.syncRouteChoices(this.controller.getRouteChoices());
    this.syncMultiplayerPolling(snap.phase, snap.menuView);
    const mpSnap = this.onlineParty.getSnapshot();
    const previewState = this.controller.getPreviewState();
    const preparation = mpSnap.connectedRoom?.preparation;
    this.networkStatus.hidden = (!mpSnap.connectedRoom && !mpSnap.disconnectedRoomId) ||
      (snap.phase === 'board_turn' && !!mpSnap.connectedRoom && !preparation);
    const statusText = preparation
      ? `地图准备 #${preparation.generation} · ${Object.values(preparation.players).filter(status => status === 'ready').length}/${Object.keys(preparation.players).length} 已加载（90秒上限）`
      : mpSnap.statusMessage;
    const notice = mpSnap.connectedRoom?.notice;
    this.networkStatusText.data = statusText + (notice ? ` · ${notice}` : '') + ' ';
    const exitLabel = preparation ? '取消准备' : '退出房间';
    if (this.networkExit.textContent !== exitLabel) this.networkExit.textContent = exitLabel;
    this.networkExit.disabled = mpSnap.busyAction === 'leaving';

    this.bootOverlay.classList.toggle('hidden', !snap.loading);
    if (snap.loading) this.updateLoadingVisuals(snap.loading);

    // Update minigame live timer separately to avoid heavy DOM rebuild every frame
    const manifest = getMinigameManifest(snap.minigameId);
    if (snap.phase === 'minigame_play' && manifest) {
      this.minigameHud.className = 'pp-mg-hud';
      this.minigameTip.hidden = this.touch;
      if (this.minigameTouch) {
        this.minigameTouch.hidden = false;
        for (const button of this.minigameTouch.querySelectorAll<HTMLButtonElement>('[data-control="primary"], [data-control="secondary"]')) {
          const label = manifest.actions?.[button.dataset.control as MinigameAction] ?? '';
          if (button.textContent !== label) button.textContent = label;
          button.hidden = !label;
        }
      }
      const texts: [HTMLElement, string][] = [
        [this.minigameName, `${manifest.icon} ${manifest.name}`],
        [this.minigameTime, `\u23F1 ${snap.minigameTimeLeft.toFixed(1)}s`],
        [this.minigameAlive, manifest.scoring === 'score'
          ? `\u2B50 得分 ${snap.minigameScore}`
          : `\u2764\uFE0F 存活 ${snap.minigameAliveCount}/${snap.players.length}`],
        [this.minigameTip, this.touch ? '' : manifest.hint],
      ];
      for (const [element, text] of texts) {
        if (element.textContent !== text) element.textContent = text;
      }
    } else {
      this.minigameHud.className = 'pp-mg-hud hidden';
      if (this.minigameTouch && !this.minigameTouch.hidden) {
        this.minigameTouch.hidden = true;
        this.releaseMinigameTouch();
      }
    }

    const fullPlayers = this.controller.getPlayers();
    const sig = JSON.stringify({
      phase: snap.phase,
      menuView: snap.menuView,
      muted: sound.muted,
      turnStep: snap.turnStep,
      boardTrial: snap.boardTrial,
      boardTrialCanAct: snap.boardTrialCanAct,
      usedItemThisTurn: snap.usedItemThisTurn,
      itemSelection: snap.itemSelection,
      stepBonus: snap.stepBonus,
      presetId: snap.presetId,
      round: snap.round,
      mineKeys: snap.mineKeys,
      activePlayerId: snap.activePlayerId,
      lastDiceValue: snap.lastDiceValue,
      remainingSteps: snap.remainingSteps,
      bloodTideTurns: snap.bloodTideTurns,
      wormTurns: snap.wormTurns,
      overviewCamera: snap.overviewCamera,
      players: snap.players,
      playerColors: fullPlayers.map((p) => p.colorHex),
      promptKind: prompt?.kind ?? null,
      promptCount: prompt?.options.length ?? 0,
      mgId: snap.minigameId,
      mgStandings: snap.minigameStandings.length,
      winnerId: snap.winnerId,
      mp: snap.menuView === 'multiplayer' || snap.menuView === 'home' ? mpSnap : mpSnap.checkStatus,
      preview: snap.menuView === 'model_lab' ? previewState : previewState.colorTintEnabled,
    });
    if (sig === this.lastSignature) return;
    this.lastSignature = sig;

    const showBoardHud = snap.phase === 'board_turn';
    this.topBar.classList.toggle('hidden', !showBoardHud);
    this.bottomDock.classList.toggle('hidden', !showBoardHud || snap.overviewCamera);
    this.titleOverlay.classList.toggle('hidden', snap.phase !== 'title');
    this.minigameBanner.classList.toggle('hidden', snap.phase !== 'minigame_intro');
    this.resultOverlay.classList.toggle('hidden', snap.phase !== 'minigame_result');
    this.podiumOverlay.classList.toggle('hidden', snap.phase !== 'podium' && snap.phase !== 'awards');
    this.modalContainer.classList.toggle('hidden', !prompt || snap.phase !== 'board_turn');

    if (snap.phase === 'title') {
      this.renderMainMenu(snap.menuView, snap.presetId, fullPlayers, mpSnap, previewState);
    } else if (snap.phase === 'board_turn') {
      this.renderTopBar(snap);
      this.renderBottomDock(snap);
      if (prompt) this.renderPromptModal(prompt);
    } else if (snap.phase === 'minigame_intro') {
      this.renderMinigameIntro(snap.minigameId);
    } else if (snap.phase === 'minigame_result') {
      this.renderMinigameResult(snap);
    } else if (snap.phase === 'podium' || snap.phase === 'awards') {
      this.renderPodiumOverlay(snap);
    }
  }

  private syncRouteChoices(choices: readonly BoardRouteChoice[]): void {
    if (choices === this.routeChoices || (!choices.length && !this.routeChoices.length)) return;
    this.routeChoices = choices;
    this.routeButtons = choices.map((choice, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.hidden = true;
      button.className = `pp-route-marker${choice.paid ? ' pp-route-paid' : ''}`;
      button.dataset.boardRoute = String(index);
      button.setAttribute('aria-label', choice.label);
      button.setAttribute('aria-keyshortcuts', String(index + 1));
      const glyph = document.createElement('span');
      glyph.className = 'pp-route-glyph';
      glyph.textContent = String(index + 1);
      button.append(glyph);
      if (!choice.edge || choice.paid) {
        const label = document.createElement('span');
        label.className = 'pp-route-label';
        label.textContent = choice.label;
        button.append(label);
      }
      button.addEventListener('click', () => this.controller.chooseBoardRoute(index));
      return button;
    });
    this.routeLayer.replaceChildren(...this.routeButtons);
  }

  public updateBoardMarkers(camera: Camera, width: number, height: number): void {
    this.updateNames(camera,width,height);
    for (const [index, button] of this.routeButtons.entries()) {
      const projected = this.projectedRouteChoice.copy(this.routeChoices[index].position);
      projected.y += 0.3;
      projected.project(camera);
      const x = (projected.x + 1) * width / 2;
      const y = (1 - projected.y) * height / 2;
      button.hidden = projected.z < -1 || projected.z > 1 || x < 10 || x > width - 10 || y < 10 || y > height - 10;
      if (!button.hidden) button.style.translate = `${Math.round(x)}px ${Math.round(y)}px`;
    }
  }

  private updateNames(camera: Camera, width: number, height: number): void {
    const anchors = this.controller.getNameAnchors();
    const layer = this.namesLayer;
    if (layer.childElementCount !== anchors.length) {
      layer.replaceChildren(...anchors.map(()=>document.createElement('span')));
    }
    const occupied: Array<{x:number;y:number;w:number}> = [];
    const overview = this.controller.isOverviewCameraActive();
    layer.classList.toggle('overview',overview);
    const heads = anchors.map(({position,height:head})=>{
      const p = this.projectedRouteChoice.copy(position);
      p.y += head;
      p.project(camera);
      return {x:(1+p.x)*width/2,y:(1-p.y)*height/2,hidden:Math.abs(p.x)>1 || Math.abs(p.y)>1 || Math.abs(p.z)>1};
    });
    anchors.forEach(({player},i)=>{
      const label = layer.children[i] as HTMLElement;
      const head = heads[i];
      label.hidden = head.hidden;
      if (label.hidden) return;
      if (label.textContent !== player.name) label.textContent = player.name;
      if (label.dataset.color !== player.colorHex) {
        label.dataset.color = player.colorHex;
        label.style.borderColor = player.colorHex;
      }
      const w = label.offsetWidth;
      const left = Math.min(width-w-3,Math.max(3,head.x-w/2));
      let x = left;
      const top = Math.max(3,head.y-label.offsetHeight-3);
      let y=top;
      const gap=label.offsetHeight+2;
      const overlaps = () => occupied.some(r=>x < r.x+r.w+2 && x+w+2>r.x && Math.abs(y-r.y)<gap);
      const radius = Math.min(40,height*.044);
      const onFace = () => !overview && heads.some((h,j)=>j!==i && !h.hidden &&
        Math.abs(x+w/2-h.x)<radius+w/2 && y+gap>h.y && y<h.y+radius*2);
      if (overlaps() || onFace()) {
        const side = head.x < width/2 ? -1 : 1;
        search: for(let row=0;row<=anchors.length;row++){
          for(const col of [0,side,-side,side*2,-side*2]){
            const nextX=left+col*(w+4),nextY=top-row*gap;
            if(nextX<2 || nextX+w>width-2 || nextY<2)continue;
            x=nextX; y=nextY;
            if(!overlaps() && !onFace())break search;
          }
        }
      }
      occupied.push({x,y,w});
      label.style.transform = `translate(${Math.round(x)}px,${Math.round(y)}px)`;
    });
  }

  // ═══════════════════════════════════════════════════════════
  //  MAIN MENU SHELL (HOME / SINGLEPLAYER / CREATE ROOM / MODEL LAB / RULES)
  // ═══════════════════════════════════════════════════════════

  private renderMainMenu(
    view: MainMenuView,
    activePresetId: string,
    players: PlayerState[],
    mpSnap: OnlineLobbySnapshot,
    previewState: ReturnType<BoardController['getPreviewState']>,
  ): void {
    this.titleOverlay.classList.toggle('pl-home', view === 'home');
    if (view === 'local_lobby' || (view === 'multiplayer' && mpSnap.connectedRoom)) {
      this.titleOverlay.classList.remove('pp-menu-standalone');
      if (view === 'local_lobby' && !this.titleOverlay.classList.contains('pl-room-shell')) this.partyLobby.enterLocal();
      this.partyLobby.render(this.titleOverlay, view === 'multiplayer' ? mpSnap.connectedRoom : null);
      return;
    }
    this.partyLobby.unbind(this.titleOverlay);
    const topRightTools = `
      <div class="pp-menu-top-tools">
        <button id="btn-menu-settings" class="pp-mini-tool-btn">设置</button>
        <button id="btn-toggle-mute" class="pp-mini-tool-btn">${sound.muted ? '🔇 音效已静音' : '🔊 音效开启'}</button>
      </div>
    `;

    let panelBody = '';
    if (view === 'home') {
      panelBody = this.buildHomeMenuHtml(activePresetId, mpSnap, previewState);
    } else if (view === 'singleplayer') {
      panelBody = this.buildSingleplayerHtml(activePresetId, players, previewState.colorTintEnabled);
    } else if (view === 'multiplayer') {
      panelBody = this.buildMultiplayerLobbyHtml(mpSnap);
    } else if (view === 'model_lab') {
      panelBody = this.buildModelLabHtml(previewState);
    } else {
      panelBody = this.buildRulesHtml();
    }

    const widePanelClass = view === 'multiplayer' || view === 'model_lab' ? 'wide' : '';

    this.titleOverlay.classList.toggle('pp-menu-standalone', view !== 'model_lab');
    this.titleOverlay.innerHTML = `
      ${view === 'home' ? '<div class="pl-backdrop" aria-hidden="true"></div>' : ''}
      ${topRightTools}
      <div class="pp-menu-shell ${widePanelClass}">
        ${panelBody}
      </div>
    `;

    // Bind top-right utility buttons
    this.titleOverlay.querySelector('#btn-menu-settings')?.addEventListener('click', this.openSettings);
    this.titleOverlay.querySelector('#btn-toggle-mute')?.addEventListener('click', () => {
      this.setMuted(!sound.muted);
      if (!sound.muted) sound.click();
    });

    // Bind active sub-view interactions
    if (view === 'home') {
      this.bindHomeMenuEvents();
    } else if (view === 'singleplayer') {
      this.bindSingleplayerEvents();
    } else if (view === 'multiplayer') {
      this.bindMultiplayerEvents();
    } else if (view === 'model_lab') {
      this.bindModelLabEvents();
    } else {
      this.titleOverlay.querySelector('#btn-menu-back')?.addEventListener('click', () => {
        this.controller.setMenuView('home');
      });
    }
  }

  private buildHomeMenuHtml(
    activePresetId: string,
    mpSnap: OnlineLobbySnapshot,
    previewState: ReturnType<BoardController['getPreviewState']>,
  ): string {
    const mpBadge = getOnlineStatusBadge(mpSnap);
    const tintLabel = previewState.colorTintEnabled ? '阵营着色' : '原色';

    return `
      <div class="pp-menu-header">
        <div class="pp-badge">加勒比黄金日落 · 3D 派对大乱斗</div>
        <h1 class="pp-menu-title">揍击派对 3D</h1>
        <p class="pp-menu-sub">掷骰抢夺圣杯 · 11 种派对道具 · 3D 迷你游戏乱斗</p>
      </div>

      <div class="pp-menu-nav">
        <button id="btn-local-lobby" class="pp-nav-btn primary">
          <span class="pp-nav-icon">🎲</span>
          <span class="pp-nav-copy">
            <b>单机</b>
            <small>进入本地大厅 · 配置席位、AI 与玩法</small>
          </span>
          <span class="pp-nav-arrow">▶</span>
        </button>

        <button id="btn-menu-multiplayer" class="pp-nav-btn accent">
          <span class="pp-nav-icon">⚓</span>
          <span class="pp-nav-copy">
            <b>联机</b>
            <small>创建或加入在线大厅 · 支持 4–8 个席位</small>
          </span>
          <span class="pp-status-chip ${mpBadge.cls}">${mpBadge.label}</span>
        </button>

        <button id="btn-menu-model-lab" class="pp-nav-btn">
          <span class="pp-nav-icon">🦴</span>
          <span class="pp-nav-copy">
            <b>骨骼模型检视台</b>
            <small>预览焦糖的动作与八套配色</small>
          </span>
          <span class="pp-nav-arrow">›</span>
        </button>

        <button id="btn-menu-rules" class="pp-nav-btn">
          <span class="pp-nav-icon">📜</span>
          <span class="pp-nav-copy">
            <b>玩法规则与键位说明</b>
            <small>棋盘格子、道具效果、小游戏操控一目了然</small>
          </span>
          <span class="pp-nav-arrow">›</span>
        </button>
      </div>

      <div class="pp-menu-footer">
        <div class="pp-meta-line"><span>🏆 图板 / 迷你游戏</span><b>4–8 个席位</b></div>
        <div class="pp-meta-line"><span>🦴 角色模型</span><b>焦糖 · ${tintLabel}</b></div>
        <div class="pp-menu-tip">${this.touch ? '点击全局视角 · 单指拖动 · 双指缩放' : '点击全局视角或按 E 切换'}</div>
      </div>
    `;
  }

  private bindHomeMenuEvents(): void {
    this.titleOverlay.querySelector('#btn-local-lobby')?.addEventListener('click', () => {
      this.controller.setMenuView('local_lobby');
    });
    this.titleOverlay.querySelector('#btn-menu-multiplayer')?.addEventListener('click', () => {
      this.controller.setMenuView('multiplayer');
    });
    this.titleOverlay.querySelector('#btn-menu-single')?.addEventListener('click', () => {
      this.controller.setMenuView('singleplayer');
    });
    this.titleOverlay.querySelector('#btn-menu-model-lab')?.addEventListener('click', () => {
      this.controller.setMenuView('model_lab');
    });
    this.titleOverlay.querySelector('#btn-menu-rules')?.addEventListener('click', () => {
      this.controller.setMenuView('rules');
    });
  }

  private buildSingleplayerHtml(
    activePresetId: string,
    players: PlayerState[],
    colorTintEnabled: boolean,
  ): string {
    const presetCards = MATCH_PRESETS.map((m) => {
      const active = m.id === activePresetId ? 'active' : '';
      return `
        <button id="btn-preset-${m.id}" class="pp-preset-btn ${active}" data-preset="${m.id}">
          <span class="pp-preset-title">${m.label}</span>
          <span class="pp-preset-desc">${m.desc}</span>
        </button>
      `;
    }).join('');

    const rosterHtml = players
      .map(
        (c) => `
        <div class="pp-roster-chip" style="--p-color:${c.colorHex}">
          <span class="pp-color-dot"></span>
          <span><b>${escapeHtml(c.name)}</b> <small>${c.isHuman ? '你操控' : 'AI 船长'}</small></span>
        </div>
      `,
      )
      .join('');

    const p0Color = players[0]?.colorNum ?? CHARACTER_COLOR_SWATCHES[0].colorNum;
    const swatchesHtml = CHARACTER_COLOR_SWATCHES.map(
      (sw) => `
        <button
          class="pp-swatch-btn ${colorTintEnabled && p0Color === sw.colorNum ? 'active' : ''}"
          data-player-swatch="${sw.hex}"
          data-player-swatch-num="${sw.colorNum}"
          title="${sw.label}"
          style="--sw-color:${sw.hex}"
        ></button>
      `,
    ).join('');

    return `
      <div class="pp-sub-head">
        <button id="btn-menu-back" class="pp-back-btn">← 返回主界面</button>
        <h2>⚔️ 单人赛制与角色配色</h2>
      </div>
      <div class="pp-section-label">选择对局节奏与回合数</div>
      <div class="pp-preset-col">${presetCards}</div>

      <div class="pp-section-label">登场角色阵容与模型配色（可选）</div>
      <div class="pp-roster-grid">${rosterHtml}</div>

      <div class="pp-color-card">
        <div class="pp-color-card-top">
          <span>🎨 骨骼模型着色（可选）</span>
          <div class="pp-color-actions">
            <button id="btn-toggle-tint" class="pp-rot-btn ${colorTintEnabled ? 'active' : ''}">
              ${colorTintEnabled ? '已开启四色' : '原色素体'}
            </button>
            <button id="btn-reset-colors" class="pp-rot-btn">恢复默认</button>
          </div>
        </div>
        <div class="pp-swatch-row">
          <span class="pp-swatch-label">你的颜色：</span>
          ${swatchesHtml}
        </div>
      </div>

      <button id="btn-start-party-custom" class="pp-primary-btn full">🎲 立即开始海盗派对</button>
    `;
  }

  private bindSingleplayerEvents(): void {
    this.titleOverlay.querySelector('#btn-menu-back')?.addEventListener('click', () => {
      this.controller.setMenuView('home');
    });
    this.titleOverlay.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.preset as 'quick' | 'party' | 'classic';
        this.controller.setPreset(id);
      });
    });
    this.titleOverlay.querySelector('#btn-toggle-tint')?.addEventListener('click', () => {
      const enabled = this.controller.getPreviewState().colorTintEnabled;
      this.controller.setColorTintEnabled(!enabled);
    });
    this.titleOverlay.querySelector('#btn-reset-colors')?.addEventListener('click', () => {
      this.controller.resetAllPlayerColors();
    });
    this.titleOverlay.querySelectorAll<HTMLButtonElement>('[data-player-swatch]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const hex = btn.dataset.playerSwatch;
        const num = Number(btn.dataset.playerSwatchNum);
        if (hex && Number.isFinite(num)) {
          this.controller.setPlayerColor(0, hex, num);
        }
      });
    });
    this.titleOverlay.querySelector('#btn-start-party-custom')?.addEventListener('click', () => {
      this.controller.startMatch();
    });
  }

  private buildMultiplayerLobbyHtml(mp: OnlineLobbySnapshot): string {
    const badge = getOnlineStatusBadge(mp);

    // Case 1: Inside a connected DS Room
    if (mp.connectedRoom) {
      const room = mp.connectedRoom;
      const phaseText =
        room.phase === 'lobby' ? '等待船员准备' : room.phase === 'playing' ? `联机对局 · 第 ${room.round}/${room.maxRounds} 回合` : '对局已结束';

      const playersHtml = room.players
        .map((p) => {
          const isTurn = room.phase === 'playing' && room.turnSessionId === p.sessionId;
          const statusTag = !p.online
            ? '<span class="pp-mini-tag danger">离线</span>'
            : room.phase === 'lobby'
              ? p.ready
                ? '<span class="pp-mini-tag good">已准备</span>'
                : '<span class="pp-mini-tag">未准备</span>'
              : isTurn
                ? '<span class="pp-mini-tag gold">当前回合</span>'
                : '<span class="pp-mini-tag">等待中</span>';

          const raidBtn =
            room.phase === 'playing' && room.isMyTurn && !p.isSelf && p.online
              ? `<button class="pp-small-danger-btn" data-raid="${escapeHtml(p.sessionId)}">💣 轰击</button>`
              : '';

          return `
            <div class="pp-mp-player-row ${isTurn ? 'active' : ''}">
              <div class="pp-mp-player-main">
                <b>${escapeHtml(p.name)}${p.isSelf ? '（你）' : ''}</b>
                ${statusTag}
              </div>
              <div class="pp-mp-player-stats">
                <span>❤️ ${p.hp}</span>
                <span>🔑 ${p.keys}</span>
                <span>🏆 ${p.goblets}</span>
                ${raidBtn}
              </div>
            </div>
          `;
        })
        .join('');

      const selfPlayer = room.players.find((p) => p.isSelf);
      const actionsHtml =
        room.phase === 'lobby'
          ? `
            <div class="pp-btn-row">
              <button id="btn-room-ready" class="pp-secondary-btn inline">${selfPlayer?.ready ? '取消准备' : '✅ 准备起航'}</button>
              <button id="btn-room-start" class="pp-primary-btn compact" ${room.isHost ? '' : 'disabled'}>
                ${room.isHost ? '🏴‍☠️ 房主开始对局' : '等待房主开局…'}
              </button>
            </div>
          `
          : room.phase === 'playing'
            ? `
              <div class="pp-btn-row">
                <button id="btn-room-roll" class="pp-primary-btn compact" ${room.isMyTurn ? '' : 'disabled'}>
                  ${room.isMyTurn ? '🎲 联机掷骰前进' : '等待其他玩家掷骰…'}
                </button>
              </div>
            `
            : `
              <div class="pp-mp-winner">👑 联机总冠军：${escapeHtml(room.winnerName || '海盗船长')}</div>
            `;

      return `
        <div class="pp-sub-head">
          <button id="btn-menu-back" class="pp-back-btn">← 返回主界面</button>
          <h2>⚓ 联机房间 · ${escapeHtml(room.lobbyRoomId.slice(0, 10))}</h2>
        </div>

        <div class="pp-mp-status-box ready">
          <div><b>${phaseText}</b> · 目标 🏆${room.targetGoblets} · 宝箱节点 #${room.chestNodeId}</div>
          <div class="pp-mp-event">${escapeHtml(room.lastEvent)}</div>
        </div>

        <div class="pp-mp-players-list">${playersHtml}</div>

        ${actionsHtml}

        <div class="pp-btn-row" style="margin-top:10px">
          <button id="btn-leave-room" class="pp-danger-outline-btn" ${mp.busyAction === 'leaving' ? 'disabled' : ''}>
            ${mp.busyAction === 'leaving' ? '正在退出房间…' : '🚪 安全退出房间'}
          </button>
        </div>
      `;
    }

    // Case 2: Lobby view (Create Room + Join Room List)
    const canOperate = mp.checkStatus === 'ready' && !mp.busyAction;

    const conflictBox = mp.alreadyInRoom
      ? `
        <div class="pp-mp-alert-card">
          <b>⚠️ 检测到你仍在旧房间中</b>
          <p>${escapeHtml(mp.alreadyInRoom.message)}（房间：${escapeHtml(mp.alreadyInRoom.roomId || '未知')}）</p>
          <div class="pp-btn-row">
            <button id="btn-resume-orig" class="pp-primary-btn compact">恢复原房</button>
            <button id="btn-leave-conflict" class="pp-danger-outline-btn">先退出旧房</button>
          </div>
        </div>
      `
      : '';

    const reconnectBox =
      !mp.alreadyInRoom && mp.disconnectedRoomId
        ? `
          <div class="pp-mp-alert-card">
            <b>📡 联机房间已断开</b>
            <p>${import.meta.env.VITE_ENABLE_CRAFT_ONLINE === 'true' ? `原房间 ${escapeHtml(mp.disconnectedRoomId.slice(0, 12))} 仍可尝试重连，或退出释放席位。` : `原房间 ${escapeHtml(mp.disconnectedRoomId.slice(0, 12))} 短断线席位最多保留60秒；恢复同一身份，也可退出。刷新页面会丢失内存凭据。`}</p>
            <div class="pp-btn-row">
              <button id="btn-reconnect-room" class="pp-primary-btn compact" ${mp.busyAction || mp.connectionState === 'recovering' ? 'disabled' : ''}>${mp.connectionState === 'recovering' ? '正在自动恢复' : '重连原房'}</button>
              <button id="btn-leave-room" class="pp-danger-outline-btn" ${mp.busyAction ? 'disabled' : ''}>${import.meta.env.VITE_ENABLE_CRAFT_ONLINE === 'true' ? '退出占座' : '返回大厅'}</button>
            </div>
          </div>
        `
        : '';

    const roomsListHtml =
      mp.checkStatus !== 'ready'
        ? `<div class="pp-empty-box">${import.meta.env.VITE_ENABLE_CRAFT_ONLINE === 'true' ? '当前未处于 Craft 固定版本联机环境。请打包并打开固定版本试玩，或返回主界面体验单人/AI 派对。' : '请先连接独立大厅服务；本地开发需启动服务端。联机支持真人棋盘比赛，单人/AI 和仅限迷你游戏可从单机大厅进入。'}</div>`
        : mp.listError
          ? `<div class="pp-empty-box error">房间列表获取失败：${escapeHtml(mp.listError)}</div>`
          : !mp.listLoaded
            ? `<div class="pp-empty-box">正在加载当前可加入的派对房间…</div>`
            : mp.rooms.length === 0
              ? `<div class="pp-empty-box">暂无等待中的海盗房间，点击上方「创建海盗房间」成为房主吧！</div>`
              : mp.rooms
                  .map((r) => {
                    const count = typeof r.player_count === 'number' ? r.player_count : 1;
                    const max = typeof r.max_players === 'number' ? r.max_players : 4;
                    const full = count >= max;
                    return `
                      <div class="pp-room-item">
                        <div class="pp-room-info">
                          <b>${escapeHtml(r.title || `海盗房间 ${r.room_id.slice(0, 6)}`)}</b>
                          <small>房间号：${escapeHtml(r.room_id.slice(0, 12))} · 人数 ${count}/${max}</small>
                        </div>
                        <button
                          class="pp-join-btn"
                          data-join-room="${escapeHtml(r.room_id)}"
                          ${canOperate && !full ? '' : 'disabled'}
                        >
                          ${full ? '已满员' : '加入房间'}
                        </button>
                      </div>
                    `;
                  })
                  .join('');

    const diagnosticHtml = mp.diagnostic
      ? `
        <details class="pp-diag-box">
          <summary>查看联机诊断详情（${escapeHtml(mp.diagnostic.action)}）</summary>
          <pre>${escapeHtml(this.onlineParty.getDiagnosticCopyText())}</pre>
          <button id="btn-copy-diag" class="pp-mini-tool-btn">复制诊断信息</button>
        </details>
      `
      : '';

    return `
      <div class="pp-sub-head">
        <button id="btn-menu-back" class="pp-back-btn">← 返回主界面</button>
        <h2>⚓ 创建房间 / 联机大厅</h2>
      </div>

      <div class="pp-mp-status-box ${badge.cls}">
        <div class="pp-mp-status-row">
          <span class="pp-status-chip ${badge.cls}">${badge.label}</span>
          <button id="btn-recheck-online" class="pp-mini-tool-btn" ${mp.checkStatus === 'checking' ? 'disabled' : ''}>重新检测</button>
        </div>
        <div class="pp-mp-event">${escapeHtml(mp.statusMessage)}</div>
      </div>

      ${conflictBox}
      ${reconnectBox}

      <div class="pp-btn-row">
        <button id="btn-create-room" class="pp-primary-btn compact" ${canOperate ? '' : 'disabled'}>
          ${mp.busyAction === 'creating' ? '⏳ 正在创建并分配房间…' : '🏠 创建海盗房间'}
        </button>
        <button id="btn-refresh-rooms" class="pp-secondary-btn inline" ${canOperate ? '' : 'disabled'}>🔄 刷新房间</button>
      </div>

      <div class="pp-btn-row"><label>房间定位码（完整 roomId）<input id="invite-room-code" aria-label="房间定位码" maxlength="128" value="${escapeHtml(this.inviteDraft)}"></label><button id="btn-join-code" class="pp-secondary-btn inline" ${canOperate ? '' : 'disabled'}>按定位码加入</button></div>
      <p>邀请只定位房间，不恢复身份；恢复凭据仅在当前页面内存，刷新不恢复。</p>
      <div class="pp-section-label">在线房间列表（最多 8 人同房）</div>
      <div class="pp-room-list">${roomsListHtml}</div>

      ${diagnosticHtml}
    `;
  }

  private bindMultiplayerEvents(): void {
    this.titleOverlay.querySelector<HTMLInputElement>('#invite-room-code')?.addEventListener('input', event => {
      this.inviteDraft = (event.target as HTMLInputElement).value;
    });
    this.titleOverlay.querySelector('#btn-join-code')?.addEventListener('click', () => {
      void this.onlineParty.joinExistingRoom(this.inviteDraft.trim());
    });
    this.titleOverlay.querySelector('#btn-menu-back')?.addEventListener('click', () => {
      this.controller.setMenuView('home');
    });
    this.titleOverlay.querySelector('#btn-recheck-online')?.addEventListener('click', () => {
      sound.click();
      void this.onlineParty.refreshCheck();
    });
    this.titleOverlay.querySelector('#btn-create-room')?.addEventListener('click', () => {
      sound.click();
      void this.onlineParty.createNewRoom();
    });
    this.titleOverlay.querySelector('#btn-refresh-rooms')?.addEventListener('click', () => {
      sound.click();
      void this.onlineParty.refreshRoomList();
    });
    this.titleOverlay.querySelectorAll<HTMLButtonElement>('[data-join-room]').forEach((btn) => {
      btn.addEventListener('click', () => {
        sound.click();
        const id = btn.dataset.joinRoom ?? '';
        if (id) void this.onlineParty.joinExistingRoom(id);
      });
    });
    this.titleOverlay.querySelector('#btn-resume-orig')?.addEventListener('click', () => {
      sound.click();
      void this.onlineParty.handleResumeOriginalRoom();
    });
    this.titleOverlay.querySelector('#btn-leave-conflict')?.addEventListener('click', () => {
      sound.click();
      void this.onlineParty.leaveCurrentOrConflictRoom();
    });
    this.titleOverlay.querySelector('#btn-reconnect-room')?.addEventListener('click', () => {
      sound.click();
      void this.onlineParty.reconnectLastRoom();
    });
    this.titleOverlay.querySelector('#btn-leave-room')?.addEventListener('click', () => {
      sound.click();
      void this.onlineParty.leaveCurrentOrConflictRoom();
    });
    this.titleOverlay.querySelector('#btn-room-ready')?.addEventListener('click', () => {
      sound.click();
      this.onlineParty.sendToggleReady();
    });
    this.titleOverlay.querySelector('#btn-room-start')?.addEventListener('click', () => {
      sound.click();
      this.onlineParty.sendStartMatch();
    });
    this.titleOverlay.querySelector('#btn-room-roll')?.addEventListener('click', () => {
      sound.click();
      this.onlineParty.sendRollDice();
    });
    this.titleOverlay.querySelectorAll<HTMLButtonElement>('[data-raid]').forEach((btn) => {
      btn.addEventListener('click', () => {
        sound.click();
        const sid = btn.dataset.raid ?? '';
        if (sid) this.onlineParty.sendRaidOpponent(sid);
      });
    });
    this.titleOverlay.querySelector('#btn-copy-diag')?.addEventListener('click', () => {
      const txt = this.onlineParty.getDiagnosticCopyText();
      if (txt && navigator.clipboard) {
        void navigator.clipboard.writeText(txt).then(() => {
          this.pushToast({ text: '已复制联机诊断 JSON 到剪贴板', tone: 'good' });
        });
      }
    });
  }

  private buildModelLabHtml(preview: ReturnType<BoardController['getPreviewState']>): string {
    const rotButtons = [0, 90, 180, 270]
      .map(
        (deg) => `
          <button class="pp-rot-btn ${preview.rotationDeg === deg ? 'active' : ''}" data-rot="${deg}">${deg}°</button>
        `,
      )
      .join('');

    let reportBlock = '<p class="pp-lab-hint">选择角色查看骨骼和动作。</p>';

    if (preview.loading) {
      reportBlock = '<div class="pp-empty-box">正在加载模型、骨骼与动作…</div>';
    } else if (preview.error) {
      reportBlock = `
        <div class="pp-mp-alert-card">
          <b>❌ 加载失败</b>
          <p>${escapeHtml(preview.error)}</p>
          <p class="pp-lab-hint">重新选择角色可重试加载。</p>
        </div>
      `;
    } else if (preview.report) {
      const r = preview.report;
      const animTagMap: Record<string, string> = {
        Idle: '待机',
        Run: '奔跑', Jumping: '跳跃', FallDown: '倒地', Aiming: '瞄准',
        MutantPunch: '出拳', Victory: '胜利', Defeated: '落败',
      };
      const clipsHtml =
        r.animationNames.length > 0
          ? `
            <div class="pp-clip-row">
              ${r.animationNames
                .slice(0, 8)
                .map(
                  (name, i) => `
                    <button class="pp-clip-btn ${preview.activeClipIndex === i ? 'active' : ''}" data-clip="${i}">
                      ▶ ${escapeHtml(animTagMap[name] ?? name)}
                    </button>
                  `,
                )
                .join('')}
            </div>
          `
          : '';

      const previewSwatchesHtml = `
        <div class="pp-swatch-row compact">
          <span class="pp-swatch-label">🎨 颜色预览（可选）：</span>
          <button class="pp-rot-btn ${preview.tintColor === null ? 'active' : ''}" data-preview-tint="none">原色素体</button>
          ${CHARACTER_COLOR_SWATCHES.map(
            (sw) => `
              <button
                class="pp-swatch-btn ${preview.tintColor === sw.colorNum ? 'active' : ''}"
                data-preview-tint="${sw.colorNum}"
                title="${sw.label}"
                style="--sw-color:${sw.hex}"
              ></button>
            `,
          ).join('')}
        </div>
      `;

      reportBlock = `
        <div class="pp-lab-report ok">
          <div class="pp-lab-metrics">
            <span>网格：<b>${r.meshCount}</b></span>
            <span>蒙皮 SkinnedMesh：<b>${r.skinnedMeshCount}</b></span>
            <span>骨骼数：<b>${r.boneCount}</b></span>
            <span>动作数：<b>${r.animationNames.length}</b></span>
            <span>原尺寸：<b>${r.originalSize.join(' × ')}</b></span>
            <span>归一化：<b>${r.normalizedHeight}m</b></span>
          </div>
          ${clipsHtml}
          ${previewSwatchesHtml}
          <div class="pp-btn-row" style="margin-top:10px">
            <button id="btn-apply-party-model" class="pp-primary-btn compact">用作我的单机角色</button>
          </div>
        </div>
      `;
    }

    const originalPresets = ORIGINAL_CHARACTER_IDS.map(id => {
      const active = preview.report?.model === id;
      return `<button type="button" class="pp-rot-btn ${active ? 'active' : ''}" data-character-model="${id}" aria-pressed="${active}">${ORIGINAL_CHARACTERS[id].label}</button>`;
    }).join('');

    return `
      <div class="pp-sub-head">
        <button id="btn-menu-back" class="pp-back-btn">← 返回主界面</button>
        <h2>🦴 骨骼模型检视与兼容性验证</h2>
      </div>

      <div class="pp-lab-toolbar" role="group" aria-label="角色模型">
        <span>角色模型</span>
        ${originalPresets}
      </div>

      <div class="pp-lab-toolbar">
        <div class="pp-rot-group">
          <span>旋转角色</span>
          ${rotButtons}
        </div>
      </div>

      ${reportBlock}
    `;
  }

  private bindModelLabEvents(): void {
    this.titleOverlay.querySelector('#btn-menu-back')?.addEventListener('click', () => {
      this.controller.setMenuView('home');
    });

    this.titleOverlay.querySelectorAll<HTMLButtonElement>('[data-character-model]').forEach(btn => {
      btn.addEventListener('click', () => {
        const model = ORIGINAL_CHARACTER_IDS.find(id => id === btn.dataset.characterModel);
        if (model) void this.controller.loadPreviewModel(model);
      });
    });

    this.titleOverlay.querySelectorAll<HTMLButtonElement>('[data-rot]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const deg = Number(btn.dataset.rot ?? 0);
        this.controller.setPreviewRotationDeg(deg);
      });
    });

    this.titleOverlay.querySelectorAll<HTMLButtonElement>('[data-clip]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.clip ?? 0);
        this.controller.playPreviewClip(idx);
      });
    });

    this.titleOverlay.querySelectorAll<HTMLButtonElement>('[data-preview-tint]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const raw = btn.dataset.previewTint;
        if (raw === 'none') {
          this.controller.setPreviewTintColor(null);
        } else {
          const num = Number(raw);
          if (Number.isFinite(num)) this.controller.setPreviewTintColor(num);
        }
      });
    });

    this.titleOverlay.querySelector('#btn-apply-party-model')?.addEventListener('click', () => {
      const model = this.controller.getPreviewState().report?.model;
      if (!model) return;
      const tint = this.controller.getPreviewState().tintColor;
      this.partyLobby.setLocalModel(model, Math.max(0, CHARACTER_COLOR_SWATCHES.findIndex(sw => sw.colorNum === tint)));
      this.controller.setMenuView('local_lobby');
    });
  }

  private buildRulesHtml(): string {
    return `
      <div class="pp-sub-head">
        <button id="btn-menu-back" class="pp-back-btn">← 返回主界面</button>
        <h2>📜 玩法规则与操作说明</h2>
      </div>
      <div class="pp-rules-list">
        <div class="pp-rule-card">
          <b>🏆 胜利目标</b>
          <p>在棋盘中收集 40 把钥匙并经过金色宝箱即可兑换 1 座圣杯；率先集齐目标圣杯，或在回合结束时总圣杯数最高者加冕总冠军。</p>
        </div>
        <div class="pp-rule-card">
          <b>四季星岛</b>
          <p>倒下后在自己座号的起点复活。樱花庭补血，秋枫磨坊产钥匙，珊瑚灯塔送道具，冰晶城有特殊星门。</p>
          <p>每次停在钥匙格，矿山岛额外存入 3 把钥匙。停在暴富格可取走全部库存。</p>
          <p>星门可通往家园岛或命运岛。家园岛需掷出 7 或 8 才能离开；命运岛随机走一条路线，可能获得圣杯、30 把钥匙、3 件道具或直接死亡。</p>
        </div>
        <div class="pp-rule-card">
          <b>💥 道具互殴与掉钥匙</b>
          <p>每回合掷骰前可使用 1 件道具（铁拳、破坏球、火箭串烧、传送门、仙人掌护盾、激光、核废料桶等）。受伤会掉落可被他人捡走的钥匙！</p>
        </div>
        <div class="pp-rule-card">
          <b>🎮 回合末 3D 迷你游戏</b>
          <p>每回合结束后全员进入 3D 乱斗（加农炮圈 / 碎裂方块），用 WASD/方向键走位、Space 跳跃，按名次赢取钥匙与稀有道具。</p>
        </div>
        <div class="pp-rule-card">
          <b>⌨️ 快捷操作</b>
          <p><b>Space</b>：掷骰 / 跳跃 · <b>E</b>：切换棋盘全局视角 · <b>左键拖拽</b>：旋转 3D 镜头。</p>
        </div>
      </div>
    `;
  }

  // ═══════════════════════════════════════════════════════════
  //  BOARD HUD / MODALS / MINIGAMES / PODIUM
  // ═══════════════════════════════════════════════════════════

  private renderTopBar(snap: ReturnType<BoardController['getSnapshot']>): void {
    const cards = snap.players
      .map((p) => {
        const rosterPlayer = this.controller.getPlayers()[p.id];
        const isActive = p.id === snap.activePlayerId;
        const status = [
          p.hasCactus ? '护盾' : '',
          p.nukeTurns > 0 ? '禁道具' + p.nukeTurns : '',
        ].filter(Boolean).join(' ');
        const name = escapeHtml(p.name);
        return `
          <div class="pp-player-card${isActive ? ' active' : ''}" style="--p-color:${rosterPlayer.colorHex}" ${isActive ? 'aria-current="true"' : ''}>
            <span class="pp-color-dot"></span>
            <span class="pp-player-name" title="${name}">${name}</span>
            <span class="pp-stat-hp${p.hp <= rosterPlayer.maxHp / 3 ? ' low' : ''}" aria-label="血量 ${p.hp}">♥ ${p.hp}</span>
            <span aria-label="钥匙 ${p.keys}">🔑 ${p.keys}</span>
            <span aria-label="奖杯 ${p.goblets}">🏆 ${p.goblets}</span>
            ${status ? `<small class="pp-player-status">${status}</small>` : ''}
          </div>`;
      }).join('');

    const previous = this.topBar.querySelector<HTMLElement>('.pp-players-row');
    if (previous?.clientHeight) this.rosterScroll = previous.scrollTop;
    const trial = snap.boardTrial;
    const mode = !trial || trial.c4 ? '' : trial.mode === 'movement_trial' ? '移动实验' :
      trial.c3 ? 'C3 棋盘与小游戏' : trial.c2 ? 'C2 道具与机关' : 'C1 受限回合';
    this.topBar.innerHTML = `
      <div class="pp-round-pill">
        <strong class="pp-round-main">第 ${snap.round}/${snap.maxRounds} 回合</strong>
        <span class="pp-round-sub">${mode || `目标 🏆${snap.targetGoblets}　开箱 🔑40`}</span>
        <span class="pp-round-sub">矿山 🔑${snap.mineKeys}</span>
        ${snap.bloodTideTurns ? `<span class="pp-alert-pill">血潮 ${snap.bloodTideTurns}</span>` : ''}
        ${snap.wormTurns ? '<span class="pp-alert-pill">沙虫出没</span>' : ''}
      </div>
      <details class="pp-roster${snap.overviewCamera ? ' hidden' : ''}" ${this.rosterExpanded ? 'open' : ''}>
        <summary title="展开或收起玩家列表">玩家 · ${snap.players.length}</summary>
        <div class="pp-players-row" tabindex="0" aria-label="玩家信息">${cards}</div>
      </details>
      <div class="pp-top-actions">
        <button id="btn-overview" class="pp-tool-btn" aria-pressed="${snap.overviewCamera}">${snap.overviewCamera ? '跟随镜头' : '全局视角'}</button>
        <button id="btn-board-settings" class="pp-tool-btn subtle">设置</button>
        <button id="btn-back-home" class="pp-tool-btn subtle">${snap.boardTrial ? (snap.boardTrial.c4 ? '退出联机比赛' : '退出联机实验') : '主菜单'}</button>
        ${snap.overviewCamera ? `<span class="pp-map-controls">${this.touch ? '单指拖动 · 双指缩放' : '拖动 / 方向键平移 · 滚轮缩放'}</span>` : ''}
      </div>
    `;

    const roster = this.topBar.querySelector<HTMLDetailsElement>('.pp-roster')!;
    const list = roster.querySelector<HTMLElement>('.pp-players-row')!;
    const restoreList = () => {
      if (!list.clientHeight) return;
      list.scrollTop = this.rosterScroll;
      const active = list.querySelector<HTMLElement>('.active');
      if (active && this.lastHudPlayer !== snap.activePlayerId) {
        if (active.offsetTop < list.scrollTop) list.scrollTop = active.offsetTop;
        else if (active.offsetTop + active.offsetHeight > list.scrollTop + list.clientHeight)
          list.scrollTop = active.offsetTop + active.offsetHeight - list.clientHeight;
        this.lastHudPlayer = snap.activePlayerId;
      }
    };
    restoreList();
    roster.addEventListener('toggle', () => {
      if (!roster.isConnected) return;
      this.rosterExpanded = roster.open;
      if (roster.open) restoreList();
    });
    this.topBar.querySelector('#btn-overview')?.addEventListener('click', () => {
      this.controller.toggleOverviewCamera();
    });
    this.topBar.querySelector('#btn-board-settings')?.addEventListener('click', this.openSettings);
    this.topBar.querySelector('#btn-back-home')?.addEventListener('click', () => {
      this.controller.returnToMainMenu();
    });
  }

  private renderBottomDock(snap: ReturnType<BoardController['getSnapshot']>): void {
    const board = snap.boardTrial, active = snap.players[snap.activePlayerId];
    const mine = board ? snap.boardTrialCanAct : active?.isHuman;
    const selected = snap.itemSelection;
    const dock = this.bottomDock;
    if (selected) {
      const def = ITEMS_CATALOG[selected.itemId];
      const target = selected.targetId == null ? null : snap.players[selected.targetId];
      const label = target ? `${escapeHtml(target.name)} · HP ${target.hp} · 钥匙 ${target.keys}` : def.shortDesc;
      dock.innerHTML = `
        ${mine && target ? `<div class="pp-stick" role="group" aria-label="切换目标">
          <div class="pp-aim-pad" title="方向摇杆">
            <span class="pp-knob"></span>
            <output class="pp-aim-candidate"></output>
          </div>
          <button aria-label="上一位玩家" title="上一位玩家" data-cycle="-1">‹</button>
          <button aria-label="下一位玩家" title="下一位玩家" data-cycle="1">›</button>
        </div>` : ''}
        <div class="pp-aim-bar">
          <div class="pp-aim-info" role="status">${itemArt(def.id)}<span><b>${escapeHtml(active.name)} · ${def.name}</b><br>${label}</span></div>
          ${mine ? '<div class="pp-aim-actions"><button class="pp-tool-btn" id="btn-prompt-cancel">取消</button><button class="pp-tool-btn" id="btn-confirm-item">确认使用</button></div>' : ''}
        </div>`;
      dock.querySelector('#btn-prompt-cancel')?.addEventListener('click',()=>this.controller.cancelPrompt());
      dock.querySelector('#btn-confirm-item')?.addEventListener('click',()=>this.controller.confirmItem());
      const stick = dock.querySelector<HTMLElement>('.pp-stick');
      if (stick) {
        const knob = stick.querySelector<HTMLElement>('.pp-knob')!;
        stick.querySelectorAll<HTMLButtonElement>('[data-cycle]').forEach(btn=>{
          btn.onclick = () => this.controller.cycleItemTarget(Number(btn.dataset.cycle));
        });
        const pad = stick.querySelector<HTMLElement>('.pp-aim-pad')!;
        const candidate = pad.querySelector<HTMLElement>('output')!;
        const aim = (e: PointerEvent, commit = false) => {
          if (!pad.hasPointerCapture(e.pointerId)) return;
          const rect = pad.getBoundingClientRect();
          const dx = e.clientX - rect.left - rect.width/2;
          const dy = e.clientY - rect.top - rect.height/2;
          const scale = Math.max(rect.width*.28, Math.hypot(dx,dy));
          const x = dx/scale, y = dy/scale;
          knob.style.transform = `translate(${x*64}%,${y*64}%)`;
          const id = this.controller.aimItem(x,y,commit);
          candidate.textContent = id == null ? '' : snap.players[id].name;
        };
        pad.onpointerdown = e => {
          if (!e.isPrimary || e.button !== 0) return;
          pad.setPointerCapture(e.pointerId);
          aim(e);
        };
        pad.onpointermove = e => aim(e);
        pad.onpointerup = e => aim(e,true);
        pad.onlostpointercapture = () => {
          knob.style.transform = '';
          candidate.textContent = '';
        };
      }
      return;
    }

    if (snap.turnStep === 'action_choice' && (!board || board.c2)) {
      const counts = new Map<ItemId,number>();
      for (const id of active.items) counts.set(id,(counts.get(id) ?? 0)+1);
      const usable = mine && !snap.usedItemThisTurn && !active.nukeTurns;
      const slots = Object.values(ITEMS_CATALOG).map(def => {
        const count = counts.get(def.id) ?? 0;
        return `<button type="button" class="pp-inventory-slot ${count ? 'stock' : ''}" data-item="${def.id}"
          title="${def.name}：${def.shortDesc}" aria-label="${def.name} × ${count}" ${usable && count ? '' : 'disabled'}>
          ${itemArt(def.id)}<b>${count}</b></button>`;
      }).join('');
      const status = active.nukeTurns ? '污染中' : snap.stepBonus ? '额外 +3 步' : snap.usedItemThisTurn ? '已使用' : '道具栏';
      dock.innerHTML = `<div class="pp-dock-status">${escapeHtml(active.name)} · ${status}</div>
        <div class="pp-belt"><div class="pp-inventory">${slots}</div>
        <button id="btn-roll-dice" class="pp-roll-btn" ${mine ? '' : 'disabled'}>掷骰前进</button></div>`;
      dock.querySelectorAll<HTMLButtonElement>('[data-item]').forEach(btn=>{
        btn.onclick = () => this.controller.requestUseItem(btn.dataset.item as ItemId);
      });
      dock.querySelector('#btn-roll-dice')?.addEventListener('click',()=>this.controller.rollDice());
      return;
    }
    if (board?.mode === 'board_turns') {
        const labels: Record<string, string> = { buy: `${board.window?.keyCosts?.buy ?? '费用未知'}钥匙开箱`, skip: '路过不开箱', stay: '继续步行/留在此格', fire: `${board.window?.keyCosts?.fire ?? '费用未知'}钥匙乘大炮`, keys: '死神：吸10钥匙', hp: '死神：吸8生命' };
      const choices = board.window?.choices.filter((choice): choice is string => typeof choice === 'string') ?? [];
      const hint = board.phase === 'branch_choice' ? '选择路线' : board.phase === 'moving' ? `剩余 ${board.remainingSteps} 步` : board.notice;
      dock.innerHTML = `<div class="pp-dock-status">${escapeHtml(active?.name ?? '')} · ${escapeHtml(hint ?? '')}</div>
        <div class="pp-dock-body">
          ${choices.map(choice => `<button class="pp-tool-btn" data-board-choice="${escapeHtml(choice)}" ${mine ? '' : 'disabled'}>${escapeHtml(labels[choice] ?? choice)}</button>`).join('')}
          ${board.phase === 'await_roll' ? `<button id="btn-roll-dice" class="pp-roll-btn" ${mine ? '' : 'disabled'}>掷骰前进</button>` : ''}
        </div>`;
      dock.querySelector('#btn-roll-dice')?.addEventListener('click',()=>this.controller.rollDice());
      dock.querySelectorAll<HTMLButtonElement>('[data-board-choice]').forEach(button => button.onclick = () => this.controller.chooseOnlineInteraction(button.dataset.boardChoice!));
      return;
    }
    if (board) {
      const canRoll = mine && board.phase === 'await_roll';
      const status = board.phase === 'landing_pending' ? '已抵达落点，实验停止；不结算格子、道具、机关、回合或小游戏。' : board.phase === 'branch_choice' ? (snap.boardTrialCanAct ? '请选择棋盘上的路线标记。' : `等待玩家 ${active?.name ?? ''} 选择路线。`) : board.phase === 'moving' ? `服务器移动中 · 剩余 ${board.remainingSteps} 步` : snap.boardTrialCanAct ? '轮到你掷骰，点数和移动由服务器决定。' : `等待玩家 ${active?.name ?? ''} 掷骰。`;
      this.bottomDock.innerHTML = `<div class="pp-dock-status">${escapeHtml(status)}</div><div class="pp-dock-body"><div class="pp-empty-bag">${escapeHtml(board.notice)} · 骰子 ${board.diceValue || '—'}</div><button id="btn-roll-dice" class="pp-roll-btn" ${canRoll ? '' : 'disabled'}>掷骰前进</button></div>`;
      this.bottomDock.querySelector('#btn-roll-dice')?.addEventListener('click', () => this.controller.rollDice());
      return;
    }

    const hint = snap.turnStep === 'branch_choice' ? '选择路线' : snap.turnStep === 'moving' ? `剩余 ${snap.remainingSteps} 步` : '行动中';
    dock.innerHTML = `<div class="pp-dock-status">${escapeHtml(active.name)} · ${hint}</div>`;
  }

  private renderPromptModal(prompt: NonNullable<ReturnType<BoardController['getActivePrompt']>>): void {
    const opts = prompt.options
      .map(
        (opt) => `
        <button
          id="btn-prompt-${opt.id}"
          class="pp-choice-btn"
          data-choice="${opt.id}"
          style="--choice-accent:${opt.accent ?? '#3c7fa6'}"
        >
          <span class="pp-choice-label">${escapeHtml(opt.label)}</span>
          ${opt.sublabel ? `<span class="pp-choice-sub">${escapeHtml(opt.sublabel)}</span>` : ''}
        </button>
      `,
      )
      .join('');

    const cancelBtn =
      prompt.kind === 'target' ? `<button id="btn-prompt-cancel" class="pp-secondary-btn">取消使用</button>` : '';

    this.modalContainer.innerHTML = `
      <div class="pp-modal-card">
        <h2 class="pp-modal-title">${escapeHtml(prompt.title)}</h2>
        <p class="pp-modal-sub">${escapeHtml(prompt.subtitle)}</p>
        <div class="pp-choice-list">${opts}</div>
        ${cancelBtn}
      </div>
    `;

    this.modalContainer.querySelectorAll<HTMLButtonElement>('[data-choice]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.controller.resolvePromptChoice(btn.dataset.choice!);
      });
    });
    this.modalContainer.querySelector('#btn-prompt-cancel')?.addEventListener('click', () => {
      this.controller.cancelPrompt();
    });
  }

  private renderMinigameIntro(mgId: ReturnType<BoardController['getSnapshot']>['minigameId']): void {
    const manifest = getMinigameManifest(mgId);
    if (!manifest) return;
    const win = manifest.scoring === 'score' ? '时间结束时得分最高者获胜。' : '坚持到最后即可获胜。';

    this.minigameBanner.innerHTML = `
      <div class="pp-modal-card">
        <div class="pp-badge">${this.controller.getSnapshot().matchMode === 'mini' ? '全员 3D 乱斗 · 争夺本局胜利' : '全员 3D 乱斗 · 决定下回合行动顺位'}</div>
        <h2 class="pp-modal-title">${escapeHtml(`${manifest.icon} 回合末小游戏：${manifest.name}`)}</h2>
        <p class="pp-modal-sub">${escapeHtml(manifest.goal + describeMinigameControls(manifest, this.touch) + win)}</p>
        <button id="btn-minigame-start" class="pp-primary-btn">🔥 立即开战</button>
      </div>
    `;
    if (this.controller.getSnapshot().boardTrial?.c3) {
      const button = this.minigameBanner.querySelector<HTMLButtonElement>('#btn-minigame-start');
      if (button) { button.disabled = true; button.textContent = '全员资源就绪后，由服务器倒计时开始'; }
    }
    this.minigameBanner.querySelector('#btn-minigame-start')?.addEventListener('click', () => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      this.controller.beginMinigamePlay();
    });
  }

  private renderMinigameResult(snap: ReturnType<BoardController['getSnapshot']>): void {
    const rows = snap.minigameStandings
      .map((s) => {
        const player = this.controller.getPlayers()[s.playerId];
        const itemLabel = s.itemAwarded ? `${itemArt(s.itemAwarded)} ${ITEMS_CATALOG[s.itemAwarded].name}` : '—';
        return `
          <div class="pp-result-row">
            <span class="pp-rank-num">#${s.rank}</span>
            <span class="pp-result-name" style="color:${player.colorHex}">${escapeHtml(player.name)}</span>
            <span class="pp-result-val">${s.score === undefined ? `⏱ ${s.survivedSec}s` : `⭐ ${s.score}`}</span>
            <span class="pp-result-val">🔑 +${s.keysAwarded}</span>
            <span class="pp-result-item">${itemLabel}</span>
          </div>
        `;
      })
      .join('');

    const nextText = snap.boardTrial?.c4 ? '服务器将在结果窗口结束后继续或进入终局颁奖' : snap.boardTrial?.c3 ? '服务器将在结果窗口结束后返回棋盘（无最终颁奖）' : snap.round >= snap.maxRounds ? '🏆 进入 Pummel Awards 颁奖典礼' : '➡️ 返回棋盘 · 下一回合';

    this.resultOverlay.innerHTML = `
      <div class="pp-modal-card wide">
        <div class="pp-badge">迷你游戏结算 · 下回合将按此排名行动</div>
        <h2 class="pp-modal-title">本局战果与奖励</h2>
        <div class="pp-result-table">${rows}</div>
        <button id="btn-minigame-continue" class="pp-primary-btn">${nextText}</button>
      </div>
    `;
    this.resultOverlay.querySelector('#btn-minigame-continue')?.addEventListener('click', () => {
      this.controller.continueAfterMinigame();
    });
  }

  private renderPodiumOverlay(snap: ReturnType<BoardController['getSnapshot']>): void {
    const allPlayers = this.controller.getPlayers();
    const ranked = this.controller.podiumOrder;
    const champ = ranked[0];

    const awardsHtml = snap.awards
      .map((a) => {
        const names = a.winnerIds.map((id) => allPlayers[id].name).join('、');
        return `
          <div class="pp-award-chip">
            <b>🏅 ${a.title}</b>
            <span>${escapeHtml(names)}（${a.statValue}）</span>
          </div>
        `;
      })
      .join('');

    const standHtml = ranked
      .map(
        (p, idx) => `
        <div class="pp-stand-item ${idx === 0 ? 'champ' : ''}">
          <span>#${idx+1} <b style="color:${p.colorHex}">${escapeHtml(p.name)}</b></span>
          <span>🏆 ${p.goblets} · 🔑 ${p.keys}</span>
        </div>
      `,
      )
      .join('');

    this.podiumOverlay.innerHTML = `
      <div class="pp-podium-banner">
        <span>星岛颁奖典礼</span>
        <h2>冠军 · ${escapeHtml(champ.name)}　${champ.goblets} 座圣杯</h2>
      </div>
      <div class="pp-podium-footer">
        <details class="pp-results">
          <summary>排名与奖项</summary>
          <div class="pp-stand-row">${standHtml}</div>
          <div class="pp-awards-row">${awardsHtml}</div>
        </details>
        <div class="pp-btn-row">
          <button id="btn-restart-party" class="pp-primary-btn">🔄 再来一局</button>
          <button id="btn-podium-home" class="pp-secondary-btn inline">🏠 返回主菜单</button>
        </div>
      </div>
    `;
    if (this.controller.isNetworkMatch) {
      const restart = this.podiumOverlay.querySelector<HTMLButtonElement>('#btn-restart-party');
      if (restart) { restart.textContent = '房主返回大厅 / 再开一局'; restart.disabled = !this.onlineParty.getSnapshot().connectedRoom?.isHost; }
      const home = this.podiumOverlay.querySelector('#btn-podium-home');
      if (home) home.textContent = '离开联机房间';
    }
    this.podiumOverlay.querySelector('#btn-restart-party')?.addEventListener('click', () => {
      this.controller.restartMatch();
    });
    this.podiumOverlay.querySelector('#btn-podium-home')?.addEventListener('click', () => {
      this.controller.returnToMainMenu();
    });
  }

  public dispose(): void {
    this.onlineParty.closeLobby();
    this.topBar.remove();
    this.bottomDock.remove();
    this.networkStatus.remove();
    this.bootOverlay.remove();
    this.titleOverlay.remove();
    this.modalContainer.remove();
    this.routeLayer.remove();
    this.namesLayer.remove();
    this.minigameBanner.remove();
    this.minigameHud.remove();
    this.minigameTouch?.remove();
    this.releaseMinigameTouch();
    window.removeEventListener('blur', this.releaseMinigameTouch);
    this.resultOverlay.remove();
    this.podiumOverlay.remove();
  }
}
