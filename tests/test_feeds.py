"""Offline, socket-free tests for the console's optional space-weather feed."""
import asyncio
import json
import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

try:
    from fastapi import FastAPI
    from jbmd import feeds
except ModuleNotFoundError as exc:
    if exc.name.split(".")[0] not in {"fastapi", "starlette", "pydantic"}:
        raise
    raise unittest.SkipTest("Install the optional console dependencies for this test.") from exc


NOW = datetime(2026, 2, 1, 1, tzinfo=timezone.utc)
POINT = {"time": "2026-02-01T00:00:00Z", "kp": 1.33}
ROW = {"time_tag": "2026-02-01T00:00:00", "Kp": 1.33, "station_count": 7}


class DataTests(unittest.TestCase):
    def test_72_hours_sorted_without_filling_gaps_or_retaining_external_fields(self):
        series = [dict(ROW, time_tag=feeds.stamp(NOW - timedelta(hours=1+i*3)))
                  for i in range(25)]
        series[1]["Kp"] = None
        series[2]["Kp"] = 0
        with patch.object(feeds, "utcnow", return_value=NOW):
            points = feeds.parse(json.dumps(series).encode())
        self.assertEqual(len(points), 23)
        self.assertEqual(points[0]["time"], "2026-01-29T03:00:00Z")
        self.assertEqual(points[-2], {"time": "2026-01-31T18:00:00Z", "kp": 0})
        self.assertEqual(points[-1], POINT)

    def test_bad_content_rejected(self):
        with patch.object(feeds, "utcnow", return_value=NOW):
            for rows in ([], {}, [False], [ROW, ROW], [ROW]*513, [{"Kp": 2}], [{"time_tag": ""}],
                         [dict(ROW, time_tag="2026-02-01T03:00:00")],
                         [dict(ROW, time_tag="2026-02-01T00:00:01")],
                         [dict(ROW, time_tag="2026-02-01")],
                         [dict(ROW, time_tag="2026-02-01T00:00:00+09:00")],
                         *[[dict(ROW, Kp=x)] for x in (None, True, -1, 10, "2", float("nan"))]):
                with self.subTest(rows=str(rows)[:100]), self.assertRaises(ValueError):
                    feeds.parse(json.dumps(rows).encode())
            for raw in (b"\xff", b"[", b" " * feeds.MAX_BYTES + json.dumps([ROW]).encode()):
                with self.assertRaises(ValueError):
                    feeds.parse(raw)

    @patch.object(feeds, "HTTPSConnection")
    def test_single_fixed_https_get_and_bounded_body(self, https):
        connection = https.return_value
        response = connection.getresponse.return_value.__enter__.return_value
        body = json.dumps([ROW]).encode()
        response.status, response.length = 200, len(body)
        response.getheader.return_value = "identity"
        response.headers.get_content_type.return_value = "application/json"
        response.read.return_value = body
        self.assertEqual(feeds.download(), [POINT])
        https.assert_called_once_with("services.swpc.noaa.gov", timeout=4)
        request = connection.request.call_args
        self.assertEqual(request.args, ("GET", "/products/noaa-planetary-k-index.json"))
        self.assertEqual(set(request.kwargs["headers"]), {"User-Agent", "Accept"})
        response.read.assert_called_once_with(feeds.MAX_BYTES + 1)
        connection.close.assert_called_once()
        response.length = len(body) + 1
        with self.assertRaises(ValueError):
            feeds.download()
        response.read.reset_mock()
        for status, length, mime, encoding in (
            (301, 3, "application/json", "identity"), (500, 3, "application/json", "identity"),
            (200, 3, "text/html", "identity"), (200, 3, "application/json", "gzip"),
            (200, feeds.MAX_BYTES + 1, "application/json", "identity"),
        ):
            response.status, response.length = status, length
            response.headers.get_content_type.return_value = mime
            response.getheader.return_value = encoding
            with self.assertRaises(ValueError):
                feeds.download()
        response.read.assert_not_called()


class CacheTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.feed = feeds.SpaceFeed()
        self.clock = self.enterContext(patch.object(feeds, "utcnow", return_value=NOW))
        self.download = self.enterContext(patch.object(feeds, "download", return_value=[POINT]))

    async def test_idle_cold_start_one_request_per_window_and_freshness(self):
        self.assertEqual(self.feed.state()["status"], "empty")
        self.download.assert_not_called()
        results = await asyncio.gather(*(self.feed.refresh() for _ in range(8)))
        self.assertTrue(all(x["status"] == "ok" and not x["stale"] for x in results))
        current = await self.feed.refresh()
        self.assertEqual(current["observedAt"], POINT["time"])
        self.assertEqual(current["fetchedAt"], feeds.stamp(NOW))
        self.assertTrue(0 < current["retryAfter"] <= 300)
        self.clock.return_value = NOW + timedelta(hours=5)
        self.assertTrue(self.feed.state()["stale"])
        self.download.assert_called_once_with()

    async def test_offline_retry_and_recovery(self):
        self.download.side_effect = TimeoutError("internal error text")
        failed = await self.feed.refresh()
        self.assertEqual(failed["status"], "error")
        self.assertEqual(failed["points"], [])
        self.assertIsNone(failed["observedAt"])
        self.assertNotIn("internal", failed["error"])
        self.assertTrue(0 < failed["retryAfter"] <= 60)
        await self.feed.refresh()
        self.download.assert_called_once_with()
        self.feed.next_attempt = 0
        self.download.side_effect = None
        self.assertIsNone((await self.feed.refresh())["error"])

    async def test_keep_last_good_data_and_timestamp_on_failure_or_regression(self):
        good = await self.feed.refresh()
        self.clock.return_value += timedelta(minutes=8)
        self.download.side_effect = [ValueError(), [dict(POINT, time="2026-01-31T21:00:00Z")]]
        for _ in range(2):
            self.feed.next_attempt = 0
            state = await self.feed.refresh()
            self.assertEqual(state["status"], "error")
            self.assertTrue(state["stale"])
            for key in ("fetchedAt", "observedAt", "points"):
                self.assertEqual(state[key], good[key])

    async def test_asgi_routes_only_an_explicit_empty_json_post_triggers_a_fetch(self):
        app = FastAPI()
        feeds.add_feeds(app)

        async def request(method="POST", body=b"{}", mime=b"application/json", query=b""):
            scope = {"type": "http", "path": "/api/space", "method": method,
                     "headers": [(b"content-type", mime)], "query_string": query}
            messages = []

            async def receive():
                return {"type": "http.request", "body": body}

            async def send(event):
                messages.append(event)

            await app(scope, receive, send)
            return messages[0]["status"], json.loads(messages[-1]["body"])

        self.assertEqual((await request("GET"))[1]["status"], "empty")
        self.assertEqual((await request(query=b"extra=0"))[0], 400)
        self.assertEqual((await request(mime=b"text/plain"))[0], 415)
        self.assertEqual((await request(body=b" "*129))[0], 413)
        for bad in (b"", b"{", b"[]", b'{"url":"ignored"}'):
            self.assertEqual((await request(body=bad))[0], 400)
        self.download.assert_not_called()
        self.assertEqual((await request(body=b"{ }"))[1]["status"], "ok")
        self.assertEqual((await request("GET"))[1]["points"], [POINT])
        self.download.assert_called_once_with()
