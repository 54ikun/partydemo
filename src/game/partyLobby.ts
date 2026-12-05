import type { CharacterView, LobbyCharacterImages } from './lobbyCharacterImages';
import { CAPE_IDS, COLORS, DEFAULT_RULES, ORIGINAL_CHARACTER_IDS, RULE_GROUPS, cleanName, normalizeLook, normalizeRules, roomCanStart, type PartyLook, type PartyRules } from '../../ds/lobby-rules.mjs';
import { ORIGINAL_CHARACTERS } from './assetSlots';
import { BOARD_MAPS, boardAssetUrl } from './boardMaps';
import type { OnlinePartySystem, OnlineRoomView } from '../multiplayer/onlinePartySystem';
import { readCheckpoint, type LobbyMatch, type MatchCheckpoint, type PartySeat } from './lobbyState';

export function esc(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
}
const robotNames = ['铁牙','蓝浪','金冠','翠影','霜刃','星尘','火舵','浪客'];
const difficulties = ['简单','普通','困难'];
const ONLINE_MAPS = { pirate: { name: '海盗天堂', description: '启航前往海盗主题的地图。' }, wreck: { name: '沉船航线', description: '在沉船周围抢占捷径与道具。' } } as const;
const mapArt = `<svg viewBox="0 0 360 130" aria-hidden="true"><path d="M0 0h360v130H0z" fill="#274c66"/><path d="M0 98q90-63 180-33t180-32v97H0z" fill="#347b8b"/><path d="m32 88 54-37 55 7 16 29-29 28-81-6Zm144-57 46-18 65 13 13 38-34 22-62-8Zm111 58 39-23 34 10v44l-44 5z" fill="#d5ab7b"/><path d="m40 82 45-29 50 8 9 22-39 21-54-7zm144-54 41-12 59 12 7 25-36 19-47-8zm108 58 35-18 33 11v32l-45 9z" fill="#769a78"/><path d="m68 85 40-6 40 10 37-31 36-15 39 6 44 49 35-4" fill="none" stroke="#fff0b6" stroke-width="3" stroke-dasharray="4 7"/><path d="m217 37 6 12 13 2-9 9 2 13-12-6-12 6 2-13-9-9 13-2z" fill="#ffd469" transform="translate(0 -12)"/></svg>`;

const VIEW_LABEL: Record<CharacterView,string> = {front:'正面',side:'侧面',back:'背面'};
const CAPE_LABEL = {none:'无披风',crimson:'绯红航旗',starlight:'星潮披风'} as const;

