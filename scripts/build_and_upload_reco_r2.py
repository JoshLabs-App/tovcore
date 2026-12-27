#!/usr/bin/env python3
"""
Builds TovCore's Cloud Recommendation v2 Shards and uploads them to Cloudflare R2 (`tovcore-media`):
- `reco/starter-pools-v2.json`: 8 Taste Cluster Archetypes + Time-of-Day / Worship-Flow pools (compact song metadata included).
- `reco/sim-v2/00.json` .. `reco/sim-v2/3f.json`: 64 FNV-1a hash-bucketed shards containing each playable song's
  compact profile, Top-12 Content/Scripture/Theology neighbors, and Top-6 Sequential Worship Flow transitions.
Also generates `workers/tovcore-reco/seed-cooccur.sql` to seed initial collaborative & sequential worship edges in D1.
"""
import os
import sys
import json
import gzip
import math
import glob
import urllib.request
import urllib.error
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'trial'))
import review_standard as std  # 通过线 / 深度好歌线的唯一来源：data/review-standard.json
PASS_LINE = std.PASS_LINE
DEEP_GEM_LINE = std.LINES['deep_gem']
POOL_PATH = os.path.join(ROOT, 'web', 'dist', 'reco-pool.json')
SSR_SONG_DIR = os.path.join(ROOT, 'web', 'dist', 'ssr-data', 'song')
TAXONOMY_PATH = os.path.join(ROOT, 'data', 'taxonomy.json')
OUT_DIR = os.path.join(ROOT, '.cache', 'reco-v2-shards')

def fnv1a_bucket(song_id: str) -> str:
    h = 2166136261
    for ch in song_id:
        h ^= ord(ch)
        h = (h * 16777619) & 0xFFFFFFFF
    return f"{h & 63:02x}"

CLUSTER_META = {
    'zh_modern_praise': {
        'id': 'zh_modern_praise',
        'lang': 'zh',
        'zh': '华语现代敬拜与颂赞',
        'en': 'Mandarin Modern Worship',
        'descZh': '赞美之泉、约书亚、生命河等现代敬拜团高分诗歌',
        'descEn': 'Contemporary Mandarin worship anthems & band praise',
        'color': '#5b46a8',
    },
    'zh_hymn_classic': {
        'id': 'zh_hymn_classic',
        'lang': 'zh',
        'zh': '经典圣诗与教义颂赞',
        'en': 'Classic Chinese Hymns',
        'descZh': '历经世代检验的传统圣诗与三一真神颂歌',
        'descEn': 'Time-tested traditional hymns & doctrinal praise',
        'color': '#2b5b84',
    },
    'zh_scripture_psalm': {
        'id': 'zh_scripture_psalm',
        'lang': 'zh',
        'zh': '诗篇经文与生命见证',
        'en': 'Psalms & Scripture Songs',
        'descZh': '紧扣圣经章节、小羊诗歌与经文吟唱',
        'descEn': 'Scripture-rooted psalms & faithful testimonies',
        'color': '#2c7a5b',
    },
    'zh_quiet_devotion': {
        'id': 'zh_quiet_devotion',
        'lang': 'zh',
        'zh': '十架恩典与安静灵修',
        'en': 'Cross, Grace & Quiet Devotion',
        'descZh': '适合晨更、圣餐默想与深夜交托的安静慢歌',
        'descEn': 'Reflective slow songs on the Cross, grace, and prayer',
        'color': '#7c4d3a',
    },
    'en_modern_anthem': {
        'id': 'en_modern_anthem',
        'lang': 'en',
        'zh': '英文现代敬拜赞美',
        'en': 'Modern Worship Anthems',
        'descZh': '当代英文敬拜团高神学分代表作',
        'descEn': 'High-theology contemporary English worship songs',
        'color': '#4a55a2',
    },
    'en_hymn_getty': {
        'id': 'en_hymn_getty',
        'lang': 'en',
        'zh': '英文现代圣诗与经典',
        'en': 'Modern & Classic Hymns',
        'descZh': 'Getty、CityAlight、Sovereign Grace 与古典圣诗',
        'descEn': 'Keith & Kristyn Getty, CityAlight, Sovereign Grace & classic hymns',
        'color': '#1f6e75',
    },
    'en_psalm_acoustic': {
        'id': 'en_psalm_acoustic',
        'lang': 'en',
        'zh': '英文经文诗篇与原声',
        'en': 'Scripture Psalms & Acoustic',
        'descZh': '扎根诗篇与经文的原声敬拜作品',
        'descEn': 'Scripture-rich acoustic worship & psalms',
        'color': '#3a7d5c',
    },
    'en_cross_grace': {
        'id': 'en_cross_grace',
        'lang': 'en',
        'zh': '十架救赎与安静亲近',
        'en': 'Cross, Grace & Reflection',
        'descZh': '聚焦基督救赎、宝血与安静祷告的英文慢歌',
        'descEn': 'Christ-centered reflective songs on redemption and grace',
        'color': '#6e476b',
    },
}

