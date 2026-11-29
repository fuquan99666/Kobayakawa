/**
 * Kobayakawa browser module. The worker hides opponents' hands; spectators
 * receive every hand but are muted by the game metadata.
 */

const draft = {
  targetUserId: null,
  amount: 0,
};

const STATUS = {
  waiting: '等待所有玩家准备',
  playing: '对局进行中',
  finished: '对局结束',
};

const PHASE = {
  waiting: '等待开局',
  draw: '抽牌阶段',
  betting: '下注阶段',
  prediction: '预测阶段',
  finished: '已结束',
};

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(text, cls, handler) {
  const node = el('button', cls, text);
  node.type = 'button';
  node.addEventListener('click', handler);
  return node;
}

function findPlayer(view, userId) {
  return view.players.find((player) => player.userId === userId) || null;
}

function playerName(view, userId) {
  return findPlayer(view, userId)?.name || userId;
}

function card(value, cls = '', mark) {
  const hidden = typeof value !== 'number';
  const node = el('div', `kb-card${cls ? ` ${cls}` : ''}${hidden ? ' kb-card--hidden' : ''}`);
  if (hidden) {
    node.appendChild(el('span', 'kb-card-value', '?'));
    node.appendChild(el('span', 'kb-card-mark', mark || '暗牌'));
    return node;
  }
  node.appendChild(el('span', 'kb-card-corner kb-card-corner--top', String(value)));
  node.appendChild(el('span', 'kb-card-value', String(value)));
  node.appendChild(el('span', 'kb-card-corner kb-card-corner--bottom', String(value)));
  if (mark) node.appendChild(el('span', 'kb-card-mark', mark));
  return node;
}

function chipLine(text) {
  const node = el('span', 'kb-chips');
  node.appendChild(el('span', 'kb-coin'));
  node.appendChild(el('span', '', text));
  return node;
}

function stateBadge(state) {
  if (state === 'active') return { text: '参战', cls: 'active' };
  if (state === 'folded') return { text: '已退出', cls: 'out' };
  return { text: '待行动', cls: '' };
}

function betLabel(view, player, amount) {
  const total = player.bet + amount;
  if (player.state !== 'active') {
    if (view.currentBet <= 0) return `参战 ${amount} 枚`;
    if (total < view.currentBet) return `全下 ${amount} 枚`;
    if (total === view.currentBet) return `跟注参战 ${amount} 枚`;
    return `加注至 ${total} 枚`;
  }
  if (total < view.currentBet) return `全下 ${amount} 枚`;
  if (total === view.currentBet) return `跟注 ${amount} 枚`;
  return `加注至 ${total} 枚`;
}

export function render(container, { view, onAction }) {
  container.replaceChildren();
  const root = el('div', 'kb-shell');
  if (!view || view.schema !== 'kobayakawa-v1') {
    root.appendChild(el('p', 'muted', '等待小早川视图…'));
    container.appendChild(root);
    return;
  }

  const myId = view.you?.userId ?? null;
  const playing = view.status === 'playing';
  const myTurn = playing && !!myId && view.turn === myId;
  const rerender = () => render(container, { view, onAction });
  if (!myTurn) {
    draft.targetUserId = null;
    draft.amount = 0;
  }

  root.appendChild(renderHeader(view, { myTurn }));
  root.appendChild(renderHint(view, { myId, myTurn, playing }));
  if (myId) root.appendChild(renderHero(view, { myId, myTurn, playing }));
  root.appendChild(renderBoard(view, { myId, playing }));
  if (myTurn) root.appendChild(renderControls(view, { onAction, rerender }));
  if (view.lastRound) root.appendChild(renderRoundResult(view));
  if (view.result) root.appendChild(renderFinalResult(view));
  root.appendChild(renderLog(view));
  container.appendChild(root);
}

function renderHeader(view, { myTurn }) {
  const header = el('div', 'kb-header');
  header.appendChild(el('span', 'kb-status', STATUS[view.status] || view.status));
  const round = view.round > 0 ? `第 ${view.round}/${view.totalRounds} 轮` : '等待开局';
  header.appendChild(el('span', 'kb-phase', `${round} · ${PHASE[view.phase] || view.phase}`));
  if (view.turnName) {
    header.appendChild(
      el('span', `kb-turn${myTurn ? ' mine' : ''}`, myTurn ? '轮到你行动' : `行动：${view.turnName}`),
    );
  }
  header.appendChild(el('span', 'kb-deck', `牌堆 ${view.deckCount} 张`));
  return header;
}

