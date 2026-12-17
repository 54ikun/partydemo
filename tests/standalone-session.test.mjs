import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

import * as turns from '../src/domain/board-turns.mjs';
import * as lobbyRules from '../src/domain/lobby-rules.mjs';

test('核心落格事件只消费一次表现反馈，宝箱抑制底格，复活陷阱仍提示原机关；blocked每会话只提示一次', () => {
  const source = readFileSync(new URL('../src/game/boardController.ts', import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {}, sounds = [], toasts = [];
  const sound = Object.fromEntries(['hit','keyPickup','heal','explosion'].map(name => [name, () => sounds.push(name)]));
  vm.runInNewContext(compiled, { exports, require: () => ({ MathUtils: { degToRad: n => n * Math.PI / 180 }, sound }) });
  const controller = Object.create(exports.BoardController.prototype);
  for (const [kind, type, event, expectedSound, expectedText] of [
    [4,'key',null,'keyPickup',/获得 3 把钥匙/],
    [2,'heal',null,'heal',/生命恢复至 30 HP/],
    [6,'skull','BearTrap','hit',/捕兽夹，-7 HP/],
    [6,'skull','SpearTrap','hit',/长矛陷阱，-7 HP/],
    [6,'skull','ExplosiveTrap','explosion',/炸药陷阱，-7 HP/],
    [6,'skull','CraneEvent','explosion',/落吊货物，-7 HP/],
  ]) {
    const mapData = { nodes: [{kind:1,edges:[[1,0]]},{kind,edges:[[0,0]]},{kind:11,edges:[[0,0]]}] };
    const deps = { mapData, now: () => 1000, random: () => 0 };
    const state = turns.createBoardTurns({ ...deps, map:'fixture', generation:1, local:true, players:[{sessionId:'0',slot:0},{sessionId:'1',slot:1}] });
    state.chestNodeId = 0; state.players['0'].nodeId = 1; state.players['0'].hp = kind === 6 ? 1 : 29;
    state.phase = 'moving'; state.window = null; state.remainingSteps = 0; state.nextStepAt = 0;
    turns.advanceTurns(state, deps);
    const player = { ...state.players['0'], name:'玩家', id:0, telemetry:{damageReceived:0} };
    Object.assign(controller, { localSession:{state}, players:[player], preset:{targetGoblets:99}, hitFlashes:new Map(),
      graph:{ getNode: id => id === 1 ? {type,event,amount:3} : {type:'graveyard'} },
      boardVisuals:{ spawn: null }, projectLocalSession() {}, getActivePlayer: () => player,
      getSlotWorldPos() {}, effects:{spawnRingBurst() {}}, notify() {}, emitToast: text => toasts.push(text) });
    const before = JSON.stringify(state.players);
    sounds.length = 0; toasts.length = 0;
    controller.consumeLocalTurn();
    assert.ok(sounds.includes(expectedSound)); assert.match(toasts[0], expectedText);
    assert.equal(JSON.stringify(state.players), before);
    const count = sounds.length;
    controller.consumeLocalTurn(); assert.equal(sounds.length,count); assert.equal(toasts.length,1);
    state.events.push({type:'landing',nodeId:0,kind});
    controller.consumeLocalTurn(); assert.equal(toasts.length,1);
  }
  const state = controller.localSession.state;
  state.phase = 'blocked'; state.notice = '地图异常，已安全停止';
  toasts.length = 0;
  for (let i=0;i<10;i++) controller.consumeLocalTurn();
  assert.equal(toasts.length,1); assert.match(toasts[0],/回合已停止.*地图异常/);
  assert.equal(controller.turnStep,'turn_end'); assert.equal(controller.activePrompt,null);
  controller.localSession = {state:structuredClone(state)};
  controller.consumeLocalTurn(); assert.equal(toasts.length,2);
});

test('单机存档保存读取死神、掉落和补给状态，拒绝畸形扩展并兼容无扩展旧档', () => {
  const source = readFileSync(new URL('../src/game/lobbyState.ts', import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {}, storage = new Map();
  vm.runInNewContext(compiled, { exports, localStorage: { setItem: (k,v) => storage.set(k,v), getItem: k => storage.get(k) ?? null },
    require: name => name.includes('lobby-rules') ? { normalizeRules: r => r, cleanName: n => n, normalizeLook: l => l } : name.includes('boardMaps') ? { getMapNodeCount: () => 178 } : name.includes('board-rewards') ? { LANDING_RULES: { bloodTideRounds: 2, wormRounds: 1 } } : {} });
  const saved = { match: { rules: { maxPlayers: 8, map: 'astral' }, seats: [{slot:2,self:true,bot:false,name:'a',look:{},difficulty:2},{slot:7,self:false,bot:true,name:'b',look:{},difficulty:2}] },
    players: [0,1].map(id => ({id,nodeId:0,hp:30,keys:35,goblets:0,telemetry:{},items:[]})), order:[0,1], round:1, games:0, completedTurns:2,chest:2,cache:-1,bloodTideTurns:0,wormTurns:0,
    reaperClaims:[[9,{ownerId:0,mode:'hp'}]],droppedKeys:[{ownerId:1,nodeId:4,amount:8}],cacheRespawn:2 };
  exports.saveCheckpoint(saved);
  const restored = JSON.parse(JSON.stringify(exports.readCheckpoint()));
  assert.deepEqual(restored.reaperClaims, saved.reaperClaims); assert.deepEqual(restored.droppedKeys,saved.droppedKeys); assert.equal(restored.cacheRespawn,2);
  exports.saveCheckpoint({...saved,reaperClaims:[[9,{ownerId:99,mode:'hp'}]]}); assert.equal(exports.readCheckpoint(),null);
  delete saved.reaperClaims; delete saved.droppedKeys; delete saved.cacheRespawn;
  exports.saveCheckpoint(saved); assert.ok(exports.readCheckpoint());
});

test('两人开局大厅：单机真人加AI稀疏席位，联机比赛不要求满员且拒绝离线和站立', () => {
  const source = readFileSync(new URL('../src/game/partyLobby.ts', import.meta.url), 'utf8').replaceAll("import.meta.env.VITE_ENABLE_CRAFT_ONLINE", 'undefined');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  vm.runInNewContext(compiled, { exports, structuredClone, require: name => name.includes('lobby-rules') ? lobbyRules : {} });
  let match;
  const lobby = new exports.PartyLobby({}, {}, value => { match = value; }, () => {});
  lobby.enterLocal();
  assert.equal(lobby.canStart,false);
  lobby.addBot(7);
  assert.equal(lobby.canStart,true);
  lobby.action('start');
  assert.equal(match.rules.maxPlayers,8);
  assert.deepEqual(Array.from(match.seats, p=>p.slot),[0,7]);
  assert.equal(match.seats[1].bot,true);
  const controllerSource = readFileSync(new URL('../src/game/boardController.ts', import.meta.url), 'utf8');
  const controllerExports = {};
  vm.runInNewContext(ts.transpileModule(controllerSource, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, {
    exports:controllerExports, require:name => name === 'three' ? {MathUtils:{degToRad:n=>n*Math.PI/180}} : name.includes('lobby-rules') ? lobbyRules : name === './config' ? {GAME_CONFIG:{maxHp:30,startKeys:35},NORMAL_ITEM_POOL:['health_kit']} : {},
  });
  const controller = Object.create(controllerExports.BoardController.prototype);
  Object.assign(controller,{lobbyMatch:match,aiDifficulty:new Map(),customPlayerColors:new Map(),graph:{startNode:{id:0}}});
  controller.resetRoster();
  assert.deepEqual(Array.from(controller.players,p=>p.id),[0,1]);
  assert.deepEqual(Array.from(controller.players,p=>p.isHuman),[true,false]);
  assert.equal(controller.players[1].partyLook.color,7);
  lobby.room = {isHost:true,phase:'lobby',rules:match.rules,players:match.seats.map(p=>({...p,bot:false}))};
  assert.equal(lobby.canBoardTrial,true);
  assert.equal(lobby.canStart,true);
  lobby.room.isHost=false; assert.equal(lobby.canBoardTrial,false);
  lobby.room.isHost=true;
  lobby.room.players[1].online=false; assert.equal(lobby.canBoardTrial,false);
  lobby.room.players[1].online=true;
  lobby.room.players.push({...lobby.room.players[1],slot:-1}); assert.equal(lobby.canBoardTrial,false);
  lobby.room.players.pop();
  lobby.room.preparation={generation:1}; assert.equal(lobby.canBoardTrial,false);
});

test('实际GameSession复用核心且动画确认不重复扣费；本地AI席位与整轮屏障', () => {
  const source = readFileSync(new URL('../src/game/gameSession.ts', import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  vm.runInNewContext(compiled, { exports, require: () => turns, Date });
  let time = 0;
  const deps = { mapData: { nodes: [{ kind: 1, edges: [[1, 0]] }, { kind: 4, edges: [[0, 0]] }] }, now: () => time, random: () => 0, minDice: 1, maxDice: 1 };
  const session = new exports.GameSession({ ...deps, map: 'fixture', generation: 1, players: [{ sessionId: '0', slot: 0 }, { sessionId: '1', slot: 1, bot: true }] }, deps);
  session.state.chestNodeId = 1; session.state.players['0'].keys = 60;
  assert.equal(session.command('roll_dice').ok, true); time = 250; session.advance();
  assert.equal(session.state.phase, 'arrival_pending'); session.continue();
  assert.equal(session.command('board_choice', { choice: 'buy' }).ok, true);
  const keys = session.state.players['0'].keys;
  session.continue(); session.continue(); assert.equal(session.state.players['0'].keys, keys);
  time += 250; session.advance(); time += 600; session.advance();
  assert.equal(session.state.turnSessionId, '1'); assert.equal(session.state.completedTurns, 1);
  session.command('roll_dice'); time += 250; session.advance(); session.continue(); time += 250; session.advance();
  if (session.state.window) session.command('board_choice', { choice: 'skip' });
  time += 1000; session.advance(); time += 1000; session.advance();
  assert.equal(session.state.completedTurns, 2); assert.equal(session.state.phase, 'round_pending');
});

function setupPartyLobby(minigames = [{ name: '测试玩法' }]) {
  const source = readFileSync(new URL('../src/game/partyLobby.ts', import.meta.url), 'utf8');
  const exports = {}, commands = [], matches = [];
  const maps = { astral: {name:'四季星岛',description:''} };
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, {
    exports, structuredClone, URL, HTMLInputElement: class {}, location: { pathname:'/', origin:'http://127.0.0.1' }, document: { activeElement:null },
    require: name => name.includes('lobby-rules') ? lobbyRules : name.includes('boardMaps') ? {BOARD_MAPS:maps,boardAssetUrl:()=>''}
      : name.includes('registry') ? { listMinigames: () => minigames } : {},
  });
  const lobby = new exports.PartyLobby({sendLobby:(...args)=>commands.push(args),sendToggleReady:()=>commands.push(['toggle_ready']),sendStartMatch:()=>assert.fail('不应调用旧开局命令')}, {get:()=>''}, match=>matches.push(match), ()=>{});
  const root = {innerHTML:'',contains:()=>false,classList:{add(){},remove(){}},querySelectorAll:()=>[],querySelector:()=>null};
  const buttons = () => [...root.innerHTML.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)].map(([,attrs,label])=>({dataset:{pl:/data-pl="([^"]*)"/.exec(attrs)?.[1],arg:/data-arg="([^"]*)"/.exec(attrs)?.[1]},disabled:/\bdisabled\b/.test(attrs),label}));
  const click = (action,arg) => {
    const button = buttons().find(btn=>btn.dataset.pl===action&&(arg===undefined||btn.dataset.arg===arg));
    assert.ok(button, `缺少按钮 ${action}`);
    root.onclick({target:{closest:()=>button}});
  };
  const change = (key,value) => root.onchange({target:{closest:()=>({dataset:{rule:key},value})}});
  return {lobby,root,commands,matches,buttons,click,change};
}

test('单机空小游戏目录隐藏纯小游戏入口，但棋盘仍可开局', () => {
  const { lobby, root, matches, buttons, click } = setupPartyLobby([]);
  lobby.enterLocal();
  lobby.render(root,null);
  assert.match(root.innerHTML,/暂无可用迷你游戏/);
  assert.doesNotMatch(root.innerHTML,/value="mini"/);
  click('rules');
  assert.ok(!buttons().some(btn => btn.dataset.arg === 'minigames'));
  click('close');
  click('add');
  click('start');
  assert.equal(matches[0]?.rules.mode,'board');
});

test('实际PartyLobby联机仅显示开始比赛，发送棋盘command并保留房主、ready和入座限制', () => {
  const env = setupPartyLobby(); const {lobby,root,commands,buttons,click,change} = env;
  const players = [0,7].map(slot=>({slot,self:slot===0,bot:false,ready:false,online:true,name:`玩家${slot}`,look:lobbyRules.normalizeLook({},slot)}));
  const room = {isHost:true,phase:'lobby',rules:{...lobbyRules.DEFAULT_RULES},players,lobbyRoomId:'fixture'};
  lobby.render(root,room);
  assert.deepEqual(buttons().filter(btn=>btn.dataset.pl==='start').map(btn=>btn.label),['开始比赛']);
  for (const action of ['board-match','board-trial','board-turns','board-items','board-minigames','add','stand','rules','set-group']) assert.ok(!buttons().some(btn=>btn.dataset.pl===action),action);
  assert.match(root.innerHTML,/<select data-rule="mode" disabled>/);
  assert.ok(!root.innerHTML.includes('value="mini"'));
  click('start'); assert.equal(commands.at(-1)[0],'start_board_match');
  click('ready','0'); assert.equal(commands.at(-1)[0],'toggle_ready');
  change('rounds','3'); assert.equal(commands.at(-1)[0],'lobby_rules'); assert.equal(commands.at(-1)[1].rounds,3);
  change('mode','mini'); assert.equal(commands.at(-1)[1].mode,'board');
  const count = commands.length;
  lobby.action('stand'); lobby.action('add'); lobby.action('set-group','minigames'); lobby.action('board-trial');
  assert.equal(commands.length,count);
  for (const patch of [{isHost:false},{preparation:{generation:1}},{phase:'playing'},{rules:{...room.rules,mode:'mini'}}]) {
    lobby.render(root,{...room,...patch});
    if (patch.phase) assert.ok(!buttons().some(btn=>btn.dataset.pl==='start'));
    else { assert.equal(buttons().find(btn=>btn.dataset.pl==='start').disabled,true); click('start'); }
    assert.equal(commands.length,count);
  }
  lobby.render(root,{...room,isHost:false}); change('rounds','4'); assert.equal(commands.length,count);
  for (const playerPatch of [{online:false},{bot:true},{slot:-1}]) {
    lobby.render(root,{...room,players:[players[0],{...players[1],...playerPatch}]});
    assert.equal(buttons().find(btn=>btn.dataset.pl==='start').disabled,true);
  }
  lobby.render(root,{...room,players:players.map(p=>({...p,self:false})).concat({...players[0],self:true,slot:-1})});
  click('sit','1'); assert.equal(commands.at(-1)[0],'lobby_sit'); assert.equal(commands.at(-1)[1].slot,1);
});

test('实际PartyLobby单机mini、规则组、AI、站立与开局在联机往返后不回归', () => {
  const {lobby,root,commands,matches,buttons,click,change} = setupPartyLobby();
  lobby.enterLocal(); lobby.render(root,null);
  assert.ok(buttons().some(btn=>btn.dataset.pl==='stand'));
  click('rules'); click('set-group','minigames');
  assert.equal(lobby.snapshot().mode,'mini');
  click('add'); click('ready','0'); click('start');
  assert.equal(matches.length,1); assert.equal(matches[0].rules.mode,'mini'); assert.equal(matches[0].seats[1].bot,true);
  const local = structuredClone(lobby.local);
  lobby.render(root,{isHost:true,phase:'lobby',rules:{...lobbyRules.DEFAULT_RULES},players:local.map(p=>({...p,bot:false})),lobbyRoomId:'fixture'});
  assert.equal(lobby.snapshot().mode,'board'); change('mode','mini'); assert.equal(commands.at(-1)[1].mode,'board');
  lobby.render(root,null); assert.equal(lobby.snapshot().mode,'mini'); assert.equal(lobby.snapshot().bots,1);
  click('stand','0'); assert.ok(!lobby.local.some(p=>p.self)); click('sit','0');
  change('mode','board'); assert.equal(lobby.snapshot().mode,'board');
  click('rules'); click('set-group','quick'); assert.equal(lobby.snapshot().maxPlayers,4);
  click('start'); assert.equal(matches.at(-1).rules.mode,'board');
});

// 执行真实客户端类，只替换SDK和浏览器边界，确定性驱动重试而不等待一分钟。
function setup() {
  const timers = [];
  const rooms = [];
  const client = {
    calls: 0, failure: '',
    async create(type, options) { this.created = {type,options}; return makeRoom(); },
    async joinById() { this.calls++; if (this.failure) throw new Error(this.failure); return makeRoom(); },
  };
  function makeRoom() {
    const handlers = {};
    const room = { roomId: 'room', sessionId: 'connection', reconnection: {},
      onMessage(type, callback) { handlers[type] = callback; },
      onError() {}, onLeave(callback) { this.closed = callback; },
      sent: [], send(...args) { this.sent.push(args); }, async leave() {},
      message(type, value) { handlers[type]?.(value); },
    };
    rooms.push(room);
    return room;
  }
  const exports = {};
  const source = readFileSync(new URL('../src/multiplayer/standaloneSession.ts', import.meta.url), 'utf8').replace('import.meta.env.VITE_COLYSEUS_ENDPOINT', 'undefined');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(compiled, { exports, Error, require: () => ({ Client: class { constructor() { return client; } } }), URL, location: { href: 'http://127.0.0.1/' }, document: { addEventListener() {}, removeEventListener() {} }, window: { setTimeout(callback) { timers.push(callback); return timers.length; }, clearTimeout() {}, setInterval() { return 1; }, clearInterval() {} } });
  const session = new exports.StandaloneSession();
  session.state.checkStatus = 'ready';
  const snapshots = []; const notices = [];
  session.onSnapshot = value => snapshots.push(value);
  session.onToast = text => notices.push(text);
  const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
  const step = async () => { timers.shift()?.(); await flush(); };
  return { session, client, rooms, snapshots, notices, flush, step };
}
async function connect(env) {
  await env.session.connect();
  env.rooms[0].message('identity', { playerId: 'player', recoveryToken: 'secret' });
  env.rooms[0].message('snapshot', { protocolVersion: 1, revision: 1, board: { phase: 'await_roll' } });
}

test('普通独立大厅创建显式board，棋盘开局使用带序号的网络command且状态不再声称仅移动实验', async () => {
  const env = setup(); await connect(env);
  assert.equal(env.client.created.type,'party');
  assert.equal(env.client.created.options.rules.mode,'board');
  env.session.send('start_board_match',{});
  const [type,command] = env.rooms[0].sent.at(-1);
  assert.equal(type,'command'); assert.equal(command.type,'start_board_match');
  assert.equal(command.protocolVersion,1); assert.equal(command.sequence,1);
  assert.match(env.session.getSnapshot().statusMessage,/棋盘比赛/);
  assert.doesNotMatch(env.session.getSnapshot().statusMessage,/仅支持棋盘移动实验|不提供完整联机对局/);
  env.rooms[0].message('command_result',{ok:false,error:'MATCH_NOT_IMPLEMENTED'});
  assert.match(env.notices.at(-1),/开始比赛/);
  env.session.dispose();
});

test('C1真实UI渲染使用权威窗口费用，而非固定40或10', () => {
  const source = readFileSync(new URL('../src/game/uiController.ts', import.meta.url), 'utf8').replaceAll('import.meta.env.VITE_ENABLE_CRAFT_ONLINE', 'undefined').replaceAll('import.meta.env.BASE_URL', "'./'");
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  vm.runInNewContext(compiled, { exports, require: () => ({}) });
  const ui = Object.create(exports.UiController.prototype);
  ui.bottomDock = { innerHTML: '', querySelector() { return null; }, querySelectorAll() { return []; } };
  for (const [choice,cost,text] of [['buy',17,'17钥匙开箱'],['fire',10,'10钥匙乘大炮']]) {
    ui.renderBottomDock({ boardTrial: { mode: 'board_turns', round: 1, phase: 'chest_choice', turnSessionId: 'player-1', players: { 'player-1': { items: [], nukeTurns: 0 } }, window: { id: '1:2', deadline: 5000, choices: [choice], keyCosts: {[choice]:cost} }, notice: '', diceValue: 2 }, players: [], boardTrialCanAct: true });
    assert.ok(ui.bottomDock.innerHTML.includes(text));
    if (choice==='buy') assert.ok(!ui.bottomDock.innerHTML.includes('40钥匙开箱'));
  }
});

test('准备代次直接切换只清理本地任务，不向新代次发送取消或误退房', () => {
  const source = readFileSync(new URL('../src/game/boardController.ts', import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  vm.runInNewContext(compiled, { exports, require: () => ({ MathUtils: { degToRad: n => n * Math.PI / 180 }, sound: { click() {} } }) });
  const controller = Object.create(exports.BoardController.prototype);
  const commands = []; const leaves = [];
  Object.assign(controller, { preparingGeneration: 1, preparedGeneration: 1, authoritativeBoard: {}, phase: 'loading', matchRequest: 10,
    loadAbort: { abort() { controller.aborted = true; } }, rigs: new Map(), boardPrepared: false,
    previewAnchor: {}, discardUnpreparedBoard() {}, notify() {},
    commandSink: (...args) => commands.push(args), onLeaveBoardTrial: () => leaves.push(true),
    setMenuView(view) { this.menuView = view; },
    launchLocalLobby() { this.phase = 'loading'; },
  });
  const room = { lobbyRoomId: 'room', dsSessionId: 'a', rules: {}, players: [{ sessionId: 'a', slot: 0 }], preparation: { generation: 2, board: { map: 'astral' } } };
  controller.applyOnlineRoom(room);
  assert.equal(controller.menuView, 'multiplayer');
  assert.equal(controller.preparingGeneration, 2);
  assert.equal(controller.phase, 'loading');
  assert.equal(controller.matchRequest, 11);
  assert.equal(controller.aborted, true);
  assert.deepEqual(commands, []); assert.deepEqual(leaves, []);
});

test('恢复中保留投影但连接状态真实断开，耗尽后清除投影且可手动恢复', async () => {
  const env = setup(); await connect(env);
  env.client.failure = '网络不可达';
  env.rooms[0].closed(1006);
  assert.equal(env.session.getSnapshot().connectionState, 'recovering');
  assert.notEqual(env.snapshots.at(-1), null);
  await env.session.reconnect();
  assert.equal(env.client.calls, 0);
  for (let i = 0; i < 9; i++) await env.step();
  assert.equal(env.client.calls, 9);
  assert.equal(env.session.getSnapshot().connectionState, 'disconnected');
  assert.equal(env.snapshots.at(-1), null);
  env.client.failure = '';
  const retry = env.session.reconnect(); await env.step(); await retry;
  assert.equal(env.session.getSnapshot().connectionState, 'connected');
  env.session.dispose();
});

test('凭据过期立即结束恢复并清除旧棋盘，不继续并发重试', async () => {
  const env = setup(); await connect(env);
  env.client.failure = 'RECOVERY_EXPIRED';
  env.rooms[0].closed(1006); await env.step();
  assert.equal(env.client.calls, 1);
  assert.equal(env.snapshots.at(-1), null);
  assert.equal(env.session.getSnapshot().connectionState, 'disconnected');
  assert.match(env.session.getSnapshot().statusMessage, /凭据已失效/);
  await env.session.reconnect();
  assert.equal(env.client.calls, 1);
  env.session.dispose();
});

test('准备notice独立于连接状态，相同notice不重复消费，清空后新事件可见', async () => {
  const env = setup(); await connect(env);
  const room = env.rooms[0];
  room.message('snapshot', { protocolVersion: 1, revision: 2, notice: '准备取消' });
  room.message('snapshot', { protocolVersion: 1, revision: 3, notice: '准备取消' });
  assert.equal(env.notices.filter(value => value === '准备取消').length, 1);
  assert.match(env.session.getSnapshot().statusMessage, /已连接/);
  room.message('command_result', { ok: false, error: 'STALE_LOAD_GENERATION' });
  assert.match(env.session.getSnapshot().statusMessage, /已连接/);
  room.message('snapshot', { protocolVersion: 1, revision: 4, notice: '' });
  assert.match(env.session.getSnapshot().statusMessage, /已连接/);
  room.closed(1006); await env.step();
  assert.equal(env.session.getSnapshot().connectionState, 'connected');
  assert.match(env.session.getSnapshot().statusMessage, /已连接/);
  env.session.dispose();
});
