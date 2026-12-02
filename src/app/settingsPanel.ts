import { DEFAULT_SETTINGS, QUALITY_PROFILES, type GameSettings } from './gameSettings';

export function createSettingsPanel(
  container: HTMLElement,
  initial: GameSettings,
  touch: boolean,
  apply: (settings: GameSettings) => void,
  onClose: () => void,
) {
  const dialog = document.createElement('dialog');
  dialog.className = 'game-settings';
  dialog.setAttribute('aria-labelledby', 'game-settings-title');
  dialog.innerHTML = `
    <form>
      <header class="game-settings-header">
        <h2 id="game-settings-title">设置</h2>
        <button type="button" data-settings-close aria-label="关闭设置">×</button>
      </header>
      <fieldset>
        <legend>画面</legend>
        <label class="game-settings-row">
          <span>画质<small>影响 3D 分辨率和阴影</small></span>
          <select name="quality">
            <option value="auto">自动 · ${touch ? '流畅' : '均衡'}</option>
            ${Object.entries(QUALITY_PROFILES).map(([id, quality]) => `<option value="${id}">${quality.label}</option>`).join('')}
          </select>
        </label>
        <label class="game-settings-row">
          <span>帧率上限</span>
          <select name="frameLimit"><option value="30">30 FPS</option><option value="60">60 FPS</option><option value="0">不限</option></select>
        </label>
        <label class="game-settings-row">
          <span>实时阴影</span>
          <select name="shadows"><option value="auto">随画质</option><option value="off">关闭</option></select>
        </label>
        <label class="game-settings-row"><span>显示帧率</span><input type="checkbox" name="showFps"></label>
      </fieldset>
      <fieldset>
        <legend>声音</legend>
        <label class="game-settings-row"><span>游戏音效</span><input type="checkbox" name="sound"></label>
      </fieldset>
      <footer><button type="button" data-settings-reset>恢复默认</button><button type="submit">完成</button></footer>
    </form>
  `;
  const form = dialog.querySelector('form')!;
  const quality = form.elements.namedItem('quality') as HTMLSelectElement;
  const frameLimit = form.elements.namedItem('frameLimit') as HTMLSelectElement;
  const shadows = form.elements.namedItem('shadows') as HTMLSelectElement;
  const showFps = form.elements.namedItem('showFps') as HTMLInputElement;
  const sound = form.elements.namedItem('sound') as HTMLInputElement;
  const fps = document.createElement('output');
  fps.className = 'game-fps-meter';
  fps.setAttribute('aria-label', '当前帧率');
  container.append(dialog, fps);

  function sync(settings: GameSettings): void {
    quality.value = settings.quality;
    frameLimit.value = String(settings.frameLimit);
    shadows.value = settings.shadows;
    showFps.checked = settings.showFps;
    sound.checked = !settings.muted;
    fps.hidden = !settings.showFps;
  }

  dialog.querySelector('[data-settings-close]')!.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', onClose);
  dialog.querySelector('[data-settings-reset]')!.addEventListener('click', () => apply({ ...DEFAULT_SETTINGS }));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    dialog.close();
  });
  form.addEventListener('change', () => apply({
    quality: quality.value as GameSettings['quality'],
    frameLimit: Number(frameLimit.value) as GameSettings['frameLimit'],
    shadows: shadows.value as GameSettings['shadows'],
    showFps: showFps.checked,
    muted: !sound.checked,
  }));
  sync(initial);
  return {
    get open() { return dialog.open; },
    show() { if (!dialog.open) dialog.showModal(); },
    sync,
    showFps(value: number) {
      if (fps.hidden) return;
      const text = value > 0 ? `${value} FPS` : '— FPS';
      if (fps.textContent !== text) fps.textContent = text;
    },
    dispose() { dialog.remove(); fps.remove(); },
  };
}