function renderHint(view, { myId, myTurn, playing }) {
  const hint = el('p', 'kb-hint');
  if (view.status === 'waiting') {
    hint.textContent = '等待所有玩家准备后开始。每人 10 枚筹码，每轮开始再获得 1 枚。';
  } else if (view.status === 'finished') {
    hint.textContent = '对局结束，所有手牌已公开。';
  } else if (!myId) {
    hint.textContent = '观战模式：你可以看到所有手牌，但不能发言。';
  } else if (myTurn && view.phase === 'draw') {
    hint.textContent =
      view.drawn !== null
        ? `你抽到了 ${view.drawn}，请选择保留哪一张。`
        : '轮到你抽牌：可以抽一张后二选一，或直接更换小早川。';
  } else if (myTurn && view.phase === 'betting') {
    const me = findPlayer(view, myId);
    hint.textContent =
      me?.state === 'active'
        ? `轮到你下注。当前最高 ${view.currentBet} 枚，本轮最多投入 ${view.betCap} 枚。`
        : `轮到你决定是否参战。当前最高 ${view.currentBet} 枚，底池 ${view.pot} 枚。`;
  } else if (myTurn && view.phase === 'prediction') {
    hint.textContent = '你已退出本轮，请预测胜者（1–3 枚），预测在摊牌前保密。';
  } else if (playing) {
    hint.textContent = `等待 ${view.turnName || '其他玩家'} 行动。`;
  } else {
    hint.textContent = '';
  }
  return hint;
}

function renderHero(view, { myId, myTurn, playing }) {
  const me = findPlayer(view, myId);
  const heroClass = `kb-hero${myTurn ? ' taking-turn' : ''}`;
  const hero = el('section', heroClass);

  const cards = el('div', 'kb-mycard');
  cards.appendChild(el('span', 'kb-mycard-label', '你的手牌'));
  cards.appendChild(card(me?.hand, 'kb-card--lg'));
  hero.appendChild(cards);

  const info = el('div', 'kb-hero-info');
  const head = el('div', 'kb-hero-head');
  head.appendChild(el('span', 'kb-hero-name', me?.name || '你'));
  head.appendChild(el('span', 'kb-badge me', '你'));
  if (playing && me?.state && me.state !== 'pending') {
    const badge = stateBadge(me.state);
    head.appendChild(el('span', `kb-badge ${badge.cls}`, badge.text));
  }
  if (me?.hasPredicted) head.appendChild(el('span', 'kb-badge predict', '已预测'));
  if (me?.prediction) {
    head.appendChild(
      el(
        'span',
        'kb-badge predict',
        `预测 ${playerName(view, me.prediction.targetUserId)} / ${me.prediction.amount}`,
      ),
    );
  }
  info.appendChild(head);

  const stats = el('div', 'kb-hero-stats');
  const chips = el('span', 'kb-stat');
  chips.appendChild(el('span', 'kb-stat-label', '筹码'));
  chips.appendChild(chipLine(String(me?.chips ?? 0)));
  stats.appendChild(chips);
  const bet = el('span', 'kb-stat');
  bet.appendChild(el('span', 'kb-stat-label', '本轮投入'));
  bet.appendChild(el('span', 'kb-stat-value', `${me?.bet ?? 0} 枚`));
  stats.appendChild(bet);
  if (typeof me?.hand === 'number') {
    const hand = el('span', 'kb-stat');
    hand.appendChild(el('span', 'kb-stat-label', '手牌点数'));
    hand.appendChild(el('span', 'kb-stat-value', String(me.hand)));
    stats.appendChild(hand);
  }
  info.appendChild(stats);

  const note = el('p', 'kb-hero-note');
  if (!playing) {
    note.textContent = '准备阶段：开局后这里会立即显示你摸到的牌。';
  } else if (view.phase === 'prediction' && me?.state === 'folded') {
    note.textContent = '你已退出本轮，押注猜中胜者可以拿回 2 倍。';
  } else {
    note.textContent = '小早川会加到参战者中点数最小的手牌上，最大牌不一定稳赢。';
  }
  info.appendChild(note);
  hero.appendChild(info);
  return hero;
}

