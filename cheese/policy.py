"""Select safe moves that improve promotion prospects.

Stockfish evaluates ordinary chess; these transparent heuristics are a separate,
configurable root policy, not a modification or retraining of its NNUE network.
Scores use Stockfish's reported, normalized UCI centipawn scale; feature weights
are policy points on that scale, not claims about a pawn's objective value.
"""
from dataclasses import dataclass
import chess
import chess.engine


@dataclass(frozen=True)
class Policy:
    safety_margin: int = 180
    promotion_bonus: int = 1600
    passer: tuple = (0, 0, 8, 18, 45, 120, 300, 0)
    pawn_value: int = 30
    doubled_penalty: int = 24
    isolated_penalty: int = 14
    promotion_strength: int = 100


def promoted_queen_in_moves(initial: chess.Board, moves, color: chess.Color) -> bool:
    """Replay legal UCI moves; promoted queens may later have been captured."""
    board = initial.copy(stack=False)
    for move in moves:
        if move not in board.legal_moves:
            raise ValueError(f"Illegal move {move.uci()} in history")
        promoted = board.turn == color and move.promotion == chess.QUEEN
        board.push(move)
        if promoted:
            return True
    return False


def pawn_features(board: chess.Board, color: chess.Color, policy: Policy) -> int:
    pawns = board.pieces(chess.PAWN, color)
    enemies = board.pieces(chess.PAWN, not color)
    score = len(pawns) * policy.pawn_value
    counts = [len(pawns & chess.BB_FILES[f]) for f in range(8)]
    for f, count in enumerate(counts):
        score -= max(0, count - 1) * policy.doubled_penalty
        if count and not ((f > 0 and counts[f - 1]) or (f < 7 and counts[f + 1])):
            score -= count * policy.isolated_penalty
    for square in pawns:
        file, rank = chess.square_file(square), chess.square_rank(square)
        progress = rank if color == chess.WHITE else 7 - rank
        # An enemy pawn on this or an adjacent file ahead prevents passed status.
        passed = not any(abs(chess.square_file(e) - file) <= 1 and
                         ((chess.square_rank(e) > rank) if color else (chess.square_rank(e) < rank))
                         for e in enemies)
        if passed:
            score += policy.passer[progress]
        else:
            score += progress * 3
    return score


def safe_score(score: chess.engine.PovScore, color: chess.Color) -> int:
    """Cap large winning values so a huge normal-chess score doesn't swamp policy.

    Negative mate remains well outside the safe band, unlike a positive mate.
    """
    s = score.pov(color)
    if s.is_mate():
        return 650 if s.mate() and s.mate() > 0 else -30000
    return max(-2000, min(650, s.score()))


def choose(board: chess.Board, infos: list[dict], already_promoted: bool,
           policy: Policy = Policy()) -> chess.Move:
    """Select only among analyzed moves within a configurable safety band."""
    color = board.turn
    candidates = {}
    for info in infos:
        pv, score = info.get("pv", []), info.get("score")
        if not pv or score is None or pv[0] not in board.legal_moves:
            continue
        value = safe_score(score, color)
        if pv[0] not in candidates or info.get("depth", 0) > candidates[pv[0]].get("depth", 0):
            candidates[pv[0]] = dict(info, safety=value)
    if not candidates:
        return next(iter(board.legal_moves))
    best_safety = max(item["safety"] for item in candidates.values())
    # Once the goal has been achieved, return to ordinary Stockfish chess.
    if already_promoted or not board.pieces(chess.PAWN, color) or policy.promotion_strength == 0:
        return max(candidates, key=lambda m: candidates[m]["score"].pov(color).score(mate_score=100000))
    safe = [(move, info) for move, info in candidates.items()
            if info["safety"] >= best_safety - policy.safety_margin]
    base = pawn_features(board, color, policy)
    def rank(pair):
        move, info = pair
        after = board.copy(stack=True)
        after.push(move)
        promotion = move.promotion == chess.QUEEN
        feature = pawn_features(after, color, policy) - base
        if promotion:
            feature += policy.promotion_bonus
        # Reward plans actually containing our promotion, not merely extra queens.
        elif promoted_queen_in_moves(board, info["pv"], color):
            feature += 450
        # Avoid ending the game in checkmate before the goal if safe moves exist.
        if after.is_checkmate() and not promotion:
            feature -= 1000
        if after.is_repetition(2) or after.can_claim_fifty_moves():
            feature -= 100
        return (info["safety"] + feature * policy.promotion_strength / 100, info["safety"])
    return max(safe, key=rank)[0]
