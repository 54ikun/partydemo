import type { PlatformService } from './platform-service.mjs';
export type SortOrder = 'asc' | 'desc';
export type UpdatePolicy = 'BEST' | 'OVERWRITE' | 'ACCUMULATE';
/** One logical board splits into one physical board per period; the server buckets by wall clock. */
export type Period = 'all_time' | 'weekly' | 'monthly' | 'season';
/** Platform category. Free-form labels belong in subType, never here. */
export type BoardType = 'comprehensive' | 'periodic' | 'test';
/** Season boards only. The server derives the current season from this and refuses configs that straddle a calendar month or overlap an existing season. */
export interface PeriodConfig { startTime: number; periodDays: number; loopCount?: number; }
export interface ConfigureOptions { type?: BoardType; subType?: string; period?: Period; periodConfig?: PeriodConfig; }
/** No seasonNumber on purpose: reports always land in the current period, so a closed season can never be backfilled. */
export interface ReportOptions { boardKey?: string; period?: Period; extra?: unknown; }
export interface BatchReportItem { boardKey?: string; score: number; playerName?: string; period?: Period; extra?: unknown; }
export interface QueryOptions { boardKey?: string; period?: Period; seasonNumber?: number; limit?: number; includeSelf?: boolean; aroundSelf?: number; }
export interface UpdateDisplayOptions { boardKey?: string; period?: Period; seasonNumber?: number; }
export interface ClearOptions { boardKey?: string; allBoards?: boolean; }
export interface ReportResult { result: string; message: string; board_key?: string; period?: Period; season_number?: number; type?: string; is_best?: boolean; score?: number; rank?: number; total?: number; }
export interface BatchResult { result: string; message: string; boards?: ReportResult[]; reported?: number; succeeded?: number; }
export interface QueryItem { rank: number; player_id: string; player_name: string; score: number; extra?: unknown; }
export interface QueryResult { result: string; message: string; board_key?: string; period?: Period; season_number?: number; display_name?: string; type?: string; items?: QueryItem[]; self?: QueryItem | null; total?: number; }
export interface UpdateDisplayResult { result: string; message: string; board_key?: string; period?: Period; season_number?: number; player_name?: string; }
export interface ClearResult { result: string; message: string; board_key?: string; all_boards?: boolean; deleted?: number; }
export interface Leaderboard {
  /**
   * Stores the board's creation params and its period; later calls reuse that period unless one is passed explicitly.
   * A string is the legacy boardType: a BoardType value becomes `type`, any other non-empty label becomes `subType`.
   */
  configure(sortOrder: SortOrder, updatePolicy: UpdatePolicy, scoreRange: [number, number], boardKey?: string, opts?: ConfigureOptions | string): void;
  report(score: number, playerName?: string, onDone?: (result: ReportResult) => void, opts?: ReportOptions): Promise<ReportResult>;
  /** Up to 10 boards. Each entry succeeds or fails on its own and nothing is rolled back, so read every boards[i].result. */
  reportBatch(boards: BatchReportItem[], onDone?: (result: BatchResult) => void): Promise<BatchResult>;
  query(onDone?: (result: QueryResult) => void, opts?: QueryOptions): Promise<QueryResult>;
  /** Requires an existing score row on that board, otherwise NOT_ON_BOARD. */
  updateDisplay(playerName?: string, extra?: unknown, onDone?: (result: UpdateDisplayResult) => void, opts?: UpdateDisplayOptions): Promise<UpdateDisplayResult>;
  /** Author-only; permissions are enforced by the server. */
  clear(onDone?: (result: ClearResult) => void, opts?: ClearOptions): Promise<ClearResult>;
}
export function createLeaderboard(options?: { service?: PlatformService }): Leaderboard;
export const LeaderboardManager: Leaderboard;