HYMN_ARTISTS_ZH = {'传统圣诗', '世纪颂赞', '圣徒诗歌', '赞美诗(新编)', '普天颂赞', '教会圣诗', '生命圣诗'}
SCRIPTURE_ARTISTS_ZH = {'小羊诗歌', '泥土音乐', '迦南诗选', '盛晓玫', '林婉容', '天韵诗歌', '角声使团', '沙仑玫瑰'}
MODERN_ARTISTS_ZH = {'赞美之泉', '约书亚乐团', '生命河灵粮堂', '同心圆', '基恩敬拜', 'C3诗歌', '新心音乐', '玻璃海乐团', '有情天'}

HYMN_ARTISTS_EN = {'Keith & Kristyn Getty', 'CityAlight', 'Sovereign Grace Music', 'Traditional', 'Indelible Grace', 'Fernando Ortega', 'Matt Boswell', 'Matt Papa'}
SCRIPTURE_ARTISTS_EN = {'Shane & Shane', "The Porter's Gate", 'Sons of Korah', 'Wendell Kimbrough', 'Poor Bishop Hooper'}
QUIET_THEMES = {'cross', 'blood_of_christ', 'grace', 'forgiveness', 'healing', 'comfort', 'prayer', 'peace', 'trust', 'repentance', 'suffering', 'rest_in_god'}

SCENE_NEXT = {
    'opening': ['praise', 'worship'],
    'praise': ['worship', 'praise'],
    'worship': ['response', 'communion', 'prayer', 'worship'],
    'communion': ['response', 'prayer', 'sending'],
    'prayer': ['response', 'sending'],
    'response': ['sending', 'response'],
    'sending': ['opening', 'praise'],
}

def classify_cluster(lang_group, artist, themes, tempo, styles, era, lean, refs):
    tset = set(themes)
    sset = set(styles)
    if lang_group == 'zh':
        if era == 'hymn' or 'hymn' in sset or lean == 'trad' or artist in HYMN_ARTISTS_ZH:
            return 'zh_hymn_classic'
        if artist in SCRIPTURE_ARTISTS_ZH or (len(refs) >= 2 and tempo != 'f'):
            return 'zh_scripture_psalm'
        if tempo == 's' and (tset & QUIET_THEMES):
            return 'zh_quiet_devotion'
        if artist in MODERN_ARTISTS_ZH or tempo == 'f':
            return 'zh_modern_praise'
        if len(refs) >= 1:
            return 'zh_scripture_psalm'
        return 'zh_quiet_devotion' if tempo == 's' else 'zh_modern_praise'
    else:
        if era == 'hymn' or 'hymn' in sset or lean == 'trad' or artist in HYMN_ARTISTS_EN:
            return 'en_hymn_getty'
        if artist in SCRIPTURE_ARTISTS_EN or 'acoustic' in sset or (len(refs) >= 2 and tempo != 'f'):
            return 'en_psalm_acoustic'
        if tempo == 's' and (tset & QUIET_THEMES):
            return 'en_cross_grace'
        return 'en_modern_anthem'

def load_theme_names():
    zh_map, en_map = {}, {}
    if os.path.exists(TAXONOMY_PATH):
        tax = json.load(open(TAXONOMY_PATH))
        for item in tax.get('themes', []):
            zh_map[item['code']] = item.get('zh', item['code'])
            en_map[item['code']] = item.get('en', item['code'])
    return zh_map, en_map

