import { ArrowRight, Check, ChevronsRight, Clock3, Focus, Gamepad2, Hourglass, House, KeyRound, LayoutGrid, LogOut, RotateCcw, Settings, Trophy, Users, X, createElement, type IconNode } from 'lucide';
import type { UiStageHandle } from '../display/ui-stage';
import { getMinigameManifest } from '../minigames/registry';
import type { MinigameManifest } from '../minigames/sdk';
import { leftAction, MinigameTouch } from '../minigames/touch';
import type { BoardController } from './boardController';
import { ITEMS_CATALOG } from './config';
import type { LobbyCharacterImages } from './lobbyCharacterImages';
import { esc } from './partyLobby';
import type { PlayerState } from './types';
import './minigameOverlay.css';

type Snapshot = ReturnType<BoardController['getSnapshot']>;
const icon = (node: IconNode) => createElement(node, { 'aria-hidden': 'true', 'stroke-width': 2.6 }).outerHTML;
const face = (p: PlayerState) => `<span class="mg-face" style="--player:${p.colorHex}"><img data-face="${p.id}" alt="" draggable="false"></span>`;
const name = (p: PlayerState) => `<span class="mg-name" title="${esc(p.name)}">${esc(p.name)}</span>`;
const practiceActions = () => `<div class="mg-practice-actions">
  <button id="btn-practice-select">${icon(LayoutGrid)} 选择小游戏</button>
  <button class="mg-go" id="btn-minigame-continue">${icon(RotateCcw)} 再来一次</button>
</div>`;

function controls(m: MinigameManifest) {
  if (m.id === 'greedy_choice') return '<div><kbd>点箭头</kbd><b>选择路线</b></div>';
  const rows: string[] = [];
  if (m.inputLayout !== 'action') rows.push('<div><kbd>左摇杆</kbd><b>移动</b></div>');
  const left = leftAction(m);
  const order = left === 'secondary' ? ['secondary','primary'] as const : ['primary','secondary'] as const;
  for (const a of order) {
    const action = m.actions?.[a];
    if (!action) continue;
    const side = a === left ? '左侧' : '右侧';
    rows.push(`<div data-action="${a}"><kbd>${side}</kbd><b>${esc(action)}</b><span>${esc(m.actionHints?.[a] ?? '')}</span></div>`);
  }
  return rows.join('');
}

/** Shared pre-game, live scores and results. Only rebuild on a phase or ready-state change. */
export class MinigameOverlay {
  private readonly root = document.createElement('div');
  private readonly pad: MinigameTouch;
  private key = '';
  private clock: HTMLElement | null = null;
  private alive: HTMLElement | null = null;
  private readonly cells = new Map<number, { row: HTMLElement; score: HTMLElement; pop: HTMLElement }>();

  constructor(ui: UiStageHandle, private readonly controller: BoardController,
    private readonly portraits: LobbyCharacterImages, openSettings: () => void) {
    this.pad = new MinigameTouch(ui.root);
    this.root.className = 'mg-overlay';
    this.root.hidden = true;
    ui.layer('panel').append(this.root);
    this.root.addEventListener('pointerdown', event => {
      // A finger resetting the view must not take focus and release the other controls.
      if (event.target instanceof Element && event.target.closest('#btn-minigame-recenter')) event.preventDefault();
    });
    this.root.addEventListener('click', event => {
      const btn = event.target instanceof Element && event.target.closest('button');
      if (!btn || btn.disabled) return;
      btn.blur();
      if (btn.id === 'btn-minigame-recenter') {
        controller.minigame.thirdPerson?.recenter();
        return;
      }
      this.release();
      if (btn.id === 'btn-minigame-start') controller.beginMinigamePlay();
      if (btn.id === 'btn-minigame-continue') controller.continueAfterMinigame();
      if (btn.id === 'btn-practice-restart') controller.restartPractice();
      if (btn.id === 'btn-practice-select') controller.returnToMainMenu('practice');
      if (btn.id === 'btn-minigame-home') controller.returnToMainMenu();
      if (btn.id === 'btn-minigame-settings') openSettings();
    });
  }