function renderBoard(view, { myId, playing }) {
  const board = el('section', 'kb-board');

  const koba = el('div', 'kb-koba');
  koba.appendChild(el('span', 'kb-koba-title', '公共牌 · 小早川'));
  const row = el('div', 'kb-koba-row');
  row.appendChild(card(view.kobayakawa, 'kb-card--lg koba-card', '小早川'));

  const pot = el('div', 'kb-pot');
  pot.appendChild(el('span', 'kb-pot-label', '底池'));
  const potValue = el('div', 'kb-pot-value');
  potValue.appendChild(el('span', 'kb-pot-number', String(view.pot)));
  potValue.appendChild(el('span', 'kb-pot-unit', '枚'));
  pot.appendChild(potValue);
  pot.appendChild(el('span', 'kb-pot-sub', `最高下注 ${view.currentBet} 枚`));
  pot.appendChild(el('span', 'kb-pot-sub', `起始玩家 ${view.startPlayerName || '—'}`));
  row.appendChild(pot);
  koba.appendChild(row);
  board.appendChild(koba);

  const seats = el('div', 'kb-seats');
  for (const player of view.players) {
    if (myId && player.userId === myId) continue;
    seats.appendChild(renderSeat(view, player, { playing }));
  }
  board.appendChild(seats);

  const discards = el('div', 'kb-discards');
  discards.appendChild(el('span', 'kb-discards-label', '弃牌区'));
  if (!view.discards.length) {
    discards.appendChild(el('span', 'muted', '暂无'));
  } else {
    for (const entry of view.discards.slice(-12)) {
      discards.appendChild(
        el(
          'span',
          `kb-discard${entry.byUserId ? '' : ' old-koba'}`,
          `${entry.byName || '旧小早川'}：${entry.value}`,
        ),
      );
    }
  }
  board.appendChild(discards);
  return board;
}

function renderSeat(view, player, { playing }) {
  const badge = stateBadge(player.state);
  const turn = playing && view.turn === player.userId;
  const seat = el(
    'div',
    `kb-seat${turn ? ' active' : ''}${player.state === 'folded' ? ' folded' : ''}`,
  );
  const head = el('div', 'kb-seat-head');
  head.appendChild(el('span', 'kb-name', player.name));
  if (turn) head.appendChild(el('span', 'kb-badge turn', '行动中'));
  if (player.state !== 'pending') {
    head.appendChild(el('span', `kb-badge ${badge.cls}`, badge.text));
  }
  if (player.hasPredicted) head.appendChild(el('span', 'kb-badge predict', '已预测'));
  if (player.prediction) {
    head.appendChild(
      el(
        'span',
        'kb-badge predict',
        `预测 ${playerName(view, player.prediction.targetUserId)} / ${player.prediction.amount}`,
      ),
    );
  }
  seat.appendChild(head);

  const body = el('div', 'kb-seat-body');
  body.appendChild(card(player.hand, player.state === 'folded' ? 'folded' : ''));
  const meta = el('div', 'kb-seat-meta');
  meta.appendChild(chipLine(`${player.chips} 枚`));
  meta.appendChild(
    el('span', 'kb-bet', player.bet > 0 ? `已投入 ${player.bet} 枚` : '本轮未投入'),
  );
  body.appendChild(meta);
  seat.appendChild(body);
  return seat;
}

function renderControls(view, { onAction, rerender }) {
  if (view.phase === 'draw') return renderDrawControls(view, { onAction });
  if (view.phase === 'betting') return renderBetControls(view, { onAction });
  if (view.phase === 'prediction') {
    return renderPredictControls(view, { onAction, rerender });
  }
  return el('div', 'kb-controls');
}

function controlsHead(title, step) {
  const head = el('div', 'kb-controls-head');
  head.appendChild(el('h3', '', title));
  if (step) head.appendChild(el('span', 'kb-step', step));
  return head;
}

