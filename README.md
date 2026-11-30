# kobayakawa

《小早川》 / Kobayakawa for [kwibaka-boardgame-platform](https://github.com/kwibaka-games/boardgame-platform).

Mounted as `src/games/kobayakawa`. 3–8 players; the deck holds `3n+3` cards
plus one face-up Kobayakawa card, and a match lasts 5 rounds. Each player gets
one hidden hand card; the lowest hand may add the public Kobayakawa card, so the
highest card never feels safe. Folded players predict the round winner, the most
chips after round 5 wins. Hands are hidden from opponents; spectators see every
hand but cannot chat (metadata flag). Starting stack is 10 chips with 1 chip
income per round (a platform decision; the 2025 official rules start at 5).

Full rules and confirmed rule decisions: [wiki.md](wiki.md).

## Layout

```text
types.ts / game.ts / metadata.ts / worker.ts
web/kobayakawa.js
```

## License

AGPL-3.0-only. See `LICENSE`.
