import chess
import chess.engine
import pytest
from cheese.policy import Policy, choose, pawn_features, promoted_queen_in_moves


def info(move, cp, color=chess.WHITE, depth=8):
    return {"pv": [chess.Move.from_uci(move)], "score": chess.engine.PovScore(chess.engine.Cp(cp), color), "depth": depth}


def test_history_counts_our_queen_promotion_not_opponent():
    board = chess.Board("8/P6k/8/8/8/8/7p/K7 w - - 0 1")
    moves = [chess.Move.from_uci(x) for x in ["a7a8q", "h7g6", "a8a2", "h2h1q"]]
    assert promoted_queen_in_moves(board, moves, chess.WHITE)
    assert promoted_queen_in_moves(board, moves, chess.BLACK)
    assert not promoted_queen_in_moves(board, moves[:3], chess.BLACK)


def test_broken_move_history_rejected():
    with pytest.raises(ValueError):
        promoted_queen_in_moves(chess.Board(), [chess.Move.from_uci("a1a8")], chess.WHITE)


def test_passed_pawn_advancement_is_rewarded_and_symmetrical():
    a = chess.Board("7k/8/8/8/4P3/8/8/K7 w - - 0 1")
    b = chess.Board("7k/8/8/4P3/8/8/8/K7 w - - 0 1")
    assert pawn_features(b, chess.WHITE, Policy()) > pawn_features(a, chess.WHITE, Policy())
    assert pawn_features(a, chess.WHITE, Policy()) == pawn_features(a.mirror(), chess.BLACK, Policy())


def test_promote_queen_when_safe():
    board = chess.Board("7k/P7/8/8/8/8/8/7K w - - 0 1")
    infos = [info("h1g1", 20), info("a7a8q", 10)]
    assert choose(board, infos, False) == chess.Move.from_uci("a7a8q")


def test_dont_promote_if_it_sacrifices_too_much():
    board = chess.Board("7k/P7/8/8/8/8/8/7K w - - 0 1")
    infos = [info("h1g1", 200), info("a7a8q", -800)]
    assert choose(board, infos, False) == chess.Move.from_uci("h1g1")


def test_after_promotion_returns_actual_stockfish_best_even_above_cap():
    board = chess.Board()
    infos = [info("e2e4", 700), info("d2d4", 1200)]
    assert choose(board, infos, True) == chess.Move.from_uci("d2d4")
