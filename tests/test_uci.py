import os
from pathlib import Path
import subprocess
import sys
import time

import chess
import chess.engine
import pytest

ROOT = Path(__file__).resolve().parents[1]
BACKEND = ROOT / "node_modules/stockfish/bin/stockfish-19-lite-single.js"
pytestmark = pytest.mark.skipif(not BACKEND.exists(), reason="optional Stockfish.js backend not installed")


def open_engine():
    env = os.environ.copy()
    env['CHEESE_STOCKFISH'] = str(BACKEND)
    return chess.engine.SimpleEngine.popen_uci([sys.executable, '-u', str(ROOT / 'cheese_uci.py')], env=env, timeout=20)


def test_uci_play_and_searchmoves():
    with open_engine() as engine:
        board = chess.Board()
        result = engine.play(board, chess.engine.Limit(time=.15), root_moves=[chess.Move.from_uci('e2e4')], info=chess.engine.INFO_ALL)
        assert result.move == chess.Move.from_uci('e2e4')
        assert result.info['pv'][0] == result.move
        assert 'score' in result.info


def test_black_move_and_legal_fen():
    with open_engine() as engine:
        board = chess.Board('7k/8/8/8/8/8/p7/7K b - - 0 1')
        result = engine.play(board, chess.engine.Limit(time=.2))
        assert result.move in board.legal_moves
        assert result.move == chess.Move.from_uci('a2a1q')


def test_infinite_analysis_produces_info_and_stops():
    with open_engine() as engine:
        analysis = engine.analysis(chess.Board())
        try:
            info = analysis.next()
            while 'pv' not in info:
                info = analysis.next()
            assert info['pv'][0] in chess.Board().legal_moves
        finally:
            analysis.stop()
            result = analysis.wait()
            assert result.move in chess.Board().legal_moves


def test_uci_handshake_no_backend():
    env = os.environ.copy()
    env['CHEESE_STOCKFISH'] = 'missing-executable-example'
    p = subprocess.run([sys.executable, '-u', str(ROOT / 'cheese_uci.py')], input='uci\nisready\nquit\n', text=True, capture_output=True, env=env, timeout=5)
    assert p.returncode == 0 and 'uciok' in p.stdout and 'readyok' in p.stdout
