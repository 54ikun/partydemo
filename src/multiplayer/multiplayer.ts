// src/multiplayer/multiplayer.ts — Colyseus DS 连接器（固定版本 @colyseus/sdk 0.17.43）
import { Client, type Room } from '@colyseus/sdk';
import { getRuntime, type RoomActionResult } from './platform';

export async function connectDS<T = unknown>(result: RoomActionResult): Promise<Room<unknown, T>> {
  const c = await getRuntime();
  const connect = result.connect;
  if (
    !c.version_id ||
    result.version_id !== c.version_id ||
    result.app_id !== c.app_id ||
    !connect?.host ||
    !connect.room_id ||
    !Number.isInteger(connect.port) ||
    connect.port < 1 ||
    connect.port > 65535
  ) {
    throw new Error('房间版本或连接信息不完整');
  }

  const endpoint = new URL(`${c.api}/api/ds-proxy/${connect.port}`);
  endpoint.protocol = endpoint.protocol === 'https:' ? 'wss:' : 'ws:';

  const client = new Client(endpoint.toString(), {
    urlBuilder(url: URL) {
      url.searchParams.set('host', connect.host);
      return url.toString();
    },
  });

  return client.joinById<T>(connect.room_id, {
    name: c.player_name || undefined,
  });
}
