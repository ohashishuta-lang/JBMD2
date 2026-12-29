"""Offline JBMD command line. Only the serve command needs the web stack."""

import argparse
import json
import sys
from pathlib import Path

from . import __version__
from .archive import Archive
from .cases import CASE_IDS
from .devices import DeviceError
from .engine import comparison, recompute, run_case
from .suite import run_suite


def _parse(argv):
    parser = argparse.ArgumentParser(
        prog="python -m jbmd", allow_abbrev=False,
        description="JBMD2 架空の演習装置による連接試験。結果はJSONで出力します。",
    )
    parser.add_argument("--version", action="version", version=f"JBMD2 {__version__}")
    parser.add_argument("--db", type=Path, default=Path.home() / ".jbmd" / "runs.sqlite3",
                        help="SQLite保存先。既定は ~/.jbmd/runs.sqlite3")
    commands = parser.add_subparsers(dest="command", required=True)

    def sub(name, help_text):
        return commands.add_parser(name, help=help_text, description=help_text, allow_abbrev=False)

    web = sub("serve", "ローカルの演習画面を起動")
    web.add_argument("--port", type=int, default=8712)
    web.add_argument("--open", action="store_true", help="ブラウザを開く")
    web.add_argument("--viewer-host", help="閲覧専用の別入口を設けるPCのプライベートIPv4")
    web.add_argument("--viewer-port", type=int, help="閲覧専用ポート（1024〜65535）")

    run = sub("run", "合成事例を最後まで実行し、新規試行として保存")
    run.add_argument("case", choices=CASE_IDS)
    suite = sub("suite", "全事例で基準受信機と到着順受信機または指定受信機を検査")
    for command in (run, suite):
        command.add_argument("--mode", choices=("process", "memory"), default="process")
    run.add_argument("--export", type=Path, metavar="DIR", help="DIRの下に試行IDのフォルダーを作成")
    receivers = run.add_mutually_exclusive_group()
    receivers.add_argument("--receiver", choices=("strict", "last"),
                           help="strictは通常版、lastは旧版を採用する比較用の誤実装")
    for target in (receivers, suite):
        target.add_argument("--receiver-cmd", nargs=argparse.REMAINDER, metavar="PROGRAM",
                            help="信頼できるローカル受信機のプログラムと引数。必ず末尾に指定")

    sub("list", "保存した試行を新しい順に表示")
    verify = sub("verify", "書き出した試行フォルダーまたはZIPの整合性を確認")
    verify.add_argument("directory", type=Path, metavar="PATH")
    replay = sub("replay", "保存済みの履歴を表示。再計算は行わない")
    replay.add_argument("id")
    replay.add_argument("--tick", type=int, help="指定秒のフレームだけを表示")
    sub("recompute", "内蔵装置で新しい試行を作り、元の記録と照合").add_argument("id")
    compare = sub("compare", "2つの試行について、指定した条件差だけを許容して比較")
    compare.add_argument("left")
    compare.add_argument("right")
    compare.add_argument("--change", choices=("none", "delay", "receiver"), default="none")
    export = sub("export", "保存した試行を指定先の下に試行ID別で書き出す")
    export.add_argument("id")
    export.add_argument("directory", type=Path)

    args = parser.parse_args(argv)
    if args.command == "serve":
        if not 1 <= args.port <= 65535:
            parser.error("--port は1〜65535で指定してください")
        if args.viewer_host is not None or args.viewer_port is not None:
            if args.viewer_host is None or args.viewer_port is None:
                parser.error("--viewer-host と --viewer-port は組で指定してください")
            if not 1024 <= args.viewer_port <= 65535 or args.viewer_port == args.port:
                parser.error("閲覧用には操作用と異なる1024〜65535のポートを指定してください")
    if args.command in ("run", "suite") and args.receiver_cmd is not None:
        if args.mode != "process" or not args.receiver_cmd or not args.receiver_cmd[0].strip():
            parser.error("--receiver-cmd には process モードで実行する受信機を指定してください")
    return args


def _summary(meta, status, reason):
    keys = ("run", "case", "receiver", "mode", "started")
    return dict({key: meta.get(key) for key in keys}, status=status, reason=reason)


def _result(trial):
    return dict(_summary(trial["meta"], trial["status"], trial["reason"]),
                frames=len(trial["frames"]),
                failed_ticks=[row["tick"] for row in trial["frames"] if row["errors"]])


def _dispatch(args):
    if args.command == "verify":
        trial = Archive.verify(args.directory.expanduser())
        return {**_result(trial), "integrity": "ok"}, True

    db = Archive(args.db.expanduser())
    if args.command == "suite":
        result = run_suite(db, mode=args.mode, receiver_cmd=args.receiver_cmd)
        return result, result["status"] == "passed"
    if args.command == "list":
        return [_summary(row, row["status"], row["reason"]) for row in db.list_runs()], True
    if args.command == "run":
        trial = run_case(db, args.case, mode=args.mode, receiver=args.receiver or "strict",
                         receiver_cmd=args.receiver_cmd)
        result = _result(trial)
        if args.export is not None:
            result["export"] = str(db.export(result["run"], args.export.expanduser()))
        return result, trial["status"] == "passed"
    if args.command == "export":
        folder = db.export(args.id, args.directory.expanduser())
        return {"run": args.id, "export": str(folder)}, True
    if args.command == "compare":
        report = comparison(db.get(args.left), db.get(args.right), args.change)
        return report, report["comparable"]
    if args.command == "recompute":
        report = recompute(db, db.get(args.id))
        return report, report["comparable"] and report["same"]
    if args.command == "replay":
        trial = db.get(args.id)
        if args.tick is None:
            return trial, True
        if not 0 <= args.tick < len(trial["frames"]):
            raise ValueError(f"指定した時刻の記録がありません（{args.tick}秒）")
        return trial["frames"][args.tick], True
    raise ValueError("未対応のコマンドです")


def main(argv=None):
    args = _parse(argv)
    try:
        if args.command == "serve":
            try:
                from .server import serve
            except ModuleNotFoundError as exc:
                raise ValueError(
                    f"画面起動に必要なモジュール {exc.name} がありません。依存関係を確認してください。"
                ) from exc
            options = {}
            if args.viewer_host is not None:
                options["viewer"] = (args.viewer_host, args.viewer_port)
            serve(args.db.expanduser(), args.port, open_browser=args.open, **options)
            return 0
        result, ok = _dispatch(args)
        print(json.dumps(result, ensure_ascii=False, allow_nan=False))
        return 0 if ok else 1
    except (DeviceError, OSError, ValueError) as exc:
        print(json.dumps({"error": str(exc)}, ensure_ascii=False), file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        print("中断しました。", file=sys.stderr)
        return 130


if __name__ == "__main__":
    sys.exit(main())
