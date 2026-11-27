import type { LobbyCharacterImages } from './lobbyCharacterImages';
import { PartyLobby } from './partyLobby';
import type { UiStageHandle } from '../display/ui-stage';
import type { OnlineLobbySnapshot, OnlinePartySystem } from '../multiplayer/onlinePartySystem';
import { CHARACTER_COLOR_SWATCHES } from './assetSlots';
import type { BoardController, ToastEvent } from './boardController';
import { ITEMS_CATALOG, MATCH_PRESETS } from './config';
import { sound } from './sound';
import type { GameSnapshot, MainMenuView, PlayerState } from './types';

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
  private readonly bottomDock: HTMLDivElement;
  private readonly bootOverlay: HTMLDivElement;
  private readonly bootFillEl: HTMLDivElement;
  private readonly bootPercentEl: HTMLSpanElement;
  private readonly bootStepEl: HTMLDivElement;

  private readonly titleOverlay: HTMLDivElement;
  private readonly modalContainer: HTMLDivElement;
  private readonly minigameBanner: HTMLDivElement;
  private readonly minigameHud: HTMLDivElement;
  private readonly resultOverlay: HTMLDivElement;
  private readonly podiumOverlay: HTMLDivElement;

  private lastSignature = '';
  private lastMenuView: MainMenuView = 'home';
  private modelPathDraft = '';
  private activeLocalBlobUrl = '';

  constructor(ui: UiStageHandle, controller: BoardController, onlineParty: OnlinePartySystem, characterImages: LobbyCharacterImages) {
    this.controller = controller;
    this.onlineParty = onlineParty;
    this.partyLobby = new PartyLobby(onlineParty, characterImages, (match,saved) => controller.launchLocalLobby(match,saved), () => controller.setMenuView('home'));
    this.hudLayer = ui.layer('hud');
    this.panelLayer = ui.layer('panel');
    this.modalLayer = ui.layer('modal');
    this.toastLayer = ui.layer('toast');

    // 1. Top HUD Bar (round + 4 player cards + camera toggle + home button)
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
    this.hudLayer.append(this.minigameHud);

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
    this.bootStepEl.textContent = loading.label;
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

  public render(): void {
    const snap = this.controller.getSnapshot();
    const prompt = this.controller.getActivePrompt();
    this.syncMultiplayerPolling(snap.phase, snap.menuView);
    const mpSnap = this.onlineParty.getSnapshot();
    const previewState = this.controller.getPreviewState();

    this.bootOverlay.classList.toggle('hidden', !snap.loading);
    if (snap.loading) this.updateLoadingVisuals(snap.loading);

    // Update minigame live timer separately to avoid heavy DOM rebuild every frame
    if (snap.phase === 'minigame_play') {
      const title = snap.minigameId === 'cannon_circle' ? '加农炮圈' : '碎裂方块';
      const tip =
        snap.minigameId === 'cannon_circle'
          ? 'WASD/方向键躲避炮弹 · Space 跳跃翻越'
          : 'WASD/方向键寻找稳固白砖 · Space 跨缝跳跃';
      this.minigameHud.className = 'pp-mg-hud';
      this.minigameHud.innerHTML = `
        <div class="pp-mg-pill">
          <span class="pp-mg-name">🎯 ${title}</span>
          <span class="pp-mg-stat">⏱ ${snap.minigameTimeLeft.toFixed(1)}s</span>
          <span class="pp-mg-stat">❤️ 存活 ${snap.minigameAliveCount}/${snap.players.length}</span>
        </div>
        <div class="pp-mg-tip">${tip}</div>
      `;
    } else {
      this.minigameHud.className = 'pp-mg-hud hidden';
    }

    const fullPlayers = this.controller.getPlayers();
    const sig = JSON.stringify({
      phase: snap.phase,
      menuView: snap.menuView,
      muted: sound.muted,
      turnStep: snap.turnStep,
      presetId: snap.presetId,
      round: snap.round,
      activePlayerId: snap.activePlayerId,
      lastDiceValue: snap.lastDiceValue,
      remainingSteps: snap.remainingSteps,
      bloodTideTurns: snap.bloodTideTurns,
      overviewCamera: snap.overviewCamera,
      players: snap.players,
      playerColors: fullPlayers.map((p) => p.colorHex),
      promptKind: prompt?.kind ?? null,
      promptCount: prompt?.options.length ?? 0,
      mgId: snap.minigameId,
      mgStandings: snap.minigameStandings.length,
      winnerId: snap.winnerId,
      mp: snap.menuView === 'multiplayer' || snap.menuView === 'home' ? mpSnap : mpSnap.checkStatus,
      preview:
        snap.menuView === 'model_lab' || snap.menuView === 'home' || snap.menuView === 'singleplayer'
          ? {
              loading: previewState.loading,
              error: previewState.error,
              rotationDeg: previewState.rotationDeg,
              tintColor: previewState.tintColor,
              colorTintEnabled: previewState.colorTintEnabled,
              activeClipIndex: previewState.activeClipIndex,
              appliedPath: previewState.appliedPath,
              configuredBasePath: previewState.configuredBasePath,
              report: previewState.report,
            }
          : previewState.appliedPath,
    });
    if (sig === this.lastSignature) return;
    this.lastSignature = sig;

    const showBoardHud = snap.phase === 'board_turn';
    this.topBar.classList.toggle('hidden', !showBoardHud);
    this.bottomDock.classList.toggle('hidden', !showBoardHud);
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
    this.titleOverlay.querySelector('#btn-toggle-mute')?.addEventListener('click', () => {
      sound.muted = !sound.muted;
      if (!sound.muted) sound.click();
      this.lastSignature = '';
      this.render();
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
    const shortModelName = (p: string) => {
      let decoded = p;
      try {
        decoded = decodeURIComponent(p);
      } catch {
        decoded = p;
      }
      const clean = decoded.replace(/\\/g, '/').split('?')[0].trim();
      const segs = clean.split('/').filter(Boolean);
      return segs.length > 0 ? segs[segs.length - 1] : clean;
    };
    const tintLabel = previewState.colorTintEnabled ? '四色区分' : '原色素体';
    const activeModelText = previewState.appliedPath
      ? `试穿中：${escapeHtml(shortModelName(previewState.appliedPath))}（${tintLabel}）`
      : previewState.configuredBasePath
        ? `${escapeHtml(shortModelName(previewState.configuredBasePath))} · Idle/Walk/Jump · ${tintLabel}`
        : '内置写实海盗（支持外部骨骼热替换）';

    return `
      <div class="pp-menu-header">
        <div class="pp-badge">加勒比黄金日落 · 3D 派对大乱斗</div>
        <h1 class="pp-menu-title">揍击派对 3D</h1>
        <p class="pp-menu-sub">掷骰抢夺圣杯 · 8 大海盗道具互殴 · 3D 迷你游戏乱斗</p>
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
            <small>检测资源库「角色」文件夹骨骼模型、动画与 1.88m 比例</small>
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
        <div class="pp-meta-line"><span>🦴 角色模型</span><b>${activeModelText}</b></div>
        <div class="pp-menu-tip">棋盘内 E 切换全局视角 · 拖拽旋转镜头</div>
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
            <p>原房间 ${escapeHtml(mp.disconnectedRoomId.slice(0, 12))} 仍可尝试重连，或退出释放席位。</p>
            <div class="pp-btn-row">
              <button id="btn-reconnect-room" class="pp-primary-btn compact" ${mp.busyAction ? 'disabled' : ''}>重连原房</button>
              <button id="btn-leave-room" class="pp-danger-outline-btn" ${mp.busyAction ? 'disabled' : ''}>退出占座</button>
            </div>
          </div>
        `
        : '';

    const roomsListHtml =
      mp.checkStatus !== 'ready'
        ? `<div class="pp-empty-box">当前未处于 Craft 固定版本联机环境。打包并打开固定版本试玩后，即可一键创建房间或加入好友房间；现在可先返回主界面点击「开始游戏」体验单人/AI 派对。</div>`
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

      <div class="pp-section-label">在线房间列表（最多 4 人同房）</div>
      <div class="pp-room-list">${roomsListHtml}</div>

      ${diagnosticHtml}
    `;
  }

  private bindMultiplayerEvents(): void {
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
    const rawDraft = this.modelPathDraft || preview.configuredBasePath || '';
    let decodedDraft = rawDraft;
    try {
      decodedDraft = decodeURIComponent(rawDraft);
    } catch {
      decodedDraft = rawDraft;
    }
    const inputVal = escapeHtml(decodedDraft);
    const rotButtons = [0, 90, 180, 270]
      .map(
        (deg) => `
          <button class="pp-rot-btn ${preview.rotationDeg === deg ? 'active' : ''}" data-rot="${deg}">${deg}°</button>
        `,
      )
      .join('');

    let reportBlock = `
      <div class="pp-lab-guide">
        <b>✅ 游戏已原生支持 Craft 骨骼模型（SkeletalMesh / GLB）</b>
        <p>你在 Craft 资源库根目录 <code>角色</code> 文件夹导入的基础骨骼模型，可直接通过 <code>characterBase</code> 槽位接入游戏：自动按 <b>1.88m</b> 真实身高归一化接地、自动用 <code>SkeletonUtils.clone</code> 独立实例化骨骼、并自动绑定 <code>Idle / Walk</code> 动画。</p>
        <p class="pp-lab-hint">在上方填入 <code>角色/你的模型文件名.glb</code>（或点「选择本地 GLB」），即可在 3D 检视台查看模型的身高、朝向与骨骼数量。</p>
      </div>
    `;

    if (preview.loading) {
      reportBlock = `<div class="pp-empty-box">⏳ 正在通过 Craft GLB 管线解析骨骼、蒙皮与动画轨道…</div>`;
    } else if (preview.error) {
      reportBlock = `
        <div class="pp-mp-alert-card">
          <b>❌ 加载失败</b>
          <p>${escapeHtml(preview.error)}</p>
          <p class="pp-lab-hint">请确认文件名与扩展名准确（如 <code>角色/xxx.glb</code> 或完整 CDN 地址），或在本地直接选择 <code>.glb</code> 文件试看。</p>
        </div>
      `;
    } else if (preview.report) {
      const r = preview.report;
      const animTagMap: Record<string, string> = {
        Idle: '待机 Idle',
        Walk: '行走 Walk',
        Jump: '跳跃 Jump',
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
        <div class="pp-lab-report ${r.usableInGame ? 'ok' : 'bad'}">
          <div class="pp-lab-verdict">
            ${r.usableInGame ? '✅ 结论：游戏内完全可以使用（25 骨 Idle/Walk/Jump 已挂载）' : '⚠️ 结论：未检测到可渲染网格'}
          </div>
          <div class="pp-lab-metrics">
            <span>网格：<b>${r.meshCount}</b></span>
            <span>蒙皮 SkinnedMesh：<b>${r.skinnedMeshCount}</b></span>
            <span>骨骼数：<b>${r.boneCount}</b></span>
            <span>动作数：<b>${r.animationNames.length}</b></span>
            <span>原尺寸：<b>${r.originalSize.join(' × ')}</b></span>
            <span>归一化：<b>${r.normalizedHeight}m</b></span>
          </div>
          <ul class="pp-lab-notes">
            ${r.notes.map((n) => `<li>${escapeHtml(n)}</li>`).join('')}
          </ul>
          ${clipsHtml}
          ${previewSwatchesHtml}
          <div class="pp-btn-row" style="margin-top:10px">
            <button id="btn-apply-party-model" class="pp-primary-btn compact" ${r.usableInGame ? '' : 'disabled'}>
              🏴‍☠️ 试穿到当前派对角色
            </button>
            <button id="btn-clear-preview" class="pp-secondary-btn inline">清除检视台</button>
          </div>
        </div>
      `;
    }

    const activeOverrideBar = preview.appliedPath
      ? `
        <div class="pp-lab-applied-bar">
          <span>当前派对角色已试穿自定义模型</span>
          <button id="btn-reset-party-model" class="pp-mini-tool-btn">恢复内置海盗</button>
        </div>
      `
      : '';

    return `
      <div class="pp-sub-head">
        <button id="btn-menu-back" class="pp-back-btn">← 返回主界面</button>
        <h2>🦴 骨骼模型检视与兼容性验证</h2>
      </div>

      <div class="pp-lab-input-row">
        <input
          id="input-model-path"
          class="pp-text-input"
          type="text"
          value="${inputVal}"
          placeholder="输入资源库路径（如 角色/BaseCharacter.glb）或模型 URL"
        />
        <button id="btn-load-model" class="pp-primary-btn compact">🔍 加载检测</button>
      </div>

      <div class="pp-lab-toolbar">
        <button id="btn-pick-local-model" class="pp-secondary-btn inline">📂 选择本地 .glb / .gltf 试看</button>
        <input id="file-local-model" type="file" accept=".glb,.gltf" class="hidden" />
        <div class="pp-rot-group">
          <span>朝向校准：</span>
          ${rotButtons}
        </div>
      </div>

      ${activeOverrideBar}
      ${reportBlock}
    `;
  }

  private bindModelLabEvents(): void {
    this.titleOverlay.querySelector('#btn-menu-back')?.addEventListener('click', () => {
      this.controller.setMenuView('home');
    });

    const inputEl = this.titleOverlay.querySelector<HTMLInputElement>('#input-model-path');
    inputEl?.addEventListener('input', () => {
      this.modelPathDraft = inputEl.value;
    });
    inputEl?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const val = inputEl.value.trim();
        this.modelPathDraft = val;
        if (val) void this.controller.loadPreviewModel(val);
      }
    });

    this.titleOverlay.querySelector('#btn-load-model')?.addEventListener('click', () => {
      const val = (inputEl?.value ?? this.modelPathDraft).trim();
      this.modelPathDraft = val;
      if (!val) {
        this.pushToast({ text: '请先输入资源库路径（如 角色/模型名.glb）或选择本地文件', tone: 'danger' });
        return;
      }
      sound.click();
      void this.controller.loadPreviewModel(val);
    });

    const fileInput = this.titleOverlay.querySelector<HTMLInputElement>('#file-local-model');
    this.titleOverlay.querySelector('#btn-pick-local-model')?.addEventListener('click', () => {
      fileInput?.click();
    });
    fileInput?.addEventListener('change', () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      if (this.activeLocalBlobUrl) {
        URL.revokeObjectURL(this.activeLocalBlobUrl);
      }
      this.activeLocalBlobUrl = URL.createObjectURL(file);
      this.modelPathDraft = file.name;
      void this.controller.loadPreviewModel(this.activeLocalBlobUrl);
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
      this.controller.applyPreviewModelToParty();
    });
    this.titleOverlay.querySelector('#btn-reset-party-model')?.addEventListener('click', () => {
      this.controller.resetPartyCharacterModel();
    });
    this.titleOverlay.querySelector('#btn-clear-preview')?.addEventListener('click', () => {
      sound.click();
      this.controller.clearPreviewModel(true);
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
        const hpPct = Math.round((p.hp / rosterPlayer.maxHp) * 100);
        const badges = [
          p.hasCactus ? '<span class="pp-mini-tag">🌵护盾</span>' : '',
          p.nukeTurns > 0 ? `<span class="pp-mini-tag danger">☢️禁道具${p.nukeTurns}</span>` : '',
        ].join('');

        return `
          <div class="pp-player-card ${isActive ? 'active' : ''}" style="--p-color:${rosterPlayer.colorHex}">
            <div class="pp-player-head">
              <span class="pp-color-dot"></span>
              <span class="pp-player-name">${escapeHtml(p.name)}</span>
              ${badges}
            </div>
            <div class="pp-hp-track">
              <div class="pp-hp-fill" style="width:${hpPct}%"></div>
              <span class="pp-hp-label">❤️ ${p.hp}/${rosterPlayer.maxHp}</span>
            </div>
            <div class="pp-player-stats">
              <span>🏆 <b>${p.goblets}</b></span>
              <span>🔑 <b>${p.keys}</b></span>
              <span>🎒 <b>${p.itemCount}</b></span>
            </div>
          </div>
        `;
      })
      .join('');

    const tideBadge = snap.bloodTideTurns > 0 ? `<span class="pp-alert-pill">🌊 血潮 ${snap.bloodTideTurns} 回合</span>` : '';

    this.topBar.classList.toggle('pp-many-players', snap.players.length > 4);
    this.topBar.innerHTML = `
      <div class="pp-round-pill">
        <span class="pp-round-main">第 ${snap.round}/${snap.maxRounds} 回合</span>
        <span class="pp-round-sub">目标 🏆${snap.targetGoblets} · 开箱 🔑40</span>
        ${tideBadge}
      </div>
      <div class="pp-players-row">${cards}</div>
      <div class="pp-top-actions">
        <button id="btn-overview" class="pp-tool-btn">
          ${snap.overviewCamera ? '🎥 跟随镜头 (E)' : '🗺️ 全局视角 (E)'}
        </button>
        <button id="btn-back-home" class="pp-tool-btn subtle">🏠 主菜单</button>
      </div>
    `;

    this.topBar.querySelector('#btn-overview')?.addEventListener('click', () => {
      this.controller.toggleOverviewCamera();
    });
    this.topBar.querySelector('#btn-back-home')?.addEventListener('click', () => {
      this.controller.returnToMainMenu();
    });
  }

  private renderBottomDock(snap: ReturnType<BoardController['getSnapshot']>): void {
    const human = snap.players[0];
    const active = snap.players[snap.activePlayerId];
    const isHumanAction = snap.activePlayerId === 0 && snap.turnStep === 'action_choice';
    const canUseItems = isHumanAction && human.nukeTurns <= 0;

    const itemButtons =
      human.items.length === 0
        ? '<div class="pp-empty-bag">背包暂无道具（踩蓝色道具格或赢小游戏获取）</div>'
        : human.items
            .map((id, idx) => {
              const def = ITEMS_CATALOG[id];
              return `
                <button
                  id="btn-item-${idx}"
                  class="pp-item-btn ${def.isSuper ? 'super' : ''}"
                  data-item="${id}"
                  ${canUseItems ? '' : 'disabled'}
                  title="${def.shortDesc}"
                >
                  <span class="pp-item-icon">${def.icon}</span>
                  <span class="pp-item-text">
                    <b>${def.name}</b>
                    <small>${def.shortDesc}</small>
                  </span>
                </button>
              `;
            })
            .join('');

    let statusText = '';
    if (snap.activePlayerId === 0) {
      if (snap.turnStep === 'action_choice') {
        statusText = human.nukeTurns > 0 ? '☢️ 核废料污染中（本回合禁用道具），请直接掷骰！' : '轮到你行动：可先用 1 件道具，或直接掷骰！';
      } else if (snap.turnStep === 'moving') {
        statusText = `正在前进 · 剩余 ${snap.remainingSteps} 步`;
      } else {
        statusText = '动作结算中...';
      }
    } else {
      statusText = `电脑对手【${escapeHtml(active.name)}】正在思考与行动...`;
    }

    this.bottomDock.innerHTML = `
      <div class="pp-dock-status">${statusText}</div>
      <div class="pp-dock-body">
        <div class="pp-items-strip">${itemButtons}</div>
        <button id="btn-roll-dice" class="pp-roll-btn" ${isHumanAction ? '' : 'disabled'}>
          🎲 掷骰前进 <small>(Space)</small>
        </button>
      </div>
    `;

    this.bottomDock.querySelectorAll<HTMLButtonElement>('[data-item]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const itemId = btn.dataset.item as keyof typeof ITEMS_CATALOG;
        this.controller.requestUseItem(itemId);
      });
    });

    this.bottomDock.querySelector('#btn-roll-dice')?.addEventListener('click', () => {
      this.controller.rollDice();
    });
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
    const isCannon = mgId === 'cannon_circle';
    const title = isCannon ? '💣 回合末小游戏：加农炮圈' : '🧱 回合末小游戏：碎裂方块';
    const desc = isCannon
      ? '四周 8 门海盗加农炮即将齐射！用 WASD/方向键 灵巧走位，按 Space 跳起躲避炮弹，存活最久即获胜！'
      : '脚下 5×5 石板随时变红震颤坠海！观察稳固白砖快速奔跑，按 Space 跨越缺口，存活到最后即获胜！';

    this.minigameBanner.innerHTML = `
      <div class="pp-modal-card">
        <div class="pp-badge">${this.controller.getSnapshot().matchMode === 'mini' ? '全员 3D 乱斗 · 争夺本局胜利' : '全员 3D 乱斗 · 决定下回合行动顺位'}</div>
        <h2 class="pp-modal-title">${title}</h2>
        <p class="pp-modal-sub">${desc}</p>
        <button id="btn-minigame-start" class="pp-primary-btn">🔥 立即开战</button>
      </div>
    `;
    this.minigameBanner.querySelector('#btn-minigame-start')?.addEventListener('click', () => {
      this.controller.beginMinigamePlay();
    });
  }

  private renderMinigameResult(snap: ReturnType<BoardController['getSnapshot']>): void {
    const rows = snap.minigameStandings
      .map((s) => {
        const player = this.controller.getPlayers()[s.playerId];
        const itemLabel = s.itemAwarded ? `${ITEMS_CATALOG[s.itemAwarded].icon} ${ITEMS_CATALOG[s.itemAwarded].name}` : '—';
        return `
          <div class="pp-result-row">
            <span class="pp-rank-num">#${s.rank}</span>
            <span class="pp-result-name" style="color:${player.colorHex}">${escapeHtml(player.name)}</span>
            <span class="pp-result-val">⏱ ${s.survivedSec}s</span>
            <span class="pp-result-val">🔑 +${s.keysAwarded}</span>
            <span class="pp-result-item">${itemLabel}</span>
          </div>
        `;
      })
      .join('');

    const nextText = snap.round >= snap.maxRounds ? '🏆 进入 Pummel Awards 颁奖典礼' : '➡️ 返回棋盘 · 下一回合';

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
    const ranked = [...allPlayers].sort((a, b) => (b.goblets !== a.goblets ? b.goblets - a.goblets : b.keys - a.keys));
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
          <span>${idx === 0 ? '👑' : idx === 3 ? '⛓️' : `#${idx + 1}`} <b style="color:${p.colorHex}">${escapeHtml(p.name)}</b></span>
          <span>🏆 ${p.goblets} · 🔑 ${p.keys}</span>
        </div>
      `,
      )
      .join('');

    this.podiumOverlay.innerHTML = `
      <div class="pp-podium-banner">
        <span class="pp-badge">Pummel Awards 终局颁奖</span>
        <h2>👑 派对总冠军：${escapeHtml(champ.name)}（${champ.goblets} 座圣杯）</h2>
      </div>
      <div class="pp-podium-footer">
        <div class="pp-awards-row">${awardsHtml}</div>
        <div class="pp-stand-row">${standHtml}</div>
        <div class="pp-btn-row">
          <button id="btn-restart-party" class="pp-primary-btn">🔄 再来一局</button>
          <button id="btn-podium-home" class="pp-secondary-btn inline">🏠 返回主菜单</button>
        </div>
      </div>
    `;
    this.podiumOverlay.querySelector('#btn-restart-party')?.addEventListener('click', () => {
      this.controller.restartMatch();
    });
    this.podiumOverlay.querySelector('#btn-podium-home')?.addEventListener('click', () => {
      this.controller.returnToMainMenu();
    });
  }

  public dispose(): void {
    this.onlineParty.closeLobby();
    if (this.activeLocalBlobUrl) {
      URL.revokeObjectURL(this.activeLocalBlobUrl);
      this.activeLocalBlobUrl = '';
    }
    this.topBar.remove();
    this.bottomDock.remove();
    this.bootOverlay.remove();
    this.titleOverlay.remove();
    this.modalContainer.remove();
    this.minigameBanner.remove();
    this.minigameHud.remove();
    this.resultOverlay.remove();
    this.podiumOverlay.remove();
  }
}