function renderDrawControls(view, { onAction }) {
  const panel = el('div', 'kb-controls');
  if (view.options.keep) {
    panel.appendChild(controlsHead('选择保留的牌', '二选一'));
    const me = findPlayer(view, view.you.userId);
    const row = el('div', 'kb-draw-choice');
    const handSide = el('div', 'kb-draw-card');
    handSide.appendChild(el('span', 'kb-draw-label', '原手牌'));
    handSide.appendChild(card(me?.hand, 'kb-card--lg'));
    row.appendChild(handSide);
    row.appendChild(el('span', 'kb-draw-arrow', 'VS'));
    const drawnSide = el('div', 'kb-draw-card drawn');
    drawnSide.appendChild(el('span', 'kb-draw-label', '新抽到'));
    drawnSide.appendChild(card(view.drawn, 'kb-card--lg'));
    row.appendChild(drawnSide);
    panel.appendChild(row);

    const buttons = el('div', 'kb-button-row');
    buttons.appendChild(
      button('保留原手牌', 'kb-button', () => onAction({ type: 'keep', keep: 'hand' })),
    );
    buttons.appendChild(
      button('保留新牌', 'kb-button primary', () => onAction({ type: 'keep', keep: 'draw' })),
    );
    panel.appendChild(buttons);
    return panel;
  }

  panel.appendChild(controlsHead('抽牌阶段', '第 1 步'));
  panel.appendChild(
    el('p', 'muted', '抽一张牌后二选一，或者直接翻开牌堆顶替换公共小早川。'),
  );
  const buttons = el('div', 'kb-button-row');
  buttons.appendChild(
    button('抽一张牌', 'kb-button primary', () => onAction({ type: 'draw' })),
  );
  buttons.appendChild(
    button('更换小早川', 'kb-button', () => onAction({ type: 'replace' })),
  );
  panel.appendChild(buttons);
  return panel;
}

function renderBetControls(view, { onAction }) {
  const me = findPlayer(view, view.you.userId);
  const panel = el('div', 'kb-controls');
  panel.appendChild(controlsHead('下注阶段', '第 2 步'));
  const summary = el('div', 'kb-bet-summary');
  const chips = el('span', 'kb-stat');
  chips.appendChild(el('span', 'kb-stat-label', '你的筹码'));
  chips.appendChild(chipLine(String(me?.chips ?? 0)));
  summary.appendChild(chips);
  const bet = el('span', 'kb-stat');
  bet.appendChild(el('span', 'kb-stat-label', '本轮已投入'));
  bet.appendChild(el('span', 'kb-stat-value', `${me?.bet ?? 0} 枚`));
  summary.appendChild(bet);
  const cap = el('span', 'kb-stat');
  cap.appendChild(el('span', 'kb-stat-label', '单轮上限'));
  cap.appendChild(el('span', 'kb-stat-value', `${view.betCap} 枚`));
  summary.appendChild(cap);
  panel.appendChild(summary);

  const buttons = el('div', 'kb-button-row');
  if (view.options.bet.canFold) {
    buttons.appendChild(
      button('退出本轮', 'kb-button danger', () => onAction({ type: 'fold' })),
    );
  } else {
    panel.appendChild(el('p', 'kb-warning', '本轮无人参战：你是最后一名玩家，必须参战。'));
  }
  for (const amount of view.options.bet.amounts) {
    buttons.appendChild(
      button(betLabel(view, me, amount), 'kb-button', () =>
        onAction({ type: 'bet', amount }),
      ),
    );
  }
  panel.appendChild(buttons);
  return panel;
}

