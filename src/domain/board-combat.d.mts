export interface DamageTarget { hp:number; maxHp:number; keys:number; hasCactus:boolean }
export interface DamageResult { hp:number; hasCactus:boolean; blocked:boolean; damage:number; droppedKeys:number; lethal:boolean }
export function resolveDamage(target:DamageTarget, amount:number, dropKeys:boolean):DamageResult;
