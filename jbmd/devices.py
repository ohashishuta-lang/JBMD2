"""Synchronous clock barrier for two independent local simulated endpoints."""

import math
import queue
import subprocess
import sys
import threading
from pathlib import Path

from .wire import (HEADER, MAX_LINE, DeviceError, Session, check_header, check_items,
                   check_value, decode, encode, integer, publish, require)


class _Pipe:
    """Run blocking pipe I/O off the coordinator thread, including writes."""

    def __init__(self, command, timeout, *, cwd=None):
        self.timeout = timeout
        self.requests = queue.Queue()
        self.responses = queue.Queue()
        try:
            self.proc = subprocess.Popen(
                command, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL, cwd=cwd,
            )
        except (OSError, ValueError) as exc:
            raise DeviceError("PROCESS_START") from exc
        self.thread = threading.Thread(target=self._serve, daemon=True)
        self.thread.start()

    def _serve(self):
        with self.proc.stdin, self.proc.stdout:
            try:
                while (data := self.requests.get()) is not None:
                    self.proc.stdin.write(data)
                    self.proc.stdin.flush()
                    self.responses.put(self.proc.stdout.readline(MAX_LINE + 1))
            except (OSError, ValueError):
                self.responses.put(b"")

    def handle(self, msg):
        require(self.proc.poll() is None, "PROCESS_EXIT")
        self.requests.put(encode(msg))
        try:
            result = decode(self.responses.get(timeout=self.timeout))
        except queue.Empty as exc:
            raise DeviceError("PROCESS_TIMEOUT") from exc
        if "error" in result:
            raise DeviceError(str(result["error"])[:128])
        return result

    def close(self, graceful):
        self.requests.put(None)
        try:
            if graceful:
                try:
                    code = self.proc.wait(timeout=self.timeout)
                except subprocess.TimeoutExpired as exc:
                    raise DeviceError("PROCESS_TIMEOUT") from exc
                require(code == 0, "PROCESS_EXIT")
        finally:
            if self.proc.poll() is None:
                self.proc.kill()
                self.proc.wait()
            self.thread.join(timeout=1)


class _Endpoint:
    def __init__(self, role, run, transport):
        self.role, self.run, self.transport = role, run, transport
        self.tick, self.count, self.max_seq = -1, 0, 0

    def request(self, op, reply, **body):
        msg = dict(schema=1, device=self.role, run=self.run, op=op, **body)
        result = self.transport.handle(msg)
        check_header(result, self.run, self.role, reply)
        return {k: v for k, v in result.items() if k not in HEADER}

    def step(self, tick, items):
        check_items(self.run, self.role, tick, items)
        require(tick > self.tick, "TICK_ORDER")
        result = self.request("step", "done", tick=tick, items=items)
        value = result.pop("tick", None)
        require(integer(value) and value == tick, "WRONG_TICK")
        self.tick = tick
        self.count += len(items)
        if items:
            self.max_seq = max(self.max_seq, items[-1]["seq"])
        return result

    def stop(self):
        final = self.request("stop", "stopped")
        require(final == dict(tick=self.tick, count=self.count, max_seq=self.max_seq)
                and all(type(x) is int for x in final.values()), "COUNT_MISMATCH")


class Devices:
    """Use one context manager per trial. Process mode uses local stdio only."""

    def __init__(self, run_id, mode="process", receiver="strict", receiver_cmd=None, timeout=5.0):
        require(isinstance(run_id, str) and 0 < len(run_id) <= 128, "BAD_RUN")
        require(mode in ("memory", "process"), "BAD_MODE")
        require(receiver in ("strict", "last"), "BAD_RECEIVER")
        require(type(timeout) in (float, int) and math.isfinite(timeout) and timeout > 0,
                "BAD_TIMEOUT")
        if receiver_cmd is not None:
            require(mode == "process" and isinstance(receiver_cmd, list) and receiver_cmd
                    and all(isinstance(arg, str) for arg in receiver_cmd), "BAD_COMMAND")
        self.run, self.mode = run_id, mode
        self.receiver, self.command, self.timeout = receiver, receiver_cmd, timeout
        self.devices = {}

    def __enter__(self):
        require(not self.devices, "ALREADY_OPEN")
        try:
            for role in ("A", "B"):
                if self.mode == "memory":
                    transport = Session(role, self.receiver)
                elif role == "B" and self.command:
                    transport = _Pipe(self.command, self.timeout)
                else:
                    command = [sys.executable, "-B", "-m", "jbmd.wire", role]
                    if role == "B":
                        command.append(self.receiver)
                    transport = _Pipe(command, self.timeout, cwd=Path(__file__).resolve().parents[1])
                endpoint = _Endpoint(role, self.run, transport)
                self.devices[role] = endpoint
                require(endpoint.request("hello", "ready") == {}, "BAD_READY")
        except BaseException:
            self._close(False)
            raise
        return self

    def emit(self, tick, scheduled):
        result = self.devices["A"].step(tick, scheduled)
        require(result == {"reports": publish(self.run, tick, scheduled)}, "BAD_REPORTS")
        return result["reports"]

    def receive(self, tick, delivered):
        result = self.devices["B"].step(tick, delivered)
        require(result.keys() == {"decisions", "state"}, "BAD_RESULT")
        decisions, state = result["decisions"], result["state"]
        require(isinstance(decisions, list) and len(decisions) == len(delivered)
                and all(v in ("apply", "duplicate", "stale") for v in decisions),
                "BAD_DECISIONS")
        require(isinstance(state, dict), "BAD_STATE")
        for key, value in state.items():
            require(isinstance(value, dict) and value.keys() == {"rev", "zone"}, "BAD_STATE")
            check_value(key, value)
        # In memory mode avoid exposing the live receiver state to the caller.
        return {"decisions": decisions, "state": {k: v.copy() for k, v in state.items()}}

    def _close(self, graceful):
        failure = None
        for endpoint in self.devices.values():
            if isinstance(endpoint.transport, _Pipe):
                try:
                    endpoint.transport.close(graceful)
                except DeviceError as exc:
                    failure = exc
        self.devices.clear()
        if failure:
            raise failure

    def __exit__(self, exc_type, exc, tb):
        if exc_type is not None:
            self._close(False)
            return
        try:
            for endpoint in self.devices.values():
                endpoint.stop()
        except BaseException:
            self._close(False)
            raise
        self._close(True)
