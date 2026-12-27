"""Resume lite scoring only during MiniMax's verified free promotion.

Trial first; bulk requires a review marker matching the exact trial results.
No paid model fallback or billing changes. Only transport timeouts and rejected output formats are retried.
"""
import argparse
import datetime as dt
import email.utils
import fcntl
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import signal
import socket
import time
import urllib.request
import urllib.error

ROOT = Path(__file__).resolve().parents[1]
STATE = ROOT / '.cache/minimax-free-score-v2'
PROMPT_FILE = ROOT / 'scripts/minimax_lite_prompt.txt'
PROMPT = PROMPT_FILE.read_text()
PROMPT_SHA256 = hashlib.sha256(PROMPT.encode()).hexdigest()
# 本机 llama.cpp OpenAI 兼容服务（2026-12-05 从 Ollama 迁来；服务端 -np 1，同时只处理一个请求）
LLM_URL = 'http://127.0.0.1:8080/v1/chat/completions'
MODEL = 'qwen4-35b-a3b'
OFFER = 'https://ollama.com/library/minimax-m3.1-flash:cloud'
# Stop 14 minutes before the advertised promotion ends, including in-flight calls.
STOP = dt.datetime(2026, 10, 22, 23, 45, tzinfo=dt.timezone.utc).timestamp()
SPEC = importlib.util.spec_from_file_location('lite', ROOT / 'trial/lite/lite_score.py')
lite = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(lite)
KEYS = lite.PLUS + ['违背圣经', '围绕自己', '像世俗歌'] + list(lite.MINUS)


def write_json(path, value):
    tmp = path.with_suffix('.tmp')
    tmp.write_text(json.dumps(value, ensure_ascii=False, indent=2))
    tmp.replace(path)


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def rows(path):
    return [json.loads(x) for x in path.read_text().splitlines() if x.strip()] if path.exists() else []


def lyric_key(lyrics):
    # Keep word and line boundaries; never equate "nowhere" with "now here".
    normalized = '\n'.join(' '.join(line.split()) for line in lyrics.splitlines() if line.strip())
    return hashlib.sha256(normalized.encode()).hexdigest()


def check_time():
    if time.time() >= STOP - 300:
        raise RuntimeError('FREE_WINDOW_CLOSED: no new requests within 5 minutes of stop')


def _verify_offer():
    check_time()
    with urllib.request.urlopen(OFFER, timeout=20) as response:
        server_time = email.utils.parsedate_to_datetime(response.headers['Date']).timestamp()
        if abs(server_time - time.time()) > 300 or server_time >= STOP - 300:
            raise RuntimeError('Untrusted clock or free window closed')
        html = response.read().decode()
    plain = ' '.join(re.sub('<[^>]+>', ' ', html).split())
    if 'free until Oct 22, 2026 11:59 PM UTC' not in plain:
        raise RuntimeError('Official free offer missing or changed; refusing inference')
    (STATE / 'offer.html').write_text(html)



def verify_offer():
    while True:
        try:
            return _verify_offer()
        except Exception as error:
            transient = (isinstance(error, TimeoutError) or
                         isinstance(error, urllib.error.URLError) and
                         not isinstance(error, urllib.error.HTTPError) and
                         isinstance(error.reason, (TimeoutError, socket.gaierror, ConnectionError)))
            if not transient:
                raise
            print('Free-offer network check unavailable; no inference; checking again in 30s', flush=True)
            write_json(STATE / 'status.json', {
                'state': 'offer_check_backoff', 'pid': os.getpid(),
                'reason': str(error), 'stop_utc': '2026-10-22T23:45:00Z'})
            for _ in range(30):
                check_time()
                time.sleep(1)


class RetryableOutputError(ValueError):
    """Rejected generation; retry the unchanged request, never salvage its score."""


