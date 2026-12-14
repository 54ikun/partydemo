import skins from '../../configs/colors.json' with { type: 'json' };
export const COLORS = Object.values(skins).map(skin => skin.Caramel);
export const CAPE_IDS = Object.freeze(['none','crimson','starlight']);
export const ORIGINAL_CHARACTER_IDS = Object.freeze(['caramel']);
export const DEFAULT_RULES = Object.freeze({ mode:'board', maxPlayers:8, map:'astral', rounds:25, trophies:5, turnSeconds:0, minigames:20, fastWalk:false });
export const RULE_GROUPS = {
  standard: DEFAULT_RULES,
  quick: { ...DEFAULT_RULES, maxPlayers:4, rounds:1, trophies:2, turnSeconds:20, minigames:3 },
  minigames: { ...DEFAULT_RULES, mode:'mini', minigames:10 },
};
export function cleanName(value, fallback='海盗') {
  return typeof value === 'string' ? value.replace(/[\x00-\x1f\x7f]/g,'').trim().slice(0,16) || fallback : fallback;
}
function integer(value, min, max, fallback) {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : fallback;
}
export function normalizeRules(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  return { mode:r.mode==='mini'?'mini':'board', maxPlayers:integer(r.maxPlayers,4,8,8), map:DEFAULT_RULES.map, rounds:integer(r.rounds,1,50,25), trophies:integer(r.trophies,1,20,5), turnSeconds:[0,15,20,30,60,90].includes(r.turnSeconds)?r.turnSeconds:0, minigames:integer(r.minigames,1,30,20), fastWalk:r.fastWalk===true };
}
export function normalizeLook(raw, index=0) {
  const look = raw && typeof raw === 'object' ? raw : {};
  const slot = Number.isInteger(index) && index >= 0 ? index : 0;
  return {
    color: integer(look.color, 0, COLORS.length - 1, slot % COLORS.length),
    hat: integer(look.hat, 0, 3, 0),
    cape: CAPE_IDS.includes(look.cape) ? look.cape : 'none',
    model: ORIGINAL_CHARACTER_IDS.includes(look.model) ? look.model : ORIGINAL_CHARACTER_IDS[slot % ORIGINAL_CHARACTER_IDS.length],
  };
}
export function roomCanStart(slots, rules) {
  const seated = slots.filter(p=>p.slot === undefined || p.slot >= 0);
  return seated.length >= 2 && seated.length <= rules.maxPlayers && seated.some(p=>!p.bot) && seated.every(p=>p.bot || p.online);
}