export class PartyLobby {
  private rules:PartyRules = {...DEFAULT_RULES};
  private local:PartySeat[] = [];
  private profile = {name:'玩家 1',look:normalizeLook({})};
  private root:HTMLElement|null=null;
  private room:OnlineRoomView|null=null;
  private modal: 'customize'|'name'|'rules'|'save'|null = null;
  private draft:PartySeat|null=null;
  private chatOpen=false;
  private chatDraft='';
  private status='';
  private customView: CharacterView = 'front';
  private readonly backSeats = new Set<number>();
  private portraitRequests: Promise<string>[] = [];
  public constructor(private readonly online:OnlinePartySystem, private readonly images:LobbyCharacterImages, private readonly launch:(match:LobbyMatch, checkpoint?:MatchCheckpoint)=>void, private readonly home:()=>void) {}
  public enterLocal():void {
    if (!this.local.some(p=>p.self)) { const free=Array.from({length:this.rules.maxPlayers},(_,i)=>i).find(i=>!this.local.some(p=>p.slot===i)); if(free!==undefined)this.sit(free); }
    this.status='';this.modal=null;
  }
  public setLocalModel(model: PartyLook['model']): void {
    this.profile.look = {...this.profile.look, model};
    const self = this.local.find(seat => seat.self);
    if (self) self.look = this.profile.look;
  }
  public joinFromKeyboard():void {
    if (!this.root?.querySelector('.pl-room') || this.modal) return;
    const open = Array.from({length:this.currentRules.maxPlayers},(_,i)=>i).find(i=>!this.slots.some(p=>p.slot===i));
    if (open!==undefined && !this.slots.some(p=>p.self)) this.action('sit',String(open));
  }
  public snapshot() {
    const images = this.root?.querySelectorAll<HTMLImageElement>('.pl-figure img');
    return { occupied:this.slots.length, ready:this.slots.filter(p=>p.ready).length, bots:this.slots.filter(p=>p.bot).length,maxPlayers:this.currentRules.maxPlayers, mode:this.currentRules.mode,canStart:this.canStart,
      fullBodyCount: Array.from(images ?? []).filter(img=>img.complete && img.naturalHeight>0).length,
      wardrobeOpen:this.modal==='customize', customView:this.customView, previewCape:this.draft?.look.cape??'none',
    };
  }
  private get slots():PartySeat[] { return this.room?.players.filter(player=>player.slot>=0) ?? this.local; }
  private get currentRules():PartyRules { return this.room?.rules ?? this.rules; }
  private get host():boolean { return !this.room || this.room.isHost; }
  private get canStart():boolean { return this.host && (!this.room || import.meta.env.VITE_ENABLE_CRAFT_ONLINE === 'true') && (!this.room || this.room.phase === 'lobby') && roomCanStart(this.slots,this.currentRules); }
  private get canBoardTrial():boolean { return Boolean(this.room?.isHost && this.currentRules.mode === 'board' && roomCanStart(this.slots,this.currentRules) && this.room.phase === 'lobby' && !this.room.preparation && this.room.players.every(p => p.slot >= 0 && !p.bot)); }
  private get canAdd():boolean { return this.host && (this.room?.players.length ?? this.slots.length) < this.currentRules.maxPlayers - (!this.room && !this.local.some(p=>p.self) ? 1 : 0); }
  private sit(slot:number):void {
    if (this.local.some(p=>p.self || p.slot===slot) || slot>=this.rules.maxPlayers) return;
    this.local.push({slot,bot:false,self:true,ready:false,online:true,difficulty:0,...this.profile});
  }
  private addBot(slot?:number):void {
    const open=slot ?? Array.from({length:this.rules.maxPlayers},(_,i)=>i).find(i=>!this.local.some(p=>p.slot===i));
    if(open===undefined || open>=this.rules.maxPlayers || this.local.some(p=>p.slot===open)) return;
    this.local.push({slot:open,bot:true,self:false,ready:true,online:true,difficulty:0,name:robotNames[open],look:normalizeLook({},open)});
  }
  public render(root:HTMLElement, room:OnlineRoomView|null):void {
    const focusInside=root.contains(document.activeElement);
    const focusEl=focusInside ? document.activeElement as HTMLElement : null;
    const focusId=focusEl?.id;
    const focusAction=focusEl?.dataset.pl;
    const focusArg=focusEl?.dataset.arg;
    const canKeepStatus=Boolean(this.room)===Boolean(room);
    if(!canKeepStatus) { this.modal=null;this.draft=null;this.chatOpen=false;this.chatDraft='';this.status='';this.backSeats.clear(); }
    this.root=root; this.room=room;
    root.classList.add('pl-room-shell');
    this.portraitRequests = [];
    root.innerHTML=this.html();
    for (const target of root.querySelectorAll<HTMLElement>('[data-portrait]')) {
      void this.portraitRequests[Number(target.dataset.portrait)].then(src => {
        if (!src || !target.isConnected) return;
        const img = new Image();
        img.src = src;
        img.alt = `角色全身 · ${VIEW_LABEL[target.dataset.view as CharacterView]}`;
        img.draggable = false;
        target.replaceChildren(img);
      }).catch(error => {
        if (target.isConnected) target.textContent = '角色预览加载失败';
        console.warn('角色预览渲染失败', error);
      });
    }
    this.portraitRequests = [];
    root.onclick=(event)=>{
      const btn=(event.target as HTMLElement).closest<HTMLButtonElement>('button[data-pl]');
      if(btn && !btn.disabled) this.action(btn.dataset.pl!,btn.dataset.arg);
    };
    root.onchange=(event)=>{
      const select=(event.target as HTMLElement).closest<HTMLSelectElement>('select[data-rule]');
      if (!select || !this.host) return;
      const key=select.dataset.rule!;
      this.changeRules({...this.currentRules, [key]:['mode','map'].includes(key) ? select.value : Number(select.value)});
      this.redraw(); root.querySelector<HTMLSelectElement>(`select[data-rule="${key}"]`)?.focus();
    };
    root.oninput=(event)=>{
      const input=event.target as HTMLInputElement;
      if(input.id==='pl-chat-input')this.chatDraft=input.value;
      if(input.id==='pl-name-input'&&this.draft)this.draft.name=input.value;
    };
    root.onkeydown=(event)=>{
      if(event.key==='Escape'&&(this.modal||this.chatOpen)){event.stopPropagation();this.modal=null;this.chatOpen=false;this.redraw();}
      if(event.key==='Enter'&&(event.target as HTMLElement).id==='pl-chat-input'){event.preventDefault();this.action('send');}
      if(event.key==='Enter'&&(event.target as HTMLElement).id==='pl-name-input'){event.preventDefault();this.action('apply');}
    };
    if(focusId && ['pl-name-input','pl-chat-input'].includes(focusId)) root.querySelector<HTMLInputElement>(`#${focusId}`)?.focus();
    if(focusAction) Array.from(root.querySelectorAll<HTMLButtonElement>('[data-pl]')).find(btn=>btn.dataset.pl===focusAction&&btn.dataset.arg===focusArg)?.focus({preventScroll:true});
    if(this.chatOpen) { const log=root.querySelector('.pl-chat-log'); if(log)log.scrollTop=log.scrollHeight; }
  }
  public unbind(root:HTMLElement):void {
    root.classList.remove('pl-room-shell'); root.onclick=null;root.onchange=null;root.oninput=null;root.onkeydown=null;this.root=null;
  }
  private redraw():void { if(this.root) this.render(this.root,this.room); }
  private changeRules(raw:unknown):void {
    const next=normalizeRules(raw);
    if(this.slots.some(p=>p.slot>=next.maxPlayers)&&this.room) {this.status='请先清理超出新人数上限的槽位。';return;}
    if(this.room){this.online.sendLobby('lobby_rules',next);return;}
    this.local=this.local.filter(p=>!p.bot||p.slot<next.maxPlayers);
    const self=this.local.find(p=>p.self);
    if(self && self.slot>=next.maxPlayers){
      const free=Array.from({length:next.maxPlayers},(_,i)=>i).find(i=>!this.local.some(p=>p.slot===i));
      if(free===undefined){this.status='请先清出一个槽位。';return;}
      self.slot=free;
    }
    this.rules=next;this.status='';
  }
  private action(action:string,arg=''):void {
    const [first,second]=arg.split(':'); const index=Number(first), delta=Number(second);
    const seat=this.slots.find(p=>p.slot===index);
    if(action==='copy-invite' && this.room) {
      const url = new URL(location.pathname, location.origin);
      url.searchParams.set('room', this.room.lobbyRoomId);
      void navigator.clipboard.writeText(url.href).then(() => { this.status='邀请链接已复制（只定位房间，不含身份凭据）'; this.redraw(); }).catch(() => { this.status='无法复制，请复制下方完整邀请链接'; this.redraw(); });
    }
    if(action==='leave-room') { this.modal=null;this.chatOpen=false; if(this.room)void this.online.leaveCurrentOrConflictRoom(); else this.home();return; }
    if(action==='sit') { if(this.room)this.online.sendLobby('lobby_sit',{slot:index}); else this.sit(index); }
    if(action==='stand') {if(this.room)this.online.sendLobby('lobby_sit',{slot:-1});else this.local=this.local.filter(p=>!p.self);}
    if(action==='ready'){if(this.room)this.online.sendToggleReady(); else if(seat?.self)seat.ready=!seat.ready;}
    if(action==='add'&&this.canAdd) {if(this.room)this.online.sendLobby('lobby_bot',{action:'add'});else this.addBot();}
    if(action==='remove'&&seat?.bot&&this.host){if(this.room)this.online.sendLobby('lobby_bot',{action:'remove',slot:index});else this.local=this.local.filter(p=>p.slot!==index);}
    if(action==='difficulty'&&seat?.bot&&this.host){const difficulty=(seat.difficulty+delta+3)%3;if(this.room)this.online.sendLobby('lobby_bot',{action:'difficulty',slot:index,difficulty});else seat.difficulty=difficulty;}
    if((action==='customize'||action==='name')&&seat&&(seat.self||(seat.bot&&this.host))) {if(!(action==='name'&&this.draft?.slot===seat.slot))this.draft={...seat,look:{...seat.look}};this.modal=action;if(action==='customize')this.customView='front';}
    if(action==='card-view'&&seat){if(!this.backSeats.delete(index))this.backSeats.add(index);}
    if(action==='angle'&&this.modal==='customize'&&(arg==='front'||arg==='side'||arg==='back'))this.customView=arg;
    if(action==='cape'&&this.draft&&this.modal==='customize'){
      const previous=CAPE_IDS.indexOf(this.draft.look.cape);
      this.draft.look.cape=CAPE_IDS[(Math.max(0,previous)+delta+CAPE_IDS.length)%CAPE_IDS.length];
      this.customView='back';
    }
    if(action==='tweak'&&this.draft&&(first==='color'||first==='hat')){
      const count = first==='color' ? COLORS.length : 4;
      this.draft.look[first] = (this.draft.look[first]+delta+count)%count;
    }
    if(action==='model'&&this.draft&&this.modal==='customize'){
      const current = ORIGINAL_CHARACTER_IDS.indexOf(this.draft.look.model);
      const count = ORIGINAL_CHARACTER_IDS.length;
      this.draft.look.model = ORIGINAL_CHARACTER_IDS[(current+index+count)%count];
    }
    if(action==='apply'&&this.draft){
      const value={name:cleanName(this.draft.name),look:normalizeLook(this.draft.look,this.draft.slot)};
      if(this.room)this.online.sendLobby('lobby_profile',{slot:this.draft.slot,...value}); else {
        const player=this.local.find(p=>p.slot===this.draft?.slot);if(player)Object.assign(player,value);
        if(player?.self)this.profile=value;
      }
      this.modal=null;this.draft=null;
    }
    if(action==='rules'&&this.host)this.modal='rules';
    if(action==='set-group'&&this.host){const group=RULE_GROUPS[arg as keyof typeof RULE_GROUPS];if(group)this.changeRules(group);this.modal=null;}
    if(action==='save')this.modal='save';
    if(action==='resume'&&!this.room){const saved=readCheckpoint();if(saved){this.modal=null;this.local=saved.match.seats.map(p=>({...p,look:{...p.look}}));this.rules={...saved.match.rules};this.launch(saved.match,saved);return;}}
    if(action==='close'){this.modal=null;this.draft=null;}
    if(action==='board-trial'&&this.canBoardTrial)this.online.sendLobby('start_board_trial',{});
    if(action==='board-turns'&&this.canBoardTrial)this.online.sendLobby('start_board_turns',{});
    if(action==='board-items'&&this.canBoardTrial)this.online.sendLobby('start_board_items',{});
    if(action==='board-match'&&this.canBoardTrial)this.online.sendLobby('start_board_match',{});
    if(action==='board-minigames'&&this.canBoardTrial)this.online.sendLobby('start_board_minigames',{});
    if(action==='start'&&this.canStart){if(this.room)this.online.sendStartMatch();else{this.launch({rules:{...this.rules},seats:structuredClone(this.local)});return;}}
    if(action==='chat'&&this.room)this.chatOpen=!this.chatOpen;
    if(action==='send'&&this.room&&this.chatDraft.trim()){this.online.sendLobby('lobby_chat',{text:this.chatDraft.trim().slice(0,160)});this.chatDraft='';}
    if(action==='roll')this.online.sendRollDice();
    if(action==='hit')this.online.sendLobby('mini_hit',arg ? {target:index} : {});
    if(action==='raid'&&this.room?.isMyTurn){const target=this.room.players.find(p=>p.slot===index&&!p.self);if(target)this.online.sendRaidOpponent(target.sessionId);}
    this.redraw();
    if(action==='name')this.root?.querySelector<HTMLInputElement>('#pl-name-input')?.focus();
    if((action==='chat'||action==='send')&&this.chatOpen)this.root?.querySelector<HTMLInputElement>('#pl-chat-input')?.focus();
  }
  private btn(action:string,label:string,arg='',disabled=false,cls=''):string{return `<button type="button" data-pl="${action}" data-arg="${esc(arg)}" ${disabled?'disabled':''} class="${cls}">${label}</button>`;}
  private select(key:keyof PartyRules,label:string,options:readonly (readonly [string|number,string|number])[], readOnly:boolean):string {
    return `<label class="pl-field"><span>${label}</span><select data-rule="${key}" ${readOnly?'disabled':''}>${options.map(([value,text])=>`<option value="${value}" ${String(this.currentRules[key])===String(value)?'selected':''}>${text}</option>`).join('')}</select></label>`;
  }
  private figure(look:PartyLook, view:CharacterView, cls:string):string {
    const src=this.images.get(look,view);
    if (typeof src !== 'string') {
      const request = this.portraitRequests.push(src) - 1;
      return `<div class="${cls}" data-view="${view}" data-portrait="${request}"></div>`;
    }
    return `<div class="${cls}" data-view="${view}">${src?`<img src="${src}" alt="角色全身 · ${VIEW_LABEL[view]}" draggable="false">`:''}</div>`;
  }
  private html():string {
    const rules=this.currentRules, active=this.room && this.room.phase!=='lobby';
    const slots=Array.from({length:8},(_,i)=>this.slots.find(p=>p.slot===i));
    const range=(min:number,max:number)=>Array.from({length:max-min+1},(_,i)=>[i+min,i+min] as const);
    const cards=slots.map((p,i)=>{
      const closed=i>=rules.maxPlayers;
      if(!p)return `<article class="pl-card empty ${closed?'closed':''}"><div class="pl-card-index">${String(i+1).padStart(2,'0')}</div><div class="pl-empty-icon" aria-hidden="true">${closed?'—':'+'}</div><strong>空</strong>${!active?this.btn('sit','<kbd>A</kbd> 加入栏位',String(i),closed||this.slots.some(s=>s.self),'pl-card-btn'):''}</article>`;
      const attrs=`class="pl-card occupied ${p.self?'own':''}" style="--seat:${COLORS[p.look.color]}"`;
      const controls=active?(this.room?.players.find(s=>s.slot===i)?.online ? '' : '<small>离线</small>'):p.self?`<div class="pl-card-actions">${this.btn('ready',p.ready?'✓ 已就绪':'就绪',String(i),false,p.ready?'pl-ready':'')}${this.btn('customize','定制',String(i))}${this.btn('stand','离开栏位',String(i))}</div>${this.btn('name','名称',String(i),false,'pl-name-link')}`:p.bot?`<div class="pl-difficulty">${this.btn('difficulty','‹',`${i}:-1`,!this.host)}<span>${difficulties[p.difficulty]}</span>${this.btn('difficulty','›',`${i}:1`,!this.host)}</div><div class="pl-card-actions">${this.btn('customize','定制',String(i),!this.host)}${this.btn('remove','移除机器人',String(i),!this.host)}</div>`:`<small class="pl-player-status">${!p.online?'离线':p.ready?'✓ 已就绪':'等待就绪'}</small>`;
      const stats=active?this.room?.players.find(s=>s.slot===i):null;
      return `<article ${attrs}><div class="pl-card-index">${String(i+1).padStart(2,'0')}</div><span class="pl-chip">${p.self?'你':p.bot?'AI':'玩家'}</span>${this.figure(p.look,this.backSeats.has(i)?'back':'front','pl-figure')}${this.btn('card-view',this.backSeats.has(i)?'看正面':'看背面',String(i),false,'pl-view-btn')}<strong title="${esc(p.name)}">${esc(p.name)}</strong>${stats?`<small>♥ ${stats.hp} · 🔑 ${stats.keys} · 🏆 ${stats.goblets}</small>${this.room?.isMyTurn&&!p.self&&this.room.phase==='playing'?this.btn('raid','轰击',String(i),false,'pl-raid'):''}`:controls}</article>`;
    }).join('');
    const nameBar=slots.map(p=>`<span class="${p?.self?'own':''}" ${p?`style="--seat:${COLORS[p.look.color]}"`:''}>${p?`${p.self?'👤 ':''}${esc(p.name)}`:'空'}</span>`).join('');
    const maps = this.room ? ONLINE_MAPS : BOARD_MAPS;
    const map = maps[rules.map];
    const cover = this.room ? mapArt : `<img alt="${map.name}棋盘全景" src="${boardAssetUrl(rules.map, 'webp')}">`;
    const preview=rules.mode==='board'?`<div class="pl-map ${rules.map}">${cover}</div><h3>${map.name}</h3><p>${map.description}</p>`:`<div class="pl-mini-previews"><div><b>◉</b><small>${this.room?'抢先开炮':'加农炮圈'}</small></div><div><b>▦</b><small>${this.room?'抢开宝箱':'碎裂方块'}</small></div></div><h3>仅限迷你游戏</h3><p>跳过图板游戏，直接跳到迷你游戏。</p>`;
    const rulePanel=`${preview}<div class="pl-fields">${this.select('mode','游戏模式',[['board','图板游戏'],['mini','仅限迷你游戏']],!this.host)}${this.select('maxPlayers','房间容量（无需坐满）',range(4,8),!this.host)}${rules.mode==='board'?`${this.select('map','地图',[['pirate',maps.pirate.name],['wreck',maps.wreck.name]],!this.host)}${this.select('rounds','回合计数',range(1,50),!this.host)}${this.select('trophies','获胜所需奖杯数',range(1,20),!this.host)}${this.select('turnSeconds','回合长度',[[0,'无限'],[15,'15 秒'],[20,'20 秒'],[30,'30 秒'],[60,'60 秒'],[90,'90 秒']],!this.host)}`:this.select('minigames','迷你游戏数',range(1,30),!this.host)}</div><div class="pl-rule-buttons">${this.btn('save','加载存档','',Boolean(this.room))}${this.btn('rules','游戏规则组','',!this.host)}</div>`;
    const battle=this.room?`<h3>${this.room.phase==='finished'?'对局已结束':this.room.miniPhase?this.room.miniKind==='chest'?'抢开宝箱':'抢先开炮':'联机图板'}</h3><p>${esc(this.room.lastEvent)}</p><p>${this.room.phase==='finished'?`冠军：${esc(this.room.winnerName)}`:`第 ${this.room.round} / ${rules.mode==='mini'?rules.minigames:rules.rounds} ${rules.mode==='mini'?'局':'回合'}`}</p>${this.room.phase==='finished'?'':this.room.miniPhase?this.room.miniKind==='chest'?`<div class="pl-mini-grid">${Array.from({length:6},(_,i)=>this.btn('hit',i===this.room!.miniTarget?'✦ 宝箱':'◇ 宝箱',String(i),this.room!.miniPhase!=='fire'||this.room!.miniHit,i===this.room!.miniTarget?'pl-start':'')).join('')}</div>`:this.btn('hit','开炮！','',this.room.miniPhase!=='fire'||this.room.miniHit,'pl-start'):this.btn('roll','掷骰','',!this.room.isMyTurn,'pl-start')}`:'';
    const self=this.slots.find(p=>p.self);
    const invite = new URL(location.pathname, location.origin);
    if (this.room) invite.searchParams.set('room', this.room.lobbyRoomId);
    const inviteHtml = this.room ? `<div class="pl-meta"><span>定位码：<b id="room-code">${esc(this.room.lobbyRoomId)}</b>（非短码）</span>${this.btn('copy-invite','复制邀请链接')}<input id="room-invite-link" aria-label="邀请链接" readonly value="${esc(invite.href)}"></div>` : '';
    return `<div class="pl-backdrop" aria-hidden="true"></div><div class="pl-room"><header class="pl-header"><div><span>PARTY ROOM</span><h2>${this.room?'联机大厅':'单机大厅'}</h2></div><p>玩家 <b>${this.slots.length} / ${rules.maxPlayers}</b>${!this.host?' · 等待房主':''}</p></header>${inviteHtml}<div class="pl-workspace"><div class="pl-seats"><div class="pl-namebar">${nameBar}</div><div class="pl-grid">${cards}</div></div><aside class="pl-settings"><div class="pl-panel-caption">${active?'对局状态':'房间设置'}</div>${active?battle:rulePanel}</aside></div><div class="pl-meta"><span role="status">${esc(this.status)}</span><span class="pl-type">${this.room?'C1/C2：至少2名真人，全部入座且在线，无AI；全员资源就绪后开局':'至少2名入座玩家（含AI），须有真人且真人在线；无需坐满'}</span></div><footer class="pl-footer">${this.btn('leave-room','← 离开','',false,'pl-leave')}<div>${this.room?this.btn('chat','聊天','',false,'pl-chat-toggle'):''}${!active?`${this.btn('add','＋ 添加 AI','',!this.canAdd)}${this.room?this.btn('board-match','C4 完整棋盘比赛','',!this.canBoardTrial)+this.btn('board-minigames','C3 棋盘＋小游戏回圈','',!this.canBoardTrial)+this.btn('board-items','C2 道具与机关','',!this.canBoardTrial)+this.btn('board-turns','C1 连续回合（禁道具/机关）','',!this.canBoardTrial)+this.btn('board-trial','棋盘移动联机测试','',!this.canBoardTrial):''}${this.btn('start',this.room && import.meta.env.VITE_ENABLE_CRAFT_ONLINE !== 'true'?'请用C4棋盘入口（mini联机未开放）':'开始游戏','',!this.canStart,'pl-start')}`:''}</div></footer>${this.chatHtml()}${this.modalHtml()}</div>`;
  }
  private chatHtml():string {
    if(!this.chatOpen||!this.room)return '';
    return `<section class="pl-chat" aria-label="房间聊天"><div><b>房间聊天</b>${this.btn('chat','关闭')}</div><div class="pl-chat-log" role="log">${this.room.chat.map(m=>`<p><b>${esc(m.name)}：</b>${esc(m.text)}</p>`).join('')||'<p>还没有消息。</p>'}</div><div><input id="pl-chat-input" aria-label="聊天消息" placeholder="发送给大厅里的玩家" maxlength="160" value="${esc(this.chatDraft)}">${this.btn('send','发送')}</div></section>`;
  }
  private modalHtml():string {
    if(!this.modal)return '';
    const d=this.draft;
    const rows=(['color','hat'] as const).map((key,i)=>{
      const options=[['祖母绿','珊瑚红','海蓝','日金','紫罗兰','桃粉','橘焰','薄荷'],['无帽子','海盗帽','王冠','头巾']][i];
      return `<div class="pl-cycle"><span>${['颜色','帽子'][i]}</span>${this.btn('tweak','‹',`${key}:-1`)}<b>${options[d?.look[key]??0]}</b>${this.btn('tweak','›',`${key}:1`)}</div>`;
    }).join('');
    const modelLabel = d ? ORIGINAL_CHARACTERS[d.look.model].label : '';
    const modelRow = `<div class="pl-cycle"><span>角色模型</span><button type="button" data-pl="model" data-arg="-1" aria-label="上一款角色模型">‹</button><b>${modelLabel}</b><button type="button" data-pl="model" data-arg="1" aria-label="下一款角色模型">›</button></div>`;
    const save=this.modal==='save'?readCheckpoint():null;
    const title={customize:'角色定制',name:'名称',rules:'游戏规则组',save:'加载存档'}[this.modal];
    const capeRow = `<div class="pl-cycle"><span>披风</span>${this.btn('cape','‹','cape:-1')}<b>${CAPE_LABEL[d?.look.cape??'none']}</b>${this.btn('cape','下一款披风','cape:1',false,'pl-next-cape')}</div>`;
    const angles = `<div class="pl-angle-buttons" role="group" aria-label="角色视角">${(Object.keys(VIEW_LABEL) as CharacterView[]).map(view=>`<button type="button" data-pl="angle" data-arg="${view}" aria-pressed="${view===this.customView}">${VIEW_LABEL[view]}</button>`).join('')}</div>`;
    const body=this.modal==='customize'&&d?`<div class="pl-wardrobe-layout"><div class="pl-wardrobe-stage">${this.figure(d.look,this.customView,'pl-wardrobe-model')}${angles}</div><div class="pl-wardrobe-options">${modelRow}${rows}${capeRow}</div></div><div class="pl-dialog-actions">${this.btn('name','名称',String(d.slot))}${this.btn('apply','应用','',false,'pl-start')}</div>`:this.modal==='name'&&d?`<label class="pl-name-field">玩家名称<input id="pl-name-input" maxlength="16" value="${esc(d.name)}"></label><div class="pl-dialog-actions">${this.btn('apply','应用','',false,'pl-start')}</div>`:this.modal==='rules'?`<div class="pl-presets">${this.btn('set-group','标准派对 · 25 回合','standard')}${this.btn('set-group','极速派对 · 1 回合','quick')}${this.btn('set-group','迷你游戏精选 · 10 局','minigames')}</div>`:save?`<p>本机存档 · ${save.match.rules.mode==='mini'?'迷你游戏':'图板游戏'} · 第 ${save.round} 局</p><div class="pl-dialog-actions">${this.btn('resume','继续对局','',false,'pl-start')}</div>`:'<p>暂无本机存档。对局会在新回合开始时保存。</p>';
    return `<div class="pl-dialog-scrim"><section class="pl-dialog ${this.modal==='customize'?'pl-wardrobe':''}" role="dialog" aria-modal="true" aria-labelledby="pl-dialog-title"><header><h3 id="pl-dialog-title">${title}</h3>${this.btn('close','关闭')}</header>${body}</section></div>`;
  }
}
