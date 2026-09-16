#!/usr/bin/env python3
"""
Novel Duelist 로컬 서버.

기존 `python -m http.server`를 대체한다. 하는 일:
  1) 정적 파일 서빙 (index.html, js/, styles.css)
  2) P2P 대전용 시그널링 중계 (/signal/*)

⚠️ 외부 의존성이 없다. 표준 라이브러리만 쓴다.
   WebSocket 대신 **HTTP 폴링**으로 시그널링을 처리한다 —
   방 코드 교환은 몇 초에 한 번이면 충분하고, 실제 게임 데이터는
   연결 후 WebRTC 데이터 채널로 P2P 직통하므로 서버를 거치지 않는다.

실행:  python server.py [포트]
"""

import json
import os
import sys
import threading
import time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 5173

# ── 시그널링 방 저장소 ────────────────────────────────────────
# rooms[code] = {
#   'created': ts,
#   'peers': { 'host': {...}, 'guest': {...} },   # SDP/ICE 보관함
#   'mailbox': { 'host': [msg, ...], 'guest': [...] }
# }
_rooms = {}
_lock = threading.Lock()

ROOM_TTL = 600          # 10분간 활동 없으면 방 폐기
MAX_ROOMS = 100
MAX_MAILBOX = 200


def _prune_rooms():
    """오래된 방 정리. 서버가 무한히 자라지 않게 한다."""
    now = time.time()
    dead = [c for c, r in _rooms.items() if now - r['touched'] > ROOM_TTL]
    for c in dead:
        del _rooms[c]
    # 그래도 너무 많으면 오래된 것부터 버린다
    if len(_rooms) > MAX_ROOMS:
        for c, _ in sorted(_rooms.items(), key=lambda kv: kv[1]['touched'])[:len(_rooms) - MAX_ROOMS]:
            del _rooms[c]


def _room(code, create=False):
    r = _rooms.get(code)
    if r is None and create:
        r = _rooms[code] = {
            'touched': time.time(),
            'mailbox': {'host': [], 'guest': []},
        }
    if r is not None:
        r['touched'] = time.time()
    return r


def _merge_ledger(old, new):
    """장부 두 벌을 합친다 (DECISIONS #195). 항목은 잃지 않고, 실례는 3건까지 모은다."""
    out = dict(old)
    for key, e in new.items():
        if not isinstance(e, dict):
            continue
        prev = out.get(key)
        if not isinstance(prev, dict):
            out[key] = e
            continue
        merged = dict(prev)
        merged['count'] = max(prev.get('count', 0), e.get('count', 0))
        merged['lastSeen'] = max(str(prev.get('lastSeen') or ''), str(e.get('lastSeen') or ''))
        merged['firstSeen'] = min(str(prev.get('firstSeen') or '9'), str(e.get('firstSeen') or '9'))
        merged['sources'] = sorted(set(prev.get('sources') or []) | set(e.get('sources') or []))
        seen, samples = set(), []
        for s in (prev.get('samples') or []) + (e.get('samples') or []):
            sig = json.dumps(s, sort_keys=True, ensure_ascii=False)
            if sig in seen:
                continue
            seen.add(sig)
            samples.append(s)
        merged['samples'] = samples[:3]
        out[key] = merged
    return out