def ask(song):
    check_time()
    body = {'model': MODEL, 'temperature': 0, 'max_tokens': 16384,
            'chat_template_kwargs': {'enable_thinking': False},
            'messages': [{'role': 'user', 'content': PROMPT + song['lyrics']}]}
    request = urllib.request.Request(LLM_URL,
                                     json.dumps(body).encode(), {'Content-Type': 'application/json'})
    # Real wall-clock bound as well as the socket timeout. Never straddle free expiry.
    signal.alarm(240)
    try:
        with urllib.request.urlopen(request, timeout=230) as response:
            result = json.loads(response.read())
    finally:
        signal.alarm(0)
    write_json(STATE / 'last-response.json', result)
    if result.get('error'):
        raise ValueError('API error; stopping without retry')
    choice = result['choices'][0]
    if choice.get('finish_reason') == 'length':
        raise RetryableOutputError('Output truncated at generation limit')
    if choice.get('finish_reason') != 'stop':
        raise ValueError('Incomplete API response; stopping')
    raw = choice['message']['content']
    text = re.sub(r'<think>.*?</think>', '', raw, flags=re.S)
    answers = {}
    for key in KEYS:
        matches = re.findall(rf'(?m)^\s*{key}\s*[=＝:：]\s*(是|否)\s*$', text)
        if len(matches) != 1:
            raise RetryableOutputError(f'Invalid or duplicate field {key}: {text[:300]}')
        answers[key] = matches[0] == '是'
    summary = re.search(r'(?m)^总评\s*[=＝:：]\s*(.+)$', text)
    if not summary or len(summary[1].strip()) > 60:
        raise RetryableOutputError('Missing or oversized summary')
    answers['一句话'] = summary[1].strip()
    for key in ['属性', '福音', '经文', '围绕自己']:
        if not re.search(rf'(?m)^{key}依据\s*[=＝:：]\s*\S', text):
            raise RetryableOutputError(f'Missing review evidence: {key}')
    usage = result.get('usage') or {}
    return answers, raw, {'prompt_eval_count': usage.get('prompt_tokens'), 'eval_count': usage.get('completion_tokens'),
                          'done_reason': choice.get('finish_reason')}


def is_transport_timeout(error):
    # HTTP errors (including billing, quota, auth and rate limits) never retry.
    return not isinstance(error, urllib.error.HTTPError) and (
        isinstance(error, TimeoutError) or
        isinstance(error, urllib.error.URLError) and isinstance(error.reason, TimeoutError))


