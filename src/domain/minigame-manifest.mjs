const ID_PATTERN = /^[a-z][a-z0-9_]{1,47}$/;
const nonempty = value => typeof value === 'string' && value.trim().length > 0;

export function manifestProblem(m) {
  if (!m || !nonempty(m.id) || !ID_PATTERN.test(m.id)) return 'id 格式无效';
  for (const key of ['name', 'icon', 'goal', 'hint']) if (!nonempty(m[key])) return key + ' 必须是非空文本';
  if (!Number.isSafeInteger(m.version) || m.version < 1) return 'version 必须是正整数';
  if (!Number.isInteger(m.minPlayers) || !Number.isInteger(m.maxPlayers) ||
      m.minPlayers < 2 || m.maxPlayers > 8 || m.minPlayers > m.maxPlayers) return '人数必须满足 2 <= minPlayers <= maxPlayers <= 8';
  if (!Number.isFinite(m.durationSec) || m.durationSec <= 0) return 'durationSec 必须是有限正数';
  if (typeof m.enabled !== 'boolean') return 'enabled 必须为布尔值';
  if (!Number.isSafeInteger(m.order)) return 'order 必须为整数';
  if (!['survival', 'score'].includes(m.scoring)) return 'scoring 无效';
  if (m.timer !== undefined && (m.timer !== 'elimination' || m.scoring !== 'survival')) return 'timer 无效';
  if (m.tieBreak !== undefined && (m.scoring !== 'score' || m.tieBreak !== 'finish_then_board')) return 'tieBreak 无效';
  if (!['move', 'move_actions', 'action'].includes(m.inputLayout)) return 'inputLayout 无效';
  const actions = m.actions ?? {};
  if (m.rules !== undefined && !nonempty(m.rules)) return 'rules 必须是非空文本';
  if (m.practice !== undefined && (!nonempty(m.practice?.goal) || !nonempty(m.practice?.rules))) return 'practice 需要单人目标和规则';
  if (m.actionHints !== undefined && (!m.actionHints || typeof m.actionHints !== 'object' || Array.isArray(m.actionHints) ||
      Object.entries(m.actionHints).some(([key, hint]) => !actions[key] || !nonempty(hint)))) return 'actionHints 与 actions 不匹配';
  if (typeof actions !== 'object' || Array.isArray(actions) ||
      Object.entries(actions).some(([k,v]) => !['primary','secondary'].includes(k) || !nonempty(v)) ||
      (m.inputLayout === 'move') !== (Object.keys(actions).length === 0)) return 'actions 与 inputLayout 不匹配';
  if (m.leftAction !== undefined && (m.inputLayout !== 'action' || !actions.primary || !actions.secondary ||
      !['primary','secondary'].includes(m.leftAction))) return 'leftAction 必须对应双键布局中的一个动作';
  if (m.camera !== undefined && !['height','depth','lookY'].every(k => Number.isFinite(m.camera?.[k]))) return 'camera 参数无效';
  return null;
}

export function compareManifests(a, b) {
  return a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

export function supportsPlayers(manifest, count) {
  return count === undefined || (Number.isInteger(count) && count >= manifest.minPlayers && count <= manifest.maxPlayers);
}
