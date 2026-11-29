import type { GameToPlatform, PlatformToGame, Seat } from '../../protocol/protocol.js';
import { KOBAYAKAWA_GAME } from './metadata.js';
import type {
  KbAction,
  KbDiscardView,
  KbLogEntry,
  KbOptions,
  KbPlayerState,
  KbPlayerView,
  KbPredictionView,
  KbResult,
  KbRoundResult,
  KbView,
} from './types.js';

const TOTAL_ROUNDS = 5;
const BET_CAP = 3;
const STARTING_CHIPS = 10;
const ROUND_INCOME = 1;
const MIN_PLAYERS = 3;
const MAX_PLAYERS = 8;
const MAX_LOG = 100;

interface KbPlayer {
  userId: string;
  name: string;
  seat: number;
  chips: number;
  hand: number | null;
  bet: number;
  state: KbPlayerState;
  hasPredicted: boolean;
}

interface KbPrediction {
  userId: string;
  targetUserId: string;
  amount: number;
}

interface KbPendingDraw {
  userId: string;
  value: number;
}

interface KbMatch {
  id: string;
  players: KbPlayer[];
  status: 'waiting' | 'playing' | 'finished';
  phase: KbView['phase'];
  round: number;
  startPlayerId: string | null;
  turn: string | null;
  deck: number[];
  kobayakawa: number | null;
  discards: KbDiscardView[];
  active: Set<string>;
  betActed: Set<string>;
  drawDone: Set<string>;
  currentBet: number;
  pendingDraw: KbPendingDraw | null;
  predictions: KbPrediction[];
  predictionDone: Set<string>;
  predictionsPublic: boolean;
  lastRound: KbRoundResult | null;
  log: KbLogEntry[];
  logId: number;
  result: KbResult | null;
  seq: number;
  ready: Set<string>;
}

function emptyOptions(): KbOptions {
  return {
    draw: false,
    keep: false,
    bet: { canFold: false, amounts: [] },
    predict: { targets: [], amounts: [] },
  };
}

function shuffle<T>(items: T[], rng: () => number): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.min(i, Math.floor(rng() * (i + 1)));
    const tmp = copy[i]!;
    copy[i] = copy[j]!;
    copy[j] = tmp;
  }
  return copy;
}

export class KobayakawaMatch {
  private readonly send: (message: GameToPlatform) => void;
  private readonly rng: () => number;
  private match: KbMatch | null = null;

  constructor(send: (message: GameToPlatform) => void, rng: () => number = Math.random) {
    this.send = send;
    this.rng = rng;
  }

  getMetadata() {
    return KOBAYAKAWA_GAME;
  }

  handle(message: PlatformToGame): void {
    switch (message.t) {
      case 'match.create':
        this.create(message.matchId, message.seats);
        return;
      case 'player.ready':
        this.ready(message.playerId);
        return;
      case 'action':
        this.action(message.playerId, message.action);
        return;
      case 'player.connection':
        if (message.connected) this.broadcast();
        return;
      case 'match.abort':
        this.match = null;
        return;
      default:
        return;
    }
  }

  private create(matchId: string, seats: Seat[]): void {
    if (this.match) {
      this.error(matchId, undefined, 'E_ALREADY_CREATED', '对局已经创建。');
      return;
    }
    const unique = new Map<string, Seat>();
    for (const seat of seats) {
      if (!unique.has(seat.userId)) unique.set(seat.userId, seat);
    }
    const ordered = [...unique.values()].sort((a, b) => a.seat - b.seat);
    if (ordered.length < MIN_PLAYERS || ordered.length > MAX_PLAYERS) {
      this.error(matchId, undefined, 'E_PLAYERS', `小早川需要 ${MIN_PLAYERS}–${MAX_PLAYERS} 名玩家。`);
      return;
    }
    this.match = {
      id: matchId,
      players: ordered.map((seat) => ({
        userId: seat.userId,
        name: seat.name,
        seat: seat.seat,
        chips: STARTING_CHIPS,
        hand: null,
        bet: 0,
        state: 'pending',
        hasPredicted: false,
      })),
      status: 'waiting',
      phase: 'waiting',
      round: 0,
      startPlayerId: null,
      turn: null,
      deck: [],
      kobayakawa: null,
      discards: [],
      active: new Set(),
      betActed: new Set(),
      drawDone: new Set(),
      currentBet: 0,
      pendingDraw: null,
      predictions: [],
      predictionDone: new Set(),
      predictionsPublic: false,
      lastRound: null,
      log: [],
      logId: 0,
      result: null,
      seq: 1,
      ready: new Set(),
    };
    this.broadcast();
  }