function renderPredictControls(view, { onAction, rerender }) {
  const targets = view.options.predict.targets;
  const amounts = view.options.predict.amounts;
  if (!targets.length || !amounts.length) {
    return el('p', 'muted', '当前没有可用的预测。');
  }
  if (!draft.targetUserId || !targets.includes(draft.targetUserId)) {
    draft.targetUserId = targets[0];
  }
  if (!amounts.includes(draft.amount)) draft.amount = amounts[0];

  const panel = el('div', 'kb-controls');
  panel.appendChild(controlsHead('预测胜者', '第 3 步'));
  panel.appendChild(
    el('p', 'muted', '你已退出本轮。预测在摊牌前保密；猜中返还 2 倍，猜错失去下注。'),
  );
  const targetRow = el('div', 'kb-button-row');
  for (const targetId of targets) {
    const selected = targetId === draft.targetUserId;
    targetRow.appendChild(
      button(
        `${playerName(view, targetId)}${selected ? ' ✓' : ''}`,
        `kb-button${selected ? ' primary' : ''}`,
        () => {
          draft.targetUserId = targetId;
          rerender();
        },
      ),
    );
  }
  panel.appendChild(targetRow);

  const amountRow = el('div', 'kb-button-row');
  for (const amount of amounts) {
    const selected = amount === draft.amount;
    amountRow.appendChild(
      button(`${amount} 枚${selected ? ' ✓' : ''}`, `kb-button${selected ? ' primary' : ''}`, () => {
        draft.amount = amount;
        rerender();
      }),
    );
  }
  panel.appendChild(amountRow);

  const confirm = el('div', 'kb-button-row');
  confirm.appendChild(
    button(
      `确认预测 ${playerName(view, draft.targetUserId)} 获胜（${draft.amount} 枚）`,
      'kb-button primary wide',
      () => {
        onAction({
          type: 'predict',
          targetUserId: draft.targetUserId,
          amount: draft.amount,
        });
        draft.targetUserId = null;
        draft.amount = 0;
      },
    ),
  );
  panel.appendChild(confirm);
  return panel;
}

function renderRoundResult(view) {
  const record = view.lastRound;
  const box = el('div', 'kb-result kb-round-result');
  const title = record.winnerName
    ? `第 ${record.round} 轮：${record.winnerName} 赢得底池 ${record.pot} 枚`
    : `第 ${record.round} 轮结果`;
  box.appendChild(el('strong', '', title));
  box.appendChild(el('span', 'muted', `小早川 ${record.kobayakawa}`));
  if (!record.players.length) {
    box.appendChild(el('p', 'muted', '唯一参战者，未亮牌。'));
  } else {
    const rows = el('div', 'kb-result-rows');
    for (const entry of record.players) {
      const winner = entry.userId === record.winnerUserId;
      const row = el('div', `kb-result-row${winner ? ' winner' : ''}`);
      row.appendChild(el('span', 'kb-result-name', entry.name));
      row.appendChild(card(entry.hand));
      row.appendChild(
        el(
          'span',
          'kb-result-score',
          entry.isLowest ? `${entry.hand} + 小早川 = ${entry.score}` : `${entry.score} 点`,
        ),
      );
      row.appendChild(el('span', 'muted', `投入 ${entry.bet} 枚`));
      rows.appendChild(row);
    }
    box.appendChild(rows);
  }
  if (record.predictions.length) {
    const list = el('div', 'kb-predictions');
    for (const prediction of record.predictions) {
      list.appendChild(
        el(
          'span',
          `kb-prediction${prediction.correct ? ' correct' : ' wrong'}`,
          `${prediction.name} → ${prediction.targetName}（${prediction.amount} 枚）：${prediction.correct ? '猜中 +' + prediction.amount : '猜错 -' + prediction.amount}`,
        ),
      );
    }
    box.appendChild(list);
  }
  return box;
}

function renderFinalResult(view) {
  const result = view.result;
  const box = el('div', 'kb-result kb-final-result');
  const winners = result.winners.map((userId) => playerName(view, userId)).join('、');
  const banner = el('div', 'kb-winner-banner');
  banner.appendChild(el('span', 'kb-winner-crown', '♛'));
  banner.appendChild(el('strong', '', winners ? `${winners} 获胜` : '本局无人获胜'));
  banner.appendChild(el('span', 'muted', `共 ${result.rounds} 轮`));
  box.appendChild(banner);
  const rows = el('div', 'kb-final-rows');
  const chips = [...result.chips].sort((a, b) => b.chips - a.chips);
  for (const entry of chips) {
    const row = el(
      'div',
      `kb-final-row${result.winners.includes(entry.userId) ? ' winner' : ''}`,
    );
    row.appendChild(el('span', 'kb-result-name', entry.name));
    row.appendChild(el('span', 'kb-final-chips', `${entry.chips} 枚`));
    rows.appendChild(row);
  }
  box.appendChild(rows);
  return box;
}

function renderLog(view) {
  const panel = el('div', 'kb-log');
  panel.appendChild(el('h3', '', '记录'));
  const list = el('div', 'kb-log-list');
  for (const entry of view.log.slice(-40).reverse()) {
    list.appendChild(el('div', `kb-log-line ${entry.kind}`, entry.text));
  }
  panel.appendChild(list);
  return panel;
}
