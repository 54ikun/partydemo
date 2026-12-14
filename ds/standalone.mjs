import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';
import { createNetworkSession } from '../src/domain/network-session.mjs';
const gameConfig = JSON.parse(readFileSync(new URL('../configs/game.json', import.meta.url), 'utf8'));
const diceRules = { minDice: Number(gameConfig.minDice ?? 2), maxDice: Number(gameConfig.maxDice ?? 8) };

const maps = { astral: JSON.parse(readFileSync(new URL('../src/domain/maps/astral.json', import.meta.url), 'utf8')) };
import { Room, Server, matchMaker, ServerError } from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';
import { randomBytes } from 'node:crypto';
import { createCommandGate, PROTOCOL_VERSION, MAX_MESSAGE_BYTES } from '../src/domain/network-protocol.mjs';

/** Colyseus adapter: no game rules or client-supplied identity are trusted here. */
export class StandalonePartyRoom extends Room {
  onCreate(options = {}) {
    // 传输容量独立于领域席位，满席时仍允许凭据接管旧连接。
    this.maxClients = 32;
    // Allow the first seat reservation to complete before empty-room cleanup.
    this.autoDispose = true;
    this.credentials = new Map();
    this.bindings = new Map();
    this.session = createNetworkSession({ maps, diceRules, boardRules: { maxHp: gameConfig.maxHp, startKeys: gameConfig.startKeys, chestKeyCost: gameConfig.chestKeyCost, operationMs: gameConfig.operationMs, weaponCacheRespawnTurns: gameConfig.weaponCacheRespawnTurns, ...this.boardRules }, ...this.recoveryOptions });
    this.lobby = this.session.lobby;
    this.gates = new Map();
    this.setMetadata({ title: '独立联机 · 棋盘移动实验' });
    this.setSimulationInterval(() => {
      if (this.session.tick()) {
        for (const [token, entry] of this.credentials) {
          if (!this.lobby.players[entry.id]) this.credentials.delete(token);
        }
        this.broadcastSnapshot();
      }
      if (!this.autoDispose && !Object.keys(this.lobby.players).length && !this.clients.length) void this.disconnect();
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
      const revision = this.lobby.revision;
      const result = admitted.ok
        ? this.session.command(this.bindings.get(client.sessionId), message.type, message.payload)
        : admitted;
      client.send('command_result', { sequence: Number.isSafeInteger(message?.sequence) ? message.sequence : 0, ...result });
      if ((result.ok && message.type !== 'minigame_input') || revision !== this.lobby.revision) this.broadcastSnapshot();
    });
  }

  onAuth(_client, options) {
    if (options?.protocolVersion !== PROTOCOL_VERSION) throw new ServerError(400, 'PROTOCOL_MISMATCH');
    if (options?.recoveryToken !== undefined) {
      const entry = typeof options.recoveryToken === 'string' && this.credentials.get(options.recoveryToken);
      if (!entry || !this.session.canResume(entry.id)) throw new ServerError(400, 'RECOVERY_EXPIRED');
      return { id: entry.id, token: options.recoveryToken, recovering: true };
    }
    if (this.session.board || this.session.preparation) throw new ServerError(400, 'TRIAL_ALREADY_RUNNING');
    return { id: _client.sessionId, token: randomBytes(32).toString('base64url') };
  }

  onJoin(client, options, auth) {
    if (auth.recovering && !this.session.canResume(auth.id)) throw new ServerError(400, 'RECOVERY_EXPIRED');
    if (!this.lobby.players[auth.id]) {
      const result = this.session.join(auth.id, options?.name);
      if (!result.ok) throw new ServerError(400, result.error);
    } else if (!this.session.resume(auth.id)) throw new ServerError(400, 'RECOVERY_EXPIRED');
    this.autoDispose = false;
    const old = this.credentials.get(auth.token)?.client;
    if (old && old !== client) {
      this.bindings.delete(old.sessionId);
      this.gates.delete(old.sessionId);
      old.leave(4001);
    }
    this.credentials.set(auth.token, { id: auth.id, client });
    this.bindings.set(client.sessionId, auth.id);
    this.gates.set(client.sessionId, {
      command: createCommandGate(),
      snapshot: createCommandGate({ burst: 5, perSecond: 1 }),
      snapshotSequence: 0,
    });
    this.broadcastSnapshot();
  }

  onLeave(client, code) {
    this.gates.delete(client.sessionId);
    const id = this.bindings.get(client.sessionId);
    this.bindings.delete(client.sessionId);
    if (!id) return;
    if (code === 4000) {
      this.session.leave(id);
      for (const [token, entry] of this.credentials) if (entry.id === id) this.credentials.delete(token);
    } else this.session.disconnect(id);
    this.broadcastSnapshot();
  }

  lobbyCapacity() { return { members: Object.keys(this.lobby.players).length, maxPlayers: this.lobby.rules.maxPlayers }; }
  snapshot() { return { protocolVersion: PROTOCOL_VERSION, ...this.session.snapshot() }; }
  sendSnapshot(client) {
    const id = this.bindings.get(client.sessionId);
    if (!id) return;
    const token = [...this.credentials].find(([, entry]) => entry.id === id)?.[0];
    client.send('identity', { playerId: id, recoveryToken: token });
    client.send('snapshot', this.snapshot());
  }
  broadcastSnapshot() { this.broadcast('snapshot', this.snapshot()); }
}

export async function startStandaloneServer({ port = 2567, host = '127.0.0.1', allowedOrigins = [], recoveryMs = 60_000, loadingMs = 90_000, now = Date.now, boardRules = {} } = {}) {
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
  class ConfiguredPartyRoom extends StandalonePartyRoom {
    recoveryOptions = { recoveryMs, loadingMs, now };
    boardRules = boardRules;
  }
  server.define('party', ConfiguredPartyRoom);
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