  render(s: Snapshot) {
    const m = getMinigameManifest(s.minigameId);
    if (!m || !s.phase.startsWith('minigame_')) {
      if (this.key) {
        this.key = '';
        this.root.hidden = true;
        this.root.replaceChildren();
        this.cells.clear();
        this.pad.hide();
      }
      return;
    }
    const key = `${m.id}:${s.matchMode}:${s.phase}:${s.round}:${s.minigamePrepared}:${s.minigameReadyIds.join(',')}`;
    if (this.key !== key) {
      this.key = key;
      this.root.hidden = false;
      this.root.dataset.phase = s.phase;
      this.root.dataset.game = m.id;
      this.cells.clear();
      this.pad.hide();
      const players = this.controller.getPlayers();
      const practice = s.matchMode === 'practice';
      const exit = s.boardTrial ? '退出房间' : '返回主菜单';
      const home = `<button id="btn-minigame-home" title="${exit}" aria-label="${exit}">${icon(s.boardTrial ? LogOut : House)}</button>`;
      const settings = `<button id="btn-minigame-settings" class="pp-mg-settings" title="设置" aria-label="设置">${icon(Settings)}</button>`;
      const select = practice ? `<button id="btn-practice-select" title="选择小游戏" aria-label="选择小游戏">${icon(LayoutGrid)}</button>` : '';
      const restart = practice ? `<button id="btn-practice-restart" title="重新练习" aria-label="重新练习">${icon(RotateCcw)}</button>` : '';
      if (s.phase === 'minigame_intro') this.intro(s,m,players,select + home);
      else if (s.phase === 'minigame_result' && practice && players.length === 1) this.practiceResult(s, m, players[0], home);
      else if (s.phase === 'minigame_result') this.results(s,m,players,home);
      else {
        const choices = this.controller.minigame.choicePanel;
        const recenter = this.controller.minigame.thirdPerson
          ? `<div class="mg-tools mg-orbit-tools"><button id="btn-minigame-recenter" title="恢复跟随视角" aria-label="恢复跟随视角">${icon(Focus)}</button></div>` : '';
        this.root.innerHTML = `<div class="pp-mg-hud${m.timer === 'elimination' ? ' mg-elimination' : ''}">
          <div class="mg-tools">${home}${select}${restart}${settings}<strong>${esc(m.name)}</strong>
          ${practice && players.length === 1 ? `<span class="mg-solo-label">${icon(Gamepad2)}单人练习</span>` : `<span>${icon(Users)}<b></b></span>`}</div>
          ${m.timer === 'elimination' || choices ? '' : '<div class="mg-clock" role="timer" aria-label="剩余秒数"><b></b></div>'}
          ${recenter}
          <div class="mg-scores ${players.length > 5 ? 'compact' : ''}" aria-label="玩家得分">
            ${players.map(p => `<div class="mg-player ${p.isHuman ? 'self' : ''}" data-player="${p.id}" style="--player:${p.colorHex}">
              ${face(p)}${name(p)}<strong>0</strong><i>${icon(X)}</i><em>+1</em></div>`).join('')}
          </div></div>`;
        this.clock = this.root.querySelector('.mg-clock');
        this.alive = this.root.querySelector('.mg-tools b');
        for (const row of this.root.querySelectorAll<HTMLElement>('[data-player]')) {
          this.cells.set(Number(row.dataset.player), { row, score: row.querySelector('strong')!, pop: row.querySelector('em')! });
        }
        if (choices) this.root.append(choices.element);
        else this.pad.show(m,this.controller.minigame);
      }
      for (const img of this.root.querySelectorAll<HTMLImageElement>('[data-face]')) {
        const p = players.find(p => p.id === Number(img.dataset.face))!;
        Promise.resolve(this.portraits.get(p.partyLook,'front')).then(src => {
          if (src && img.isConnected) img.src = src;
        }).catch(error => console.warn('[minigames] 头像加载失败',error));
      }
    }
    if (s.phase !== 'minigame_play') return;
    if (this.clock) {
      const seconds = String(Math.ceil(s.minigameTimeLeft));
      const label = this.clock.firstElementChild!;
      if (label.textContent !== seconds) label.textContent = seconds;
      this.clock.classList.toggle('urgent',s.minigameTimeLeft <= 10);
      this.clock.style.setProperty('--left',`${s.minigameTimeLeft / s.minigameDuration * 360}deg`);
    }
    const count = `${s.minigameAliveCount}/${s.players.length}`;
    if (this.alive && this.alive.textContent !== count) this.alive.textContent = count;
    for (const p of s.minigameScores) {
      const cell = this.cells.get(p.id)!;
      const value = m.scoring === 'score' ? String(p.score) : p.alive ? '存活' : '出局';
      if (cell.score.textContent !== value) {
        if (m.scoring === 'score' && m.id !== 'territory_war' && p.score > Number(cell.score.textContent)) {
          cell.pop.textContent = `+${p.score - Number(cell.score.textContent)}`;
          cell.pop.animate([{opacity:1,transform:'translateY(0) scale(.85)'}, {opacity:1,transform:'translateY(-25px) scale(1.2)'},
            {opacity:0,transform:'translateY(-74px)'}],{ duration:750, easing:'ease-out' });
        }
        cell.score.textContent = value;
      }
      cell.row.classList.toggle('out',!p.alive);
    }
  }

