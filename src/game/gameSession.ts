import { beginLocalTurn, endLocalExtension, advanceTurns, applyTurnsCommand, continueLocalTurns, createBoardTurns, type TurnState } from '../domain/board-turns.mjs';
import type { BoardTrialDependencies } from '../domain/network-board.mjs';

// 本地与服务器使用相同命令/推进函数；表现层只能释放本地扩展屏障。
export class GameSession {
  public readonly state: TurnState;
  constructor(options: Parameters<typeof createBoardTurns>[0], private readonly dependencies: BoardTrialDependencies) {
    this.state = createBoardTurns({ ...options, local: true });
  }
  command(type: string, payload: Record<string, unknown> = {}) {
    return applyTurnsCommand(this.state, this.state.turnSessionId, type,
      { ...payload, windowId: this.state.window?.id }, this.dependencies);
  }
  begin(options: Parameters<typeof beginLocalTurn>[1]): void { beginLocalTurn(this.state, options, (this.dependencies.now ?? Date.now)()); }
  endExtension(): void { endLocalExtension(this.state, (this.dependencies.now ?? Date.now)()); }
  advance(): boolean { return advanceTurns(this.state, this.dependencies); }
  continue(): void { continueLocalTurns(this.state, (this.dependencies.now ?? Date.now)()); }
}
