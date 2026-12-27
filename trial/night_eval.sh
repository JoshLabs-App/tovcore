#!/bin/zsh
# 每晚 23:00 由 launchd 调起（~/Library/LaunchAgents/com.joshua.tovcore-night-eval.plist），跑到 07:00 停（O-68）。
# caffeinate 让 Mac 跑的时候不睡；日志 ~/Library/Logs/tovcore-night-eval.log
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
cd "$(dirname "$0")/.." || exit 1
exec caffeinate -i uv run trial/night_eval.py run --until 07:00
