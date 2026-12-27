#!/bin/zsh
# 闲时跑（JOSHUA 2026-10-14「等我不操作电脑再继续」，10-15「gemma 也改成闲时跑」「其它后台任务也都改成闲时跑」）：
# 不改任务本身，按进程名（正则）暂停 / 恢复：键盘鼠标一动（闲 < 60 秒）就 kill -STOP，闲满 10 分钟再 kill -CONT；
# 停着期间新冒出来的同名进程也一起停。停着时 Ollama 5 分钟没请求会自己卸模型，内存还回来。
# 第二个参数 = 排队的外层脚本（如 SCREEN 里等着的 gemma-d457）：它们还在就不退出，免得队列后面的任务没人管。
#   nohup zsh trial/idle_gate.sh "rubric_v3.py|focus_tag.py" "gemma-.*-run.sh|pipeline2.sh" >> .cache/idle-gate.log 2>&1 &
PAT=${1:?要给进程名}; KEEP=${2:-$1}
state=run
while pgrep -f "$PAT" >/dev/null || pgrep -f "$KEEP" >/dev/null; do
  idle=$(ioreg -c IOHIDSystem | awk '/HIDIdleTime/ {print int($NF/1e9); exit}')
  if [[ $idle -lt 60 ]]; then
    pkill -STOP -f "$PAT" && [[ $state == run ]] && echo "$(date '+%F %T') 暂停（JOSHUA 在用电脑）"; state=stop
  elif [[ $state == stop && $idle -ge 600 ]]; then
    pkill -CONT -f "$PAT"; state=run; echo "$(date '+%F %T') 继续（闲 ${idle} 秒）"
  elif [[ $state == stop ]]; then
    pkill -STOP -f "$PAT"
  fi
  sleep 20
done
pkill -CONT -f "$PAT"; echo "$(date '+%F %T') 都结束了，退出"
