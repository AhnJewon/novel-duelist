// gcp-auth.js - 🔑 서비스 계정 JSON → Vertex 액세스 토큰 (브라우저에서)
//
// 유저 지적: *"Vertex는 json이 키 역할 하지 않나?"*
//
// 맞다. 다만 그 JSON이 **토큰은 아니다.** Vertex는 OAuth2 액세스 토큰을 요구하고,
// 서비스 계정 JSON은 그 토큰을 **받아 오기 위한 서명 재료**다:
//
//   ① JSON에서 `client_email` · `private_key`(PEM PKCS#8) · `token_uri`를 꺼낸다
//   ② JWT를 만들어 **RS256으로 서명**한다 (Web Crypto: RSASSA-PKCS1-v1_5 + SHA-256)
//   ③ `token_uri`에 `grant_type=jwt-bearer`로 보내 액세스 토큰을 받는다 (보통 1시간)
//   ④ 만료 전까지 **캐시**한다 — 매 호출마다 교환하면 느리고 시끄럽다
//
// ── ✅ 실측으로 확인한 것 (2026-09-14) ────────────────────────
//   · `https://oauth2.googleapis.com/token` — 브라우저에서 **CORS 통과**
//     (가짜 assertion에 400 JSON이 돌아왔다 = 막힌 게 아니라 도달했다)
//   · Vertex `…:generateContent` — 브라우저에서 **CORS 통과** (가짜 Bearer에 401 JSON)
//   그래서 서버 없이 이 흐름이 성립한다.
//
// ── 🔴 보안 — API 키보다 훨씬 위험하다 ───────────────────────
// 서비스 계정 **개인키**가 localStorage에 평문으로 남는다. API 키와 달리 이건 그 계정의
// 권한 전체이고, GCP 프로젝트에 닿는다. 그래서:
//   · 화면이 이 차이를 **명시적으로 경고해야 한다** (규칙 229)
//   · 최소 권한 서비스 계정(Vertex AI User)만 쓰고, 공용 PC에는 넣지 말 것
//   · 그게 부담이면 `gcloud auth print-access-token`으로 받은 **토큰만** 붙여 넣어도 된다
//     (1시간 만료. 이 파일은 둘 다 받는다)
//
// ⚠️ 이 파일은 아무것도 import하지 않는다 (llm-providers·card-keywords와 같은 사정).

/** Vertex 호출에 필요한 스코프 */
export const GCP_SCOPE = 'https://www.googleapis.com/auth/cloud-platform';
/** JWT 수명. 구글은 최대 1시간을 받는다. */
export const JWT_TTL_SEC = 3600;
/** 남은 수명이 이보다 적으면 미리 갱신한다 — 호출 도중 만료되는 것을 막는다 */
export const TOKEN_REFRESH_MARGIN_SEC = 120;

/** 붙여 넣은 값이 서비스 계정 JSON처럼 보이는가 (액세스 토큰과 구별한다) */
export function looksLikeServiceAccount(text) {
  const s = String(text || '').trim();
  if (!s.startsWith('{')) return false;
  try {
    const o = JSON.parse(s);
    return !!(o && o.private_key && o.client_email);
  } catch (e) { return false; }
}

/**
 * 서비스 계정 JSON을 쓸 수 있는 모양으로 판다. 못 읽으면 null.
 * ⚠️ 모르는 모양에 예외를 던지지 않는다 — 설정 화면이 이걸 매 입력마다 부른다.
 */
export function parseServiceAccount(text) {
  if (!looksLikeServiceAccount(text)) return null;
  try {
    const o = JSON.parse(String(text).trim());
    return {
      clientEmail: String(o.client_email),
      privateKeyPem: String(o.private_key),
      // 없으면 표준 엔드포인트. 오래된 키 파일에는 빠져 있기도 하다.
      tokenUri: String(o.token_uri || 'https://oauth2.googleapis.com/token'),
      projectId: o.project_id ? String(o.project_id) : ''
    };
  } catch (e) { return null; }
}