  private ready(playerId: string): void {
    const match = this.match;
    if (!match || match.status !== 'waiting') return;
    if (!match.players.some((player) => player.userId === playerId)) return;
    match.ready.add(playerId);
    if (match.ready.size < match.players.length) return;
    match.status = 'playing';
    this.send({ v: 1, t: 'match.started', matchId: match.id });
    const startIndex = Math.floor(this.rng() * match.players.length);
    const start = match.players[startIndex]!;
    this.beginRound(start.userId, 1);
    this.broadcast();
  }

  private beginRound(startPlayerId: string, round: number): void {
    const match = this.match!;
    match.round = round;
    match.startPlayerId = startPlayerId;
    match.phase = 'draw';
    match.turn = startPlayerId;
    match.active.clear();
    match.betActed.clear();
    match.drawDone.clear();
    match.predictionDone.clear();
    match.predictions = [];
    match.predictionsPublic = false;
    match.currentBet = 0;
    match.pendingDraw = null;
    match.discards = [];

    const size = 3 * match.players.length + 3;
    match.deck = shuffle(
      Array.from({ length: size }, (_, index) => index + 1),
      this.rng,
    );
    for (const player of match.players) {
      player.chips += ROUND_INCOME;
      player.bet = 0;
      player.state = 'pending';
      player.hasPredicted = false;
      player.hand = match.deck.pop() ?? null;
    }
    match.kobayakawa = match.deck.pop() ?? null;

    const starter = this.player(startPlayerId);
    this.pushLog(
      'system',
      `第 ${round} 轮开始，${starter?.name ?? '?'} 先行动。每人获得 ${ROUND_INCOME} 枚筹码。`,
    );
    this.touch();
  }

