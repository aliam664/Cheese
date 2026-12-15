"""Reproducible end-to-end UCI games against uniformly random legal moves."""
import argparse
import concurrent.futures
import json
import os
import random
import sys
from datetime import datetime, timezone
from pathlib import Path

import chess
import chess.engine
import chess.pgn

ROOT = Path(__file__).resolve().parents[1]


def game(number, args):
    rng = random.Random(args.seed + number)
    board = chess.Board()
    color = chess.WHITE if number % 2 == 0 else chess.BLACK
    env = os.environ.copy()
    env["CHEESE_STOCKFISH"] = str(Path(args.stockfish).resolve())
    process = chess.engine.SimpleEngine.popen_uci([sys.executable, "-u", str(ROOT / "cheese_uci.py")], env=env, timeout=30)
    process.configure({"SafetyMargin": args.safety, "PromotionStrength": args.strength})
    opponent = None
    if args.opponent_stockfish:
        opponent = chess.engine.SimpleEngine.popen_uci([os.environ.get("CHEESE_NODE", "node"), str(Path(args.opponent_stockfish).resolve())], timeout=30)
        opponent.configure({"Skill Level": args.opponent_skill, "Threads": 1, "Hash": 16})
    first = None
    record = chess.pgn.Game()
    record.headers.update({"Event": "Cheese vs random", "White": "Cheese" if color else ("Stockfish-limited" if opponent else "Random"), "Black": ("Stockfish-limited" if opponent else "Random") if color else "Cheese", "Round": str(number + 1), "Seed": str(args.seed + number)})
    node = record
    try:
        while not board.is_game_over(claim_draw=True) and board.ply() < args.max_plies:
            if board.turn == color:
                result = process.play(board, chess.engine.Limit(time=args.movetime))
                move = result.move
                if move not in board.legal_moves:
                    raise RuntimeError(f"illegal bestmove {move} at {board.fen()}")
                if move.promotion == chess.QUEEN and first is None:
                    first = board.fullmove_number
            else:
                move = opponent.play(board, chess.engine.Limit(time=args.opponent_movetime)).move if opponent else rng.choice(list(board.legal_moves))
            board.push(move)
            node = node.add_variation(move)
        outcome = board.outcome(claim_draw=True)
        result = outcome.result() if outcome else "*"
        record.headers["Result"] = result
        return {"game": number + 1, "seed": args.seed + number, "color": "white" if color else "black",
                "promoted": first is not None, "promotion_move": first, "result": result,
                "outcome": outcome.termination.name if outcome else "UNRESOLVED_PLY_LIMIT",
                "plies": board.ply(), "pgn": str(record)}
    finally:
        process.quit()
        if opponent:
            opponent.quit()


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--stockfish", required=True)
    p.add_argument("--opponent-stockfish", help="Optional Stockfish.js backend for an engine opponent")
    p.add_argument("--opponent-skill", type=int, default=0)
    p.add_argument("--opponent-movetime", type=float, default=.04)
    p.add_argument("--games", type=int, default=10)
    p.add_argument("--seed", type=int, default=400)
    p.add_argument("--movetime", type=float, default=.08, help="seconds per Cheese move")
    p.add_argument("--safety", type=int, default=180)
    p.add_argument("--strength", type=int, default=100)
    p.add_argument("--max-plies", type=int, default=300)
    p.add_argument("--workers", type=int, default=2)
    p.add_argument("--output", default="results/latest.json")
    args = p.parse_args()
    with concurrent.futures.ThreadPoolExecutor(max_workers=args.workers) as executor:
        futures = [executor.submit(game, i, args) for i in range(args.games)]
        rows = []
        for future in concurrent.futures.as_completed(futures):
            row = future.result()
            print(f"Game {row['game']:2d}: {row['color']:5s} promoted={row['promoted']} move={row['promotion_move']} result={row['result']} ({row['plies']} plies)", flush=True)
            rows.append(row)
    rows.sort(key=lambda r: r['game'])
    out = Path(args.output)
    out.parent.mkdir(parents=True, exist_ok=True)
    pgn = out.with_suffix('.pgn')
    pgn.write_text('\n\n'.join(r.pop('pgn') for r in rows) + '\n', encoding='utf-8')
    data = {"date_utc": datetime.now(timezone.utc).isoformat(), "settings": vars(args), "rows": rows}
    out.write_text(json.dumps(data, indent=2) + '\n', encoding='utf-8')
    print(f"Promoted {sum(r['promoted'] for r in rows)}/{len(rows)}; results: {out}, {pgn}")


if __name__ == '__main__':
    main()