/** 바이트·문자열을 base64url로 (JWT는 `+/=`를 쓰지 않는다) */
export function base64Url(input) {
  let bin;
  if (typeof input === 'string') {
    // ⚠️ btoa는 라틴1만 받는다 — UTF-8을 먼저 바이트로 바꾼다
    bin = String.fromCharCode(...new TextEncoder().encode(input));
  } else {
    bin = String.fromCharCode(...new Uint8Array(input));
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * JWT 클레임. **순수 함수**라 하네스가 시계·비밀 없이 검사한다.
 * @param nowSec 지금 (초). 넘기면 재현 가능하다.
 */
export function buildJwtClaims({ clientEmail, tokenUri, scope = GCP_SCOPE, nowSec, ttlSec = JWT_TTL_SEC }) {
  const iat = Math.floor(Number.isFinite(nowSec) ? nowSec : Date.now() / 1000);
  return {
    iss: clientEmail,
    scope,
    aud: tokenUri,
    iat,
    // ⚠️ 구글은 exp - iat이 1시간을 넘으면 거절한다
    exp: iat + Math.min(JWT_TTL_SEC, Math.max(60, ttlSec))
  };
}

/** PEM(PKCS#8) → ArrayBuffer. 헤더·개행을 걷어낸다. */
function pemToArrayBuffer(pem) {
  const body = String(pem || '')
    .replace(/-----BEGIN [^-]+-----/g, '')
    .replace(/-----END [^-]+-----/g, '')
    .replace(/\s+/g, '');
  const bin = atob(body);
  const buf = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
  return buf.buffer;
}

/** 서명용 개인키를 Web Crypto로 들여온다 */
export async function importPrivateKey(pem) {
  return crypto.subtle.importKey(
    'pkcs8', pemToArrayBuffer(pem),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false, ['sign']
  );
}

/**
 * 서명된 JWT를 만든다 (RS256).
 * @param signer 테스트에서 키를 갈아 끼우기 위한 주입점 (규칙 153의 패턴)
 */
export async function signServiceAccountJwt(sa, { nowSec, ttlSec, signer = null } = {}) {
  const header = { alg: 'RS256', typ: 'JWT' };
  const claims = buildJwtClaims({ clientEmail: sa.clientEmail, tokenUri: sa.tokenUri, nowSec, ttlSec });
  const unsigned = `${base64Url(JSON.stringify(header))}.${base64Url(JSON.stringify(claims))}`;
  const key = signer || await importPrivateKey(sa.privateKeyPem);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(unsigned));
  return `${unsigned}.${base64Url(sig)}`;
}

// 🗝️ 토큰 캐시 — `client_email`마다 하나. 만료 전에는 재사용한다.
//    ⚠️ 메모리에만 둔다. localStorage에 넣으면 **토큰까지** 디스크에 남는다.
const _tokenCache = new Map();

/** 테스트·로그아웃용 */
export function clearAccessTokenCache() { _tokenCache.clear(); }

/** 캐시에 살아 있는 토큰이 있으면 돌려준다 (없으면 null) — 순수하게 검사 가능하다 */
export function cachedAccessToken(clientEmail, nowSec) {
  const now = Math.floor(Number.isFinite(nowSec) ? nowSec : Date.now() / 1000);
  const hit = _tokenCache.get(clientEmail);
  if (!hit) return null;
  return (hit.expEpoch - TOKEN_REFRESH_MARGIN_SEC > now) ? hit.token : null;
}

export function rememberAccessToken(clientEmail, token, expEpoch) {
  _tokenCache.set(clientEmail, { token, expEpoch });
}

/**
 * 서비스 계정으로 액세스 토큰을 받아 온다 (캐시 우선).
 * @returns {Promise<string>} 액세스 토큰
 */
export async function getAccessToken(sa, { nowSec, fetchImpl = null } = {}) {
  const now = Math.floor(Number.isFinite(nowSec) ? nowSec : Date.now() / 1000);
  const cached = cachedAccessToken(sa.clientEmail, now);
  if (cached) return cached;

  const assertion = await signServiceAccountJwt(sa, { nowSec: now });
  const doFetch = fetchImpl || fetch;
  const resp = await doFetch(sa.tokenUri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion
    })
  });
  if (!resp.ok) {
    const t = await resp.text().catch(() => '');
    throw new Error(`GCP 토큰 교환 실패 (HTTP ${resp.status}): ${t.slice(0, 200)}`);
  }
  const data = await resp.json();
  if (!data || !data.access_token) throw new Error('GCP 토큰 응답에 access_token이 없습니다.');
  rememberAccessToken(sa.clientEmail, data.access_token,
    now + (parseInt(data.expires_in) || JWT_TTL_SEC));
  return data.access_token;
}

/**
 * 🌐 Vertex 엔드포인트의 `PROJECT` 자리를 서비스 계정의 프로젝트로 채운다.
 * 🐛 기본 URL에 `PROJECT`가 그대로 남아 있으면 404가 나는데, 원인이 URL이라는 걸
 *    알아채기 어렵다 — JSON에 프로젝트가 적혀 있으니 코드가 채운다.
 */
export function fillProjectInUrl(url, projectId) {
  if (!projectId) return url;
  return String(url || '').replace(/\bPROJECT\b/g, projectId);
}