  private action(playerId: string, raw: unknown): void {
    const match = this.match;
    if (!match || match.status !== 'playing') {
      this.error(match?.id ?? '', playerId, 'E_NOT_PLAYING', '对局尚未开始。');
      return;
    }
    if (match.turn !== playerId) {
      this.error(match.id, playerId, 'E_TURN', '还没有轮到你。');
      return;
    }
    const player = this.player(playerId);
    if (!player) {
      this.error(match.id, playerId, 'E_PLAYER', '玩家不存在。');
      return;
    }
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      this.error(match.id, playerId, 'E_ACTION', '无效的操作。');
      return;
    }
    const action = raw as KbAction;
    switch (action.type) {
      case 'draw':
        this.handleDraw(player);
        return;
      case 'keep':
        this.handleKeep(player, action.keep);
        return;
      case 'replace':
        this.handleReplace(player);
        return;
      case 'fold':
        this.handleFold(player);
        return;
      case 'bet':
        this.handleBet(player, action.amount);
        return;
      case 'predict':
        this.handlePredict(player, action.targetUserId, action.amount);
        return;
      default:
        this.error(match.id, playerId, 'E_ACTION', '无效的操作。');
    }
  }

  private handleDraw(player: KbPlayer): void {
    const match = this.match!;
    if (match.phase !== 'draw') {
      this.error(match.id, player.userId, 'E_PHASE', '现在不是抽牌阶段。');
      return;
    }
    if (match.pendingDraw) {
      this.error(match.id, player.userId, 'E_PENDING', '请先保留一张牌。');
      return;
    }
    const value = match.deck.pop();
    if (value === undefined) {
      this.error(match.id, player.userId, 'E_DECK', '牌堆已空。');
      return;
    }
    match.pendingDraw = { userId: player.userId, value };
    this.pushLog('draw', `${player.name} 抽了一张牌。`);
    this.touch();
    this.broadcast();
  }

  private handleKeep(player: KbPlayer, keep: 'hand' | 'draw'): void {
    const match = this.match!;
    if (match.phase !== 'draw' || match.pendingDraw?.userId !== player.userId) {
      this.error(match.id, player.userId, 'E_PENDING', '你现在没有待保留的牌。');
      return;
    }
    if (keep !== 'hand' && keep !== 'draw') {
      this.error(match.id, player.userId, 'E_ACTION', '无效的保留选择。');
      return;
    }
    if (player.hand === null) {
      this.error(match.id, player.userId, 'E_STATE', '手牌状态异常。');
      return;
    }
    const drawn = match.pendingDraw.value;
    const discarded = keep === 'hand' ? drawn : player.hand;
    if (keep === 'draw') player.hand = drawn;
    match.pendingDraw = null;
    match.discards.push({ byUserId: player.userId, byName: player.name, value: discarded });
    match.drawDone.add(player.userId);
    this.pushLog('draw', `${player.name} 弃掉了一张 ${discarded}。`);
    this.touch();
    this.advanceDraw();
  }

  private handleReplace(player: KbPlayer): void {
    const match = this.match!;
    if (match.phase !== 'draw') {
      this.error(match.id, player.userId, 'E_PHASE', '现在不是抽牌阶段。');
      return;
    }
    if (match.pendingDraw) {
      this.error(match.id, player.userId, 'E_PENDING', '请先保留一张牌。');
      return;
    }
    if (match.kobayakawa === null || match.deck.length === 0) {
      this.error(match.id, player.userId, 'E_DECK', '牌堆已空。');
      return;
    }
    const old = match.kobayakawa;
    const next = match.deck.pop()!;
    match.discards.push({ byUserId: null, byName: null, value: old });
    match.kobayakawa = next;
    match.drawDone.add(player.userId);
    this.pushLog('draw', `${player.name} 将小早川从 ${old} 换成了 ${next}。`);
    this.touch();
    this.advanceDraw();
  }

  private advanceDraw(): void {
    const match = this.match!;
    const order = this.orderFromStart();
    const index = order.findIndex((player) => player.userId === match.turn);
    for (let step = 1; step <= order.length; step += 1) {
      const next = order[(index + step) % order.length]!;
      if (!match.drawDone.has(next.userId)) {
        match.turn = next.userId;
        this.touch();
        this.broadcast();
        return;
      }
    }
    this.startBetting();
  }

  private startBetting(): void {
    const match = this.match!;
    match.phase = 'betting';
    match.turn = match.startPlayerId;
    match.active.clear();
    match.betActed.clear();
    match.currentBet = 0;
    match.pendingDraw = null;
    for (const player of match.players) {
      player.bet = 0;
      player.state = 'pending';
    }
    this.pushLog('system', '下注阶段开始。');
    this.touch();
    this.broadcast();
  }

  private legalAdds(player: KbPlayer, currentBet: number): number[] {
    const maxAdditional = Math.min(BET_CAP - player.bet, player.chips);
    if (maxAdditional <= 0) return [];
    if (!this.canFold(player)) return [1];
    const adds: number[] = [];
    if (player.state === 'active') {
      const call = Math.max(0, currentBet - player.bet);
      if (call <= 0) {
        for (let amount = 1; amount <= maxAdditional; amount += 1) adds.push(amount);
      } else if (call <= maxAdditional) {
        adds.push(call);
        for (let amount = call + 1; amount <= maxAdditional; amount += 1) adds.push(amount);
      } else {
        adds.push(maxAdditional);
      }
      return adds;
    }
    if (currentBet <= 0) {
      for (let amount = 1; amount <= maxAdditional; amount += 1) adds.push(amount);
    } else if (currentBet <= maxAdditional) {
      for (let amount = currentBet; amount <= maxAdditional; amount += 1) adds.push(amount);
    } else {
      adds.push(maxAdditional);
    }
    return adds;
  }

  private canFold(player: KbPlayer): boolean {
    const match = this.match!;
    if (match.active.size > 0) return true;
    return match.players.some(
      (other) => other.userId !== player.userId && other.state !== 'folded',
    );
  }

  private handleBet(player: KbPlayer, amount: unknown): void {
    const match = this.match!;
    if (match.phase !== 'betting') {
      this.error(match.id, player.userId, 'E_PHASE', '现在不是下注阶段。');
      return;
    }
    if (player.state === 'folded') {
      this.error(match.id, player.userId, 'E_FOLDED', '你已经退出本轮。');
      return;
    }
    if (typeof amount !== 'number' || !Number.isInteger(amount)) {
      this.error(match.id, player.userId, 'E_BET', '下注数量必须是整数。');
      return;
    }
    const legal = this.legalAdds(player, match.currentBet);
    if (!legal.includes(amount)) {
      this.error(match.id, player.userId, 'E_BET', `不能下注 ${amount} 枚。`);
      return;
    }
    const entering = player.state !== 'active';
    player.chips -= amount;
    player.bet += amount;
    match.betActed.add(player.userId);
    if (entering) {
      player.state = 'active';
      match.active.add(player.userId);
      this.pushLog('bet', `${player.name} 参战，投入 ${amount} 枚。`);
    } else {
      this.pushLog('bet', `${player.name} 追加 ${amount} 枚。`);
    }
    if (player.bet > match.currentBet) {
      match.currentBet = player.bet;
      this.pushLog('bet', `当前最高下注：${match.currentBet} 枚。`);
    }
    this.touch();
    this.advanceBet();
  }

  private handleFold(player: KbPlayer): void {
    const match = this.match!;
    if (match.phase !== 'betting') {
      this.error(match.id, player.userId, 'E_PHASE', '现在不是下注阶段。');
      return;
    }
    if (player.state === 'folded') {
      this.error(match.id, player.userId, 'E_FOLDED', '你已经退出本轮。');
      return;
    }
    if (!this.canFold(player)) {
      this.error(match.id, player.userId, 'E_MUST_ENTER', '本轮无人参战，最后一名玩家必须参战。');
      return;
    }
    player.state = 'folded';
    match.active.delete(player.userId);
    match.betActed.add(player.userId);
    this.pushLog('bet', `${player.name} 退出本轮。`);
    this.touch();
    this.advanceBet();
  }

  private needsBetAction(player: KbPlayer): boolean {
    const match = this.match!;
    if (player.state === 'folded') return false;
    if (!match.betActed.has(player.userId)) return true;
    return player.state === 'active' && player.bet < match.currentBet && player.chips > 0;
  }

  private advanceBet(): void {
    const match = this.match!;
    const order = this.orderFromStart();
    const index = order.findIndex((player) => player.userId === match.turn);
    for (let step = 1; step <= order.length; step += 1) {
      const next = order[(index + step) % order.length]!;
      if (this.needsBetAction(next)) {
        match.turn = next.userId;
        this.touch();
        this.broadcast();
        return;
      }
    }
    this.endBetting();
  }

  private endBetting(): void {
    const match = this.match!;
    const fighters = this.orderFromStart().filter((player) => match.active.has(player.userId));
    const pot = this.pot();
    if (fighters.length === 0) {
      this.pushLog('system', '无人参战，本轮作废。');
      match.turn = null;
      this.touch();
      this.nextRound(match.startPlayerId ?? match.players[0]!.userId);
      return;
    }
    if (fighters.length === 1) {
      const winner = fighters[0]!;
      winner.chips += pot;
      match.lastRound = {
        round: match.round,
        kobayakawa: match.kobayakawa ?? 0,
        pot,
        winnerUserId: winner.userId,
        winnerName: winner.name,
        players: [],
        predictions: [],
      };
      match.turn = null;
      this.pushLog(
        'reveal',
        `${winner.name} 是唯一参战者，不亮牌直接赢得底池 ${pot} 枚。`,
      );
      this.touch();
      this.nextRound(winner.userId);
      return;
    }
    match.phase = 'prediction';
    match.predictionDone.clear();
    this.pushLog('system', '下注结束，退出者开始预测胜者。');
    this.advancePrediction();
  }

  private advancePrediction(): void {
    const match = this.match!;
    const order = this.orderFromStart();
    for (const player of order) {
      if (match.active.has(player.userId)) continue;
      if (match.predictionDone.has(player.userId)) continue;
      if (player.chips <= 0) continue;
      match.turn = player.userId;
      this.touch();
      this.broadcast();
      return;
    }
    this.resolveShowdown();
  }

  private handlePredict(player: KbPlayer, targetUserId: unknown, amount: unknown): void {
    const match = this.match!;
    if (match.phase !== 'prediction') {
      this.error(match.id, player.userId, 'E_PHASE', '现在不是预测阶段。');
      return;
    }
    if (match.active.has(player.userId)) {
      this.error(match.id, player.userId, 'E_PREDICT', '参战者不能预测。');
      return;
    }
    if (typeof targetUserId !== 'string' || !match.active.has(targetUserId)) {
      this.error(match.id, player.userId, 'E_TARGET', '只能预测本轮参战者。');
      return;
    }
    const max = Math.min(BET_CAP, player.chips);
    if (typeof amount !== 'number' || !Number.isInteger(amount) || amount < 1 || amount > max) {
      this.error(match.id, player.userId, 'E_PREDICT_BET', `预测下注必须在 1–${max} 枚之间。`);
      return;
    }
    player.chips -= amount;
    player.hasPredicted = true;
    match.predictions.push({ userId: player.userId, targetUserId, amount });
    match.predictionDone.add(player.userId);
    this.pushLog('predict', `${player.name} 完成了预测。`);
    this.touch();
    this.advancePrediction();
  }

  private resolveShowdown(): void {
    const match = this.match!;
    const order = this.orderFromStart();
    const fighters = order.filter((player) => match.active.has(player.userId));
    const kobayakawa = match.kobayakawa ?? 0;
    const lowest = Math.min(...fighters.map((player) => player.hand ?? 0));
    const scores = new Map<string, number>();
    for (const player of fighters) {
      const hand = player.hand ?? 0;
      scores.set(player.userId, hand === lowest ? hand + kobayakawa : hand);
    }
    const top = Math.max(...fighters.map((player) => scores.get(player.userId) ?? 0));
    const winner = fighters.find((player) => scores.get(player.userId) === top)!;
    const pot = this.pot();
    winner.chips += pot;

    const predictions: KbPredictionView[] = match.predictions.map((prediction) => {
      const predictor = this.player(prediction.userId);
      const target = this.player(prediction.targetUserId);
      const correct = prediction.targetUserId === winner.userId;
      if (predictor && correct) predictor.chips += prediction.amount * 2;
      return {
        userId: prediction.userId,
        name: predictor?.name ?? '?',
        targetUserId: prediction.targetUserId,
        targetName: target?.name ?? '?',
        amount: prediction.amount,
        correct,
      };
    });

    match.lastRound = {
      round: match.round,
      kobayakawa,
      pot,
      winnerUserId: winner.userId,
      winnerName: winner.name,
      players: fighters.map((player) => {
        const hand = player.hand ?? 0;
        return {
          userId: player.userId,
          name: player.name,
          hand,
          score: scores.get(player.userId) ?? hand,
          isLowest: hand === lowest,
          bet: player.bet,
        };
      }),
      predictions,
    };
    match.predictionsPublic = true;
    match.turn = null;

    this.pushLog('reveal', `第 ${match.round} 轮摊牌，小早川是 ${kobayakawa}。`);
    for (const entry of match.lastRound.players) {
      if (entry.isLowest) {
        this.pushLog(
          'reveal',
          `${entry.name}：${entry.hand} + 小早川 ${kobayakawa} = ${entry.score}。`,
        );
      } else {
        this.pushLog('reveal', `${entry.name}：${entry.hand}。`);
      }
    }
    this.pushLog('reveal', `${winner.name} 以 ${top} 点赢得底池 ${pot} 枚。`);
    for (const prediction of predictions) {
      this.pushLog(
        'predict',
        prediction.correct
          ? `${prediction.name} 预测 ${prediction.targetName} 获胜：猜中，获得 ${prediction.amount * 2} 枚。`
          : `${prediction.name} 预测 ${prediction.targetName} 获胜：猜错，损失 ${prediction.amount} 枚。`,
      );
    }
    this.touch();
    this.nextRound(winner.userId);
  }

  private nextRound(startPlayerId: string): void {
    const match = this.match!;
    if (match.round >= TOTAL_ROUNDS) {
      this.finishGame();
      return;
    }
    this.beginRound(startPlayerId, match.round + 1);
    this.broadcast();
  }

  private finishGame(): void {
    const match = this.match!;
    match.status = 'finished';
    match.phase = 'finished';
    match.turn = null;
    const top = Math.max(...match.players.map((player) => player.chips));
    const winners = match.players.filter((player) => player.chips === top);
    match.result = {
      winners: winners.map((player) => player.userId),
      reason: 'most_chips',
      rounds: TOTAL_ROUNDS,
      chips: match.players.map((player) => ({
        userId: player.userId,
        name: player.name,
        chips: player.chips,
      })),
    };
    this.pushLog(
      'reveal',
      `对局结束：${winners.map((player) => player.name).join('、')} 以 ${top} 枚筹码获胜。`,
    );
    this.touch();
    this.broadcast();
    this.send({ v: 1, t: 'result', matchId: match.id, result: match.result });
  }

  private pot(): number {
    return this.match!.players.reduce((sum, player) => sum + player.bet, 0);
  }

  private orderFromStart(): KbPlayer[] {
    const match = this.match!;
    const index = match.players.findIndex((player) => player.userId === match.startPlayerId);
    if (index < 0) return [...match.players];
    return [...match.players.slice(index), ...match.players.slice(0, index)];
  }

  private player(userId: string): KbPlayer | undefined {
    return this.match?.players.find((player) => player.userId === userId);
  }

  private predictionView(
    prediction: KbPrediction,
    includeCorrect: boolean,
  ): KbPredictionView {
    const match = this.match!;
    const predictor = this.player(prediction.userId);
    const target = this.player(prediction.targetUserId);
    const view: KbPredictionView = {
      userId: prediction.userId,
      name: predictor?.name ?? '?',
      targetUserId: prediction.targetUserId,
      targetName: target?.name ?? '?',
      amount: prediction.amount,
    };
    if (includeCorrect) {
      const last = match.lastRound?.predictions.find(
        (entry) => entry.userId === prediction.userId,
      );
      view.correct = last?.correct;
    }
    return view;
  }

  private viewFor(viewerId: string | null): KbView {
    const match = this.match!;
    const viewer = viewerId === null ? undefined : this.player(viewerId);
    const finished = match.status === 'finished';
    const players: KbPlayerView[] = match.players.map((player) => {
      const own = viewerId === player.userId;
      const visibleHand = viewerId === null || own || finished;
      const prediction = match.predictions.find((entry) => entry.userId === player.userId);
      const view: KbPlayerView = {
        userId: player.userId,
        name: player.name,
        seat: player.seat,
        chips: player.chips,
        bet: player.bet,
        state: player.state,
        hasPredicted: player.hasPredicted,
      };
      if (visibleHand && player.hand !== null) view.hand = player.hand;
      if (prediction && (own || match.predictionsPublic)) {
        view.prediction = {
          targetUserId: prediction.targetUserId,
          amount: prediction.amount,
        };
      }
      return view;
    });

    const options = this.optionsFor(viewerId);
    const yourPrediction =
      viewerId === null
        ? null
        : (() => {
            const prediction = match.predictions.find((entry) => entry.userId === viewerId);
            return prediction ? this.predictionView(prediction, match.predictionsPublic) : null;
          })();

    const turnPlayer = match.turn === null ? undefined : this.player(match.turn);
    const starter = match.startPlayerId === null ? undefined : this.player(match.startPlayerId);
    const view: KbView = {
      schema: 'kobayakawa-v1',
      status: match.status,
      phase: match.phase,
      round: match.round,
      totalRounds: TOTAL_ROUNDS,
      you: viewer ? { userId: viewer.userId, seat: viewer.seat } : null,
      youAreSpectator: viewerId === null,
      turn: match.turn,
      turnName: turnPlayer?.name ?? null,
      startPlayerId: match.startPlayerId,
      startPlayerName: starter?.name ?? null,
      players,
      kobayakawa: match.kobayakawa,
      deckCount: match.deck.length,
      discards: [...match.discards],
      pot: this.pot(),
      currentBet: match.currentBet,
      betCap: BET_CAP,
      drawn:
        match.pendingDraw && match.pendingDraw.userId === viewerId
          ? match.pendingDraw.value
          : null,
      yourPrediction,
      predictions: match.predictionsPublic
        ? match.predictions.map((prediction) => this.predictionView(prediction, true))
        : [],
      lastRound: match.lastRound,
      options,
      log: [...match.log],
    };
    if (match.result) view.result = match.result;
    return view;
  }

  private optionsFor(viewerId: string | null): KbOptions {
    const match = this.match!;
    const options = emptyOptions();
    if (viewerId === null || match.turn !== viewerId) return options;
    const player = this.player(viewerId);
    if (!player) return options;
    if (match.phase === 'draw') {
      if (match.pendingDraw?.userId === player.userId) {
        options.keep = true;
      } else {
        options.draw = match.deck.length > 0;
      }
      return options;
    }
    if (match.phase === 'betting') {
      options.bet.canFold = this.canFold(player);
      options.bet.amounts = this.legalAdds(player, match.currentBet);
      return options;
    }
    if (match.phase === 'prediction') {
      options.predict.targets = this.orderFromStart()
        .filter((entry) => match.active.has(entry.userId))
        .map((entry) => entry.userId);
      const max = Math.min(BET_CAP, player.chips);
      options.predict.amounts = Array.from({ length: Math.max(0, max) }, (_, index) => index + 1);
      return options;
    }
    return options;
  }

  private actionsFor(viewerId: string | null): unknown[] {
    const match = this.match;
    if (!match || viewerId === null || match.turn !== viewerId) return [];
    const player = this.player(viewerId);
    if (!player) return [];
    if (match.phase === 'draw') {
      if (match.pendingDraw?.userId === player.userId) {
        return [
          { type: 'keep', keep: 'hand', label: '保留原手牌' },
          { type: 'keep', keep: 'draw', label: '保留新牌' },
        ];
      }
      return [
        { type: 'draw', label: '抽一张牌' },
        { type: 'replace', label: '更换小早川' },
      ];
    }
    if (match.phase === 'betting') {
      const actions: unknown[] = [];
      if (this.canFold(player)) actions.push({ type: 'fold', label: '退出本轮' });
      for (const amount of this.legalAdds(player, match.currentBet)) {
        actions.push({
          type: 'bet',
          amount,
          label: `${player.state === 'active' ? '追加' : '投入'} ${amount} 枚`,
        });
      }
      return actions;
    }
    return [];
  }

  private broadcast(): void {
    const match = this.match;
    if (!match) return;
    const seq = match.seq;
    for (const player of match.players) {
      this.send({
        v: 1,
        t: 'view',
        matchId: match.id,
        to: `player:${player.userId}`,
        seq,
        view: this.viewFor(player.userId),
        actions: this.actionsFor(player.userId),
      });
    }
    this.send({
      v: 1,
      t: 'view',
      matchId: match.id,
      to: 'spectator',
      seq,
      view: this.viewFor(null),
      actions: [],
    });
  }

  private touch(): void {
    if (this.match) this.match.seq += 1;
  }

  private pushLog(kind: KbLogEntry['kind'], text: string): void {
    const match = this.match;
    if (!match) return;
    match.logId += 1;
    match.log.push({ id: match.logId, text, kind });
    if (match.log.length > MAX_LOG) match.log.splice(0, match.log.length - MAX_LOG);
  }

  private error(
    matchId: string,
    playerId: string | undefined,
    code: string,
    message: string,
  ): void {
    this.send({
      v: 1,
      t: 'error',
      matchId: matchId || undefined,
      playerId,
      code,
      message,
    });
  }
}
