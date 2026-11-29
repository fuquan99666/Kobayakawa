export type KbPhase = 'waiting' | 'draw' | 'betting' | 'prediction' | 'finished';

export type KbPlayerState = 'pending' | 'active' | 'folded';

export interface KbDiscardView {
  byUserId: string | null;
  byName: string | null;
  value: number;
}

export interface KbPredictionView {
  userId: string;
  name: string;
  targetUserId: string;
  targetName: string;
  amount: number;
  correct?: boolean;
}

export interface KbPlayerView {
  userId: string;
  name: string;
  seat: number;
  chips: number;
  bet: number;
  state: KbPlayerState;
  /** Present for the owner, spectators, and after the game ends. */
  hand?: number;
  hasPredicted: boolean;
  /** Own prediction before showdown; everyone's prediction afterwards. */
  prediction?: { targetUserId: string; amount: number };
}

export interface KbRoundPlayer {
  userId: string;
  name: string;
  hand: number;
  score: number;
  isLowest: boolean;
  bet: number;
}

export interface KbRoundResult {
  round: number;
  kobayakawa: number;
  pot: number;
  winnerUserId: string | null;
  winnerName: string | null;
  players: KbRoundPlayer[];
  predictions: KbPredictionView[];
}

export interface KbLogEntry {
  id: number;
  text: string;
  kind: 'system' | 'draw' | 'bet' | 'predict' | 'reveal';
}

export interface KbResult {
  winners: string[];
  reason: 'most_chips';
  rounds: number;
  chips: { userId: string; name: string; chips: number }[];
}

export interface KbOptions {
  /** The current player may draw a card. */
  draw: boolean;
  /** The current player has a pending draw and must keep one card. */
  keep: boolean;
  bet: { canFold: boolean; amounts: number[] };
  predict: { targets: string[]; amounts: number[] };
}

export interface KbView {
  schema: 'kobayakawa-v1';
  status: 'waiting' | 'playing' | 'finished';
  phase: KbPhase;
  round: number;
  totalRounds: number;
  you: { userId: string; seat: number } | null;
  youAreSpectator: boolean;
  turn: string | null;
  turnName: string | null;
  startPlayerId: string | null;
  startPlayerName: string | null;
  players: KbPlayerView[];
  kobayakawa: number | null;
  deckCount: number;
  discards: KbDiscardView[];
  pot: number;
  currentBet: number;
  betCap: number;
  /** The card drawn for the current player, before they keep one. */
  drawn: number | null;
  yourPrediction: KbPredictionView | null;
  predictions: KbPredictionView[];
  lastRound: KbRoundResult | null;
  options: KbOptions;
  log: KbLogEntry[];
  result?: KbResult;
}

export type KbAction =
  | { type: 'draw' }
  | { type: 'keep'; keep: 'hand' | 'draw' }
  | { type: 'replace' }
  | { type: 'fold' }
  | { type: 'bet'; amount: number }
  | { type: 'predict'; targetUserId: string; amount: number };
