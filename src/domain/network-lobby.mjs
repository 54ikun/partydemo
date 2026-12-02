import { cleanName, normalizeLook, normalizeRules } from './lobby-rules.mjs';

const fail = error => ({ ok:false, error });
const success = () => ({ ok:true });
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const own = (value, key) => Object.hasOwn(value, key);
const playerById = (state, id) => typeof id === 'string' && own(state.players, id) ? state.players[id] : undefined;
const playerAt = (state, slot) => Object.values(state.players).find(player => player.slot === slot);
const validSlot = (state, slot) => Number.isInteger(slot) && slot >= 0 && slot < state.rules.maxPlayers;
const firstSlot = state => Array.from({ length:state.rules.maxPlayers }, (_, slot) => slot).find(slot => !playerAt(state, slot));
const validId = id => typeof id === 'string' && id.length > 0 && id.length <= 128 && !/[\x00-\x1f\x7f]/.test(id);

function putPlayer(state, id, player) {
  Object.defineProperty(state.players, id, { value:player, writable:true, enumerable:true, configurable:true });
}

function makePlayer(id, name, slot, bot = false) {
  return { uid:id, sessionId:id, name:cleanName(name), slot, bot, difficulty:1,
    look:normalizeLook(undefined, slot), ready:bot, online:true, hp:100, keys:0, goblets:0, nodeId:0 };
}

function changed(state) {
  state.revision += 1;
  return success();
}

export function createLobby() {
  return { rules:normalizeRules(undefined), hostSessionId:'', players:{}, chat:[], revision:0 };
}

export function joinLobby(state, id, name) {
  if (!validId(id)) return fail('INVALID_ID');
  if (playerById(state, id)) return fail('PLAYER_EXISTS');
  if (Object.keys(state.players).length >= state.rules.maxPlayers) return fail('LOBBY_FULL');
  const slot = firstSlot(state);
  if (slot === undefined) return fail('LOBBY_FULL');
  putPlayer(state, id, makePlayer(id, name, slot));
  if (!state.hostSessionId) state.hostSessionId = id;
  return changed(state);
}

export function leaveLobby(state, id) {
  const player = playerById(state, id);
  if (!player || player.bot) return fail('PLAYER_NOT_FOUND');
  delete state.players[id];
  if (state.hostSessionId === id) {
    state.hostSessionId = Object.values(state.players).find(candidate => !candidate.bot)?.sessionId ?? '';
  }
  return changed(state);
}

export function applyLobbyCommand(state, id, type, payload) {
  const actor = playerById(state, id);
  if (!actor || actor.bot) return fail('PLAYER_NOT_FOUND');
  if (type === 'start_match') return fail('MATCH_NOT_IMPLEMENTED');
  if (type === 'toggle_ready') {
    if (payload !== undefined && !record(payload)) return fail('INVALID_PAYLOAD');
    actor.ready = !actor.ready;
    return changed(state);
  }
  if (!['lobby_rules', 'lobby_sit', 'lobby_bot', 'lobby_profile', 'lobby_chat'].includes(type)) return fail('UNKNOWN_COMMAND');
  if (!record(payload)) return fail('INVALID_PAYLOAD');

  if (type === 'lobby_rules') {
    if (state.hostSessionId !== id) return fail('HOST_ONLY');
    const next = normalizeRules({ ...state.rules, ...payload });
    if (Object.keys(payload).some(key => !own(next, key) || payload[key] !== next[key])) return fail('INVALID_RULES');
    if (Object.keys(state.players).length > next.maxPlayers || Object.values(state.players).some(player => player.slot >= next.maxPlayers)) return fail('OCCUPIED_SLOTS');
    if (Object.keys(next).every(key => next[key] === state.rules[key])) return success();
    state.rules = next;
    return changed(state);
  }

  if (type === 'lobby_sit') {
    const { slot } = payload;
    if (slot !== -1 && !validSlot(state, slot)) return fail('INVALID_SLOT');
    if (actor.slot === slot) return success();
    if (slot !== -1 && playerAt(state, slot)) return fail('SLOT_OCCUPIED');
    actor.slot = slot;
    actor.ready = false;
    return changed(state);
  }

  if (type === 'lobby_bot') {
    if (state.hostSessionId !== id) return fail('HOST_ONLY');
    if (payload.action === 'add') {
      if (Object.keys(state.players).length >= state.rules.maxPlayers) return fail('LOBBY_FULL');
      const slot = own(payload, 'slot') ? payload.slot : firstSlot(state);
      if (!validSlot(state, slot)) return fail('INVALID_SLOT');
      if (playerAt(state, slot)) return fail('SLOT_OCCUPIED');
      let sequence = 1;
      while (own(state.players, `bot:${sequence}`)) sequence += 1;
      const botId = `bot:${sequence}`;
      putPlayer(state, botId, makePlayer(botId, `电脑${sequence}`, slot, true));
      return changed(state);
    }
    if (payload.action !== 'remove' && payload.action !== 'difficulty') return fail('INVALID_BOT_ACTION');
    if (!validSlot(state, payload.slot)) return fail('INVALID_SLOT');
    const bot = playerAt(state, payload.slot);
    if (!bot?.bot) return fail('BOT_NOT_FOUND');
    if (payload.action === 'remove') {
      delete state.players[bot.sessionId];
      return changed(state);
    }
    if (!Number.isInteger(payload.difficulty) || payload.difficulty < 0 || payload.difficulty > 2) return fail('INVALID_DIFFICULTY');
    if (bot.difficulty === payload.difficulty) return success();
    bot.difficulty = payload.difficulty;
    return changed(state);
  }

  if (type === 'lobby_profile') {
    let target = actor;
    if (own(payload, 'slot')) {
      if (payload.slot !== -1 && !validSlot(state, payload.slot)) return fail('INVALID_SLOT');
      target = payload.slot === actor.slot ? actor : playerAt(state, payload.slot);
    }
    if (!target) return fail('PLAYER_NOT_FOUND');
    if (target !== actor && !(target.bot && state.hostSessionId === id)) return fail('PROFILE_FORBIDDEN');
    if (!own(payload, 'name') && !own(payload, 'look')) return fail('INVALID_PROFILE');
    if (own(payload, 'name') && typeof payload.name !== 'string') return fail('INVALID_PROFILE');
    let look = target.look;
    if (own(payload, 'look')) {
      if (!record(payload.look)) return fail('INVALID_LOOK');
      look = normalizeLook({ ...target.look, ...payload.look }, target.slot);
      if (Object.keys(payload.look).some(key => !own(look, key) || payload.look[key] !== look[key])) return fail('INVALID_LOOK');
    }
    const name = own(payload, 'name') ? cleanName(payload.name) : target.name;
    if (name === target.name && Object.keys(look).every(key => look[key] === target.look[key])) return success();
    target.name = name;
    target.look = look;
    return changed(state);
  }

  if (typeof payload.text !== 'string') return fail('INVALID_CHAT');
  const text = payload.text.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 160);
  if (!text) return fail('EMPTY_CHAT');
  state.chat.push({ name:actor.name, text });
  if (state.chat.length > 50) state.chat.splice(0, state.chat.length - 50);
  return changed(state);
}