  private intro(s: Snapshot, m: MinigameManifest, players: PlayerState[], home: string) {
    const practice = s.matchMode === 'practice';
    const brief = practice && players.length === 1 && m.practice ? m.practice : m;
    const ready = s.minigameReadyIds;
    const waiting = !practice && ready.includes(s.humanPlayerId);
    const label = !s.minigamePrepared ? '载入场地中' : practice ? '开始练习' : ready.length === players.length ? '即将开始' : waiting ? '等待其他玩家' : '准备就绪';
    const practiceLabel = players.length === 1 ? '单人练习' : `练习 · ${players.length - 1} AI`;
    const round = practice ? practiceLabel : s.matchMode === 'mini' ? `第 ${s.round} / ${s.maxRounds} 局` : '回合小游戏';
    this.root.innerHTML = `<div class="mg-intro">
      <section class="mg-brief">
        <div class="mg-round">${icon(Gamepad2)} ${round}<span>${icon(Clock3)} ${m.timer === 'elimination' ? '生存战' : s.minigameDuration + ' 秒'}</span></div>
        <h1>${esc(m.name)}</h1><p class="mg-goal">${esc(brief.goal)}</p>
        <div class="mg-actions">${controls(m)}</div>
        <div class="mg-rules"><h2>玩法规则</h2><p>${esc(brief.rules ?? m.hint)}</p></div>
        <button type="button" id="btn-minigame-start" class="mg-go" ${!s.minigamePrepared || waiting ? 'disabled' : ''}>${label} ${icon(ChevronsRight)}</button>
      </section>
      <div class="mg-tools">${home}</div>
      <section class="mg-ready">${practice ? '' : `<h2>${icon(Users)} 玩家准备 <b>${ready.length} / ${players.length}</b></h2>`}
        <div class="mg-lineup">${players.map(p => {
          const ok = ready.includes(p.id);
          return `<div class="mg-seat ${ok ? 'ready' : ''}">${face(p)}${name(p)}<span class="mg-status">${icon(ok ? Check : Hourglass)}${ok ? '已准备' : '待准备'}</span></div>`;
        }).join('')}</div>
      </section></div>`;
  }

  private practiceResult(s: Snapshot, m: MinigameManifest, player: PlayerState, home: string) {
    const result = s.minigameStandings[0];
    this.root.innerHTML = `<div class="mg-results mg-practice-result">
      <div class="mg-tools">${home}</div>
      <section>
        <h2>${icon(Gamepad2)} 练习成绩</h2>
        <p>${esc(m.name)} · ${result.eliminated ? '已出局' : '挑战完成'}</p>
        <div class="mg-practice-stats">${face(player)}${name(player)}
          ${result.score === undefined ? '' : `<strong>${result.score} 分</strong>`}
          ${m.timer === 'elimination' ? '' : `<span>${icon(Clock3)} ${result.survivedSec} 秒</span>`}
        </div>
        ${practiceActions()}
      </section></div>`;
  }

  private results(s: Snapshot, m: MinigameManifest, players: PlayerState[], home: string) {
    const practice = s.matchMode === 'practice';
    const mini = s.matchMode === 'mini';
    const end = mini ? s.minigamesCompleted >= s.minigameLimit : s.round >= s.maxRounds;
    const next = end ? '进入颁奖' : mini ? '下一局' : '返回棋盘';
    const rows = s.minigameStandings.map(r => {
      const p = players.find(p => p.id === r.playerId)!;
      const item = r.itemAwarded;
      const result = m.timer === 'elimination' ? (r.eliminated ? '出局' : '胜出')
        : r.score === undefined ? `${r.survivedSec} 秒` : `${r.score} 分`;
      return `<div class="pp-result-row ${r.rank === 1 ? 'winner' : ''} ${practice && p.isHuman ? 'self' : ''}">
        <b>#${r.rank}</b>${face(p)}${name(p)}<strong>${result}</strong>
        ${practice ? '' : `<span class="mg-keys">${icon(KeyRound)} +${r.keysAwarded}</span>
        <span class="pp-result-item">${item ? `<img class="pp-item-art" src="${import.meta.env.BASE_URL}assets/items/${item}.png" alt="">${esc(ITEMS_CATALOG[item].name)}` : '无道具'}</span>`}</div>`;
    }).join('');
    if (practice) {
      const mine = s.minigameStandings.find(r => r.playerId === s.humanPlayerId)!;
      this.root.innerHTML = `<div class="mg-results mg-practice-result mg-ai-result">
        <div class="mg-tools">${home}</div><section>
          <h2>${icon(Gamepad2)} 练习成绩</h2><p>${esc(m.name)} · 你的排名：第 ${mine.rank} 名</p>
          <div class="pp-result-table">${rows}</div>${practiceActions()}
        </section></div>`;
      return;
    }
    this.root.innerHTML = `<div class="mg-results"><section>
      <h2>${icon(Trophy)} 本局战果与奖励</h2>
      ${mini || end ? '' : '<p>下一轮按下表顺序行动</p>'}
      <div class="pp-result-table">${rows}</div>
      ${s.boardTrial ? `<p>即将${next}</p>` : `<button class="mg-go" id="btn-minigame-continue">${next}${icon(ArrowRight)}</button>`}
    </section></div>`;
  }

  release() { this.pad.release(); }
  dispose() { this.pad.dispose(); this.root.remove(); this.cells.clear(); }
}
