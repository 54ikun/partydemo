import { cleanName, normalizeLook, normalizeRules, type PartyLook, type PartyRules } from '../../ds/lobby-rules.mjs';
import { LANDING_RULES } from '../domain/board-rewards.mjs';
import { BoardGraph } from './boardGraph';
import { getMapNodeCount } from './boardMaps';
import type { PlayerState } from './types';
export interface PartySeat { slot:number; name:string; bot:boolean; ready:boolean; online:boolean; self:boolean; difficulty:number; look:PartyLook }
export interface LobbyMatch { rules:PartyRules; seats:PartySeat[] }
export interface MatchCheckpoint { match:LobbyMatch; round:number; players:PlayerState[]; order:number[]; chest:number; cache:number; games:number; completedTurns:number; bloodTideTurns:number; wormTurns:number; }
const SAVE_KEY = 'pummel-party-checkpoint-v2';
const LEGACY_SAVE_KEY = 'pummel-party-checkpoint-v1';
export function saveCheckpoint(snapshot:MatchCheckpoint): void {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(snapshot)); } catch { /* storage is unavailable */ }
}
export function readCheckpoint():MatchCheckpoint|null {
  try {
    const current = localStorage.getItem(SAVE_KEY);
    const saved = JSON.parse(current ?? localStorage.getItem(LEGACY_SAVE_KEY) ?? 'null') as MatchCheckpoint|null;
    if (!saved || !Array.isArray(saved.match?.seats) || !Array.isArray(saved.players) || !Array.isArray(saved.order)) return null;
    const rules = normalizeRules(saved.match.rules);
    const { seats } = saved.match;
    if (seats.length !== rules.maxPlayers || saved.players.length !== seats.length || seats.filter(s=>s.self&&!s.bot).length!==1 || new Set(seats.map(s=>s.slot)).size!==seats.length) return null;
    const validIndex = (n:number, len:number) => Number.isInteger(n) && n>=0 && n<len;
    if (!seats.every(s=>validIndex(s.slot,8)) || saved.order.length!==seats.length || new Set(saved.order).size!==seats.length || !saved.order.every(i=>validIndex(i,seats.length))) return null;
    const nodeCount = current === null ? 24 : getMapNodeCount(rules.map);
    if (!saved.players.every((p,i)=>p.id===i && validIndex(p.nodeId,nodeCount) && Number.isFinite(p.hp) && Number.isFinite(p.keys) && Number.isFinite(p.goblets) && p.telemetry && Array.isArray(p.items))) return null;
    if (![saved.round,saved.games,saved.completedTurns,saved.chest,saved.cache].every(Number.isInteger) || saved.round<1 || saved.round>50 || saved.games<0 || !validIndex(saved.chest,nodeCount) || saved.cache < -1 || saved.cache>=nodeCount) return null;
    if (current === null) {
      const graph = new BoardGraph(rules.map);
      saved.players = saved.players.map((p, index) => ({ ...p, nodeId: graph.startNode.id, isSideSlot: index > 0 }));
      saved.chest = graph.pickChestNode([graph.startNode.id]);
      saved.cache = graph.pickRandomWeaponCacheNode([saved.chest]);
      saved.bloodTideTurns = 0;
      saved.wormTurns = 0;
    } else if (!validIndex(saved.bloodTideTurns, LANDING_RULES.bloodTideRounds + 1) || !validIndex(saved.wormTurns, LANDING_RULES.wormRounds + 1)) {
      return null;
    }
    return {...saved,match:{rules,seats:seats.map(s=>({...s,name:cleanName(s.name),look:normalizeLook(s.look,s.slot),difficulty:Math.max(0,Math.min(2,s.difficulty|0))}))}};
  } catch { return null; }
}
