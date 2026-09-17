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

실행:  python server.py [포트] [--host 0.0.0.0]

🔒 기본은 **로컬호스트 전용**이다 (DECISIONS #214).
   예전엔 `0.0.0.0`에 바인드해서, 같은 망의 누구나 프로젝트 폴더를 **통째로** 읽을 수 있었다.
   쓰기 경로는 화이트리스트로 잘 막혀 있었는데 읽기는 아무도 안 봤다. 실측으로 노출된 것:
     · `_verify/user-deck.json` — 6.4MB, 유저 카드 전체(base64 그림 32장)
     · `nsfw-pack/` · `js/flavor.local.js` — `.gitignore`가 "절대 올리지 않는다"고 적은 것
     · `.git/` · `CLAUDE.md`
   LAN 대전(PvP 시그널링)을 하려면 `--host 0.0.0.0`으로 **명시적으로** 연다.
   막기만 하면 우회하게 되므로 길은 열어 두되, 열면 무엇이 공개되는지 화면에 적는다.
"""

import json
import os
import sys
import threading
import time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

_args = [a for a in sys.argv[1:] if not a.startswith('--')]
PORT = int(_args[0]) if _args else 5173

# 🔒 기본 로컬호스트. `--host 0.0.0.0` 또는 NOVEL_DUELIST_HOST 로만 LAN에 연다.
HOST = os.environ.get('NOVEL_DUELIST_HOST', '127.0.0.1')
for _i, _a in enumerate(sys.argv):
    if _a == '--host' and _i + 1 < len(sys.argv):
        HOST = sys.argv[_i + 1]
    elif _a.startswith('--host='):
        HOST = _a.split('=', 1)[1]

# 🚫 브라우저가 **한 번도 요청하지 않는** 것은 응답하지 않는다.
#    ⚠️ `nsfw-pack/pack.js`와 `js/flavor.local.js`는 게임이 실제로 로드하므로 **막을 수 없다** —
#       그 둘은 로컬호스트 바인드가 지킨다. 여기 목록은 "브라우저가 결코 안 쓰는 것"만이다.
DENY_PREFIXES = ('.git', '_verify/user-deck.json')

# ── 시그널링 방 저장소 ────────────────────────────────────────
# rooms[code] = {
#   'created': ts,
#   'peers': { 'host': {...}, 'guest': {...} },   # SDP/ICE 보관함
#   'mailbox': { 'host': [msg, ...], 'guest': [...] }
# }
_rooms = {}
_lock = threading.Lock()
# 🔒 스냅샷 파일의 읽기-수정-쓰기를 직렬화한다 (DECISIONS #214) — 방 락과 다른 자원이라 따로 둔다.
_file_lock = threading.Lock()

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
    def _allowed_origin(self):
        """🔒 이 서버가 응답을 읽게 허용할 출처 (DECISIONS #214).

        🐛 예전엔 `*`였다. 그래서 유저가 보고 있는 **아무 웹페이지나** `fetch`로
           `localhost:5173/_verify/cards`에 써서 개발 산출물을 덮어쓸 수 있었다.
           피해 범위는 화이트리스트 3파일로 제한돼 있었지만 출처 검사가 아예 없었다.
        자기 자신(같은 포트)만 허용한다 — 게임은 같은 출처에서 도므로 영향이 없다.
        """
        origin = self.headers.get('Origin')
        if not origin:
            return None          # 같은 출처 요청엔 헤더 자체가 없다 — 줄 필요도 없다
        allowed = {'http://localhost:%d' % PORT, 'http://127.0.0.1:%d' % PORT}
        return origin if origin in allowed else None

    def _json(self, obj, status=200):
        body = json.dumps(obj, ensure_ascii=False).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        allow = self._allowed_origin()
        if allow:
            self.send_header('Access-Control-Allow-Origin', allow)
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
        # 🔒 프리플라이트도 같은 출처만 허용한다 — 여기서 `*`를 주면 위 검사가 무의미하다.
        self.send_response(204)
        allow = self._allowed_origin()
        if allow:
            self.send_header('Access-Control-Allow-Origin', allow)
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
        # 🔒 읽기-수정-쓰기는 **락 안에서** 한다 (DECISIONS #214).
        #    🐛 `ThreadingHTTPServer`인데 락이 없었다. 크롬과 내장 브라우저가 동시에 내보내면
        #       (바로 #195가 상정한 상황이다) 늦게 쓴 쪽이 이기고 **다른 쪽의 병합이 사라진다** —
        #       합치기로 고치려던 바로 그 버그가 경쟁 조건으로 되돌아온다.
        #       시그널링 핸들러는 `_lock`을 쓰고 있었는데 여기만 빠져 있었다.
        with _file_lock:
            if kind == 'ledger' and isinstance(data, dict) and os.path.exists(path):
                try:
                    with open(path, encoding='utf-8') as f:
                        old = json.load(f)
                    if isinstance(old, dict):
                        data = _merge_ledger(old, data)
                except Exception as e:
                    print('[ledger] 기존 파일을 읽지 못해 덮어씁니다: %s' % e)

            # 💾 **원자적으로** 쓴다. `open(path,'w')`는 먼저 자르므로, 그 사이에 죽으면
            #    장부가 잘린 채로 남는다 — 누적 기록에서 그건 손실이다.
            tmp = path + '.tmp'
            with open(tmp, 'w', encoding='utf-8') as f:
                json.dump(data, f, ensure_ascii=False, indent=1, sort_keys=True)
            os.replace(tmp, path)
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
            # 🔒 방 코드를 **열거해 주지 않는다** (DECISIONS #214).
            #    join에 코드 말고 다른 비밀이 없으므로 코드가 곧 입장권이다 — 목록을 주는 것은
            #    "빠진 피어로 들어오세요"와 같다. 개수만 알려 준다(디버깅 용도는 그걸로 족하다).
            with _lock:
                _prune_rooms()
                self._json({'ok': True, 'count': len(_rooms)})
            return
        # 🚫 브라우저가 결코 요청하지 않는 경로는 거부한다.
        path = self.path.split('?', 1)[0].lstrip('/')
        if any(path == p or path.startswith(p + '/') or path.startswith(p) for p in DENY_PREFIXES):
            self.send_error(404, 'Not Found')
            return
        super().do_GET()


def main():
    # 실행 위치와 무관하게 이 파일이 있는 폴더를 서빙한다.
    # (Start-Process 등으로 띄우면 CWD가 달라져 404가 난다)
    os.chdir(os.path.dirname(os.path.abspath(__file__)))

    server = ThreadingHTTPServer((HOST, PORT), Handler)
    print('=' * 56)
    print('  Novel Duelist 서버')
    print('  게임      : http://localhost:%d/index.html' % PORT)
    print('  시그널링  : POST /signal/{join,send,poll,leave}')
    print('  바인드    : %s:%d' % (HOST, PORT))
    if HOST not in ('127.0.0.1', 'localhost', '::1'):
        # 🔓 열었으면 **무엇이 공개되는지** 말한다 — 조용히 열면 열린 줄 모른다.
        print('-' * 56)
        print('  ⚠️  경고: 같은 네트워크의 누구나 이 폴더를 읽을 수 있습니다.')
        print('     여기에는 보유 카드(_verify/*.json)와 로컬 플레이버 팩')
        print('     (js/flavor.local.js · nsfw-pack/)이 포함됩니다.')
        print('     LAN 대전이 끝나면 --host 없이 다시 띄우세요.')
    print('  (Ctrl+C 로 종료)')
    print('=' * 56)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print('\n서버를 종료합니다.')
        server.shutdown()


if __name__ == '__main__':
    main()