class Handler(SimpleHTTPRequestHandler):
    # 기본 로그가 너무 시끄러워서 시그널링만 남긴다
    def log_message(self, fmt, *args):
        if '/signal/' in (self.path or ''):
            sys.stderr.write("[signal] %s\n" % (fmt % args))

    # ── 공통 응답 헬퍼 ──
    def _json(self, obj, status=200):
        body = json.dumps(obj, ensure_ascii=False).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Access-Control-Allow-Origin', '*')
        self.end_headers()
        self.wfile.write(body)

    def _read_json(self):
        try:
            n = int(self.headers.get('Content-Length') or 0)
            if n <= 0:
                return {}
            return json.loads(self.rfile.read(n).decode('utf-8'))
        except Exception:
            return {}

    def end_headers(self):
        # 개발 중에는 캐시가 수정 반영을 방해한다
        if not self.path.startswith('/signal/'):
            self.send_header('Cache-Control', 'no-cache, no-store, must-revalidate')
        super().end_headers()

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        self.end_headers()

    # ── 🗒️ 장부 내보내기 (DECISIONS #192) ──
    #
    # 왜 필요한가: 미구현 효과 장부(#186)는 브라우저 저장소(IndexedDB)에 쌓인다.
    # 유저가 크롬에서 카드를 만들면 그 기록은 **유저의 크롬 안에만** 있어서
    # 같이 보며 구현 후보를 고를 수가 없다 (유저 신고).
    # 그래서 저장소 안의 파일로 흘려보낸다 — 파일이면 git에도 남고 함께 볼 수 있다.
    #
    # ⚠️ 쓰기 경로를 **한 파일로 못 박는다.** 경로를 인자로 받으면 그 순간 임의 파일
    #    쓰기 구멍이 된다 (이 서버는 0.0.0.0에 바인드되어 있다).
    # ⚠️ 크기 상한을 둔다 — 장부가 커져도 저장소를 채우지 않게.
    # 🐛 장부만 열었더니 **한 층 위에서 같은 문제가 반복됐다**: 유저가 크롬에서 만든
    #    카드군도 그 브라우저 안에만 있어서 함께 볼 수 없었다. 그래서 몇 가지 개발용
    #    스냅샷을 더 연다 — 단, **열어 둔 이름만** 쓴다 (경로를 인자로 받지 않는다).
    SNAPSHOT_FILES = {
        'ledger': '_verify/effect-requests.json',    # 🗒️ 미구현 효과 장부 (#186·#192)
        'archetypes': '_verify/archetypes.json',     # ⚜️ 카드군 목록 (#194)
        'cards': '_verify/cards.json',               # 🃏 보관함 요약 (그림 제외)
    }
    LEDGER_MAX_BYTES = 1_000_000

    def _save_ledger(self, kind='ledger'):
        target = self.SNAPSHOT_FILES.get(kind)
        if target is None:
            self._json({'ok': False, 'error': '열려 있지 않은 이름입니다'}, 404)
            return
        n = int(self.headers.get('Content-Length') or 0)
        if n <= 0 or n > self.LEDGER_MAX_BYTES:
            self._json({'ok': False, 'error': '본문 크기가 0이거나 상한(1MB)을 넘습니다'}, 413)
            return
        raw = self.rfile.read(n)
        try:
            data = json.loads(raw.decode('utf-8'))
        except Exception as e:
            self._json({'ok': False, 'error': 'JSON 이 아닙니다: %s' % e}, 400)
            return
        if not isinstance(data, (dict, list)):
            self._json({'ok': False, 'error': '객체나 배열이어야 합니다'}, 400)
            return
        path = os.path.join(os.path.dirname(os.path.abspath(__file__)), target)
        os.makedirs(os.path.dirname(path), exist_ok=True)

        # 🗒️ **장부는 덮어쓰지 않고 합친다** (DECISIONS #195).
        #    🐛 유저가 크롬에서 쌓은 3건을 내 브라우저의 내보내기가 통째로 지웠다.
        #       장부는 "무엇을 만들고 싶어 했는가"의 누적이라 브라우저마다 따로 쌓이고,
        #       덮어쓰면 마지막에 내보낸 브라우저의 사본만 남는다.
        #    ⚠️ 횟수는 **더 큰 쪽**을 쓴다. 더하면 같은 브라우저가 다시 내보낼 때마다
        #       불어난다 — 브라우저별 집계를 따로 두기 전까지는 과소집계가 과대집계보다 낫다.
        #    ⚠️ 카드군·카드는 합치지 않는다. 그건 **한 브라우저의 현재 모습**이 맞고,
        #       합치면 지운 것이 되살아난다.
        if kind == 'ledger' and isinstance(data, dict) and os.path.exists(path):
            try:
                with open(path, encoding='utf-8') as f:
                    old = json.load(f)
                if isinstance(old, dict):
                    data = _merge_ledger(old, data)
            except Exception as e:
                print('[ledger] 기존 파일을 읽지 못해 덮어씁니다: %s' % e)

        with open(path, 'w', encoding='utf-8') as f:
            json.dump(data, f, ensure_ascii=False, indent=1, sort_keys=True)
        self._json({'ok': True, 'file': target, 'count': len(data)})

    # ── 시그널링 ──
    def do_POST(self):
        p = self.path.split('?')[0]
        if p.startswith('/_verify/') and p[len('/_verify/'):] in self.SNAPSHOT_FILES:
            self._save_ledger(p[len('/_verify/'):])
            return
        if not self.path.startswith('/signal/'):
            self.send_error(404)
            return

        action = self.path[len('/signal/'):].split('?')[0]
        data = self._read_json()
        code = str(data.get('room') or '').strip().upper()
        role = data.get('role')

        if not code or role not in ('host', 'guest'):
            self._json({'ok': False, 'error': 'room / role 이 필요합니다'}, 400)
            return

        with _lock:
            _prune_rooms()

            if action == 'join':
                r = _room(code, create=True)
                other = 'guest' if role == 'host' else 'host'
                self._json({
                    'ok': True,
                    'room': code,
                    'role': role,
                    'peerPresent': len(r['mailbox'][other]) > 0 or r.get(other + '_seen', False),
                })
                r[role + '_seen'] = True
                return

            if action == 'send':
                r = _room(code, create=True)
                target = 'guest' if role == 'host' else 'host'
                box = r['mailbox'][target]
                if len(box) >= MAX_MAILBOX:
                    self._json({'ok': False, 'error': '메일박스가 가득 찼습니다'}, 429)
                    return
                box.append(data.get('msg'))
                self._json({'ok': True, 'queued': len(box)})
                return

            if action == 'poll':
                r = _room(code)
                if r is None:
                    self._json({'ok': True, 'messages': [], 'roomExists': False})
                    return
                box = r['mailbox'][role]
                msgs, box[:] = list(box), []
                other = 'guest' if role == 'host' else 'host'
                self._json({
                    'ok': True,
                    'messages': msgs,
                    'roomExists': True,
                    'peerPresent': r.get(other + '_seen', False),
                })
                return

            if action == 'leave':
                if code in _rooms:
                    del _rooms[code]
                self._json({'ok': True})
                return

        self._json({'ok': False, 'error': 'unknown action'}, 404)

    def do_GET(self):
        if self.path.startswith('/signal/rooms'):
            with _lock:
                _prune_rooms()
                self._json({'ok': True, 'rooms': list(_rooms.keys())})
            return
        super().do_GET()


def main():
    # 실행 위치와 무관하게 이 파일이 있는 폴더를 서빙한다.
    # (Start-Process 등으로 띄우면 CWD가 달라져 404가 난다)
    os.chdir(os.path.dirname(os.path.abspath(__file__)))

    server = ThreadingHTTPServer(('0.0.0.0', PORT), Handler)
    print('=' * 56)
    print('  Novel Duelist 서버')
    print('  게임      : http://localhost:%d/index.html' % PORT)
    print('  시그널링  : POST /signal/{join,send,poll,leave}')
    print('  (Ctrl+C 로 종료)')
    print('=' * 56)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print('\n서버를 종료합니다.')
        server.shutdown()


if __name__ == '__main__':
    main()
