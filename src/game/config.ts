import rawGameConfig from '../../configs/game.json';
import { ITEM_RULES, NORMAL_ITEMS, SUPER_ITEMS } from '../domain/board-items.mjs';
import { MINIGAME_ITEM_MIN_RANK } from '../domain/minigame-rewards.mjs';
import type { ItemDefinition, ItemId, MatchPreset } from './types';

export interface GameRulesConfig {
  background: string;
  maxHp: number;
  startKeys: number;
  chestKeyCost: number;
  minDice: number;
  maxDice: number;
  defaultRounds: number;
  defaultTargetGoblets: number;
  weaponCacheRespawnTurns: number;
}

export const GAME_CONFIG: GameRulesConfig = {
  background: rawGameConfig.background ?? '#85adb8',
  maxHp: Number(rawGameConfig.maxHp ?? 30),
  startKeys: Number(rawGameConfig.startKeys ?? 35),
  chestKeyCost: Number(rawGameConfig.chestKeyCost ?? 40),
  minDice: Number(rawGameConfig.minDice ?? 2),
  maxDice: Number(rawGameConfig.maxDice ?? 8),
  defaultRounds: Number(rawGameConfig.defaultRounds ?? 5),
  defaultTargetGoblets: Number(rawGameConfig.defaultTargetGoblets ?? 3),
  weaponCacheRespawnTurns: Number(rawGameConfig.weaponCacheRespawnTurns ?? 3),
};

export const MATCH_PRESETS: MatchPreset[] = [
  {
    id: 'quick',
    label: '极速派对 (1回合·闪电)',
    maxRounds: 1,
    targetGoblets: 2,
    desc: '1轮快节奏棋盘(含回合倒计时) + 3D小游戏 + 领奖台',
  },
  {
    id: 'party',
    label: `标准派对 (${GAME_CONFIG.defaultRounds}回合)`,
    maxRounds: GAME_CONFIG.defaultRounds,
    targetGoblets: GAME_CONFIG.defaultTargetGoblets,
    desc: `无限思考时间 · 先满${GAME_CONFIG.defaultTargetGoblets}圣杯或打满${GAME_CONFIG.defaultRounds}回合`,
  },
  {
    id: 'classic',
    label: '经典激战 (10回合)',
    maxRounds: 10,
    targetGoblets: 5,
    desc: '深度道具博弈与多轮小游戏冲刺',
  },
];

export interface CharacterRosterEntry {
  id: number;
  name: string;
  isHuman: boolean;
  colorHex: string;
  colorNum: number;
  accentHex: string;
}

export const CHARACTER_ROSTER: CharacterRosterEntry[] = [
  {
    id: 0,
    name: '红胡子 (你)',
    isHuman: true,
    colorHex: '#d94841',
    colorNum: 0xd94841,
    accentHex: '#ffe0a3',
  },
  {
    id: 1,
    name: '蓝浪水手',
    isHuman: false,
    colorHex: '#3c7fa6',
    colorNum: 0x3c7fa6,
    accentHex: '#f1eddf',
  },
  {
    id: 2,
    name: '金冠船长',
    isHuman: false,
    colorHex: '#df943f',
    colorNum: 0xdf943f,
    accentHex: '#fff3c4',
  },
  {
    id: 3,
    name: '翠影游侠',
    isHuman: false,
    colorHex: '#4f8f52',
    colorNum: 0x4f8f52,
    accentHex: '#f4c76b',
  },
];