def load_ssr_scripture():
    """Extract scripture chapter refs, book codes, and R-codes from ssr-data/song/*.bin."""
    scripture_by_id = {}
    if not os.path.exists(SSR_SONG_DIR):
        return scripture_by_id
    files = glob.glob(os.path.join(SSR_SONG_DIR, '*.bin'))
    print(f"Scanning {len(files)} SSR song shards for scripture & R1-R10 metadata...")
    for path in files:
        try:
            with gzip.open(path, 'rt', encoding='utf-8') as f:
                data = json.load(f)
            for sid, obj in data.items():
                books = [b.get('url', '').replace('/book/', '').strip('/') for b in (obj.get('books') or []) if b.get('url')]
                refs_zh = []
                refs_en = []
                for sc in (obj.get('scripture') or []):
                    rz = (sc.get('r') or '').split(':')[0].split('：')[0].strip()
                    re = (sc.get('en') or '').split(':')[0].strip()
                    if rz and rz not in refs_zh:
                        refs_zh.append(rz)
                    if re and re not in refs_en:
                        refs_en.append(re)
                ev = obj.get('e') or {}
                hits = [h.get('code') for h in (ev.get('hits') or []) if isinstance(h, dict) and str(h.get('code', '')).startswith('R')]
                title_en = ((ev.get('en') or {}).get('title_en') or obj.get('altTitle') or '').strip()
                scripture_by_id[sid] = {
                    'books': books[:4],
                    'refsZh': refs_zh[:3],
                    'refsEn': refs_en[:3],
                    'rHits': list(dict.fromkeys(hits))[:5],
                    'titleEn': title_en[:120],
                }
        except Exception:
            continue
    print(f"Loaded scripture metadata for {len(scripture_by_id)} songs.")
    return scripture_by_id

