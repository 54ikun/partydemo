import { createGameApp } from './app/createGameApp';
import './style.css';

const container = document.querySelector<HTMLDivElement>('#game');
if (!container) throw new Error('找不到游戏容器 #game');

try {
  const app = createGameApp(container);
  if (import.meta.hot) {
    import.meta.hot.accept();
    import.meta.hot.dispose(() => app.dispose());
  }
} catch (error) {
  console.error('游戏启动失败', error);
}
