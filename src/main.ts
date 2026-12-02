import type { GameApp } from './app/createGameApp';

const container = document.querySelector<HTMLDivElement>('#game');
if (!container) throw new Error('找不到游戏容器 #game');
const shell = document.createElement('section');
shell.setAttribute('aria-label', '游戏启动');
Object.assign(shell.style, { position: 'fixed', inset: '0', display: 'grid', placeContent: 'center', gap: '20px', padding: 'max(24px, env(safe-area-inset-top)) max(24px, env(safe-area-inset-right)) max(24px, env(safe-area-inset-bottom)) max(24px, env(safe-area-inset-left))', color: '#fff', background: '#101c24', fontFamily: 'system-ui', textAlign: 'center', zIndex: '100' });
const title = document.createElement('h1');
title.textContent = '揍击派对 3D';
const status = document.createElement('p');
status.setAttribute('role', 'status');
status.textContent = '点击进入游戏；地图将在开始对局时下载。';
const button = document.createElement('button');
button.textContent = '进入游戏';
Object.assign(button.style, { padding: '16px 32px', fontSize: '20px', cursor: 'pointer' });
shell.append(title, status, button);
container.append(shell);
let app: GameApp | undefined;
let disposed = false;
button.onclick = async () => {
  button.disabled = true;
  status.textContent = '正在下载游戏代码与界面…';
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const [module] = await Promise.race([
      Promise.all([import('./app/createGameApp'), import('./style.css')]),
      new Promise<never>((_, reject) => { timeout = setTimeout(() => reject(new Error('启动代码下载超时')), 60000); }),
    ]);
    if (disposed) return;
    app = module.createGameApp(container);
    shell.remove();
  } catch (error) {
    console.error('游戏启动失败', error);
    status.textContent = '启动失败。请检查网络；若 WebGL 不可用，请启用硬件加速或更换浏览器。';
    button.textContent = '重新加载';
    button.disabled = false;
    button.onclick = () => location.reload();
  } finally {
    clearTimeout(timeout);
  }
};
if (import.meta.hot) {
  import.meta.hot.accept();
  import.meta.hot.dispose(() => { disposed = true; app?.dispose(); shell.remove(); });
}
