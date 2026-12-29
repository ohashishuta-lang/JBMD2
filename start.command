#!/bin/zsh
set -eu
cd -- "$(dirname "$0")"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if [[ ! -x .venv/bin/python ]]; then
  if ! command -v python3.11 >/dev/null; then
    echo 'Python 3.11 is required. See README.en.md for setup instructions.'
    echo 'Python 3.11 が必要です。README.md の手順を参照してください。'
    exit 1
  fi
  python3.11 -m venv .venv
fi
if ! .venv/bin/python -B -c 'import fastapi, uvicorn, websockets' 2>/dev/null; then
  if [[ ! -d wheels ]]; then
    echo 'Install the web dependencies as described in README.en.md.'
    echo 'Web依存が未導入です。README.md の初回セットアップを実行してください。'
    exit 1
  fi
  (cd wheels && shasum -a 256 -c SHA256SUMS)
  .venv/bin/python -m pip --isolated --disable-pip-version-check install --no-cache-dir --no-index --find-links wheels -r requirements.txt
fi
exec .venv/bin/python -B -m jbmd serve --open "$@"
