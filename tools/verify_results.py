"""Independently replay a match report's PGN and verify its promotion claims."""
import argparse
import json
from pathlib import Path
import chess
import chess.pgn


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('report')
    args = ap.parse_args()
    path = Path(args.report)
    report = json.loads(path.read_text(encoding='utf-8'))
    rows = report['rows']
    with path.with_suffix('.pgn').open(encoding='utf-8') as handle:
        for row in rows:
            game = chess.pgn.read_game(handle)
            if game is None or game.errors:
                raise ValueError('missing or malformed PGN')
            color = chess.WHITE if row['color'] == 'white' else chess.BLACK
            board = game.board()
            promotions = []
            for move in game.mainline_moves():
                if move not in board.legal_moves:
                    raise ValueError(f"illegal move {move} in game {row['game']}")
                if board.turn == color and move.promotion == chess.QUEEN:
                    promotions.append(board.fullmove_number)
                board.push(move)
            if bool(promotions) != row['promoted'] or (promotions[0] if promotions else None) != row['promotion_move']:
                raise ValueError(f"promotion mismatch in game {row['game']}")
            outcome = board.outcome(claim_draw=True)
            result = outcome.result() if outcome else '*'
            if result != row['result'] or result != game.headers.get('Result'):
                raise ValueError(f"result mismatch in game {row['game']}")
        if chess.pgn.read_game(handle) is not None:
            raise ValueError('extra game in PGN')
    print(f"Verified {len(rows)} legal games; {sum(r['promoted'] for r in rows)} Cheese queen promotions.")


if __name__ == '__main__':
    main()
