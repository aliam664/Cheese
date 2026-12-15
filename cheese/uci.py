"""UCI front end for Cheese. All diagnostic errors go to stderr or UCI info."""
import os
import sys
import threading
from pathlib import Path

import chess
import chess.engine

from .policy import Policy, choose, promoted_queen_in_moves


def command_for(path: str) -> list[str]:
    path = os.path.expandvars(os.path.expanduser(path.strip().strip('"')))
    if path.lower().endswith('.js'):
        return [os.environ.get("CHEESE_NODE", "node"), path]
    return [path]


class Engine:
    def __init__(self):
        adjacent = (Path(sys.executable).resolve().parent if getattr(sys, "frozen", False)
                    else Path(__file__).resolve().parent.parent) / ("stockfish.exe" if os.name == "nt" else "stockfish")
        self.backend_path = os.environ.get("CHEESE_STOCKFISH", str(adjacent) if adjacent.is_file() else "stockfish")
        self.backend = None
        self.board = chess.Board()
        self.initial = self.board.copy(stack=False)
        self.moves = []
        self.history_known = True
        self.threads = 1
        self.hash_mb = 32
        self.safety = 180
        self.strength = 100
        self.promotion_state = "auto"
        self.worker = None
        self.output_lock = threading.Lock()
        self.cancelled = threading.Event()

    def out(self, text):
        with self.output_lock:
            print(text, flush=True)

    def open_backend(self):
        if self.backend is None:
            self.backend = chess.engine.SimpleEngine.popen_uci(command_for(self.backend_path), timeout=20)
            options = {}
            if "Threads" in self.backend.options:
                options["Threads"] = self.threads
            if "Hash" in self.backend.options:
                options["Hash"] = self.hash_mb
            if options:
                self.backend.configure(options)
        return self.backend

    def stop(self):
        if self.worker and self.worker.is_alive():
            self.cancelled.set()
            # python-chess's protocol runs in another event-loop thread.
            if self.backend:
                try:
                    self.backend.protocol.loop.call_soon_threadsafe(self.backend.protocol.send_line, "stop")
                except (RuntimeError, AttributeError):
                    pass
            self.worker.join(timeout=5)
            if self.worker.is_alive() and self.backend:
                self.backend.close()
                self.worker.join(timeout=3)
                self.backend = None
        self.worker = None

    def close_backend(self):
        self.stop()
        if self.backend:
            try:
                self.backend.quit()
            except (chess.engine.EngineError, TimeoutError):
                self.backend.close()
            self.backend = None

    def setoption(self, cmd):
        tokens = cmd.split()
        if len(tokens) < 3 or tokens[1] != "name":
            return
        try:
            i = tokens.index("value", 2)
            name, value = " ".join(tokens[2:i]), " ".join(tokens[i+1:])
        except ValueError:
            name, value = " ".join(tokens[2:]), ""
        if name == "StockfishPath":
            self.close_backend()
            self.backend_path = value
        elif name in ("Threads", "Hash", "SafetyMargin", "PromotionStrength"):
            n = int(value)
            bounds = {"Threads": (1, 64), "Hash": (1, 8192), "SafetyMargin": (0, 1000), "PromotionStrength": (0, 300)}
            lo, hi = bounds[name]
            n = max(lo, min(hi, n))
            if name in ("Threads", "Hash"):
                self.close_backend()
            setattr(self, {"Threads": "threads", "Hash": "hash_mb", "SafetyMargin": "safety", "PromotionStrength": "strength"}[name], n)
        elif name == "PromotionState" and value in ("auto", "yes", "no"):
            self.promotion_state = value

    def position(self, text):
        tokens = text.split()
        if tokens[1] == "startpos":
            board, i, known = chess.Board(), 2, True
        elif tokens[1] == "fen":
            i = tokens.index("moves") if "moves" in tokens else len(tokens)
            board = chess.Board(" ".join(tokens[2:i]))
            if not board.is_valid():
                raise ValueError("invalid FEN")
            known = False
        else:
            raise ValueError("expected startpos or fen")
        initial, moves = board.copy(stack=False), []
        if i < len(tokens):
            if tokens[i] != "moves":
                raise ValueError("expected moves")
            for word in tokens[i+1:]:
                move = board.parse_uci(word)
                board.push(move)
                moves.append(move)
        self.board, self.initial, self.moves, self.history_known = board, initial, moves, known

    def run_search(self, limits, allowed, infinite=False):
        board = self.board.copy(stack=True)
        legal = list(board.legal_moves)
        if allowed is not None:
            legal = [m for m in legal if m in allowed]
        if not legal:
            self.out("bestmove 0000")
            return
        fallback = legal[0]
        try:
            backend = self.open_backend()
            if self.cancelled.is_set():
                self.out("bestmove " + fallback.uci())
                return
            # FEN does not encode whether a captured queen was promoted earlier.
            active = self.promotion_state != "yes" and self.strength > 0 and bool(board.pieces(chess.PAWN, board.turn))
            if self.promotion_state == "auto":
                active &= not promoted_queen_in_moves(self.initial, self.moves, board.turn)
                if not self.history_known:
                    self.out("info string FEN history unknown; use PromotionState to override")
            chosen = fallback
            while not self.cancelled.is_set():
                # Root pawn moves are searched explicitly, since ordinary MultiPV
                # can omit them even when they offer good promotion prospects.
                all_time = limits.get("time")
                main_limit = dict(limits)
                if all_time is not None and active:
                    main_limit["time"] = max(0.005, all_time * 0.6)
                if "nodes" in main_limit and active:
                    main_limit["nodes"] = max(1, int(main_limit["nodes"] * 0.6))
                infos = backend.analyse(board, chess.engine.Limit(**main_limit), multipv=min(8, len(legal)) if active else 1, root_moves=legal)
                if isinstance(infos, dict):
                    infos = [infos]
                pawns = [m for m in legal if board.piece_type_at(m.from_square) == chess.PAWN]
                if active and pawns and not self.cancelled.is_set():
                    extra = dict(limits)
                    if all_time is not None:
                        extra["time"] = max(0.005, all_time * 0.4)
                    if "nodes" in extra:
                        extra["nodes"] = max(1, int(extra["nodes"] * 0.4))
                    more = backend.analyse(board, chess.engine.Limit(**extra), multipv=min(8, len(pawns)), root_moves=pawns)
                    infos.extend(more if isinstance(more, list) else [more])
                chosen = choose(board, infos, not active, Policy(safety_margin=self.safety, promotion_strength=self.strength))
                if chosen not in legal:
                    chosen = fallback
                # Publish the chosen line (not Stockfish's unmodified best line),
                # so GUIs can draw the correct arrow and show its chess score.
                matching = [info for info in infos if info.get("pv") and info["pv"][0] == chosen and info.get("score") is not None]
                if matching:
                    info = max(matching, key=lambda x: x.get("depth", 0))
                    s = info["score"].pov(board.turn)
                    score = f"mate {s.mate()}" if s.is_mate() else f"cp {s.score()}"
                    pv = " ".join(m.uci() for m in info["pv"])
                    self.out(f"info depth {info.get('depth', 1)} score {score} nodes {info.get('nodes', 0)} pv {pv}")
                self.out(f"info string Cheese promotion_mode {'on' if active else 'off'}; evaluated {len(infos)} lines")
                if not infinite:
                    break
            self.out("bestmove " + chosen.uci())
        except Exception as exc:
            self.out("info string ERROR backend: " + str(exc).replace("\n", " "))
            self.out("bestmove " + fallback.uci())

    def go(self, tokens):
        self.stop()
        self.cancelled.clear()
        limits, allowed = {}, None
        keys = {"depth", "nodes", "movetime", "wtime", "btime", "winc", "binc", "movestogo"}
        values = {}
        i = 1
        while i < len(tokens):
            if tokens[i] == "searchmoves":
                i += 1
                allowed = []
                while i < len(tokens) and tokens[i] not in keys and tokens[i] not in ("infinite", "ponder", "mate"):
                    try:
                        allowed.append(self.board.parse_uci(tokens[i]))
                    except ValueError:
                        pass
                    i += 1
                continue
            if tokens[i] in keys and i + 1 < len(tokens):
                try: values[tokens[i]] = int(tokens[i+1])
                except ValueError: pass
                i += 2
            else:
                i += 1
        if "depth" in values: limits["depth"] = max(1, values["depth"])
        if "nodes" in values: limits["nodes"] = max(1, values["nodes"])
        if "movetime" in values:
            limits["time"] = max(.005, (values["movetime"] - 15) / 1000)
        elif "wtime" in values or "btime" in values:
            side = "w" if self.board.turn else "b"
            remaining = values.get(side + "time", 1000)
            increment = values.get(side + "inc", 0)
            allocated = min(max(5, remaining - 30), max(5, remaining / max(10, values.get("movestogo", 30)) + increment * .7))
            limits["time"] = allocated / 1000
        elif not limits:
            # Infinite analysis repeats interruptible, time-bounded searches.
            limits["time"] = 1.0 if "infinite" in tokens else .5
        self.worker = threading.Thread(target=self.run_search, args=(limits, allowed, "infinite" in tokens), daemon=True)
        self.worker.start()

    def loop(self):
        for line in sys.stdin:
            line = line.strip()
            if not line: continue
            tokens = line.split()
            try:
                if tokens[0] == "uci":
                    self.out("id name Cheese 0.1.0")
                    self.out("id author Cheese contributors")
                    self.out("option name StockfishPath type string default " + self.backend_path)
                    self.out("option name Threads type spin default 1 min 1 max 64")
                    self.out("option name Hash type spin default 32 min 1 max 8192")
                    self.out("option name SafetyMargin type spin default 180 min 0 max 1000")
                    self.out("option name PromotionStrength type spin default 100 min 0 max 300")
                    self.out("option name PromotionState type combo default auto var auto var yes var no")
                    self.out("uciok")
                elif tokens[0] == "isready":
                    # Warm up before clocks start. UCI requires readyok even if
                    # configuration failed; report the error without hiding it.
                    if not (self.worker and self.worker.is_alive()):
                        try:
                            self.open_backend()
                        except Exception as exc:
                            self.out("info string ERROR backend: " + str(exc).replace("\n", " "))
                    self.out("readyok")
                elif tokens[0] == "setoption": self.stop(); self.setoption(line)
                elif tokens[0] == "ucinewgame":
                    self.stop(); self.board = chess.Board(); self.initial = self.board.copy(); self.moves = []; self.history_known = True
                elif tokens[0] == "position": self.stop(); self.position(line)
                elif tokens[0] == "go": self.go(tokens)
                elif tokens[0] == "stop": self.stop()
                elif tokens[0] == "quit": break
            except Exception as exc:
                self.out("info string ERROR " + str(exc).replace("\n", " "))
        self.close_backend()


def main():
    Engine().loop()

if __name__ == "__main__":
    main()
