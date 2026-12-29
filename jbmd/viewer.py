"""Transient, one-way publication of a synthetic exercise, never the run archive."""

import asyncio
import ipaddress
import json
import math
import secrets
import socket
import time
from contextlib import asynccontextmanager, nullcontext
from pathlib import Path

import uvicorn
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse


STATIC = Path(__file__).parent / "static"
MAX_BODY = 2048
LIFETIME = 900
IDLE = 30
FIELDS = {"pattern", "duration", "gravity", "seed", "interval", "delay", "jitter",
          "loss", "duplicate", "policy"}


def check_address(value, port):
    try:
        ip = ipaddress.IPv4Address(value)
    except ValueError:
        ip = None
    if type(port) is not int or not 1024 <= port <= 65535:
        raise ValueError("閲覧ポートは1024〜65535を指定してください")
    if ip and value == str(ip) and (value == "127.0.0.1" or any(
        ip in ipaddress.IPv4Network(block)
        for block in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")
    )):
        return
    raise ValueError("閲覧用IPはプライベートIPv4または127.0.0.1を指定してください")


def validate_update(data):
    """Strict allow-list. No scenario names, coordinates, notes, files or history."""
    if type(data) is not dict or data.keys() != {"config", "time", "speed", "seq"}:
        return False
    c = data["config"]
    if type(c) is not dict or c.keys() != FIELDS:
        return False
    if not all(type(c[name]) is int for name in FIELDS - {"pattern", "policy"}):
        return False
    return (
        c["pattern"] in ("cross", "offset", "swarm")
        and c["policy"] in ("strict", "last")
        and c["duration"] in (30, 60, 120, 300)
        and c["gravity"] in (80, 100, 120)
        and c["interval"] in (1, 2, 4)
        and 1 <= c["seed"] <= 999999
        and 0 <= c["delay"] <= 8
        and 0 <= c["jitter"] <= 6
        and 0 <= c["loss"] <= 80
        and 0 <= c["duplicate"] <= 50
        and type(data["seq"]) is int and 1 <= data["seq"] <= 1_000_000_000
        and type(data["time"]) in (int, float) and 0 <= data["time"] <= c["duration"]
        and type(data["speed"]) in (int, float) and data["speed"] in (0, .5, 1, 2, 4, 8)
    )


async def body(request):
    if request.headers.get("content-type", "").partition(";")[0].strip().lower() != "application/json":
        raise HTTPException(415, "JSONを指定してください")
    buf = bytearray()
    async for chunk in request.stream():
        if len(buf) + len(chunk) > MAX_BODY:
            raise HTTPException(413, "配信データの上限を超えています")
        buf.extend(chunk)
    try:
        return json.loads(buf)
    except (ValueError, RecursionError):
        raise HTTPException(400, "配信データを確認してください") from None


class Broadcast:
    """One current snapshot. Both listeners use the same asyncio loop.

    Synchronous methods below don't yield, so key checks and changes are atomic
    relative to other requests, including the expiry callback. Never log keys.
    """

    def __init__(self, viewer=None):
        if viewer is not None:
            check_address(*viewer)
        self.viewer = viewer
        self.key = self.publisher = None
        self.latest = None
        self.timer = None

    def stop(self):
        self.key = self.publisher = self.latest = None
        if self.timer:
            self.timer.cancel()
            self.timer = None

    def remaining(self):
        if not self.key:
            return 0
        # Also check wall time so sleeping on a laptop cannot prolong a session.
        left = min(self.deadline - time.monotonic(), self.wall_deadline - time.time())
        idle = max(time.monotonic() - self.updated, time.time() - self.wall_updated)
        if left <= 0 or idle >= IDLE:
            self.stop()
            return 0
        return math.ceil(left)

    def _expire(self):
        if self.remaining():
            delay = min(IDLE - (time.monotonic() - self.updated),
                        self.deadline - time.monotonic())
            self.timer = asyncio.get_running_loop().call_later(max(.01, delay), self._expire)

    def start(self):
        if self.remaining():
            raise HTTPException(409, "すでに配信中です")
        self.key = secrets.token_urlsafe(16)
        self.publisher = secrets.token_urlsafe(32)
        self.updated = time.monotonic()
        self.wall_updated = time.time()
        self.deadline = self.updated + LIFETIME
        self.wall_deadline = self.wall_updated + LIFETIME
        self._expire()
        return self.key

    def status(self, request):
        address = self.viewer or request.scope["server"]
        remaining = self.remaining()
        return dict(active=bool(remaining), remaining=remaining,
                    lan=address[0] != "127.0.0.1", url=f"http://{address[0]}:{address[1]}/viewer")

    def _authorize(self, request, *, publishing=False):
        values = request.headers.getlist("x-viewer-key")
        if (not self.remaining() or len(values) != 1 or request.url.query
                or not values[0].isascii() or not secrets.compare_digest(values[0], self.publisher if publishing else self.key)):
            raise HTTPException(403, "配信が終了したか、閲覧キーが異なります")

    def update(self, request, data):
        self._authorize(request, publishing=True)
        if not validate_update(data):
            raise HTTPException(400, "配信条件または再生位置を確認してください")
        if self.latest is None or data["seq"] > self.latest["seq"]:
            self.latest = data
            self.updated = time.monotonic()
            self.wall_updated = time.time()
        return {"ok": True}

    def watch(self, request: Request):
        self._authorize(request)
        if self.latest is None:
            return {"waiting": True}
        return {**self.latest, "age": max(0, time.monotonic() - self.updated)}


