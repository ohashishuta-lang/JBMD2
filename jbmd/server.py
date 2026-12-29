"""Loopback-only operator console. WebSocket notifications are disposable hints."""
import asyncio
import io
import tempfile
import threading
import webbrowser
import zipfile
from contextlib import asynccontextmanager
from copy import deepcopy
from pathlib import Path
from typing import Literal
from uuid import uuid4

import uvicorn
from fastapi import FastAPI, HTTPException, Request, WebSocket
from fastapi.responses import JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict
from starlette.middleware.trustedhost import TrustedHostMiddleware
from starlette.websockets import WebSocketDisconnect

from .archive import Archive, MAX_ZIP_BYTES
from .cases import CASE_IDS, load_case
from .engine import (ExerciseClock, comparison, execute, frames, metadata,
                     recompute)
from .devices import Devices, DeviceError
from .suite import run_suite
from .feeds import add_feeds
from .viewer import Broadcast, add_controls, listener


class NewSuite(BaseModel):
    # No receiver command, paths or other experiment controls over HTTP.
    model_config = ConfigDict(extra="forbid")


class NewRun(BaseModel):
    model_config = ConfigDict(extra="forbid")
    case: str
    receiver: Literal["strict", "last"] = "strict"
    pace: Literal["play", "pause", "fast", "finish"] = "play"


class Supervisor:
    """A single live experiment, many observers. SQLite is authoritative."""
    def __init__(self, db):
        self.db = db
        self.lock = threading.RLock()
        self.idle = threading.Condition(self.lock)
        self.closing = False
        self.active = None
        self.suite = None
        self.recomputing = False
        self.thread = None
        self.clock = None
        self.progress = -1
        self.fault = ""
        self.serial = 0
        self.instance = uuid4().hex

    def state(self):
        with self.lock:
            return dict(instance=self.instance, revision=self.serial, active=self.active,
                        tick=self.progress, fault=self.fault,
                        suite=deepcopy(self.suite), recomputing=self.recomputing,
                        speed=self.clock.speed if self.active else 0)

    def _require_idle(self):
        if (self.closing or self.active or self.recomputing
                or (self.suite and self.suite["status"] == "running")):
            raise HTTPException(409, "別の試行または検査が進行中です")

    def start(self, body):
        with self.lock:
            self._require_idle()
            meta = metadata(body.case, "process", body.receiver)
            self.db.start(meta)
            self.active = meta["run"]
            self.progress, self.fault = -1, ""
            self.clock = ExerciseClock()
            self.clock.command(body.pace)
            self.thread = threading.Thread(target=self.worker, args=(meta, self.clock), daemon=True)
            self.serial += 1
            try:
                self.thread.start()
            except RuntimeError as exc:
                self.thread = None
                self.active = None
                self.fault = "試行を起動できませんでした"
                self.db.finish(meta["run"], "incomplete", self.fault)
                raise HTTPException(503, self.fault) from exc
            return {"run": self.active}

    def start_suite(self):
        with self.lock:
            self._require_idle()
            suite_id = uuid4().hex
            self.suite = dict(id=suite_id, status="running", rows=[], total=len(CASE_IDS),
                              receiver="last", mode="process")
            self.progress, self.fault = -1, ""
            self.serial += 1
            self.thread = threading.Thread(target=self._suite_worker, args=(suite_id,), daemon=True)
            try:
                self.thread.start()
            except RuntimeError as exc:
                self.thread = None
                self.suite["status"] = "incomplete"
                self.fault = "一括検査を起動できませんでした"
                raise HTTPException(503, self.fault) from exc
            return {"id": suite_id}

    def _suite_worker(self, suite_id):
        def update(snapshot):
            if snapshot["status"] != "running":
                return  # Publish terminal state only when the worker has returned.
            with self.lock:
                self.suite = dict(snapshot, id=suite_id)
                self.serial += 1
                if self.closing:
                    raise InterruptedError("サーバー終了により一括検査を中断しました")

        try:
            result = run_suite(self.db, progress=update)
        except Exception as exc:
            with self.lock:
                self.suite = dict(self.suite, status="incomplete")
                self.fault = str(exc)[:500] or type(exc).__name__
                self.serial += 1
        else:
            with self.lock:
                self.suite = dict(result, id=suite_id)
                self.serial += 1

    def repeat(self, run):
        with self.lock:
            self._require_idle()
            self.recomputing = True
            self.serial += 1
        try:
            return recompute(self.db, self.db.get(run))
        finally:
            with self.lock:
                self.recomputing = False
                self.serial += 1
                self.idle.notify_all()

    def progress_update(self, tick):
        with self.lock:
            self.progress = tick
            self.serial += 1

    def worker(self, meta, clock):
        try:
            execute(self.db, meta, clock, notify=self.progress_update)
        except Exception as exc:
            with self.lock:
                self.fault = str(exc)
        finally:
            with self.lock:
                self.active = None
                self.serial += 1

    def control(self, run, action):
        with self.lock:
            if run != self.active:
                raise HTTPException(409, "この試行は動作中ではありません")
            self.clock.command(action)
            self.serial += 1
            return self.state()

    def close(self):
        with self.lock:
            self.closing = True
            if self.active:
                self.clock.command("stop")
            worker = self.thread
            self.idle.wait_for(lambda: not self.recomputing)
        if worker:
            worker.join()


