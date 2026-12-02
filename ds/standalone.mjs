import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';
import { createNetworkSession } from '../src/domain/network-session.mjs';
const gameConfig = JSON.parse(readFileSync(new URL('../configs/game.json', import.meta.url), 'utf8'));
const diceRules = { minDice: Number(gameConfig.minDice ?? 2), maxDice: Number(gameConfig.maxDice ?? 8) };

const maps = Object.fromEntries([['pirate', 'pirate'], ['wreck', 'rusty-ruins']].map(([id, file]) =>
  [id, JSON.parse(readFileSync(new URL(`../src/domain/maps/${file}.json`, import.meta.url), 'utf8'))]));
import { Room, Server, matchMaker, ServerError } from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';
import { joinLobby, leaveLobby } from '../src/domain/network-lobby.mjs';
import { createCommandGate, PROTOCOL_VERSION, MAX_MESSAGE_BYTES } from '../src/domain/network-protocol.mjs';

/** Colyseus adapter: no game rules or client-supplied identity are trusted here. */
export class StandalonePartyRoom extends Room {
  onCreate() {
    this.maxClients = 8;
    this.session = createNetworkSession({ maps, diceRules });
    this.lobby = this.session.lobby;
    this.gates = new Map();
    this.setMetadata({ title: '独立联机 · 棋盘移动实验' });
    this.setSimulationInterval(() => {
      if (this.session.tick()) this.broadcastSnapshot();
    }, 50);
    this.onMessage('request_snapshot', client => {
      const gate = this.gates.get(client.sessionId);
      // Snapshot requests share the same per-connection budget as commands.
      const result = gate?.snapshot.accept({ protocolVersion: PROTOCOL_VERSION, sequence: ++gate.snapshotSequence, type: 'snapshot' });
      if (result?.ok) this.sendSnapshot(client);
    });
    this.onMessage('command', (client, message) => {
      const gate = this.gates.get(client.sessionId);
      const admitted = gate?.command.accept(message) ?? { ok: false, error: 'NOT_JOINED' };
      const result = admitted.ok
        ? this.session.command(client.sessionId, message.type, message.payload)
        : admitted;
      client.send('command_result', { sequence: Number.isSafeInteger(message?.sequence) ? message.sequence : 0, ...result });
      if (result.ok) this.broadcastSnapshot();
    });
  }

  onAuth(_client, options) {
    if (options?.protocolVersion !== PROTOCOL_VERSION) throw new ServerError(400, 'PROTOCOL_MISMATCH');
    if (this.session.board) throw new ServerError(400, 'TRIAL_ALREADY_RUNNING');
    // Development guest identity only. Replace this boundary with verified auth before public launch.
    return true;
  }

  onJoin(client, options) {
    const result = joinLobby(this.lobby, client.sessionId, options?.name);
    if (!result.ok) throw new ServerError(400, result.error);
    this.gates.set(client.sessionId, {
      command: createCommandGate(),
      snapshot: createCommandGate({ burst: 5, perSecond: 1 }),
      snapshotSequence: 0,
    });
    this.broadcastSnapshot();
  }

  onLeave(client) {
    this.gates.delete(client.sessionId);
    leaveLobby(this.lobby, client.sessionId);
    // This slice has no disconnected-seat recovery: stop rather than silently advance an absent actor.
    this.session.cancelTrial();
    this.broadcastSnapshot();
  }

  lobbyCapacity() { return { members: Object.keys(this.lobby.players).length, maxPlayers: this.lobby.rules.maxPlayers }; }
  snapshot() { return { protocolVersion: PROTOCOL_VERSION, ...this.session.snapshot() }; }
  sendSnapshot(client) { client.send('snapshot', this.snapshot()); }
  broadcastSnapshot() { this.broadcast('snapshot', this.snapshot()); }
}

export async function startStandaloneServer({ port = 2567, host = '127.0.0.1', allowedOrigins = [] } = {}) {
  if (host !== '127.0.0.1' && host !== 'localhost' && host !== '::1') {
    throw new Error('当前开发访客身份仅允许回环地址；公网启用前必须接入可信认证与房间访问控制。');
  }
  const origins = new Set(allowedOrigins);
  const transport = new WebSocketTransport({
    maxPayload: MAX_MESSAGE_BYTES,
    verifyClient: ({ origin }, done) => done(!origin || origins.has(origin), 403, 'Origin denied'),
  });
  const server = new Server({
    transport, greet: false, gracefullyShutdown: false,
    express: app => {
      app.get('/health', (_request, response) => response.json({ ok: true, protocolVersion: PROTOCOL_VERSION }));
      app.get('/rooms', async (_request, response) => {
        try {
          const listings = await matchMaker.query({ name: 'party' });
          const rooms = await Promise.all(listings.map(async listing => {
            const capacity = await matchMaker.remoteRoomCall(listing.roomId, 'lobbyCapacity');
            return { ...listing, clients: capacity.members, maxClients: capacity.maxPlayers };
          }));
          response.json({ rooms });
        }
        catch { response.status(503).json({ error: 'ROOM_LIST_UNAVAILABLE' }); }
      });
    },
  });
  server.define('party', StandalonePartyRoom);
  await server.listen(port, host);
  return { server, transport, port, close: () => server.gracefullyShutdown(false) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.COLYSEUS_PORT || 2567);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid COLYSEUS_PORT');
  const instance = await startStandaloneServer({
    port,
    allowedOrigins: (process.env.COLYSEUS_ORIGINS || 'http://127.0.0.1:5174,http://localhost:5174').split(',').map(value => value.trim()).filter(Boolean),
  });
  console.log(`Colyseus development lobby: http://127.0.0.1:${port} (protocol ${PROTOCOL_VERSION})`);
  let closing = false;
  const close = async () => { if (closing) return; closing = true; await instance.close(); };
  process.once('SIGINT', close);
  process.once('SIGTERM', close);
}