export const ITEMS_CATALOG: Record<ItemId, ItemDefinition> = {
  key_magnet: {
    id: 'key_magnet', name: '磁力夹', shortDesc: '吸走对手最多 8 把钥匙，可被仙人掌抵挡',
    icon: '磁', accentColor: '#ef3247', isSuper: false, targeting: 'select_enemy', allowsRollAfterUse: true, minigameMinRank: MINIGAME_ITEM_MIN_RANK.key_magnet,
  },
  star_pouch: {
    id: 'star_pouch', name: '星星钱袋', shortDesc: '打开钱袋，获得 12 把钥匙',
    icon: '星', accentColor: '#ffb329', isSuper: false, targeting: 'self', allowsRollAfterUse: true, minigameMinRank: MINIGAME_ITEM_MIN_RANK.star_pouch,
  },
  spring_boots: {
    id: 'spring_boots', name: '弹簧靴', shortDesc: '本次掷骰额外前进 3 步',
    icon: '靴', accentColor: '#43baff', isSuper: false, targeting: 'self', allowsRollAfterUse: true, minigameMinRank: MINIGAME_ITEM_MIN_RANK.spring_boots,
  },
  boxing_glove: {
    id: 'boxing_glove',
    name: '拳击手套',
    shortDesc: '重拳轰飞目标，30伤秒杀并爆钥匙',
    icon: '🥊',
    accentColor: '#d94841',
    isSuper: false,
    targeting: 'select_enemy',
    allowsRollAfterUse: true,
    minigameMinRank: MINIGAME_ITEM_MIN_RANK.boxing_glove,
  },
  health_kit: {
    id: 'health_kit',
    name: '急救包',
    shortDesc: '立即恢复 20 点生命值',
    icon: '🩹',
    accentColor: '#48a868',
    isSuper: false,
    targeting: 'self',
    allowsRollAfterUse: true,
    minigameMinRank: MINIGAME_ITEM_MIN_RANK.health_kit,
  },
  wrecking_ball: {
    id: 'wrecking_ball',
    name: '天降破坏球',
    shortDesc: '全图点名砸落铁球，12伤并爆钥匙',
    icon: '💣',
    accentColor: '#5c6672',
    isSuper: false,
    targeting: 'select_enemy',
    allowsRollAfterUse: true,
    minigameMinRank: MINIGAME_ITEM_MIN_RANK.wrecking_ball,
  },
  rocket_skewer: {
    id: 'rocket_skewer',
    name: '火箭串烧',
    shortDesc: '直冲宝箱8格并撞伤占格对手15伤，下车可掷骰',
    icon: '🚀',
    accentColor: '#e0643b',
    isSuper: false,
    targeting: 'auto_path',
    allowsRollAfterUse: true,
    minigameMinRank: MINIGAME_ITEM_MIN_RANK.rocket_skewer,
  },
  swap_portal: {
    id: 'swap_portal',
    name: '交换传送门',
    shortDesc: '与任意对手互换位置（本回合不可掷骰）',
    icon: '🌀',
    accentColor: '#7a5cc7',
    isSuper: false,
    targeting: 'select_enemy',
    allowsRollAfterUse: false,
    minigameMinRank: MINIGAME_ITEM_MIN_RANK.swap_portal,
  },
  cactus_disguise: {
    id: 'cactus_disguise',
    name: '仙人掌伪装',
    shortDesc: '抵挡下一次伤害、传送门或死神格掠夺',
    icon: '🌵',
    accentColor: '#4f803f',
    isSuper: false,
    targeting: 'self',
    allowsRollAfterUse: true,
    minigameMinRank: MINIGAME_ITEM_MIN_RANK.cactus_disguise,
  },
  giga_laser: {
    id: 'giga_laser',
    name: '终极激光',
    shortDesc: '【武器箱】天基红光全图瞬间秒杀任意对手',
    icon: '⚡',
    accentColor: '#d92b4b',
    isSuper: true,
    targeting: 'select_enemy',
    allowsRollAfterUse: true,
    minigameMinRank: 0,
  },
  nuke_barrel: {
    id: 'nuke_barrel',
    name: '核废料桶',
    shortDesc: '【武器箱】2回合禁道具且每回合初扣6血爆钥匙',
    icon: '☢️',
    accentColor: '#79a82b',
    isSuper: true,
    targeting: 'select_enemy',
    allowsRollAfterUse: true,
    minigameMinRank: 0,
  },
};

for (const id of Object.keys(ITEMS_CATALOG) as ItemId[]) {
  ITEMS_CATALOG[id].allowsRollAfterUse = ITEM_RULES[id].roll;
}
export const NORMAL_ITEM_POOL = NORMAL_ITEMS as ItemId[];
export const SUPER_ITEM_POOL = SUPER_ITEMS as ItemId[];