def create_app(db_path, viewer=None):
    share = Broadcast(viewer)
    db = Archive(db_path)
    supervisor = Supervisor(db)

    @asynccontextmanager
    async def lifespan(app):
        try:
            async with listener(share):
                yield
        finally:
            await asyncio.to_thread(supervisor.close)

    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost"])

    @app.middleware("http")
    async def local_requests(request: Request, call_next):
        if request.method == "POST":
            if (request.headers.get("x-jbmd") != "1" or
                    request.headers.get("origin", str(request.base_url).rstrip("/"))
                    != str(request.base_url).rstrip("/")):
                return JSONResponse({"detail": "ローカル画面から操作してください"},
                                    status_code=403, headers={"Cache-Control": "no-store"})
        response = await call_next(request)
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; "
            "connect-src 'self' ws://127.0.0.1:* ws://localhost:*; frame-ancestors 'none'")
        return response

    @app.exception_handler(ValueError)
    @app.exception_handler(DeviceError)
    async def invalid(_request, exc):
        return JSONResponse({"detail": str(exc)}, status_code=400)

    @app.get("/api/cases")
    def cases():
        return [{k: v for k, v in load_case(cid).items() if k != "messages"} for cid in CASE_IDS]

    @app.get("/api/example/{case}")
    def sample(case: str, receiver: Literal["strict", "last"] = "strict"):
        # A disposable, explicitly labelled preview. Never written to the run index.
        meta = metadata(case, "memory", receiver)
        with Devices(meta["run"], "memory", receiver) as d:
            stream = list(frames(meta, d))
        return {"meta": meta, "frames": stream, "status": "example", "reason": ""}

    @app.get("/api/state")
    def state():
        return supervisor.state()

    @app.post("/api/suite")
    def start_suite(body: NewSuite):
        return supervisor.start_suite()

    @app.post("/api/verify")
    async def verify(request: Request):
        if request.headers.get("content-type", "").partition(";")[0].strip().lower() != "application/zip":
            raise HTTPException(415, "application/zip の試行記録を指定してください")
        data = bytearray()
        async for chunk in request.stream():
            if len(data) + len(chunk) > MAX_ZIP_BYTES:
                raise HTTPException(413, "ZIPファイルは4 MiBを超えています")
            data.extend(chunk)
        trial = await asyncio.to_thread(Archive.verify_zip, bytes(data))
        meta = trial["meta"]
        if meta.get("schema") != 1:
            raise HTTPException(400, "試行の仕様版に対応していません")
        return dict(run=meta["run"], case=meta["case"], receiver=meta["receiver"],
                    version=meta["version"], status=trial["status"], frames=len(trial["frames"]),
                    failed_ticks=[f["tick"] for f in trial["frames"] if f["errors"]],
                    integrity="ok")

    @app.get("/api/runs")
    def history():
        return [{k: row[k] for k in ("run", "started", "case", "receiver", "status", "mode")}
                for row in db.list_runs()]

    @app.post("/api/runs")
    def start(body: NewRun):
        return supervisor.start(body)

    @app.get("/api/runs/{run}")
    def get(run: str):
        return db.get(run)

    @app.post("/api/runs/{run}/control/{action}")
    def control(run: str, action: Literal["pause", "play", "fast", "step", "finish", "stop"]):
        return supervisor.control(run, action)

    @app.post("/api/runs/{run}/recompute")
    def repeat(run: str):
        return supervisor.repeat(run)

    @app.get("/api/compare")
    def compare(left: str, right: str, change: Literal["none", "delay", "receiver"]):
        return comparison(db.get(left), db.get(right), change)

    @app.get("/api/runs/{run}/export")
    def export(run: str):
        with tempfile.TemporaryDirectory() as td:
            folder = db.export(run, td)
            Archive.verify(folder)
            stream = io.BytesIO()
            with zipfile.ZipFile(stream, "w", zipfile.ZIP_DEFLATED) as z:
                for f in sorted(folder.iterdir()):
                    z.write(f, f.name)
            return Response(stream.getvalue(), media_type="application/zip",
                            headers={"Content-Disposition": f'attachment; filename="JBMD-{run}.zip"'})

    @app.websocket("/ws")
    async def updates(ws: WebSocket):
        origin = ws.headers.get("origin")
        if origin and origin != "http://" + ws.headers.get("host", ""):
            await ws.close(code=1008)
            return
        await ws.accept()
        last = None
        try:
            while True:
                status = supervisor.state()
                if status != last:
                    await ws.send_json(status)
                    last = status
                try:
                    message = await asyncio.wait_for(ws.receive(), timeout=.12)
                    if message["type"] == "websocket.disconnect":
                        break
                except asyncio.TimeoutError:
                    pass
        except (WebSocketDisconnect, OSError):
            pass

    add_controls(app, share)
    add_feeds(app)
    app.mount("/", StaticFiles(directory=Path(__file__).parent / "static", html=True))
    return app


def serve(db_path, port, open_browser=False, viewer=None):
    app = create_app(db_path, viewer)
    url = f"http://127.0.0.1:{port}/"
    print("JBMD2   " + url, flush=True)
    if viewer:
        print("閲覧専用（HTTP）  http://%s:%d/viewer" % viewer, flush=True)
    if open_browser:
        threading.Timer(1, webbrowser.open, args=(url,)).start()
    uvicorn.run(app, host="127.0.0.1", port=port, access_log=False, proxy_headers=False,
                ws="websockets-sansio")
