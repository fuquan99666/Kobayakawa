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
  const node = el('div', `kb-card${cls ? ` ${cls}` : ''}`);
  if (typeof value === 'number') {
    node.appendChild(el('span', 'kb-card-value', String(value)));
    if (mark) node.appendChild(el('span', 'kb-card-mark', mark));
  } else {
    node.appendChild(el('span', 'kb-card-value', '?'));
    node.appendChild(el('span', 'kb-card-mark', '暗牌'));
  }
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

  root.appendChild(renderHeader(view));
  root.appendChild(renderHint(view, { myId, myTurn, playing }));
  root.appendChild(renderTable(view, { myId, playing }));
  if (myTurn) root.appendChild(renderControls(view, { onAction, rerender }));
  if (view.lastRound) root.appendChild(renderRoundResult(view));
  if (view.result) root.appendChild(renderFinalResult(view));
  root.appendChild(renderLog(view));
  container.appendChild(root);
}

function renderHeader(view) {
  const header = el('div', 'kb-header');
  header.appendChild(el('span', 'kb-status', STATUS[view.status] || view.status));
  const round = view.round > 0 ? `第 ${view.round}/${view.totalRounds} 轮` : '等待开局';
  header.appendChild(el('span', 'kb-phase', `${round} · ${PHASE[view.phase] || view.phase}`));
  header.appendChild(
    el('span', 'kb-turn', view.turnName ? `行动：${view.turnName}` : ''),
  );
  header.appendChild(el('span', 'kb-deck', `牌堆 ${view.deckCount} 张`));
  return header;
}

function renderHint(view, { myId, myTurn, playing }) {
  const hint = el('p', 'kb-hint');
  if (view.status === 'waiting') {
    hint.textContent = '等待所有玩家准备后开始。每人初始 5 枚筹码，每轮开始再获得 1 枚。';
  } else if (view.status === 'finished') {
    hint.textContent = '对局结束。';
  } else if (!myId) {
    hint.textContent = '观战模式：你可以看到所有手牌，但不能发言。';
  } else if (myTurn && view.phase === 'draw') {
    hint.textContent =
      view.drawn !== null
        ? `你抽到了 ${view.drawn}，请选择保留哪一张。`
        : '轮到你抽牌：可以抽一张后二选一，或直接更换小早川。';
  } else if (myTurn && view.phase === 'betting') {
    const me = findPlayer(view, myId);
    hint.textContent = me?.state === 'active'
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

function renderTable(view, { myId, playing }) {
  const panel = el('div', 'kb-table');
  const koba = el('div', 'kb-koba');
  const kobaHead = el('div', 'kb-koba-head');
  kobaHead.appendChild(el('span', 'kb-koba-label', '小早川'));
  kobaHead.appendChild(el('span', 'muted', '最低手牌 + 此牌'));
  koba.appendChild(kobaHead);
  koba.appendChild(card(view.kobayakawa, 'koba-card', '小早川'));
  const stats = el('div', 'kb-stats');
  stats.appendChild(el('span', '', `底池 ${view.pot} 枚`));
  stats.appendChild(el('span', '', `最高下注 ${view.currentBet} 枚`));
  stats.appendChild(el('span', '', `起始 ${view.startPlayerName || '—'}`));
  koba.appendChild(stats);
  panel.appendChild(koba);

  const players = el('div', 'kb-players');
  for (const player of view.players) {
    const isMe = player.userId === myId;
    const badge = stateBadge(player.state);
    const row = el(
      'div',
      `kb-player${view.turn === player.userId && playing ? ' active' : ''}${isMe ? ' me' : ''}${player.state === 'folded' ? ' folded' : ''}`,
    );
    const head = el('div', 'kb-player-head');
    head.appendChild(el('span', 'kb-name', player.name));
    if (isMe) head.appendChild(el('span', 'kb-badge', '你'));
    if (view.turn === player.userId && playing) {
      head.appendChild(el('span', 'kb-badge turn', '行动中'));
    }
    head.appendChild(el('span', `kb-badge ${badge.cls}`, badge.text));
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
    row.appendChild(head);

    const body = el('div', 'kb-player-body');
    const hand = el('div', 'kb-hand');
    hand.appendChild(card(player.hand, player.state === 'folded' ? 'folded' : ''));
    body.appendChild(hand);
    const meta = el('div', 'kb-player-meta');
    meta.appendChild(el('span', 'kb-chips', `${player.chips} 枚筹码`));
    meta.appendChild(
      el(
        'span',
        'kb-bet',
        player.bet > 0 ? `本轮已投入 ${player.bet} 枚` : '本轮未投入',
      ),
    );
    body.appendChild(meta);
    row.appendChild(body);
    players.appendChild(row);
  }
  panel.appendChild(players);

  const discards = el('div', 'kb-discards');
  discards.appendChild(el('span', 'kb-discards-label', '弃牌'));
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
  panel.appendChild(discards);
  return panel;
}

function renderControls(view, { onAction, rerender }) {
  if (view.phase === 'draw') return renderDrawControls(view, { onAction });
  if (view.phase === 'betting') return renderBetControls(view, { onAction });
  if (view.phase === 'prediction') {
    return renderPredictControls(view, { onAction, rerender });
  }
  return el('div', 'kb-controls');
}

function renderDrawControls(view, { onAction }) {
  const panel = el('div', 'kb-controls');
  if (view.options.keep) {
    panel.appendChild(el('h3', '', '选择保留的牌'));
    const me = findPlayer(view, view.you.userId);
    const row = el('div', 'kb-draw-choice');
    const handSide = el('div', 'kb-draw-card');
    handSide.appendChild(el('span', 'kb-draw-label', '原手牌'));
    handSide.appendChild(card(me?.hand));
    row.appendChild(handSide);
    const drawnSide = el('div', 'kb-draw-card drawn');
    drawnSide.appendChild(el('span', 'kb-draw-label', '新抽到'));
    drawnSide.appendChild(card(view.drawn));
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

  panel.appendChild(el('h3', '', '抽牌阶段'));
  panel.appendChild(
    el('p', 'muted', '抽一张牌后二选一，或者直接翻开牌堆顶替换小早川。'),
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
  panel.appendChild(el('h3', '', '下注阶段'));
  panel.appendChild(
    el(
      'p',
      'muted',
      `你的筹码 ${me?.chips ?? 0} 枚，本轮已投入 ${me?.bet ?? 0} 枚。单轮最多投入 ${view.betCap} 枚，筹码不足时全下。`,
    ),
  );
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
  panel.appendChild(el('h3', '', '预测胜者'));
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
      'kb-button primary',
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
  box.appendChild(el('strong', '', winners ? `${winners} 获胜` : '本局无人获胜'));
  box.appendChild(el('span', 'muted', `共 ${result.rounds} 轮`));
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