def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    sim_dir = os.path.join(OUT_DIR, 'sim-v2')
    os.makedirs(sim_dir, exist_ok=True)

    theme_zh, theme_en = load_theme_names()
    scripture_map = load_ssr_scripture()

    pool_data = json.load(open(POOL_PATH))
    rows = pool_data.get('songs', [])
    print(f"Loaded {len(rows)} songs from reco-pool.json")

    songs = {}
    for r in rows:
        sid = r[0]
        title = r[1] or ''
        artist = r[2] or ''
        work_key = (r[3] or title.lower().strip())[:60]
        season = r[4] or ''
        has_mp3 = bool(r[5])
        has_yt = bool(r[6])
        if not (has_mp3 or has_yt):
            continue
        themes = [x for x in (r[7] or '').split(',') if x][:6]
        tempo = r[8] or ''
        raw_lang = r[9] or 'zh'
        lang_group = 'en' if raw_lang == 'en' else 'zh'
        scenes = [x for x in (r[10] or '').split(',') if x][:4]
        tier = r[11] or ''
        styles = [x for x in (r[12] or '').split(',') if x][:4]
        era = r[13] or ''
        lean = r[15] or 'mid'
        focus = r[20] or ''
        theo = r[21] if isinstance(r[21], (int, float)) else None
        if theo is None or theo < PASS_LINE:
            continue
        sc_info = scripture_map.get(sid, {})
        books = sc_info.get('books', [])
        refs_zh = sc_info.get('refsZh', [])
        refs_en = sc_info.get('refsEn', [])
        r_hits = sc_info.get('rHits', [])
        title_en = sc_info.get('titleEn', '')

        cluster_id = classify_cluster(lang_group, artist, themes, tempo, styles, era, lean, refs_zh)
        songs[sid] = {
            'id': sid,
            't': title,
            'te': title_en,
            'a': artist,
            'wk': work_key,
            'l': lang_group,
            'th': round(float(theo), 1),
            'tp': tempo,
            'tm': themes,
            'sc': scenes,
            'st': styles,
            'er': era,
            'ln': lean,
            'fc': focus,
            'bk': books,
            'rz': refs_zh,
            're': refs_en,
            'rh': r_hits,
            'cl': cluster_id,
            'sn': season,
        }

    print(f"Eligible playable songs (theo >= {PASS_LINE}): {len(songs)}")

    # Build inverted indices for fast candidate retrieval
    by_ref = defaultdict(list)
    by_book = defaultdict(list)
    by_artist = defaultdict(list)
    by_theme = defaultdict(list)
    by_cluster = defaultdict(list)
    by_scene = defaultdict(list)

    for sid, s in songs.items():
        for rf in s['rz']:
            by_ref[rf].append(sid)
        for bk in s['bk']:
            by_book[bk].append(sid)
        if s['a']:
            by_artist[s['a']].append(sid)
        for tm in s['tm']:
            by_theme[tm].append(sid)
        by_cluster[s['cl']].append(sid)
        for sc in s['sc']:
            by_scene[sc].append(sid)

    # Sort each inverted list by theological score desc, then richness of metadata
    def quality_key(sid):
        s = songs[sid]
        richness = (1 if s['rz'] else 0) + (1 if s['tm'] else 0) + (1 if s['tp'] else 0)
        return (s['th'], richness, len(s['rh']))

    for idx_map in (by_ref, by_book, by_artist, by_theme, by_cluster, by_scene):
        for k in idx_map:
            idx_map[k].sort(key=quality_key, reverse=True)

    # Cap overly broad inverted lists to top 220 high-quality representatives so neighbor scoring is O(1) and ultra-high quality
    CAP = 200
    theme_idf = {}
    N = max(len(songs), 1)
    for tm, sids in by_theme.items():
        theme_idf[tm] = round(2.6 / math.log10(10 + len(sids)), 3)

    def compact_card(s, why_zh='', why_en=''):
        out = {
            'id': s['id'],
            't': s['t'],
            'a': s['a'],
            'l': s['l'],
            'th': s['th'],
            'tp': s['tp'],
            'cl': s['cl'],
        }
        if s['te']:
            out['te'] = s['te']
        if s['tm']:
            out['tm'] = s['tm'][:3]
        if s['rz']:
            out['rz'] = s['rz'][:2]
        if s['re']:
            out['re'] = s['re'][:2]
        if s['sc']:
            out['sc'] = s['sc'][:2]
        if why_zh:
            out['wz'] = why_zh
            out['we'] = why_en or why_zh
        return out

    # Compute Top-10 Content/Scripture/Theology neighbors + Top-5 Sequential Flow next songs for every song
    buckets = defaultdict(dict)
    cooccur_edges = []

    all_sids = list(songs.keys())
    print("Computing hybrid neighbors (Scripture + Theology R1-R10 + Theme IDF + Worship Flow)...")
    for idx_num, sid in enumerate(all_sids):
        s = songs[sid]
        cand_scores = {}
        cand_why = {}

        def add_cand(cid, delta, wz, we, priority):
            if cid == sid:
                return
            cs = songs[cid]
            if cs['wk'] and cs['wk'] == s['wk']:
                return
            if cs['l'] != s['l']:
                delta *= 0.35
            prev = cand_scores.get(cid, 0.0)
            cand_scores[cid] = prev + delta
            if cid not in cand_why or priority > cand_why[cid][0]:
                cand_why[cid] = (priority, wz, we)

        # 1. Exact Scripture Chapter matches (Highest theological & thematic signal)
        for i, rf in enumerate(s['rz']):
            rf_en = s['re'][i] if i < len(s['re']) else rf
            peers = by_ref[rf]
            w = 4.2 if len(peers) <= 120 else 2.6
            for cid in peers[:90]:
                add_cand(cid, w, f"同引经文 {rf}", f"Shares Scripture {rf_en}", 4)

        # 2. Scripture Book matches
        for bk in s['bk'][:2]:
            for cid in by_book[bk][:60]:
                add_cand(cid, 1.3, "同卷圣经经文脉络", "Same biblical book context", 2)

        # 3. Rare / Specific Themes (IDF weighted)
        for tm in s['tm']:
            idf = theme_idf.get(tm, 0.9)
            t_zh = theme_zh.get(tm, tm)
            t_en = theme_en.get(tm, tm)
            for cid in by_theme[tm][:100]:
                add_cand(cid, idf * 1.8, f"同唱「{t_zh}」主题", f"Shares “{t_en}” theme", 3)

        # 4. Same Artist (Capped during final selection so it doesn't dominate)
        for cid in by_artist[s['a']][:35]:
            add_cand(cid, 2.1, f"同属 {s['a']} 敬拜作品", f"Also by {s['a']}", 1)

        # 5. Bonus for matching Theological R-codes, Cluster, Tempo, Focus, and high Theology score
        s_rh = set(s['rh'])
        ranked = []
        for cid, base_sc in cand_scores.items():
            cs = songs[cid]
            bonus = (cs['th'] - 7.0) * 0.45
            if cs['cl'] == s['cl']:
                bonus += 0.65
            if cs['tp'] and cs['tp'] == s['tp']:
                bonus += 0.35
            if cs['fc'] and cs['fc'] == s['fc']:
                bonus += 0.25
            if s_rh and cs['rh']:
                overlap = len(s_rh.intersection(cs['rh']))
                bonus += overlap * 0.3
            ranked.append((base_sc + bonus, cid))

        ranked.sort(reverse=True)

        # Diversity selection: max 2 per same artist, max 3 per same reason, unique workKey
        sim_out = []
        flow_out = []
        seen_wk = {s['wk']}
        artist_cnt = defaultdict(int)
        target_next_scenes = set()
        for sc in s['sc']:
            target_next_scenes.update(SCENE_NEXT.get(sc, ['worship', 'response']))
        if not target_next_scenes:
            target_next_scenes = {'worship', 'response'}

        for sc_val, cid in ranked:
            cs = songs[cid]
            wk = cs['wk'] or cs['t']
            if wk in seen_wk:
                continue
            if artist_cnt[cs['a']] >= 2:
                continue
            _, wz, we = cand_why.get(cid, (0, '神学与敬拜脉络相近', 'Related worship & theology'))
            if len(sim_out) < 8:
                sim_out.append([cid, round(sc_val, 2), wz, we])
                seen_wk.add(wk)
                artist_cnt[cs['a']] += 1
            # Also evaluate for sequential worship flow (A -> B)
            if len(flow_out) < 5:
                scene_match = bool(set(cs['sc']) & target_next_scenes)
                tempo_ok = (not s['tp']) or (not cs['tp']) or (s['tp'] == cs['tp']) or ('worship' in cs['sc'])
                if (scene_match or cs['cl'] == s['cl']) and tempo_ok and cs['l'] == s['l']:
                    flow_wz = f"敬拜流向自然衔接 · {wz}"
                    flow_we = f"Smooth worship transition · {we}"
                    flow_out.append([cid, round(sc_val + (0.9 if scene_match else 0.0), 2), flow_wz, flow_we])

        b = fnv1a_bucket(sid)
        buckets[b][sid] = {
            'c': compact_card(s),
            's': sim_out,
            'n': flow_out,
        }

        # Collect top high-confidence edges to seed D1 reco_cooccur
        if s['th'] >= 8.2 and sim_out:
            for cid, w_val, _, _ in sim_out[:2]:
                if len(cooccur_edges) < 1200:
                    cooccur_edges.append((sid, cid, round(min(w_val, 8.0), 2), round(min(w_val * 0.85, 6.5), 2)))

    # Write 64 bucket files
    sizes = []
    for b_idx in range(64):
        b_key = f"{b_idx:02x}"
        b_path = os.path.join(sim_dir, f"{b_key}.json")
        payload = json.dumps(buckets[b_key], ensure_ascii=False, separators=(',', ':'))
        with open(b_path, 'w', encoding='utf-8') as f:
            f.write(payload)
        sizes.append(len(payload))
    print(f"Wrote 64 sim-v2 shards: avg {sum(sizes)//64//1024} KB, max {max(sizes)//1024} KB")

    # Build starter-pools-v2.json (8 Taste Cluster pools + Time-of-Day pools + Worship Scene pools)
    def pick_diverse(sids, limit=36, max_per_artist=2):
        out = []
        ac = defaultdict(int)
        wk_seen = set()
        for sid in sids:
            s = songs[sid]
            wk = s['wk'] or s['t']
            if wk in wk_seen or ac[s['a']] >= max_per_artist:
                continue
            wk_seen.add(wk)
            ac[s['a']] += 1
            out.append(compact_card(s))
            if len(out) >= limit:
                break
        return out

    clusters_payload = {}
    for cid, meta in CLUSTER_META.items():
        clusters_payload[cid] = {
            **meta,
            'songs': pick_diverse(by_cluster[cid], limit=40, max_per_artist=2),
        }

    # Time-of-day & scene pools for zh and en
    context_pools = {}
    for lg in ('zh', 'en'):
        lg_sids = [sid for sid in all_sids if songs[sid]['l'] == lg]
        lg_sids.sort(key=quality_key, reverse=True)
        morning = [sid for sid in lg_sids if songs[sid]['tp'] == 's' or 'prayer' in songs[sid]['sc'] or 'devotion' in songs[sid]['sc'] or songs[sid]['rz']]
        evening = [sid for sid in lg_sids if songs[sid]['tp'] == 's' and (set(songs[sid]['tm']) & QUIET_THEMES)]
        sunday = [sid for sid in lg_sids if ('praise' in songs[sid]['sc'] or 'worship' in songs[sid]['sc'] or 'opening' in songs[sid]['sc']) and songs[sid]['th'] >= 8.0]
        deep_gems = [sid for sid in lg_sids if songs[sid]['th'] >= DEEP_GEM_LINE and len(by_artist[songs[sid]['a']]) <= 25 and songs[sid]['rz']]
        context_pools[lg] = {
            'morning': pick_diverse(morning, 28, 2),
            'evening': pick_diverse(evening, 28, 2),
            'sunday': pick_diverse(sunday, 28, 2),
            'deep_gems': pick_diverse(deep_gems, 30, 1),
        }

    starter = {
        'v': 2,
        'generatedAt': '2026-11-20T23:30:00Z',
        'clusters': clusters_payload,
        'contexts': context_pools,
        'themes': {'zh': theme_zh, 'en': theme_en},
    }
    starter_path = os.path.join(OUT_DIR, 'starter-pools-v2.json')
    starter_json = json.dumps(starter, ensure_ascii=False, separators=(',', ':'))
    with open(starter_path, 'w', encoding='utf-8') as f:
        f.write(starter_json)
    print(f"Wrote starter-pools-v2.json: {len(starter_json)//1024} KB")

    # Write seed SQL for D1 reco_cooccur
    seed_sql_path = os.path.join(ROOT, 'workers', 'tovcore-reco', 'seed-cooccur.sql')
    now_ms = 1795235400000
    with open(seed_sql_path, 'w', encoding='utf-8') as f:
        f.write("-- Seed initial high-confidence worship flow & co-occurrence edges\n")
        batch = []
        for src, dst, cw, sw in cooccur_edges[:600]:
            s1 = src.replace("'", "''")
            s2 = dst.replace("'", "''")
            batch.append(f"('{s1}','{s2}',{cw},{sw},{now_ms})")
        for i in range(0, len(batch), 100):
            chunk = ",\n".join(batch[i:i+100])
            f.write(f"INSERT OR IGNORE INTO reco_cooccur (src_id, dst_id, co_weight, seq_weight, updated_at) VALUES\n{chunk};\n")
    print(f"Wrote {seed_sql_path} ({min(len(cooccur_edges), 600)} seed edges)")

    if '--upload' in sys.argv:
        upload_to_r2(starter_path, sim_dir)

