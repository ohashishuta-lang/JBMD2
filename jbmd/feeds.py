"""Optional, manually refreshed NOAA Kp data. Never used by the exercise."""

import asyncio
import json
import math
import time
from datetime import datetime, timedelta, timezone
from http.client import HTTPException as HTTPError, HTTPSConnection

from fastapi import HTTPException, Request


HOST = "services.swpc.noaa.gov"
PATH = "/products/noaa-planetary-k-index.json"
MAX_BYTES = 64 * 1024
FRESH = timedelta(hours=6)
TTL = 300
BACKOFF = 60


def utcnow():
    return datetime.now(timezone.utc)


def stamp(value):
    return value.isoformat(timespec="seconds").replace("+00:00", "Z")


def parse(raw):
    """Retain actual 3-hour bins in the last 72 hours of the published series."""
    if len(raw) > MAX_BYTES:
        raise ValueError("size")
    rows = json.loads(raw.decode("utf-8"))
    if not isinstance(rows, list) or not 1 <= len(rows) <= 512:
        raise ValueError("rows")
    samples = {}
    now = utcnow()
    for row in rows:
        if not isinstance(row, dict) or "Kp" not in row:
            raise ValueError("schema")
        tag, kp = row.get("time_tag"), row["Kp"]
        if not isinstance(tag, str) or len(tag) < 19 or tag[10] not in "T ":
            raise ValueError("time_tag")
        at = datetime.fromisoformat(tag)
        if at.tzinfo is None:
            at = at.replace(tzinfo=timezone.utc)
        if (at.year < 1900 or at.utcoffset() or at.hour % 3 or at.minute or at.second or at.microsecond
                or at > now or at in samples):
            raise ValueError("time bin")
        # Never convert unavailable observations into zero or interpolate gaps.
        if kp is None:
            continue
        if type(kp) not in (int, float) or not 0 <= kp <= 9:
            raise ValueError("Kp")
        samples[at] = kp
    if not samples:
        raise ValueError("no observations")
    start = max(samples) - timedelta(hours=72)
    return [{"time": stamp(at), "kp": samples[at]} for at in sorted(samples) if at > start]


def download():
    # Fixed HTTPS destination, no proxy, redirects, cookies or client-supplied data.
    connection = HTTPSConnection(HOST, timeout=4)
    try:
        connection.request("GET", PATH, headers={
            "Accept": "application/json", "User-Agent": "JBMD2-Viewer/0.8",
        })
        with connection.getresponse() as response:
            if (response.status != 200 or response.headers.get_content_type() != "application/json"
                    or response.getheader("Content-Encoding", "identity") != "identity"
                    or (response.length is not None and response.length > MAX_BYTES)):
                raise ValueError("response")
            size = response.length
            raw = response.read(MAX_BYTES + 1)
            if size is not None and len(raw) != size:
                raise ValueError("incomplete response")
            return parse(raw)
    finally:
        connection.close()


class SpaceFeed:
    """One transient cache per console. State changes occur on its event loop."""

    def __init__(self):
        self.points = []
        self.fetched = self.error = self.pending = None
        self.next_attempt = 0

    def state(self):
        latest = self.points[-1]["time"] if self.points else None
        stale = bool(self.error) or not latest or utcnow() - datetime.fromisoformat(latest) >= FRESH
        return {
            "status": "error" if self.error else "ok" if latest else "empty",
            "points": self.points,
            "observedAt": latest,
            "fetchedAt": self.fetched,
            "stale": stale,
            "retryAfter": max(0, math.ceil(self.next_attempt - time.monotonic())),
            "error": self.error,
        }

    async def _fetch(self):
        try:
            points = await asyncio.wait_for(asyncio.to_thread(download), timeout=6)
            if self.points and points[-1]["time"] < self.points[-1]["time"]:
                raise ValueError("older publication")
        except (OSError, HTTPError, ValueError, RecursionError):
            self.error = "NOAA の地磁気データを取得できませんでした。"
            self.next_attempt = time.monotonic() + BACKOFF
        else:
            self.points = points
            self.fetched = stamp(utcnow())
            self.error = None
            self.next_attempt = time.monotonic() + TTL
        finally:
            self.pending = None

    async def refresh(self):
        if self.pending is None and time.monotonic() >= self.next_attempt:
            self.pending = asyncio.create_task(self._fetch())
        if self.pending is not None:
            await asyncio.shield(self.pending)
        return self.state()


def add_feeds(app):
    """Register only on the console behind the same-origin X-JBMD guard."""
    feed = SpaceFeed()

    @app.get("/api/space")
    async def cached_space():
        return feed.state()

    @app.post("/api/space")
    async def refresh_space(request: Request):
        if request.url.query:
            raise HTTPException(400, "クエリは指定できません。")
        if request.headers.get("content-type", "").partition(";")[0].strip().lower() != "application/json":
            raise HTTPException(415, "JSONを指定してください。")
        body = bytearray()
        async for chunk in request.stream():
            if len(body) + len(chunk) > 128:
                raise HTTPException(413, "リクエストが大きすぎます。")
            body.extend(chunk)
        try:
            empty = json.loads(body.decode("utf-8")) == {}
        except ValueError:
            empty = False
        if not empty:
            raise HTTPException(400, "空のJSONオブジェクトを指定してください。")
        return await feed.refresh()