def add_reads(app, share):
    @app.get("/viewer")
    async def index():
        return FileResponse(STATIC / "index.html")

    @app.get("/api/watch")
    async def watch(request: Request):
        return share.watch(request)


def add_controls(app, share):
    """Installed exclusively on the existing loopback console."""
    add_reads(app, share)

    @app.get("/api/share")
    async def status(request: Request):
        return share.status(request)

    @app.post("/api/share/start")
    async def start(request: Request):
        if await body(request) != {}:
            raise HTTPException(400, "開始条件を確認してください")
        key = share.start()
        return {**share.status(request), "key": key, "publisher": share.publisher}

    @app.post("/api/share/update")
    async def update(request: Request):
        return share.update(request, await body(request))

    @app.post("/api/share/stop")
    async def stop(request: Request):
        if await body(request) != {}:
            raise HTTPException(400, "停止条件を確認してください")
        # A delayed pagehide must never close a newer share. A separate local
        # operator tab can still revoke the active session without its key.
        if "x-viewer-key" in request.headers:
            share._authorize(request, publishing=True)
        share.stop()
        return share.status(request)


def viewer_app(share):
    """No archive, supervisor, generic static mount, docs or WebSocket routes."""
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None, redirect_slashes=False)
    authority = "%s:%d" % share.viewer

    @app.middleware("http")
    async def read_only(request: Request, call_next):
        if (request.headers.getlist("host") != [authority]
                or request.headers.get("origin", "http://" + authority) != "http://" + authority
                or request.method != "GET" or request.scope["query_string"]):
            response = JSONResponse({"detail": "閲覧専用です"}, status_code=403)
        else:
            response = await call_next(request)
        response.headers.update({
            "Cache-Control": "no-store",
            "Referrer-Policy": "no-referrer",
            "Cross-Origin-Resource-Policy": "same-origin",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": (
                "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; "
                "connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"),
        })
        return response

    @app.get("/ui.js")
    async def script():
        return FileResponse(STATIC / "ui.js")

    @app.get("/ui.css")
    async def style():
        return FileResponse(STATIC / "ui.css")

    # Only the offline exercise basemap is shared, never the whole static tree.
    @app.get("/japan.svg")
    async def japan():
        return FileResponse(STATIC / "japan.svg", media_type="image/svg+xml")

    @app.get("/relief.txt")
    async def relief():
        return FileResponse(STATIC / "relief.txt", media_type="text/plain")

    @app.get("/land.json")
    async def land():
        return FileResponse(STATIC / "land.json", media_type="application/json")

    add_reads(app, share)
    return app


class _Reader(uvicorn.Server):
    def capture_signals(self):
        # Only the parent console owns SIGINT and SIGTERM.
        return nullcontext()


@asynccontextmanager
async def listener(share):
    """Optional second ASGI server, managed by the operator server's lifespan."""
    if not share.viewer:
        try:
            yield
        finally:
            share.stop()
        return
    config = uvicorn.Config(
        viewer_app(share), access_log=False, log_config=None, proxy_headers=False,
        ws="none", lifespan="off", limit_concurrency=48, backlog=32, timeout_keep_alive=3,
        timeout_graceful_shutdown=2,
    )
    server = _Reader(config)
    with socket.create_server(share.viewer, family=socket.AF_INET, backlog=32) as sock:
        task = asyncio.create_task(server.serve(sockets=[sock]))
        try:
            while not server.started:
                if task.done():
                    await task
                    raise RuntimeError("閲覧専用サーバーを起動できませんでした")
                await asyncio.sleep(.01)
            yield
        finally:
            share.stop()
            server.should_exit = True
            await task