def upload_to_r2(starter_path, sim_dir):
    token_path = os.path.expanduser('~/.config/cloudflare/token')
    token = open(token_path).read().strip()
    acc = 'YOUR_CLOUDFLARE_ACCOUNT_ID'
    bucket = 'tovcore-media'

    jobs = [('reco/starter-pools-v2.json', starter_path)]
    for b_idx in range(64):
        b_key = f"{b_idx:02x}"
        jobs.append((f"reco/sim-v2/{b_key}.json", os.path.join(sim_dir, f"{b_key}.json")))

    def put_one(item):
        r2_key, local_path = item
        data = open(local_path, 'rb').read()
        url = f"https://api.cloudflare.com/client/v4/accounts/{acc}/r2/buckets/{bucket}/objects/{r2_key}"
        for attempt in range(4):
            try:
                req = urllib.request.Request(url, data=data, method='PUT')
                req.add_header('Authorization', f'Bearer {token}')
                req.add_header('Content-Type', 'application/json; charset=utf-8')
                req.add_header('Cache-Control', 'public, max-age=86400')
                with urllib.request.urlopen(req, timeout=45) as resp:
                    if resp.status in (200, 201):
                        return r2_key, len(data)
            except Exception as e:
                if attempt == 3:
                    raise
                import time
                time.sleep(1.5 * (attempt + 1))
        raise RuntimeError(f"Upload failed {r2_key}")

    print(f"Uploading {len(jobs)} files to R2 bucket {bucket}...")
    done = 0
    with ThreadPoolExecutor(max_workers=6) as ex:
        futures = [ex.submit(put_one, j) for j in jobs]
        for fut in as_completed(futures):
            k, sz = fut.result()
            done += 1
            if done % 16 == 0 or done == len(jobs):
                print(f"  [{done}/{len(jobs)}] uploaded ({k}: {sz//1024} KB)")

if __name__ == '__main__':
    if '--upload-only' in sys.argv:
        upload_to_r2(os.path.join(OUT_DIR, 'starter-pools-v2.json'), os.path.join(OUT_DIR, 'sim-v2'))
    else:
        main()