def ask_with_recovery(song):
    attempts = 0
    while True:
        try:
            return ask(song)
        except Exception as error:
            if not (is_transport_timeout(error) or isinstance(error, RetryableOutputError)):
                raise
            attempts += 1
            output_error = isinstance(error, RetryableOutputError)
            if output_error:
                with (STATE / 'rejected-responses.jsonl').open('a') as audit:
                    audit.write(json.dumps({'at': dt.datetime.now(dt.timezone.utc).isoformat(),
                        'song_id': song['id'], 'reason': str(error),
                        'response': json.loads((STATE / 'last-response.json').read_text())},
                        ensure_ascii=False) + '\n')
            delay = min(15 * attempts, 60)
            write_json(STATE / 'status.json', {
                'state': 'output_backoff' if output_error else 'timeout_backoff', 'pid': os.getpid(), 'mode': 'bulk',
                'song_id': song['id'], 'attempts': attempts, 'reason': str(error), 'retry_in_seconds': delay,
                'stop_utc': '2026-10-22T23:45:00Z'})
            print(f'Retry {song["id"]} ({type(error).__name__}): checking free offer before retry in {delay}s', flush=True)
            # Each second checks the deadline; no sleep or new call crosses it.
            for _ in range(delay):
                check_time()
                time.sleep(1)
            review = json.loads((STATE / 'review.json').read_text())
            if (review.get('approved') is not True or
                review.get('prompt_sha256') != digest(PROMPT_FILE) or
                digest(PROMPT_FILE) != PROMPT_SHA256 or
                review.get('rubric_sha256') != digest(ROOT / 'trial/lite/lite_score.py') or
                review.get('trial_sha256') != digest(STATE / 'trial-results.jsonl')):
                raise RuntimeError('Review changed; refusing recovery')
            verify_offer()  # Network failures wait for verification; no unverified inference.


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('mode', choices=['prepare', 'trial', 'bulk'])
    args = parser.parse_args()
    STATE.mkdir(parents=True, exist_ok=True)
    lock = (STATE / 'run.lock').open('w')
    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    queue = json.loads((ROOT / 'trial/lite/queue-all.json').read_text())
    done = set(json.loads((ROOT / 'data/lite-scores.json').read_text()))
    for path in [ROOT / '.cache/lite-win-20261020.jsonl', ROOT / 'trial/lite/results-gemma4_26b.jsonl']:
        done.update(row['id'] for row in rows(path))
    pending = [song for song in queue if song['id'] not in done]
    remaining, missing = [], []
    for song in pending:
        lyrics = re.sub(r'协助平台为这首歌曲添加歌词，?将使更多家人受益', '', song['lyrics']).strip()
        if not lyrics:
            missing.append(song['id'])
        else:
            remaining.append({**song, 'lyrics': lyrics})
    if args.mode == 'prepare':
        sample = []
        for lang in ['zh', 'en']:
            group = [s for s in remaining if s['lang'] == lang]
            sample += [group[round(i * (len(group) - 1) / 9)] for i in range(10)]
        write_json(STATE / 'trial.json', sample)
        write_json(STATE / 'queue.json', remaining)
        write_json(STATE / 'missing-lyrics.json', missing)
        print(f'Prepared {len(sample)} trial songs; {len(remaining)} scorable; {len(missing)} missing lyrics')
        return
    if args.mode == 'bulk':
        review = json.loads((STATE / 'review.json').read_text())
        if review.get('approved') is not True or review['trial_sha256'] != digest(STATE / 'trial-results.jsonl'):
            raise RuntimeError('Trial has not passed review')
        if review.get('rubric_sha256') != digest(ROOT / 'trial/lite/lite_score.py'):
            raise RuntimeError('Scoring rubric changed after trial review')
        if review.get('prompt_sha256') != digest(PROMPT_FILE):
            raise RuntimeError('Prompt changed after trial review')
        trial_rows = rows(STATE / 'trial-results.jsonl')
        sample_ids = {song['id'] for song in json.loads((STATE / 'trial.json').read_text())}
        if len(trial_rows) != 20 or len(sample_ids) != 20 or {row['id'] for row in trial_rows} != sample_ids:
            raise RuntimeError('Expected exactly the 20 reviewed trial songs')
        for row in trial_rows:
            if row.get('prompt_sha256') != PROMPT_SHA256 or row['total'] != lite.score(row['answers']):
                raise RuntimeError('Trial prompt or computed score mismatch')
    songs = json.loads((STATE / ('trial.json' if args.mode == 'trial' else 'queue.json')).read_text())
    output = STATE / ('trial-results.jsonl' if args.mode == 'trial' else 'results.jsonl')
    cached = rows(output)
    if any(row.get('prompt_sha256') != PROMPT_SHA256 for row in cached):
        raise RuntimeError('Cached results use a different prompt; preserve them and use a new trial folder')
    done.update(row['id'] for row in cached)
    reusable = {}
    if args.mode == 'bulk':
        trial_results = rows(STATE / 'trial-results.jsonl')
        done.update(row['id'] for row in trial_results)
        source_lyrics = {song['id']: song['lyrics'] for song in songs}
        for row in trial_results + cached:
            if row['id'] in source_lyrics and row.get('prompt_sha256') == PROMPT_SHA256:
                if row.get('model') != MODEL or any(type(row['answers'].get(k)) is not bool for k in KEYS) or row['total'] != lite.score(row['answers']):
                    raise RuntimeError('Invalid reusable score')
                reusable.setdefault(lyric_key(source_lyrics[row['id']]), row)
        # Finish known duplicates first, then groups covering the most song IDs.
        groups = {}
        for song in songs:
            if song['id'] not in done:
                groups.setdefault(lyric_key(song['lyrics']), []).append(song)
        ordered = sorted(groups, key=lambda key: (key not in reusable, -len(groups[key])))
        songs = [song for key in ordered for song in groups[key]]
    def timed_out(*_):
        raise TimeoutError('Inference wall-clock limit reached')
    signal.signal(signal.SIGALRM, timed_out)
    checked = 0
    completed = 0
    try:
        for song in songs:
            if song['id'] in done:
                continue
            check_time()
            key = lyric_key(song['lyrics'])
            source = reusable.get(key)
            if source is None and time.monotonic() - checked > 60:
                verify_offer()
                checked = time.monotonic()
            start = time.time()
            if source is None:
                answers, raw, usage = ask_with_recovery(song) if args.mode == 'bulk' else ask(song)
            else:
                answers, raw = source['answers'], source['raw']
                usage = {'prompt_eval_count': 0, 'eval_count': 0, 'done_reason': 'reused'}
            record = {'id': song['id'], 'answers': answers, 'total': lite.score(answers),
                      'lyrics_sha256': key,
                      'prompt_sha256': PROMPT_SHA256,
                      'model': MODEL, 'sec': round(time.time() - start, 2), 'raw': raw,
                      'usage': usage, 'at': dt.datetime.now(dt.timezone.utc).isoformat()}
            if source is not None:
                record['reused_from'] = source['id']
            if args.mode == 'bulk':
                reusable.setdefault(key, record)
            with output.open('a') as f:
                f.write(json.dumps(record, ensure_ascii=False) + '\n')
                f.flush()
            completed += 1
            write_json(STATE / 'status.json', {'state': 'running', 'mode': args.mode, 'pid': os.getpid(), 'completed_this_run': completed,
                                             'last_id': song['id'], 'stop_utc': '2026-10-22T23:45:00Z'})
            print(f'{completed}: {song["id"]} {record["total"]} {record["sec"]}s', flush=True)
        write_json(STATE / 'status.json', {'state': 'complete', 'mode': args.mode, 'completed_this_run': completed})
    except Exception as error:
        write_json(STATE / 'status.json', {'state': 'stopped', 'mode': args.mode, 'reason': str(error),
                                         'completed_this_run': completed})
        raise


if __name__ == '__main__':
    main()
