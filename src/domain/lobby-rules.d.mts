export interface PartyRules { mode:'board'|'mini'; maxPlayers:number; map:'pirate'|'wreck'; rounds:number; trophies:number; turnSeconds:number; minigames:number }
export type CapeId = 'none' | 'crimson' | 'starlight';
export const CAPE_IDS: readonly CapeId[];
export type OriginalCharacterId = 'googley' | 'beady' | 'buttons' | 'goggles';
export const ORIGINAL_CHARACTER_IDS: readonly OriginalCharacterId[];
export interface PartyLook { color:number; hat:number; cape:CapeId; model:OriginalCharacterId }
export const COLORS: readonly string[];
export const DEFAULT_RULES: Readonly<PartyRules>;
export const RULE_GROUPS: Record<'standard'|'quick'|'minigames', Readonly<PartyRules>>;
export function cleanName(value: unknown, fallback?:string):string;
export function normalizeRules(raw:unknown):PartyRules;
export function normalizeLook(raw:unknown, index?:number):PartyLook;
export function roomCanStart(slots:readonly {slot?:number;bot:boolean;online:boolean;ready:boolean}[], rules:PartyRules):boolean;
