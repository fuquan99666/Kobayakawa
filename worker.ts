import { WebSocket } from 'ws';
import type { GameToPlatform, PlatformToGame } from '../../protocol/protocol.js';
import { KobayakawaMatch } from './game.js';
import { KOBAYAKAWA_GAME } from './metadata.js';

const { MATCH_ID: matchId, PLATFORM_WS_URL: platformUrl, GAME_SECRET: secret } = process.env;

if (!matchId || !platformUrl || !secret) {
  console.error('[kobayakawa] missing MATCH_ID, PLATFORM_WS_URL or GAME_SECRET');
  process.exit(2);
}

const socket = new WebSocket(platformUrl);

const send = (message: GameToPlatform): void => {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
};

const game = new KobayakawaMatch(send);
let registered = false;

socket.on('open', () => {
  send({
    v: 1,
    t: 'register',
    matchId,
    secret,
    game: KOBAYAKAWA_GAME,
  });
});

socket.on('message', (raw) => {
  let message: PlatformToGame;
  try {
    message = JSON.parse(String(raw)) as PlatformToGame;
  } catch {
    console.error('[kobayakawa] malformed message');
    return;
  }
  if (message.t === 'register.ack') {
    if (!message.ok) {
      console.error(`[kobayakawa] registration failed: ${message.error}`);
      process.exit(3);
    }
    registered = true;
    return;
  }
  if (!registered) return;
  game.handle(message);
});

socket.on('error', (error) => {
  console.error('[kobayakawa] socket error', error);
});

const shutdown = (): void => {
  try {
    socket.close();
  } finally {
    process.exit(0);
  }
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
