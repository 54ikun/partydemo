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
  if (!['move', 'move_actions', 'action'].includes(m.inputLayout)) return 'inputLayout 无效';
  const actions = m.actions ?? {};
  if (m.inputLayout === 'action' && Object.keys(actions).length !== 1) return 'action 布局只能声明一个动作';
  if (typeof actions !== 'object' || Array.isArray(actions) ||
      Object.entries(actions).some(([k,v]) => !['primary','secondary'].includes(k) || !nonempty(v)) ||
      (m.inputLayout === 'move') !== (Object.keys(actions).length === 0)) return 'actions 与 inputLayout 不匹配';
  if (m.camera !== undefined && !['height','depth','lookY'].every(k => Number.isFinite(m.camera?.[k]))) return 'camera 参数无效';
  return null;
}

export function compareManifests(a, b) {
  return a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

export function supportsPlayers(manifest, count) {
  return count === undefined || (Number.isInteger(count) && count >= manifest.minPlayers && count <= manifest.maxPlayers);
}
