export interface PartyRules { mode:'board'|'mini'; maxPlayers:number; map:'pirate'|'wreck'; rounds:number; trophies:number; turnSeconds:number; minigames:number }
export type CapeId = 'none' | 'crimson' | 'starlight';
export const CAPE_IDS: readonly CapeId[];
export interface PartyLook { color:number; goggles:number; body:number; hat:number; cape:CapeId }
export const COLORS: readonly string[];
export const DEFAULT_RULES: Readonly<PartyRules>;
export const RULE_GROUPS: Record<'standard'|'quick'|'minigames', Readonly<PartyRules>>;
export function cleanName(value: unknown, fallback?:string):string;
export function normalizeRules(raw:unknown):PartyRules;
export function normalizeLook(raw:unknown, index?:number):PartyLook;
export function roomCanStart(slots:readonly {bot:boolean;online:boolean;ready:boolean}[], rules:PartyRules):boolean;
