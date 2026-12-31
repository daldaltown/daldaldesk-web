// PeerDesk in the browser: the computer list, adding a computer, and the remote screen.
import init, { device_id, parse_code, pair, connect, stop_connecting, set_language } from "./pkg/peerdesk_web.js?v=4efc8ba1d5";

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);

// ---------- Language ----------
// The languages PeerDesk speaks (same order as the app). The choice is kept in
// localStorage "peerdesk.lang" (shared with the website); ?lang=xx overrides it, and
// without either the browser's language is used. Texts are keyed by their English.
const LANGS = [
  ["ko", "한국어"], ["en", "English"], ["ja", "日本語"], ["zh-CN", "简体中文"],
  ["zh-TW", "繁體中文"], ["es", "Español"], ["fr", "Français"], ["de", "Deutsch"],
  ["pt-BR", "Português (Brasil)"], ["it", "Italiano"], ["ru", "Русский"],
  ["vi", "Tiếng Việt"], ["th", "ไทย"], ["id", "Bahasa Indonesia"], ["tr", "Türkçe"],
  ["pl", "Polski"], ["nl", "Nederlands"],
];
function langFromTag(tag) {
  const t = (tag || "").toLowerCase().replace("_", "-");
  const [p, ...rest] = t.split("-");
  if (p === "zh") return rest.some((x) => ["hant", "tw", "hk", "mo"].includes(x)) ? "zh-TW" : "zh-CN";
  if (p === "pt") return "pt-BR";
  if (p === "in" || p === "ms") return "id";
  return LANGS.find(([c]) => c === p)?.[0] || null;
}
function pickLang() {
  const asked = langFromTag(params.get("lang"));
  if (asked) return asked;
  try {
    const saved = JSON.parse(localStorage.getItem("peerdesk.lang") || "null");
    if (LANGS.some(([c]) => c === saved)) return saved;
  } catch {}
  for (const t of navigator.languages || [navigator.language]) {
    const l = langFromTag(t);
    if (l) return l;
  }
  return "en";
}
const LANG = pickLang();
let DICT = {};
if (LANG !== "ko" && LANG !== "en") {
  try { DICT = await (await fetch(`i18n/${LANG}.json`)).json(); } catch {}
}
const T = (en) => DICT[en] || en;
const L = (ko, en) => (LANG === "ko" ? ko : T(en));
// Text with {0}, {1}… filled in from vals.
const LF = (ko, en, vals) => L(ko, en).replace(/\{(\d+)\}/g, (_, i) => String(vals[+i]));
document.documentElement.lang = LANG;
if (LANG !== "ko") {
  for (const el of document.querySelectorAll("[data-en]")) el.innerHTML = T(el.dataset.en);
  for (const el of document.querySelectorAll("[data-en-label]")) {
    el.setAttribute("aria-label", T(el.dataset.enLabel));
    if (el.title) el.title = T(el.dataset.enLabel);
  }
  for (const el of document.querySelectorAll("[data-en-alt]")) el.alt = T(el.dataset.enAlt);
}
// Links back to the website go to its pages in this language.
if (LANG !== "ko") {
  for (const el of document.querySelectorAll('.site-header a[href^="../"], .site-footer a[href^="../"]')) {
    el.setAttribute("href", "../" + LANG + "/" + el.getAttribute("href").slice(3));
  }
}
{
  const sel = $("lang");
  if (sel) {
    for (const [c, name] of LANGS) sel.add(new Option(name, c, false, c === LANG));
    sel.addEventListener("change", () => {
      localStorage.setItem("peerdesk.lang", JSON.stringify(sel.value));
      const u = new URL(location.href);
      u.searchParams.delete("lang");
      location.replace(u);
    });
  }
}
// Only for tests with a local relay, so only on this device; normal use goes through the public relays.
const RELAY = (["localhost", "127.0.0.1"].includes(location.hostname) && params.get("relay")) || undefined;

// ---------- Stored state ----------
const store = {
  get(k, d) {
    try { const v = localStorage.getItem("peerdesk." + k); return v === null ? d : JSON.parse(v); }
    catch { return d; }
  },
  set(k, v) { localStorage.setItem("peerdesk." + k, JSON.stringify(v)); },
};

function hex(bytes) { return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(""); }

function secret() {
  let s = store.get("secret", null);
  if (!s || !/^[0-9a-f]{64}$/.test(s)) {
    s = hex(crypto.getRandomValues(new Uint8Array(32)));
    store.set("secret", s);
  }
  return s;
}

function guessDevice() {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad|Macintosh.*Mobile/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return "iPad";
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? L("Android 휴대폰", "Android phone") : L("Android 태블릿", "Android tablet");
  if (/Macintosh/.test(ua)) return "Mac";
  if (/Windows/.test(ua)) return "Windows";
  if (/Linux|CrOS/.test(ua)) return /CrOS/.test(ua) ? "Chromebook" : "Linux";
  return L("기타 기기", "Other device");
}

const myName = () => store.get("name", "") || LF("웹 브라우저 ({0})", "Web browser ({0})", [guessDevice()]);
const computers = () => store.get("computers", []);
const saveComputers = (list) => store.set("computers", list);
const shortId = (id) => id.slice(0, 16).toUpperCase().match(/.{4}/g).join("-");

// ---------- Home ----------
const MONITOR_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M9 20h6M12 16v4"/></svg>';

function renderList() {
  const list = computers();
  const ul = $("computers");
  ul.replaceChildren();
  $("empty").hidden = list.length > 0;
  for (const c of list) {
    const li = document.createElement("li");
    li.className = "computer";
    li.innerHTML = `
      <div class="icon">${MONITOR_ICON}</div>
      <div><h3></h3><p class="id"></p></div>
      <div class="actions">
        <button type="button" class="btn btn-primary btn-small" data-connect>${L("연결", "Connect")}</button>
        <button type="button" class="more" aria-label="${L("메뉴", "Menu")}" data-menu>⋯</button>
      </div>
      <div popover class="menu card-menu">
        <button type="button" data-rename>${L("이름 바꾸기", "Rename")}</button>
        <button type="button" data-remove>${L("목록에서 삭제", "Remove from list")}</button>
      </div>`;
    li.querySelector("h3").textContent = c.name;
    li.querySelector(".id").textContent = shortId(c.id);
    const menu = li.querySelector("[popover]");
    const menuBtn = li.querySelector("[data-menu]");
    menuBtn.addEventListener("click", () => {
      const r = menuBtn.getBoundingClientRect();
      menu.style.top = `${Math.min(r.bottom + 6, innerHeight - 120)}px`;
      menu.style.left = `${Math.max(8, r.right - 220)}px`;
      menu.style.translate = "0 0";
      menu.togglePopover();
    });
    li.querySelector("[data-connect]").addEventListener("click", () => startSession(c));
    li.querySelector("[data-rename]").addEventListener("click", () => {
      menu.hidePopover();
      openRename(c);
    });
    li.querySelector("[data-remove]").addEventListener("click", () => {
      menu.hidePopover();
      if (confirm(LF("'{0}'을(를) 목록에서 삭제하시겠습니까?\n다시 추가하려면 코드와 일회용 번호가 필요합니다.", "Remove '{0}' from the list?\nTo add it again you need its code and a one-time number.", [c.name]))) {
        saveComputers(computers().filter((x) => x.id !== c.id));
        renderList();
      }
    });
    ul.append(li);
  }
}

let renaming = null;
function openRename(c) {
  renaming = c;
  $("rename-input").value = c.name;
  $("rename").showModal();
}
$("rename-cancel").addEventListener("click", () => $("rename").close());
$("rename").addEventListener("close", () => {
  const d = $("rename");
  const name = $("rename-input").value.trim();
  if (d.returnValue === "ok" && renaming && name) {
    saveComputers(computers().map((x) => (x.id === renaming.id ? { ...x, name } : x)));
    renderList();
  }
  d.returnValue = "";
  renaming = null;
});

// ---------- Add a computer ----------
function openAdd() {
  $("add-form").reset();
  $("add-error").textContent = "";
  $("add").showModal();
}
$("add-open").addEventListener("click", openAdd);
$("add-open-2").addEventListener("click", openAdd);
$("add-cancel").addEventListener("click", () => $("add").close());

$("add-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const err = $("add-error");
  err.textContent = "";
  const t = parse_code($("add-code").value);
  if (!t) {
    err.textContent = L("코드 형식이 올바르지 않습니다. 원격 컴퓨터의 달달데스크에서 [복사]한 코드를 그대로 붙여 넣으십시오.", "The code is not valid. Paste the code exactly as copied with [Copy] in daldalDesk on the remote computer.");
    $("add-code").focus();
    return;
  }
  const pin = $("add-pin").value.replace(/\D/g, "");
  if (pin && pin.length !== 6) {
    err.textContent = L("일회용 번호는 숫자 6자리입니다.", "The one-time number has 6 digits.");
    $("add-pin").focus();
    return;
  }
  const name = t.name || LF("컴퓨터 {0}", "Computer {0}", [t.id.slice(0, 4).toUpperCase()]);
  if (pin) {
    const btn = $("add-submit");
    btn.disabled = true;
    btn.textContent = L("확인하는 중…", "Checking…");
    try {
      const r = await pair(secret(), t.id, pin, myName(), RELAY);
      if (r.startsWith("wrong:")) {
        const left = Number(r.slice(6));
        err.textContent = left > 0
          ? LF("일회용 번호가 맞지 않습니다. 다시 확인하여 입력하십시오. (남은 기회 {0}번)", "The one-time number is incorrect. Please check it and try again. ({0} tries left)", [left])
          : L("일회용 번호가 맞지 않거나 5분이 지났습니다.\n원격 컴퓨터에서 새 번호를 만든 뒤 다시 입력하십시오.", "The one-time number is incorrect or 5 minutes have passed.\nCreate a new number on the remote computer and enter it again.");
        return;
      }
      if (r === "refused") {
        err.textContent = LF("'{0}'이(가) 일회용 번호를 받지 않았습니다.\n원격 컴퓨터에서 번호를 만들었는지 확인하십시오.", "'{0}' did not accept a one-time number.\nCheck that a number was created on the remote computer.", [name]);
        return;
      }
    } catch (x) {
      err.textContent = String(x);
      return;
    } finally {
      btn.disabled = false;
      btn.textContent = L("추가", "Add");
    }
  }
  const list = computers().filter((x) => x.id !== t.id);
  list.push({ id: t.id, name, added: Date.now() });
  saveComputers(list);
  renderList();
  $("add").close();
});

// ---------- This browser ----------
function renderMe() {
  const id = device_id(secret());
  $("my-code").textContent = `${myName().replace(/@/g, "")}@${id}@${id}`;
  $("my-name").value = store.get("name", "");
  $("my-name").placeholder = myName();
}
$("my-name").addEventListener("change", () => {
  store.set("name", $("my-name").value.trim().replace(/[@"\\]/g, ""));
  renderMe();
});
$("copy-code").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText($("my-code").textContent);
    $("copy-code").textContent = L("복사됨", "Copied");
    setTimeout(() => ($("copy-code").textContent = L("복사", "Copy")), 1500);
  } catch {
    getSelection().selectAllChildren($("my-code"));
  }
});

// ---------- Remote session ----------
const QUALITY = {
  speed: { fps: 60, kbps: 4000 },
  balanced: { fps: 30, kbps: 6000 },
  quality: { fps: 60, kbps: 20000 },
};

// The chosen quality. Until one is chosen the smoothest: the computer lowers it by itself
// on a slow path.
const quality = () => QUALITY[store.get("quality", "quality")] || QUALITY.quality;

let S = null; // the open WebSession
let target = null; // the computer being shown
let display = 0; // the host display being shown
let displays = [];
let decoder = null, codec = "", needKey = true, lastKeyAsk = 0;
let frameW = 0, frameH = 0;
let frames = 0;
let statsTimer = 0, wakeLock = null;
const view = { zoom: 1, x: 0, y: 0, fit: 1 };
const cursors = new Map(); // shape id -> canvas
const NO_CURSOR = { display: -1, x: 0, y: 0, visible: false, shape: 0 }; // none reported yet
let cursor = NO_CURSOR;
let mode = store.get("touchMode", "direct"); // "direct" or "touchpad"
const pad = { x: 0.5, y: 0.5 }; // touchpad pointer, 0..1

const screen = $("screen");
const ctx = screen.getContext("2d", { alpha: false, desynchronized: true });

function setStatus(text, final = false) {
  const st = $("status");
  st.hidden = !text;
  st.classList.toggle("done", final);
  $("status-text").textContent = text || "";
  $("status-actions").hidden = !final;
}

function toast(text, action, onAction, ms = 4000) {
  const t = $("toast");
  t.replaceChildren(document.createTextNode(text));
  if (action) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = action;
    b.addEventListener("click", () => { onAction(); t.hidden = true; });
    t.append(b);
  }
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.hidden = true), ms);
}

// Counts session starts and ends, so a connection that opens after leaving is not used.
let sessionNo = 0;
let sessionSince = 0;
let comebacks = 0; // reconnections by ourselves that did not last

async function startSession(c) {
  if (!("VideoDecoder" in window)) {
    alert(L("이 브라우저는 원격 화면 재생(WebCodecs)을 지원하지 않습니다.\n최신 Chrome, Edge 또는 Safari(16.4 이상)를 사용하십시오.", "This browser cannot play the remote screen (WebCodecs).\nUse a recent Chrome, Edge or Safari (16.4 or later)."));
    return;
  }
  const no = ++sessionNo;
  stop_connecting();
  target = c;
  document.body.classList.add("in-session");
  $("session").hidden = false;
  resetVideo();
  setStatus(LF("'{0}'에 연결하는 중입니다…", "Connecting to '{0}'…", [c.name]));
  try {
    const s = await connect(secret(), c.id, myName(), RELAY, (e) => no === sessionNo && onEvent(e));
    if (no !== sessionNo) { s.close(); return; }
    S = s;
    sessionSince = Date.now();
    // The computer uncovers its screen whenever a connection ends, so each one asks anew.
    setPrivacy(store.get("privacy", true));
    if (hidesScreen) S.privacy?.(true);
    showDisplay(display); // with the chosen quality
    if (channel) tabSend({ t: "reset", host: c.id }); // tabs left from the last session join again
  } catch (x) {
    if (no !== sessionNo) return;
    S = null;
    setStatus(String(x), true);
    return;
  }
  startDirect(S);
  if (displays.length) setDisplays(displays, display); // now with the new-tab buttons
  try { wakeLock = await navigator.wakeLock?.request("screen"); } catch { /* optional */ }
  clearInterval(statsTimer);
  statsTimer = setInterval(showStats, 1000);
}

// The direct path. A browser cannot reach the computer the way the app does, so
// the session starts through a relay server; over that authenticated connection it
// then sets up WebRTC, and video and input go straight between the two from then
// on. Without a direct path (blocked network, older computer) the relay stays.
let pc = null;
let direct = false;
let directRtt = 0;
const ICE = RELAY ? [] : [{ urls: ["stun:stun.l.google.com:19302", "stun:stun.cloudflare.com:3478"] }];

// Waits before trying again: a first try can fail for a passing reason, and a path that
// broke later would otherwise leave the session on the slow relay for good.
const DIRECT_RETRY = [5, 15, 60, 300];
let directTries = 0;
let directTimer = 0;
let toDirect = () => {};
async function startDirect(s) {
  if (!("RTCPeerConnection" in window)) return;
  directTries = 0;
  // Datagrams to send, whichever channel is the current one.
  s.rtc_attach((b) => toDirect(b));
  await tryDirect(s);
}

// Files take a direct connection of their own, where what is lost is sent again: on the
// picture's, one lost packet of a file could hold up the picture. Only for a computer that
// says it takes them so (0.9.38 and later). Without it they go through the relay.
const FILES_RETRY = [1, 5, 15, 60, 300];
let takesFiles = null; // the session whose computer said so
let filesPc = null;
let filesTries = 0;
let filesTimer = 0;

async function tryFiles(s) {
  if (S !== s || takesFiles !== s || filesPc) return;
  clearTimeout(filesTimer);
  const p = filesPc = new RTCPeerConnection({ iceServers: ICE });
  let no = 0;
  const over = () => {
    if (filesPc !== p) return;
    filesPc = null;
    clearTimeout(filesTimer);
    try { p.close(); } catch { /* closed */ }
    if (S !== s) return;
    if (no) s.files_detach(no);
    // Without a path for the picture there is none for files either; see `tryDirect`.
    const wait = FILES_RETRY[Math.min(filesTries++, FILES_RETRY.length - 1)];
    if (direct) filesTimer = setTimeout(tryFiles, wait * 1000, s);
  };
  try {
    filesTimer = setTimeout(over, 20000);
    const ch = p.createDataChannel("f");
    ch.binaryType = "arraybuffer";
    ch.onopen = () => {
      if (S !== s || filesPc !== p) return;
      clearTimeout(filesTimer);
      filesTries = 0;
      no = s.files_attach((b) => { if (ch.readyState === "open") ch.send(b); });
    };
    ch.onmessage = (m) => S === s && no && s.files_message(no, new Uint8Array(m.data));
    ch.onclose = over;
    // Not only "failed", which takes 15 s more: a file waits, and a new path costs little.
    p.onconnectionstatechange = () => /^(failed|disconnected)$/.test(p.connectionState) && over();
    await p.setLocalDescription(await p.createOffer());
    await gathered(p, 1500);
    if (filesPc === p && S === s) s.files_offer(p.localDescription.sdp);
  } catch (x) {
    if (DEBUG) console.log("webrtc files", x);
    over();
  }
}

async function tryDirect(s) {
  let over = false;
  const again = () => {
    if (over || S !== s) return;
    over = true;
    clearTimeout(directTimer);
    try { pc?.close(); } catch { /* closed */ }
    const wait = DIRECT_RETRY[Math.min(directTries++, DIRECT_RETRY.length - 1)];
    directTimer = setTimeout(() => S === s && tryDirect(s), wait * 1000);
  };
  try {
    const p = new RTCPeerConnection({ iceServers: ICE });
    pc = p;
    directTimer = setTimeout(again, 20000);
    // Unordered and never resent, like the app's own datagrams: a late frame is useless.
    const ch = p.createDataChannel("d", { ordered: false, maxRetransmits: 0 });
    ch.binaryType = "arraybuffer";
    ch.onopen = () => {
      if (S !== s || over) return;
      clearTimeout(directTimer);
      directTries = 0;
      direct = true;
      s.rtc_open(true);
      tryFiles(s);
    };
    ch.onclose = () => {
      if (S !== s || over) return;
      if (direct) {
        direct = false;
        s.rtc_open(false);
      }
      again();
    };
    p.onconnectionstatechange = () => p.connectionState === "failed" && ch.onclose();
    ch.onmessage = (m) => S === s && s.rtc_datagram(new Uint8Array(m.data));
    toDirect = (b) => {
      // More than this waiting is only delay: drop, the way a full network would.
      if (ch.readyState === "open" && ch.bufferedAmount < 256 * 1024) ch.send(b);
    };
    await p.setLocalDescription(await p.createOffer());
    await gathered(p, 1500);
    if (S !== s) return p.close();
    s.rtc_offer(p.localDescription.sdp);
  } catch (x) {
    if (DEBUG) console.log("webrtc", x);
    again();
  }
}

// Waits until the browser has found its addresses (or `ms` passed).
function gathered(p, ms) {
  return new Promise((done) => {
    if (p.iceGatheringState === "complete") return done();
    const t = setTimeout(done, ms);
    p.addEventListener("icegatheringstatechange", () => {
      if (p.iceGatheringState === "complete") { clearTimeout(t); done(); }
    });
  });
}

function stopDirect() {
  clearTimeout(directTimer);
  try { pc?.close(); } catch { /* closed */ }
  clearTimeout(filesTimer);
  try { filesPc?.close(); } catch { /* closed */ }
  pc = filesPc = takesFiles = null;
  filesTries = 0;
  direct = false;
  directRtt = 0;
}

async function measureDirect() {
  if (!pc || !direct) return;
  try {
    for (const r of (await pc.getStats()).values()) {
      if (r.type === "candidate-pair" && r.nominated && r.currentRoundTripTime !== undefined) {
        directRtt = r.currentRoundTripTime * 1000;
      }
    }
  } catch { /* closed */ }
}

const PAGE_TITLE = document.title;
function endSession(text) {
  sessionNo++;
  if (!FOLLOWER) stop_connecting();
  if (!FOLLOWER && tabs.size) tabSend({ t: "ended", text: text || L("첫 탭에서 연결을 끝냈습니다.", "The connection was ended in the first tab.") });
  tabs.clear();
  stopDirect();
  clearInterval(statsTimer);
  $("stats").textContent = "";
  try { S?.release_all(); } catch { /* closed */ }
  try { S?.close(); } catch { /* closed */ }
  S = null;
  forgetClipboard();
  wakeLock?.release?.();
  wakeLock = null;
  closeDecoder();
  hideKeyboard();
  // Nothing of the remote screen stays behind the message, on the next try or in the title.
  ctx.clearRect(0, 0, screen.width, screen.height);
  $("session").classList.remove("old");
  resetPointer();
  document.title = PAGE_TITLE;
  if (text) setStatus(text, true);
}

function leave() {
  if (FOLLOWER) { closeTab(); return; }
  endSession();
  if (fsElement()) exitFullscreen();
  $("session").hidden = true;
  document.body.classList.remove("in-session");
  setStatus("");
}

$("tb-end").addEventListener("click", leave);
$("to-list").addEventListener("click", leave);
$("reconnect").addEventListener("click", () => { comebacks = 0; if (target) startSession(target); });

function showStats() {
  if (!S) return;
  measureDirect();
  const rtt = Math.round(direct && directRtt ? directRtt : S.rtt_ms());
  const path = direct ? L("직접 연결", "Direct") : L("중계", "Relayed");
  $("stats").textContent = `${rtt}ms · ${frames}fps · ${path}`;
  frames = 0;
}

const DEBUG = params.has("debug");
function onEvent(e) {
  if (DEBUG && e.type !== "frame" && e.type !== "cursor") console.log("event", e.type, e.text || "");
  if (performance.now() < quietUntil && ((e.type === "notice" && !e.noPicture) || (e.type === "filesSaved" && !e.count))) {
    quietUntil = 0;
    return;
  }
  if (tabs.size || e.type === "cursorShape") relay(e);
  switch (e.type) {
    case "waiting":
      setStatus(L("원격 컴퓨터에서 연결을 허용하기를 기다리는 중입니다…", "Waiting for the remote computer to allow the connection…"));
      break;
    case "welcome":
      document.title = `${e.host || target.name} — ${L("달달데스크", "daldalDesk")}`;
      setDisplays(e.displays, e.streaming);
      setStatus(L("화면을 받는 중입니다…", "Receiving the screen…"));
      break;
    case "displays":
      setDisplays(e.displays, e.streaming);
      break;
    case "frame":
      onFrame(e);
      break;
    case "cursor":
      // The mouse having left another monitor says nothing about where it is now.
      if (e.display !== display && !e.visible) break;
      noteTheirMove(e);
      cursor = e;
      drawCursor();
      break;
    case "cursorShape":
      addCursorShape(e);
      break;
    case "clipboard":
      remoteCopied({ text: e.text });
      break;
    case "clipboardImage":
      remoteCopied({ png: e.png });
      break;
    case "clipboardFiles":
      remoteFiles(e);
      break;
    case "filesSaved":
      filesSaved(e);
      break;
    case "done":
      pasteDone(e.token);
      break;
    case "notice":
      if (e.noPicture) oldPicture();
      else {
        // About files, maybe (such as: none are copied there).
        noticeAt = performance.now();
        if (fetching?.empty) fetching.stop = true, S.stop_fetching?.();
      }
      toast(e.text, null, null, 6000);
      break;
    case "filesChannel":
      takesFiles = S;
      if (direct) tryFiles(S);
      break;
    case "filesAnswer":
      filesPc?.setRemoteDescription({ type: "answer", sdp: e.sdp }).catch((x) => DEBUG && console.log("webrtc files", x));
      break;
    case "rtcAnswer":
      pc?.setRemoteDescription({ type: "answer", sdp: e.sdp }).catch((x) => DEBUG && console.log("webrtc", x));
      break;
    case "chat":
      toast(LF("메시지: {0}", "Message: {0}", [e.text]), null, null, 8000);
      break;
    case "ended": {
      // The computer restarted its side (sign-in, lock) or the network dropped: come back
      // by ourselves, as the app does, unless that keeps happening.
      if (Date.now() - sessionSince > 60000) comebacks = 0;
      const back = e.lost && target && comebacks < 3;
      endSession(e.text);
      if (back) { comebacks++; startSession(target); }
      break;
    }
  }
}

function setDisplays(list, streaming) {
  displays = list;
  // With other tabs open, the host's answer names the first of several displays;
  // this tab keeps the one it chose.
  if (!tabs.size) {
    if (streaming !== display) resetVideo();
    display = streaming;
  }
  const menu = $("monitor-menu");
  menu.replaceChildren();
  list.forEach((d, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("role", "menuitemradio");
    b.setAttribute("aria-checked", String(d.id === display));
    b.innerHTML = LF("모니터 {0}<small></small>", "Monitor {0}<small></small>", [i + 1]);
    b.querySelector("small").textContent = `${d.width}×${d.height}${d.primary ? L(" · 주 모니터", " · primary") : ""}`;
    b.addEventListener("click", () => {
      menu.hidePopover();
      showDisplay(d.id);
    });
    const row = document.createElement("div");
    row.className = "menu-row";
    row.append(b);
    if (canOpenTabs()) {
      const t = document.createElement("button");
      t.type = "button";
      t.className = "menu-tab";
      const label = LF("모니터 {0}을(를) 새 탭에서 보기", "Show monitor {0} in a new tab", [i + 1]);
      t.setAttribute("aria-label", label);
      t.title = label;
      t.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6M20 4l-8 8M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>';
      t.addEventListener("click", () => {
        menu.hidePopover();
        openTab(d.id);
      });
      row.append(t);
    }
    menu.append(row);
  });
  $("tb-monitor").hidden = list.length < 2;
}

// ----- Video -----
function resetVideo() {
  closeDecoder();
  needKey = true;
}

function closeDecoder() {
  try { if (decoder && decoder.state !== "closed") decoder.close(); } catch { /* already closed */ }
  decoder = null;
  codec = "";
}

function askKeyframe() {
  const now = performance.now();
  if (S && now - lastKeyAsk > 300) {
    lastKeyAsk = now;
    S.request_keyframe(display);
  }
}

function makeDecoder(c) {
  closeDecoder();
  codec = c;
  decoder = new VideoDecoder({
    output: drawFrame,
    error: () => { decoder = null; codec = ""; needKey = true; askKeyframe(); },
  });
  decoder.configure({ codec: c, optimizeForLatency: true });
}

function onFrame(e) {
  if (e.display !== display) return;
  if (e.keyframe && e.codec && (!decoder || decoder.state === "closed" || e.codec !== codec)) {
    makeDecoder(e.codec);
  }
  if (!decoder || decoder.state !== "configured") { askKeyframe(); return; }
  if (needKey && !e.keyframe) { askKeyframe(); return; }
  // Behind: skip to the next keyframe rather than show old pictures late.
  if (decoder.decodeQueueSize > 4 && !e.keyframe) { needKey = true; askKeyframe(); return; }
  needKey = false;
  try {
    decoder.decode(new EncodedVideoChunk({
      type: e.keyframe ? "key" : "delta",
      timestamp: e.id * 1000,
      data: e.data,
    }));
  } catch {
    needKey = true;
    askKeyframe();
  }
}

function drawFrame(f) {
  frames++;
  const w = f.displayWidth, h = f.displayHeight;
  if (w !== frameW || h !== frameH) {
    frameW = w; frameH = h;
    screen.width = w; screen.height = h;
    layout(true);
  }
  ctx.drawImage(f, 0, 0);
  f.close();
  $("session").classList.remove("old");
  if (!$("status").hidden && !$("status").classList.contains("done")) setStatus("");
}

// ----- Layout and zoom -----
function layout(refit = false) {
  if (!frameW) return;
  const W = innerWidth, H = innerHeight;
  view.fit = Math.min(W / frameW, H / frameH);
  if (refit) view.zoom = 1;
  clampView();
  const wrap = $("screen-wrap");
  wrap.style.width = `${frameW}px`;
  wrap.style.height = `${frameH}px`;
  apply();
}

function scale() { return view.fit * view.zoom; }

function clampView() {
  const s = scale(), W = innerWidth, H = innerHeight;
  const w = frameW * s, h = frameH * s;
  view.x = w <= W ? (W - w) / 2 : Math.min(0, Math.max(W - w, view.x));
  view.y = h <= H ? (H - h) / 2 : Math.min(0, Math.max(H - h, view.y));
}

function apply() {
  $("screen-wrap").style.transform = `translate(${view.x}px, ${view.y}px) scale(${scale()})`;
  $("session").classList.toggle("pixelated", scale() >= 2);
  drawCursor();
}

function zoomAt(cx, cy, zoom) {
  const old = scale();
  view.zoom = Math.min(6, Math.max(1, zoom));
  const s = scale();
  view.x = cx - (cx - view.x) * (s / old);
  view.y = cy - (cy - view.y) * (s / old);
  clampView();
  apply();
}

addEventListener("resize", () => layout());

/** Screen point -> remote position 0..1 on the shown display. */
function toRemote(cx, cy) {
  const s = scale();
  return {
    x: Math.min(1, Math.max(0, (cx - view.x) / (frameW * s))),
    y: Math.min(1, Math.max(0, (cy - view.y) / (frameH * s))),
  };
}

function sendMove(p) {
  lastSent = p;
  S?.mouse_move(display, Math.round(p.x * 65535), Math.round(p.y * 65535));
}

// ----- Cursor -----
// Only one pointer is ever shown. With a mouse it is the browser's own, wearing the remote
// shape: it does not lag. The remote one is drawn on the picture when there is no such
// pointer (touch) or when somebody at the remote computer moves the mouse.
let lastInput = matchMedia("(hover: hover) and (pointer: fine)").matches ? "mouse" : "touch";
let theirs = true; // the remote mouse is not where ours put it (or ours was not used yet)
let lastSent = null; // where our input last put the remote mouse, 0..1
let ours = { x: -1, y: -1, t: 0, held: false }; // our mouse on this page
let shapeCss = "default"; // kept until the next shape is ready, so nothing flickers
let lastShape; // the same for the drawn one: shapes may come later than positions wearing them

// The remote program hides its mouse (while typing, in a video): a dot, so ours is not lost.
const DOT = `url("data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><circle cx="4.5" cy="4.5" r="3" fill="#fff" stroke="#000" stroke-width="1.5"/></svg>')}") 4 4, default`;

function addCursorShape(e) {
  const c = document.createElement("canvas");
  c.width = e.width; c.height = e.height;
  c.getContext("2d").putImageData(new ImageData(e.rgba, e.width, e.height), 0, 0);
  c.hotX = e.hotX; c.hotY = e.hotY;
  c.blank = true;
  for (let i = 3; i < e.rgba.length; i += 4) if (e.rgba[i] > 8) { c.blank = false; break; }
  // Decoded ahead of its use, so changing to it does not flash another pointer.
  c.png = new Image();
  c.png.src = c.toDataURL();
  c.png.decode().then(() => { c.ready = true; drawCursor(); }, () => {});
  cursors.set(e.id, c);
  if (cursors.size > 64) cursors.delete(cursors.keys().next().value);
  drawCursor();
}

/** The remote shape as a CSS cursor, worked out once per size (this runs on every move). */
function cssCursor(shape) {
  const s = Math.min(1, scale());
  if (shape.cssAt !== s) { shape.cssAt = s; shape.css = makeCssCursor(shape, s); }
  return shape.css;
}

function makeCssCursor(shape, s) {
  // As large as on the picture, but never smaller than usual, and within the 128 px that
  // browsers accept. Denser pixels than that stay sharp on high-resolution screens.
  const w = Math.max(shape.width, shape.height);
  const size = Math.min(128, Math.max(Math.min(w, 32), w * s));
  const dense = Math.round((w / size) * 100) / 100;
  const hot = `${Math.round(shape.hotX / dense)} ${Math.round(shape.hotY / dense)}, default`;
  if (dense === 1) return `url("${shape.png.src}") ${hot}`;
  for (const f of ["image-set", "-webkit-image-set"]) {
    const css = `${f}(url("${shape.png.src}") ${dense}x) ${hot}`;
    if (CSS.supports("cursor", css)) return css;
  }
  return w <= 128 ? `url("${shape.png.src}") ${shape.hotX} ${shape.hotY}, default` : "default";
}

/** Milliseconds to the remote computer and back. */
function roundTrip() {
  return FOLLOWER ? parseInt(lastStats, 10) || 0 : direct && directRtt ? directRtt : S?.rtt_ms() || 0;
}

/** Somebody at the remote computer moved the mouse: it left the place we put it. */
function noteTheirMove(e) {
  if (theirs || !e.visible || e.display !== display) return;
  if (cursor.display === e.display && cursor.x === e.x && cursor.y === e.y) return;
  // Our own moves come back this much later at most.
  if (performance.now() - ours.t < Math.max(700, roundTrip() * 2 + 300)) return;
  // (Some computers report the corner of the shape instead of its tip.)
  const shape = cursors.get(e.shape);
  const off = (a, b, size, hot) => Math.abs(a / 65535 - b) * size > (hot || 0) + 4;
  theirs = !lastSent || off(e.x, lastSent.x, frameW, shape?.hotX) || off(e.y, lastSent.y, frameH, shape?.hotY);
}

/** Notes which device is used, and that our mouse took over. */
function notePointer(e) {
  if (!S) return;
  lastInput = e.pointerType || "mouse";
  if (lastInput !== "touch") {
    // Browsers also report a mouse that stands still while the page changes under it.
    if (e.type === "pointerdown" || e.clientX !== ours.x || e.clientY !== ours.y) {
      theirs = false;
      ours.t = performance.now();
    }
    ours.x = e.clientX; ours.y = e.clientY;
    ours.held = e.buttons > 0;
  }
  drawCursor();
}

/** Our mouse is on the picture (a drag counts beyond its edge too), not beside it. */
function onPicture() {
  const s = scale(), x = ours.x - view.x, y = ours.y - view.y;
  return ours.held || (x >= 0 && y >= 0 && x < frameW * s && y < frameH * s);
}

function resetPointer() {
  theirs = true;
  lastSent = null;
  cursor = NO_CURSOR;
  $("cursor").shape = lastShape = undefined;
  shapeCss = "default";
  $("cursor").hidden = true;
  stage.want = stage.style.cursor = "";
}

function drawCursor() {
  const el = $("cursor");
  const shape = lastShape = cursors.get(cursor.shape) || lastShape;
  const here = cursor.display === display && !!frameW;
  const drawable = here && cursor.visible && !!shape && !shape.blank;
  if (drawable && mode === "touchpad") { pad.x = cursor.x / 65535; pad.y = cursor.y / 65535; }
  const drawn = drawable && (lastInput !== "mouse" || theirs);

  if (drawable && shape.ready) shapeCss = cssCursor(shape);
  const own = !here ? "default" : !cursor.visible || shape?.blank ? DOT : shapeCss;
  const css = !S || !frameW || !onPicture() ? "" : drawn ? "none" : own;
  if (stage.want !== css) { stage.want = css; stage.style.cursor = css; }

  el.hidden = !drawn;
  if (!drawn) return;
  if (el.shape !== shape) {
    el.width = shape.width; el.height = shape.height;
    el.getContext("2d").drawImage(shape, 0, 0);
    el.shape = shape;
  }
  const x = (cursor.x / 65535) * frameW - shape.hotX;
  const y = (cursor.y / 65535) * frameH - shape.hotY;
  // The cursor keeps its own size however far the screen is zoomed.
  const k = Math.max(1, 1 / scale());
  el.style.transform = `translate(${x}px, ${y}px) scale(${Math.min(k, 3)})`;
}

// ----- Mouse (computers with a mouse) -----
const stage = $("stage");
for (const t of ["pointerdown", "pointermove", "pointerup", "pointerenter"]) stage.addEventListener(t, notePointer);
let pendingMove = null;
function queueMove(p) {
  if (!pendingMove) requestAnimationFrame(() => { sendMove(pendingMove); pendingMove = null; });
  pendingMove = p;
}

stage.addEventListener("contextmenu", (e) => e.preventDefault());
stage.addEventListener("wheel", (e) => {
  e.preventDefault();
  if (!S) return;
  if (e.ctrlKey) { zoomAt(e.clientX, e.clientY, view.zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1)); return; }
  const unit = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 800 : 1;
  const dy = -e.deltaY * unit * 1.2, dx = e.deltaX * unit * 1.2;
  const clamp = (v) => Math.max(-32767, Math.min(32767, Math.round(v)));
  if (Math.abs(dy) >= 1) S.wheel(clamp(dy), false);
  if (Math.abs(dx) >= 1) S.wheel(clamp(dx), true);
}, { passive: false });

// ----- Touch -----
const touches = new Map(); // pointerId -> {x, y, sx, sy, t}
let gesture = null;

function click(button = 0) { S?.mouse_button(button, true); S?.mouse_button(button, false); }

stage.addEventListener("pointerdown", (e) => {
  if (!S) return;
  stage.setPointerCapture(e.pointerId);
  if (e.pointerType === "mouse" || e.pointerType === "pen") {
    sendMove(toRemote(e.clientX, e.clientY));
    S.mouse_button(e.button, true);
    return;
  }
  touches.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, t: performance.now() });
  if (touches.size === 1) {
    gesture = { kind: "one", moved: false, dragging: false, start: performance.now() };
    gesture.timer = setTimeout(() => {
      if (!gesture || gesture.kind !== "one" || gesture.moved) return;
      navigator.vibrate?.(12);
      if (mode === "direct") {
        sendMove(toRemote(e.clientX, e.clientY));
        click(2);
        gesture.used = true;
      } else {
        S.mouse_button(0, true); // touchpad: hold to drag
        gesture.dragging = true;
      }
    }, 520);
  } else if (touches.size === 2) {
    clearTimeout(gesture?.timer);
    if (gesture?.dragging) S.mouse_button(0, false);
    const [a, b] = [...touches.values()];
    gesture = {
      kind: "two", mode: null, start: performance.now(), moved: false,
      dist: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      zoom: view.zoom, vx: view.x, vy: view.y, acc: 0,
    };
  }
});

stage.addEventListener("pointermove", (e) => {
  if (!S) return;
  if (e.pointerType === "mouse" || e.pointerType === "pen") { queueMove(toRemote(e.clientX, e.clientY)); return; }
  const t = touches.get(e.pointerId);
  if (!t) return;
  const px = t.x, py = t.y;
  t.x = e.clientX; t.y = e.clientY;
  if (!gesture) return;
  if (gesture.kind === "one") {
    if (!gesture.moved && Math.hypot(t.x - t.sx, t.y - t.sy) > 8) {
      gesture.moved = true;
      clearTimeout(gesture.timer);
      if (mode === "direct" && !gesture.used) {
        sendMove(toRemote(t.sx, t.sy));
        S.mouse_button(0, true);
        gesture.dragging = true;
      }
    }
    if (!gesture.moved) return;
    if (mode === "direct") {
      if (gesture.dragging) queueMove(toRemote(t.x, t.y));
    } else {
      const s = scale() * (frameW || 1);
      const k = 1.6 / s;
      pad.x = Math.min(1, Math.max(0, pad.x + (t.x - px) * k));
      pad.y = Math.min(1, Math.max(0, pad.y + ((t.y - py) * 1.6) / (scale() * (frameH || 1))));
      queueMove(pad);
    }
  } else if (gesture.kind === "two" && touches.size >= 2) {
    const [a, b] = [...touches.values()];
    const dist = Math.hypot(a.x - b.x, a.y - b.y);
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    if (!gesture.mode) {
      if (Math.abs(dist - gesture.dist) > 24) gesture.mode = "zoom";
      else if (Math.hypot(mid.x - gesture.mid.x, mid.y - gesture.mid.y) > 10) gesture.mode = "scroll";
      else return;
      gesture.moved = true;
    }
    if (gesture.mode === "zoom") {
      const z = Math.min(6, Math.max(1, gesture.zoom * (dist / gesture.dist)));
      const s0 = view.fit * gesture.zoom, s1 = view.fit * z;
      view.zoom = z;
      view.x = mid.x - (gesture.mid.x - gesture.vx) * (s1 / s0);
      view.y = mid.y - (gesture.mid.y - gesture.vy) * (s1 / s0);
      clampView();
      apply();
    } else {
      gesture.acc += t.y - py;
      while (Math.abs(gesture.acc) >= 24) {
        const dir = Math.sign(gesture.acc);
        S.wheel(dir > 0 ? 120 : -120, false);
        gesture.acc -= dir * 24;
      }
    }
  }
});

function pointerEnd(e) {
  if (!S) return;
  if (e.pointerType === "mouse" || e.pointerType === "pen") { S.mouse_button(e.button, false); return; }
  const t = touches.get(e.pointerId);
  touches.delete(e.pointerId);
  if (!t || !gesture) return;
  if (gesture.kind === "one") {
    clearTimeout(gesture.timer);
    if (gesture.dragging) S.mouse_button(0, false);
    else if (!gesture.moved && !gesture.used && e.type === "pointerup") {
      if (mode === "direct") sendMove(toRemote(t.sx, t.sy));
      click(0);
    }
    gesture = null;
  } else if (gesture.kind === "two") {
    if (touches.size === 0) {
      if (!gesture.moved && performance.now() - gesture.start < 300 && e.type === "pointerup") {
        if (mode === "direct") {
          const [p] = [t];
          sendMove(toRemote(p.sx, p.sy));
        }
        click(2);
      }
      gesture = null;
    }
  }
}
stage.addEventListener("pointerup", pointerEnd);
stage.addEventListener("pointercancel", pointerEnd);

$("tb-mode").addEventListener("click", () => {
  mode = mode === "direct" ? "touchpad" : "direct";
  store.set("touchMode", mode);
  $("tb-mode").setAttribute("aria-pressed", String(mode === "touchpad"));
  toast(mode === "touchpad"
    ? L("터치패드 방식: 밀어서 포인터 이동, 탭은 클릭, 길게 누른 채 밀면 끌기, 두 손가락 탭은 오른쪽 클릭입니다.", "Touchpad mode: slide to move the pointer, tap to click, long-press and slide to drag, two-finger tap to right-click.")
    : L("직접 터치 방식: 누른 곳을 클릭, 길게 누르면 오른쪽 클릭, 두 손가락으로 스크롤과 확대를 합니다.", "Direct touch: tap to click where you touch, long-press to right-click, two fingers to scroll and zoom."), null, null, 6000);
});
$("tb-mode").setAttribute("aria-pressed", String(mode === "touchpad"));

// ----- Keyboard -----
const mods = new Set();
const SHIFTED = { "~": "`", "!": "1", "@": "2", "#": "3", "$": "4", "%": "5", "^": "6", "&": "7", "*": "8", "(": "9", ")": "0", "_": "-", "+": "=", "{": "[", "}": "]", "|": "\\", ":": ";", "\"": "'", "<": ",", ">": ".", "?": "/" };
const PLAIN = { "`": "Backquote", "-": "Minus", "=": "Equal", "[": "BracketLeft", "]": "BracketRight", "\\": "Backslash", ";": "Semicolon", "'": "Quote", ",": "Comma", ".": "Period", "/": "Slash", " ": "Space", "\n": "Enter", "\t": "Tab" };

function codeFor(ch) {
  if (/^[a-z]$/.test(ch)) return ["Key" + ch.toUpperCase(), false];
  if (/^[A-Z]$/.test(ch)) return ["Key" + ch, true];
  if (/^[0-9]$/.test(ch)) return ["Digit" + ch, false];
  if (PLAIN[ch]) return [PLAIN[ch], false];
  if (SHIFTED[ch]) { const [c] = codeFor(SHIFTED[ch]); return [c, true]; }
  return null;
}

function tap(code, shift = false) {
  if (!S) return;
  const held = [...mods].filter((m) => m !== code);
  if (mods.has("ControlLeft") && (code === "KeyC" || code === "KeyX")) copyPressed();
  for (const m of held) sendKey(m, true);
  if (shift && !mods.has("ShiftLeft")) sendKey("ShiftLeft", true);
  sendKey(code, true);
  sendKey(code, false);
  if (shift && !mods.has("ShiftLeft")) sendKey("ShiftLeft", false);
  for (const m of held.reverse()) sendKey(m, false);
  letModsGo();
}
function letModsGo() {
  mods.clear();
  document.querySelectorAll("#keys [data-mod]").forEach((b) => b.setAttribute("aria-pressed", "false"));
}

function typeText(text) {
  let rest = "";
  for (const ch of text) {
    const k = codeFor(ch);
    if (k && !rest) tap(k[0], k[1]);
    else rest += ch;
  }
  // Korean and other letters go through the clipboard, then Ctrl+V.
  if (rest) queuePaste(CTRL_V, { text: rest });
}

const kbd = $("kbd");
const SENTINEL = "  ";
function resetKbd() { kbd.value = SENTINEL; kbd.setSelectionRange(2, 2); }

let byTouch = matchMedia("(pointer: coarse)").matches; // how the page was last pressed
addEventListener("pointerdown", (e) => { byTouch = e.pointerType !== "mouse"; }, true);
function showKeyboard() {
  $("keys").hidden = false;
  resetKbd();
  // A computer's own keys go to the remote computer as they are. In a text field this
  // computer's input method would take 한/영 and others first.
  if (byTouch || !COMPUTER) kbd.focus({ preventScroll: true });
  $("tb-keyboard").setAttribute("aria-pressed", "true");
}
function hideKeyboard() {
  $("keys").hidden = true;
  letModsGo(); // nobody sees them any more
  kbd.blur();
  $("tb-keyboard").setAttribute("aria-pressed", "false");
}
// Phones and Mac keyboards have no 한/영 key.
for (const b of document.querySelectorAll("#keys [data-korean]")) b.hidden = LANG !== "ko" && !/^ko\b/i.test(navigator.language);
$("tb-keyboard").addEventListener("click", () => ($("keys").hidden ? showKeyboard() : hideKeyboard()));

let composedAt = 0, composedText = "";
kbd.addEventListener("beforeinput", (e) => {
  if (e.isComposing || e.inputType === "insertCompositionText") return;
  e.preventDefault();
  switch (e.inputType) {
    case "insertText":
      if (e.data && !(performance.now() - composedAt < 80 && e.data === composedText)) typeText(e.data);
      break;
    case "insertLineBreak":
    case "insertParagraph":
      tap("Enter");
      break;
    case "deleteContentBackward":
      tap("Backspace");
      break;
    case "deleteContentForward":
      tap("Delete");
      break;
  }
  resetKbd();
});
kbd.addEventListener("compositionend", (e) => {
  composedAt = performance.now();
  composedText = e.data || "";
  if (composedText) typeText(composedText);
  setTimeout(resetKbd, 0);
});

/** The key to send. Where the right Alt or Ctrl is 한/영 or 한자, the browser names what it
 *  does in `key` and where it is in `code`. On a Mac, Print Screen, Scroll Lock and Pause of
 *  a PC keyboard are F13 to F15, and Safari calls 한/영 KanaMode. */
const KOREAN_KEYS = { HangulMode: "Lang1", HanjaMode: "Lang2" };
// An input method that takes the key hides what it does; none takes a plain Alt or Ctrl.
const KOREAN_TAKEN = { AltRight: "Lang1", ControlRight: "Lang2" };
const PC_KEYS_ON_MAC = { KanaMode: "Lang1", F13: "PrintScreen", F14: "ScrollLock", F15: "Pause" };
// (Firefox on Linux does not name them, but numbers them. On a Japanese keyboard those are others.)
const KOREAN_NUMBERS = { 21: "Lang1", 25: "Lang2" };
const keyCodeOf = (e) => KOREAN_KEYS[e.key] || (!/^Kan/.test(e.key) && KOREAN_NUMBERS[e.keyCode]) || (e.key === "Process" && KOREAN_TAKEN[e.code])
  || (APPLE && PC_KEYS_ON_MAC[e.code]) || e.code || codeless(e);
/** `code` is empty for a key whose place the browser does not know: in Chrome and Edge on
 *  Windows the right Shift (not the left, and `location` does not tell either), 한/영, 한자,
 *  and keys that another program pressed. */
function codeless(e) {
  if (e.key === "Shift") return e.location === 1 ? "ShiftLeft" : "ShiftRight";
  if (/^(Control|Alt|Meta)$/.test(e.key)) return e.key + (e.location === 2 ? "Right" : "Left");
  if (e.keyCode >= 65 && e.keyCode <= 90) return "Key" + String.fromCharCode(e.keyCode);
  if (e.keyCode >= 48 && e.keyCode <= 57) return "Digit" + String.fromCharCode(e.keyCode);
  // The others are named after what they do: Enter, CapsLock, ArrowUp.
  return e.key?.length > 1 && !/^(Process|Unidentified|Dead)$/.test(e.key) ? e.key : "";
}

// 한/영 and 한자 are pressed once however long they are held. On the right Alt or Ctrl they
// repeat, and are let go. A key of its own only tells of its press: to Windows it stays down,
// and the browser calls every press a repeat. Where this computer's input method took the
// press, only the release comes.
const korean = { down: new Set(), letGo: new Set(), at: 0 };
/** Whether this event presses `code` ("Lang1" or "Lang2"). */
function koreanPress(e, code, down) {
  const now = performance.now(), quick = now - korean.at < 100;
  korean.at = now;
  if (!down) {
    korean.letGo.add(e.code);
    return !korean.down.delete(code);
  }
  korean.down.add(code);
  return !e.repeat || (WINDOWS && !KOREAN_TAKEN[e.code] && !korean.letGo.has(e.code) && !quick);
}

// Physical keyboards (computers, tablets with a keyboard): send keys as they are.
function physical(e, down) {
  if (!S || $("session").hidden) return;
  if (document.activeElement && document.activeElement.closest?.(".menu, dialog")) return;
  const code = keyCodeOf(e);
  if (!code) return;
  const isKorean = code === "Lang1" || code === "Lang2";
  // In the text field this computer's input method types: its 한/영 is its own on Windows, and
  // letters come from the field. (The right Shift has no code: see codeless.)
  if (document.activeElement === kbd && (isKorean ? WINDOWS : !(WINDOWS && e.key === "Shift")
    && (!e.code || e.key === "Unidentified" || e.key === "Process"))) return;
  if (isKorean) {
    if (koreanPress(e, code, down)) { sendKey(code, true); sendKey(code, false); }
    e.preventDefault();
    return;
  }
  if (APPLE && code === "CapsLock") {
    // A Mac browser tells of "down" when it goes on, and of "up" when it goes off.
    sendKey(code, true);
    sendKey(code, false);
    e.preventDefault();
    return;
  }
  if (APPLE && commandKey(e, down)) return;
  if (keptHere(e, code, down)) return;
  if (down && mods.size && !NOT_TAPPED.test(code)) {
    // With the keys held on the screen, as when it is typed on a touch keyboard.
    here.add(code);
    tap(code);
    e.preventDefault();
    return;
  }
  if (down && e.ctrlKey && !e.altKey && !e.metaKey) {
    if (code === "KeyC" || code === "KeyX" || code === "Insert") copyPressed();
    // (On a Mac the browser pastes with Command only: Ctrl+V is just a key there.)
    if (code === "KeyV" && !APPLE) return pastePressed([["KeyV", true]]);
  }
  if (down && code === "Insert" && e.shiftKey && !e.ctrlKey && !e.altKey && !APPLE) return pastePressed([["Insert", true]]);
  if (sendKey(code, down)) e.preventDefault();
}

// The Windows key opens this computer's Start menu whatever the page does, unless the browser
// holds the keyboard for it (keyLock). It is pressed on one computer only: on the remote one
// then, and otherwise here, with the keys pressed together with it.
const here = new Set(); // keys held that the remote computer is not told of
const winThere = new Set(); // the Windows keys held there
let winHinted = false;
function keptHere(e, code, down) {
  if (!down && here.delete(code)) return true;
  if (down && e.repeat && here.has(code)) return true;
  here.delete(code);
  if (!COMPUTER) return false;
  if (/^Meta/.test(code)) {
    if (!down) return !winThere.delete(code);
    if (keyLock && fsElement()) winThere.add(code);
    else {
      here.add(code);
      if (!winHinted) hintWindowsKey();
      winHinted = true;
    }
  } else if (down && !e.repeat && e.metaKey && (here.has("MetaLeft") || here.has("MetaRight"))) here.add(code);
  return here.has(code);
}
function hintWindowsKey() {
  const can = fsSupported() && !fsElement() && navigator.keyboard?.lock;
  toast(can
    ? L("Windows 키를 원격 컴퓨터에서 쓰려면 [전체 화면]을 누르십시오. [키보드]를 열고 [Win]을 두 번 눌러도 됩니다.", "To use the Windows key on the remote computer, press [Full screen]. Or open [Keyboard] and press [Win] twice.")
    : L("이 브라우저에서는 Windows 키가 이 컴퓨터에서만 동작합니다. 원격 컴퓨터에서 쓰려면 [키보드]를 열고 [Win]을 두 번 누르십시오.", "In this browser the Windows key works on this computer only. For the remote computer, open [Keyboard] and press [Win] twice."), null, null, 8000);
}

// Command on a Mac keyboard. Command+C, X and V are the remote computer's Ctrl+C, X and V.
// Otherwise it is the Windows key, sent once it is clear that none of those follows. The
// browser never reports the release of a key pressed with Command, so those are taps.
const COMMAND_IS_CTRL = new Set(["KeyC", "KeyX", "KeyV"]);
const NOT_TAPPED = /^(Shift|Control|Alt|Meta|OS|CapsLock)/;
let command = null; // while held: { code, sent, used }
function commandKey(e, down) {
  if (e.key === "Meta") {
    e.preventDefault();
    if (down) command ??= { code: "MetaLeft", sent: false, used: false };
    else if (command) {
      if (!command.sent && !command.used) sendKey(command.code, true);
      if (command.sent || !command.used) sendKey(command.code, false);
      command = null;
    }
    return true;
  }
  if (!command || !down || NOT_TAPPED.test(e.code)) return false;
  if (COMMAND_IS_CTRL.has(e.code) && !e.ctrlKey && !e.altKey && !command.sent) {
    command.used = true;
    const keys = ctrlWith(e.code);
    if (e.code === "KeyV") { pastePressed(keys); return true; }
    copyPressed();
    for (const k of keys) sendKey(...k);
  } else {
    if (!command.sent) { command.sent = true; sendKey(command.code, true); }
    sendKey(e.code, true);
    sendKey(e.code, false);
  }
  e.preventDefault();
  return true;
}

addEventListener("keydown", (e) => physical(e, true));
addEventListener("keyup", (e) => physical(e, false));
addEventListener("blur", releaseKeys);
function releaseKeys() {
  command = null;
  korean.down.clear();
  here.clear();
  winThere.clear();
  if (!S) return;
  if (keyQueue.length) keyQueue.push({ release: true });
  else S.release_all();
}

// ----- Clipboard -----
// Ctrl+V: the browser hands over this device's clipboard in its `paste` event, which needs
// no permission. The text goes to the remote clipboard first, and the keys wait until the
// computer says it is there: they travel by another way and would overtake it.
const APPLE = /^(Mac|iP)/.test(navigator.platform);
const WINDOWS = /^Win/.test(navigator.platform);
const COMPUTER = WINDOWS || (/^Linux/.test(navigator.platform) && !/Android/.test(navigator.userAgent)); // and not a Mac
const MAX_TEXT = 1024 * 1024; // bytes; the computer ignores more
const ctrlWith = (code) => [["ControlLeft", true], [code, true], [code, false], ["ControlLeft", false]];
const CTRL_V = ctrlWith("KeyV");
const plain = (t) => t.replace(/\r\n?/g, "\n");
const bytes = (t) => new Blob([t]).size;

// What waits for a paste under way, in the order it was pressed. A key: { code, down }.
// A paste: { keys to press, load to put on the remote clipboard first, waiting for the
// browser's paste event, token while the computer has not confirmed, timer }.
const keyQueue = [];

function sendKey(code, down) {
  if (!S) return false;
  if (!keyQueue.length) return S.key(code, down);
  keyQueue.push({ code, down });
  return true;
}

function queuePaste(keys, load, waiting = false) {
  const q = { keys, load, waiting, token: 0, timer: 0 };
  keyQueue.push(q);
  pumpKeys();
  return q;
}

function pumpKeys() {
  while (S && keyQueue.length) {
    const q = keyQueue[0];
    if (q.release) S.release_all();
    else if (q.code) S.key(q.code, q.down);
    else if (q.waiting || q.token) return;
    else if (q.load) { putRemote(q); return; }
    else for (const k of q.keys) S.key(...k);
    keyQueue.shift();
  }
}

/** Puts `q.load` on the remote clipboard; `q`'s keys follow when it is there. */
function putRemote(q) {
  const { text, png } = q.load;
  const size = png ? png.length : bytes(text);
  q.load = null;
  if (!png && size > MAX_TEXT) {
    q.keys = [];
    toast(L("글자가 너무 많아 붙여 넣지 못했습니다. 1MB까지 보낼 수 있습니다.", "The text is too long to paste. Up to 1 MB can be sent."));
    pumpKeys();
    return;
  }
  q.token = 1 + Math.floor(Math.random() * 0xfffffffe);
  if (png) S.clipboard_image_then(png, q.token);
  else {
    S.clipboard_then(text, q.token, hostText === text);
    hostText = text;
  }
  sentAt = performance.now();
  remote = { ...NOTHING, text: text ?? null };
  const drop = () => {
    // Pasting now would paste something else.
    clearTimeout(q.timer);
    q.token = 0;
    q.keys = [];
    hostText = lastPasted = null;
    remote = NOTHING;
    pumpKeys();
  };
  q.timer = setTimeout(() => {
    toast(L("붙여 넣는 중입니다…", "Pasting…"), L("취소", "Cancel"), () => q.token && drop(), 60000);
    q.slow = true;
    q.timer = setTimeout(() => {
      drop();
      toast(L("원격 컴퓨터가 응답하지 않아 붙여 넣지 못했습니다. 다시 시도하십시오.", "The remote computer did not respond, so nothing was pasted. Please try again."));
    }, 6000 + size / 200);
  }, 1000);
}

function pasteDone(token) {
  const q = keyQueue[0];
  if (!token || q?.token !== token) return;
  clearTimeout(q.timer);
  q.token = 0;
  if (q.slow) $("toast").hidden = true;
  pumpKeys();
}

// The remote clipboard as far as this page knows. This device's clipboard does not
// have what is there: `fresh`, it changed while this page was in use; `changed`, it did
// since our last paste.
// It is a `text`, `files` we sent (their key), or something else.
const NOTHING = { text: null, files: null, fresh: false, changed: false };
let remote = NOTHING;
let hostText = null; // the last text either side sent: the computer skips it if sent again
let sentAt = -1e9;
let lastPasted = null; // this device's clipboard at the last paste (its key)
let copiedAt = -1e9; // when Ctrl+C was last pressed in the remote screen

/** This device's clipboard, from a paste event: { text }, { image } or { files }, and a
 *  `key` to know it by; or null. */
function pastedHere(d) {
  const text = d?.getData("text/plain") || "";
  const files = [...(d?.files || [])];
  // A copied picture comes as a file the browser just made up. Office programs add one to
  // their text; Finder adds the names as text to files.
  const picture = files.length === 1 && /^image\//.test(files[0].type) && /^image\.\w+$/.test(files[0].name)
    && Math.abs(Date.now() - files[0].lastModified) < 10000;
  if (files.length && !picture) return { files, key: `files ${files.map((f) => [f.name, f.size, f.lastModified]).join("|")}` };
  if (text) return { text, key: `text ${text}` };
  if (picture) return { image: files[0], key: `image ${files[0].type} ${files[0].size}` };
  return null;
}

/** Whether pasting should take this device's clipboard, or what the remote computer has. */
function localIsNewer(c) {
  if (c.text && remote.text !== null && plain(c.text) === plain(remote.text)) return false; // the same: keeps its formatting
  if (c.files && remote.files === c.key) return false;
  if (remote.fresh || performance.now() - copiedAt < 1500 + 2 * roundTrip()) return false;
  return !(remote.changed && c.key === lastPasted);
}

let refocus = null; // puts the focus back after the paste event
let missedAt = -1e9; // when the browser last gave no paste event in time
function pastePressed(keys) {
  const q = queuePaste(keys, null, true);
  // Some browsers paste into a text field only.
  const before = document.activeElement;
  if (before !== kbd) {
    refocus = () => { refocus = null; kbd.blur(); if (before !== document.body) before?.focus?.({ preventScroll: true }); };
    kbd.focus({ preventScroll: true });
  }
  q.timer = setTimeout(() => {
    missedAt = performance.now();
    q.waiting = false;
    refocus?.();
    pumpKeys();
  }, 500);
}

addEventListener("beforepaste", (e) => S && e.preventDefault()); // Safari: pasting is possible here
addEventListener("paste", (e) => {
  if (!S || $("session").hidden) return;
  e.preventDefault();
  refocus?.();
  const c = pastedHere(e.clipboardData);
  let q = keyQueue.find((x) => x.waiting && x.timer);
  if (!q) {
    // The browser's own Paste (its menu, a long press). Not a paste event that comes after
    // the keys went without it.
    if (!c || performance.now() - missedAt < 3000) return;
    q = queuePaste(CTRL_V, null, true);
  } else if (c && !localIsNewer(c)) return pasteLocal(q, null);
  if (c?.files) c.dropped = dropped(e.clipboardData); // only readable during the event
  pasteLocal(q, c);
});

/** Pastes this device's `c` (see pastedHere) in the place of `q`; null: only the keys. */
async function pasteLocal(q, c) {
  clearTimeout(q.timer);
  q.timer = 0;
  if (c) lastPasted = c.key;
  if (c?.files) {
    // The computer presses Ctrl+V itself when the files are there.
    q.keys = [];
    sendDropped(c.dropped, PASTE, c.key);
  } else if (c?.image) {
    const png = await asPng(c.image).catch(() => null);
    if (png && png.length <= MAX_PNG && pngPixels(png) <= MAX_PIXELS) q.load = { png };
    else {
      q.keys = [];
      if (png) {
        toast(LF("그림이 너무 커서 바로 붙여 넣을 수 없습니다. {0}까지 붙여 넣을 수 있습니다.", "The picture is too large to paste directly. Pictures of up to {0} can be pasted.", [sizeText(MAX_PNG)]),
          L("파일로 보내기", "Send as a file"), () => sendFiles([{ file: new Blob([png], { type: "image/png" }), path: "image.png" }], 0), 10000);
      } else toast(L("그림을 읽지 못해 붙여 넣지 못했습니다.", "The picture could not be read, so it was not pasted."));
    }
  } else if (c) q.load = { text: c.text };
  q.waiting = false;
  pumpKeys();
}

/** This device's clipboard for the menu's Paste: it asks for permission where needed. */
async function readClipboard() {
  if (!navigator.clipboard.read) {
    const text = await navigator.clipboard.readText();
    return text ? { text, key: `text ${text}` } : null;
  }
  const items = await navigator.clipboard.read();
  for (const type of ["text/plain", "image/png"]) {
    const item = items.find((i) => i.types.includes(type));
    if (!item) continue;
    const b = await item.getType(type);
    if (type === "image/png") return { image: b, key: `image ${type} ${b.size}` };
    const text = await b.text();
    if (text) return { text, key: `text ${text}` };
  }
  return null;
}

const MAX_PNG = 8 * 1024 * 1024; // messages to the computer wait behind it
const MAX_PIXELS = 33177600; // the computer ignores more
const pngPixels = (b) => { const v = new DataView(b.buffer, b.byteOffset); return v.getUint32(16) * v.getUint32(20); };
async function asPng(blob) {
  if (blob.type !== "image/png") {
    const b = await createImageBitmap(blob);
    const c = document.createElement("canvas");
    c.width = b.width; c.height = b.height;
    c.getContext("2d").drawImage(b, 0, 0);
    blob = await new Promise((ok) => c.toBlob(ok, "image/png"));
  }
  return new Uint8Array(await blob.arrayBuffer());
}

// Ctrl+C in the remote screen: what it copied comes a moment later. Browsers without a
// permission for it (Safari, Firefox) let a page write to the clipboard only right after a
// key or click, but take a promise then: the write starts now and is filled in later.
let writeAllowed = false;
navigator.permissions?.query({ name: "clipboard-write" }).then((p) => {
  writeAllowed = p.state === "granted";
  p.onchange = () => (writeAllowed = p.state === "granted");
}, () => {});
let promised = null; // { fill(text) } while such a write waits
function copyPressed() {
  copiedAt = performance.now();
  if (writeAllowed || !navigator.clipboard?.write || !("ClipboardItem" in window)) return;
  promised?.drop();
  let give, drop;
  const text = new Promise((ok, no) => { give = ok; drop = no; });
  text.catch(() => {});
  let written;
  try { written = navigator.clipboard.write([new ClipboardItem({ "text/plain": text })]); } catch { return; }
  written.catch(() => {});
  const p = promised = {
    drop: () => { clearTimeout(timer); if (promised === p) promised = null; drop(new Error("nothing copied")); },
    fill: (t) => { clearTimeout(timer); promised = null; give(new Blob([t], { type: "text/plain" })); return written; },
  };
  const timer = setTimeout(p.drop, 3000);
}

let owed = null; // to be written at the next key or click, which browsers may ask for
let offered = null; // shown with a button, as the page was not in use when it came

/** Something was copied on the remote computer: put it on this device's clipboard too. */
async function remoteCopied(c) {
  // The computer may tell us of the text we just gave it.
  if (c.text !== undefined && performance.now() - sentAt < 3000 && (c.text === " " || (remote.text !== null && plain(c.text) === plain(remote.text)))) return;
  const inUse = document.hasFocus() && document.visibilityState === "visible";
  remote = { ...NOTHING, text: c.text ?? null, fresh: inUse, changed: true };
  if (c.png) c.png = new Blob([c.png], { type: "image/png" });
  else hostText = c.text;
  copiedAt = -1e9;
  owed = null;
  offered = c;
  // Only while the remote screen is in use: this device's clipboard may have moved on.
  if (!inUse) return offerCopy();
  try {
    if (c.png) promised?.drop();
    await (promised ? promised.fill(c.text) : writeLocal(c));
    wrote(c);
  } catch {
    if (offered !== c) return;
    if (document.hasFocus()) { owed = c; c.shown = true; }
    offerCopy();
  }
}

const writeLocal = async (c) => c.png
  ? navigator.clipboard.write([new ClipboardItem({ "image/png": c.png })])
  : navigator.clipboard.writeText(c.text);

function wrote(c) {
  if (offered !== c) return;
  owed = offered = null;
  remote.fresh = remote.changed = false; // both have it: another text here is newer
  toast(c.png
    ? L("원격 컴퓨터에서 복사한 그림을 현재 기기에도 복사했습니다.", "The picture copied on the remote computer is now on this device too.")
    : L("원격 컴퓨터에서 복사한 글자를 현재 기기에도 복사했습니다.", "The text copied on the remote computer is now on this device too."), null, null, 1800);
}

function offerCopy() {
  const c = offered;
  if (!c) return;
  toast(c.png
    ? L("원격 컴퓨터에서 그림을 복사했습니다.", "A picture was copied on the remote computer.")
    : L("원격 컴퓨터에서 글자를 복사했습니다.", "Text was copied on the remote computer."), L("현재 기기에 복사", "Copy to this device"), () => writeLocal(c).then(() => wrote(c), copyFailed), 8000);
}
function copyFailed() {
  toast(L("현재 기기의 클립보드에 넣지 못했습니다. 브라우저에서 클립보드 권한을 허용하십시오.", "Could not write to this device's clipboard. Allow clipboard access in the browser."));
}

for (const t of ["keydown", "pointerup", "click"]) addEventListener(t, () => {
  if (!owed || !S) return;
  const c = owed;
  owed = null;
  writeLocal(c).then(() => wrote(c), () => { if (offered === c && document.hasFocus()) owed = c; });
}, true);
// Having left the page, the user may have copied something else: nothing is written by itself.
addEventListener("blur", () => { owed = null; remote.fresh = false; });
addEventListener("focus", () => {
  if (S && offered && !offered.shown) { offered.shown = true; offerCopy(); }
});

function forgetClipboard() {
  for (const q of keyQueue) clearTimeout(q.timer);
  keyQueue.length = 0;
  promised?.drop();
  owed = offered = hostText = lastPasted = null;
  remote = NOTHING;
  command = null;
  for (const t of transfers) t.stop = true;
  transfers.length = 0;
  fetching = null;
  showTransfers([]);
  $("drop-hint").hidden = true;
}

// ----- Files -----
// To the remote computer: dropped on its screen or pasted (the computer pastes them there
// when they have come), or picked in the menu (they go to its folder of received files).
// From it: a browser cannot put files on the clipboard for other programs, so files copied
// there are downloaded. They go piece by piece over the connection, never whole in memory.
const PASTE = 0x80000000, DROP = 0x40000000, SETTLED = 0x10000000; // as in peerdesk_core::file_clip
const MB = 1024 * 1024;
const MAX_SEND = 4096 * MB, MAX_SEND_FILES = 5000;
const MAX_FETCH = (matchMedia("(pointer: coarse)").matches ? 300 : 1024) * MB; // kept by the browser until saved
const PIECE = MB / 4;

let noticeAt = -1e9; // when the computer last told something
let quietUntil = 0; // sending was cancelled: that the computer got no files is no news
const transfers = []; // under way, one each way: { id, title, done, total, stop, saved }
let fetching = null;
let nextTransfer = 1 + Math.floor(Math.random() * 0xffffff);

function sizeText(n) {
  const units = ["B", "KB", "MB", "GB"];
  let i = 0;
  while (n >= 1000 && i < 3) { n /= 1024; i++; }
  return `${n < 10 && i ? n.toFixed(1).replace(/\.0$/, "") : Math.round(n)} ${units[i]}`;
}

/** A message for the user, in whichever tab of ours they are. */
function say(text, ms = 8000) {
  toast(text, null, null, ms);
  if (tabs.size) tabSend({ t: "say", text, ms });
}

/** What a drop or paste carries, to be called during its event: folders are read later. */
function dropped(d) {
  const out = [];
  for (const i of d?.items || []) {
    if (i.kind !== "file") continue;
    const entry = i.webkitGetAsEntry?.();
    out.push(entry?.isDirectory ? { entry } : { file: i.getAsFile() });
  }
  return out;
}

async function walk(entry, path, out) {
  if (out.length > MAX_SEND_FILES) return;
  if (entry.isFile) {
    out.push({ file: await new Promise((ok, no) => entry.file(ok, no)), path });
    return;
  }
  const reader = entry.createReader();
  for (;;) {
    // (Browsers hand out a folder 100 entries at a time.)
    const some = await new Promise((ok, no) => reader.readEntries(ok, no));
    if (!some.length) return;
    for (const e of some) await walk(e, `${path}/${e.name}`, out);
  }
}

async function sendDropped(list, kind, key) {
  const files = [];
  try {
    for (const d of list) {
      if (d.entry) await walk(d.entry, d.entry.name, files);
      else if (d.file) files.push({ file: d.file, path: d.file.name });
    }
  } catch {
    toast(L("폴더를 읽지 못해 보내지 않았습니다.", "The folder could not be read, so nothing was sent."));
    return;
  }
  sendFiles(files, kind, key);
}

async function sendFiles(files, kind, key = null) {
  if (!S) return;
  if (!files.length) return toast(L("보낼 파일이 없습니다.", "There are no files to send."));
  const total = files.reduce((n, f) => n + f.file.size, 0);
  if (total > MAX_SEND || files.length > MAX_SEND_FILES) {
    return toast(LF("한 번에 {0}, 파일 {1}개까지 보낼 수 있습니다.", "Up to {0} and {1} files can be sent at once.", [sizeText(MAX_SEND), MAX_SEND_FILES]), null, null, 8000);
  }
  if (FOLLOWER) return tabSend({ t: "files", from: S.from, files, kind });
  if (transfers.some((t) => t.up)) return say(L("다른 파일을 보내는 중입니다. 끝난 뒤 다시 보내 주십시오.", "Other files are being sent. Send these when they are done."));
  const s = S;
  // The top bits say what the files are for.
  const id = ((nextTransfer++ & 0x0fffffff) | SETTLED | kind) >>> 0;
  const title = files.length === 1
    ? LF("'{0}' 보내는 중", "Sending '{0}'", [files[0].path])
    : LF("파일 {0}개 보내는 중", "Sending {0} files", [files.length]);
  const t = { id, up: true, title, done: 0, total, stop: false, count: files.length };
  transfers.push(t);
  drawTransfers(true);
  const started = performance.now();
  let out = null, why = "", now = "";
  try {
    for (let i = 0; i < files.length && !t.stop; i++) {
      const { file, path } = files[i];
      now = path;
      out = await s.send_file(id, i, files.length, path.normalize("NFC"), file.size);
      for (let at = 0; at < file.size && !t.stop; at += PIECE) {
        let piece;
        try { piece = new Uint8Array(await file.slice(at, at + PIECE).arrayBuffer()); } catch { why = "read"; throw new Error("read"); }
        if (t.stop) break;
        await out.write(piece);
        t.done += piece.length;
        t.slow = !out.is_direct();
        drawTransfers();
      }
      if (t.stop) break;
      // What was given to the relay last is still on its way.
      const tick = setInterval(drawTransfers, 1000);
      const taken = await out.finish().finally(() => clearInterval(tick));
      if (!taken) { why = "refused"; throw new Error("refused"); }
      out.free();
      out = null;
    }
  } catch (x) {
    if (DEBUG) console.log("send", x);
    why ||= "refused";
  }
  if (out) { try { out.cancel(); out.free(); } catch { /* closed */ } }
  const cancelled = t.stop;
  endTransfer(t);
  if (S !== s) return; // the end of the session is shown
  if (cancelled) return say(L("파일 보내기를 취소했습니다.", "Sending was cancelled."), 4000);
  if (why === "read") return say(LF("'{0}'을(를) 읽지 못해 보내기를 중단했습니다.", "'{0}' could not be read, so sending stopped.", [now]));
  if (why) {
    // The computer usually says why itself.
    setTimeout(() => {
      if (noticeAt < started) say(LF("원격 컴퓨터가 '{0}'을(를) 저장하지 못했습니다. 디스크 공간과 로그인 상태를 확인하십시오.", "The remote computer could not save '{0}'. Check its disk space and that someone is signed in.", [now]));
    }, 1000);
    return;
  }
  // Pasting the same again needs no second transfer.
  if (kind) remote = { ...NOTHING, files: key };
}

function filesSaved(e) {
  say(e.count
    ? LF("파일 {0}개를 원격 컴퓨터에 저장했습니다.\n{1}", "Files saved on the remote computer: {0}\n{1}", [e.count, e.folder])
    : L("원격 컴퓨터가 파일을 저장하지 못했습니다.", "The remote computer could not save the files."), 10000);
}

// Files copied on the remote computer.
function remoteFiles(e) {
  remote = { ...NOTHING, fresh: document.hasFocus(), changed: true };
  copiedAt = -1e9;
  owed = offered = null;
  promised?.drop();
  if (e.bytes > MAX_FETCH) {
    toast(LF("원격 컴퓨터에서 복사한 파일이 {0}입니다. 웹에서는 {1}까지 내려받을 수 있으므로 달달데스크 앱을 사용하십시오.", "The files copied on the remote computer are {0}. Web control can download up to {1}; use the daldalDesk app for these.", [sizeText(e.bytes), sizeText(MAX_FETCH)]), null, null, 10000);
    return;
  }
  toast(LF("원격 컴퓨터에서 파일 {0}개({1})를 복사했습니다. 브라우저는 파일을 현재 기기의 클립보드에 넣을 수 없어 내려받기로 가져옵니다.", "Files copied on the remote computer: {0} ({1}). A browser cannot put files on this device's clipboard, so they are downloaded instead.", [e.count, sizeText(e.bytes)]),
    L("내려받기", "Download"), () => fetchFiles(), 15000);
}

/** Downloads the files copied on the remote computer; for the tab `to`, or this one. */
async function fetchFiles(to = null) {
  if (!S) return;
  if (FOLLOWER) return tabSend({ t: "fetch", from: S.from });
  if (fetching) return say(L("파일을 이미 받는 중입니다.", "Files are already being received."), 4000);
  const s = S;
  const t = fetching = { id: 0, title: L("원격 컴퓨터의 파일을 받는 중", "Receiving files from the remote computer"), done: 0, total: 0, stop: false, empty: true };
  transfers.push(t);
  drawTransfers(true);
  // Ends the wait for a file that does not come.
  let timer = 0;
  const waitFor = (ms) => { clearTimeout(timer); timer = setTimeout(() => s.stop_fetching(), ms); };
  const got = [];
  let count = 0, transfer = null, why = "", files = null;
  try {
    files = await s.fetch_copied_files();
    waitFor(30000);
    for (let f; (f = await files.next());) {
      clearTimeout(timer);
      try {
        if (t.stop) break;
        transfer ??= f.transfer();
        if (f.transfer() !== transfer) continue;
        t.empty = false;
        count = f.count();
        t.total += f.size();
        if (t.total > MAX_FETCH) { why = "size"; break; }
        t.title = count === 1 ? LF("'{0}' 받는 중", "Receiving '{0}'", [f.path()]) : LF("파일 받는 중 ({0}/{1})", "Receiving files ({0} of {1})", [f.index() + 1, count]);
        drawTransfers();
        const file = { path: f.path(), size: f.size(), crc: 0xffffffff, parts: [] };
        let held = [], heldSize = 0;
        for (let piece; !t.stop && (piece = await f.read());) {
          if (count > 1) file.crc = crc32(file.crc, piece);
          held.push(piece);
          heldSize += piece.length;
          // The browser may keep a Blob on the disk.
          if (heldSize >= 8 * MB) { file.parts.push(new Blob(held)); held = []; heldSize = 0; }
          t.done += piece.length;
          t.slow = !f.is_direct();
          drawTransfers();
        }
        if (t.stop) break;
        file.parts.push(...held);
        got.push(file);
        if (f.index() + 1 >= count) break;
      } finally {
        f.free();
      }
      waitFor(15000);
    }
  } catch (x) {
    if (DEBUG) console.log("receive", x);
    why ||= "broken";
  }
  clearTimeout(timer);
  try { s.stop_fetching(); files?.free(); } catch { /* closed */ }
  const { stop, empty } = t;
  if (fetching === t) fetching = null;
  endTransfer(t);
  if (S !== s) return;
  if (stop) return empty ? undefined : say(L("파일 받기를 취소했습니다.", "Receiving was cancelled."), 4000);
  if (why === "size") return say(LF("파일이 {0}보다 커서 받지 않았습니다. 달달데스크 앱을 사용하십시오.", "The files are larger than {0}, so they were not received. Use the daldalDesk app.", [sizeText(MAX_FETCH)]));
  if (why || !got.length) return say(L("원격 컴퓨터에서 파일을 받지 못했습니다. 다시 시도하십시오.", "The files could not be received from the remote computer. Please try again."));
  const one = count === 1;
  const blob = one ? new Blob(got[0].parts) : zip(got);
  const name = one ? got[0].path.split("/").pop() : `daldalDesk ${new Date().toLocaleString("sv").replace(/:/g, "-")}.zip`;
  if (to) tabSend({ t: "save", to, blob, name });
  else saveBlob(blob, name);
  const missing = count - got.length;
  say(missing > 0
    ? LF("'{0}'(으)로 내려받았습니다. 파일 {1}개는 원격 컴퓨터에서 읽지 못했습니다.", "Downloaded as '{0}'. Files that could not be read on the remote computer: {1}", [name, missing])
    : LF("'{0}'(으)로 내려받았습니다. 브라우저의 다운로드 폴더에서 확인하십시오.", "Downloaded as '{0}'. Look in the browser's downloads folder.", [name]));
}

function saveBlob(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});
function crc32(c, b) {
  for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8);
  return c;
}

/** Several files as one ZIP, not compressed: { path, size, crc, parts } each. */
function zip(files) {
  const d = new Date();
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  const out = [], list = [];
  let at = 0, listSize = 0;
  for (const f of files) {
    const name = new TextEncoder().encode(f.path);
    // From "version needed" to "extra length": the same in both headers. 0x800: UTF-8 name.
    const common = [[20, 2], [0x800, 2], [0, 2], [time, 2], [date, 2], [~f.crc >>> 0, 4], [f.size, 4], [f.size, 4], [name.length, 2], [0, 2]];
    out.push(record([[0x04034b50, 4], ...common]), name, ...f.parts);
    list.push(record([[0x02014b50, 4], [20, 2], ...common, [0, 2], [0, 2], [0, 2], [0, 4], [at, 4]]), name);
    at += 30 + name.length + f.size;
    listSize += 46 + name.length;
  }
  const end = record([[0x06054b50, 4], [0, 4], [files.length, 2], [files.length, 2], [listSize, 4], [at, 4], [0, 2]]);
  return new Blob([...out, ...list, end], { type: "application/zip" });
}
function record(fields) {
  const v = new DataView(new ArrayBuffer(fields.reduce((n, [, size]) => n + size, 0)));
  let at = 0;
  for (const [x, size] of fields) {
    size === 2 ? v.setUint16(at, x, true) : v.setUint32(at, x, true);
    at += size;
  }
  return v;
}

// What is under way, above the toast; the same in every tab of the session.
let drawnAt = 0;
function drawTransfers(now = false) {
  if (!now && performance.now() - drawnAt < 200) return;
  drawnAt = performance.now();
  const rows = transfers.map((t) => ({ id: t.id, title: t.title, done: t.done, total: t.total, slow: !!t.slow, left: secondsLeft(t) }));
  showTransfers(rows);
  if (tabs.size) tabSend({ t: "transfers", rows });
}
/** How long a transfer still takes, going by its last seconds; 0 while that is not known. */
function secondsLeft(t) {
  const now = performance.now();
  const marks = t.marks ??= [];
  if (t.done !== marks.at(-1)?.done) marks.push({ at: now, done: t.done });
  while (marks.length > 2 && now - marks[1].at > 6000) marks.shift();
  const first = marks[0], last = marks.at(-1);
  const took = last.at - first.at;
  if (t.done < t.total || !t.rate) {
    if (took < 1000) return 0;
    t.rate = (last.done - first.done) / took;
  }
  // On the relay's path about the last megabyte sent still waits on this device.
  const waiting = t.up && t.slow ? Math.min(t.done, MB) : 0;
  return Math.max(1, ((t.total - t.done + waiting) / t.rate - (now - last.at)) / 1000);
}
function timeText(s) {
  if (s < 60) return LF("약 {0}초 남음", "About {0} s left", [Math.ceil(s / 5) * 5]);
  if (s < 3600) return LF("약 {0}분 남음", "About {0} min left", [Math.ceil(s / 60)]);
  return LF("약 {0}시간 남음", "About {0} h left", [Math.ceil(s / 360) / 10]);
}
function endTransfer(t) {
  const i = transfers.indexOf(t);
  if (i >= 0) transfers.splice(i, 1);
  drawTransfers(true);
}
function cancelTransfer(id) {
  if (FOLLOWER) return tabSend({ t: "cancel", from: S?.from, id });
  const t = transfers.find((x) => x.id === id);
  if (!t) return;
  t.stop = true;
  if (t === fetching) S?.stop_fetching();
  else quietUntil = performance.now() + 5000;
}
function showTransfers(rows) {
  const box = $("transfers");
  box.hidden = !rows.length;
  rows.forEach((r, i) => {
    let el = box.children[i];
    if (!el) {
      el = document.createElement("div");
      el.innerHTML = '<label></label><progress max="1"></progress><small></small><button type="button"></button><small class="slow" hidden></small>';
      el.querySelector(".slow").textContent = L("직접 연결이 아니어서 중계 서버로 보냅니다. 느릴 수 있습니다.", "There is no direct connection, so this goes through a relay server. It may be slow.");
      el.querySelector("label").htmlFor = el.querySelector("progress").id = `transfer-${i}`;
      const b = el.querySelector("button");
      b.textContent = L("취소", "Cancel");
      b.addEventListener("click", () => cancelTransfer(el.transfer));
      box.append(el);
    }
    el.transfer = r.id;
    el.querySelector("label").textContent = r.title;
    const p = el.querySelector("progress");
    if (r.total) p.value = r.done / r.total;
    else p.removeAttribute("value");
    el.querySelector("small").textContent = r.total ? `${sizeText(r.done)} / ${sizeText(r.total)}` : "";
    if (r.left > (r.slow ? 0 : 5)) el.querySelector("small").textContent += ` · ${timeText(r.left)}`;
    el.querySelector(".slow").hidden = !r.slow;
  });
  while (box.children.length > rows.length) box.lastChild.remove();
}

// Dropping on the remote screen. Files dropped beside it must not open in the page's place.
const hasFiles = (e) => !$("session").hidden && !!e.dataTransfer?.types?.includes("Files");
addEventListener("dragover", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = S ? "copy" : "none";
  if (!S) return;
  $("drop-hint").hidden = false;
  queueMove(toRemote(e.clientX, e.clientY)); // they go into the folder window under the mouse
});
addEventListener("dragleave", (e) => { if (!e.relatedTarget) $("drop-hint").hidden = true; });
addEventListener("drop", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  $("drop-hint").hidden = true;
  if (!S) return;
  sendMove(toRemote(e.clientX, e.clientY));
  sendDropped(dropped(e.dataTransfer), PASTE | DROP);
});

$("file-input").addEventListener("change", (e) => {
  const files = [...e.target.files].map((file) => ({ file, path: file.name }));
  e.target.value = "";
  if (files.length) sendFiles(files, 0);
});

$("keys").addEventListener("pointerdown", (e) => e.preventDefault()); // keep the phone keyboard open
$("keys").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  if (b.dataset.mod) {
    const on = !mods.has(b.dataset.mod);
    // Pressed again with nothing in between, the Windows key is meant for itself.
    if (!on && b.dataset.mod === "MetaLeft" && mods.size === 1) return tap("MetaLeft");
    on ? mods.add(b.dataset.mod) : mods.delete(b.dataset.mod);
    b.setAttribute("aria-pressed", String(on));
  } else if (b.dataset.key) {
    tap(b.dataset.key);
  }
});

// ----- Hiding the remote screen -----
// How it is in this session; the stored choice is for the next ones. A monitor's own tab
// asks the first tab, which alone talks to the computer.
let hidesScreen = true;
function setPrivacy(on) {
  hidesScreen = on;
  document.querySelector("[data-act=privacy]").setAttribute("aria-checked", String(on));
  if (!FOLLOWER && tabs.size) tabSend({ t: "privacy", on });
}
function choosePrivacy(on) {
  if (FOLLOWER) return tabSend({ t: "hide", from: S?.from, on });
  if (!S) return;
  store.set("privacy", on);
  S.privacy?.(on);
  setPrivacy(on);
}

// ----- Menus -----
$("quality-menu").addEventListener("click", (e) => {
  const b = e.target.closest("[data-q]");
  if (!b) return;
  store.set("quality", b.dataset.q);
  showDisplay(display);
  markQuality();
  $("quality-menu").hidePopover();
});
function markQuality() {
  const cur = store.get("quality", "quality");
  document.querySelectorAll("#quality-menu [data-q]").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.q === cur)));
}
markQuality();

$("more-menu").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-act]");
  if (!b) return;
  $("more-menu").hidePopover();
  switch (b.dataset.act) {
    case "sas":
      S?.sas();
      break;
    case "paste":
      try {
        const c = await readClipboard();
        if (!S) break;
        if (c) pasteLocal(queuePaste(CTRL_V, null, true), c);
        else toast(L("현재 기기에서 복사한 것 중 붙여 넣을 내용이 없습니다.", "Nothing to paste was copied on this device."));
      } catch {
        toast(L("클립보드를 읽지 못했습니다. 브라우저에서 클립보드 권한을 허용하십시오.", "Could not read the clipboard. Allow clipboard access in the browser."));
      }
      break;
    case "send":
      $("file-input").click();
      break;
    case "fetch":
      fetchFiles();
      break;
    case "privacy": {
      const on = !hidesScreen;
      choosePrivacy(on);
      toast(on
        ? L("원격 컴퓨터 화면을 가리고 그 컴퓨터의 키보드·마우스를 막았습니다", "The remote screen is hidden and its keyboard and mouse are blocked")
        : L("원격 컴퓨터 화면 가리기를 껐습니다 (원격 컴퓨터 앞에서 화면이 보입니다)", "Remote screen hiding is off (the screen is visible at the remote computer)"), null, null, 4000);
      break;
    }
    case "fit":
      view.zoom = 1;
      layout();
      break;
  }
});

// ---------- Full screen (toolbar button) ----------
// iPhone Safari cannot put a page element in full screen: the button is hidden there.
const fsElement = () => document.fullscreenElement || document.webkitFullscreenElement || null;
const fsSupported = () => !!(document.fullscreenEnabled || document.webkitFullscreenEnabled);
const coarse = matchMedia("(pointer: coarse)").matches;
let keyLock = false; // the browser gives the page the keys of the system too
async function enterFullscreen() {
  const el = $("session");
  try {
    if (el.requestFullscreen) await el.requestFullscreen({ navigationUI: "hide" });
    else if (el.webkitRequestFullscreen) el.webkitRequestFullscreen();
    else throw new Error("unsupported");
  } catch {
    toast(L("이 브라우저에서는 전체 화면으로 바꿀 수 없습니다.", "This browser cannot switch to full screen."));
    return;
  }
  // Keeps Esc, Alt+Tab and the like for the remote computer where the browser allows it.
  keyLock = false;
  navigator.keyboard?.lock?.().then(() => { keyLock = true; }, () => {});
  toast(coarse
    ? L("전체 화면입니다. 도구 막대의 단추로 나갑니다.", "Full screen. Use the toolbar button to leave.")
    : L("전체 화면입니다. Esc 키를 길게 누르거나 도구 막대의 단추로 나갑니다.", "Full screen. Hold Esc or use the toolbar button to leave."));
  clearTimeout(dimTimer);
  dimTimer = setTimeout(() => $("toolbar").classList.add("dim"), 2500);
}
async function exitFullscreen() {
  navigator.keyboard?.unlock?.();
  try {
    if (document.exitFullscreen) await document.exitFullscreen();
    else document.webkitExitFullscreen?.();
  } catch { /* already left */ }
}
function markFullscreen() {
  const on = !!fsElement();
  if (!on) {
    // A key held now is let go outside, where it is this computer's.
    keyLock = false;
    for (const code of winThere) { sendKey(code, false); here.add(code); }
    winThere.clear();
  }
  const b = $("tb-full");
  b.setAttribute("aria-pressed", String(on));
  const label = on ? L("전체 화면 끝내기", "Exit full screen") : L("전체 화면", "Full screen");
  b.setAttribute("aria-label", label);
  b.title = label;
  b.classList.toggle("on", on);
}
$("tb-full").hidden = !fsSupported();
$("tb-full").addEventListener("click", () => (fsElement() ? exitFullscreen() : enterFullscreen()));
document.addEventListener("fullscreenchange", markFullscreen);
document.addEventListener("webkitfullscreenchange", markFullscreen);

// Fade the toolbar while the screen is used, so it covers less.
let dimTimer = 0;
stage.addEventListener("pointerdown", () => {
  clearTimeout(dimTimer);
  dimTimer = setTimeout(() => $("toolbar").classList.add("dim"), 2500);
});
$("toolbar").addEventListener("pointerenter", () => $("toolbar").classList.remove("dim"));
$("toolbar").addEventListener("focusin", () => $("toolbar").classList.remove("dim"));
$("toolbar").addEventListener("pointerdown", () => $("toolbar").classList.remove("dim"));

document.addEventListener("visibilitychange", async () => {
  if (FOLLOWER) S?.visible(document.visibilityState === "visible");
  else if (tabs.size) restream();
  if (document.visibilityState === "visible" && S) {
    needKey = true;
    askKeyframe();
    try { wakeLock = await navigator.wakeLock?.request("screen"); } catch { /* optional */ }
  } else if (S) {
    releaseKeys();
  }
});

// ---------- Each monitor in its own tab ----------
// The computer takes one viewer at a time, so the first tab keeps the connection and
// asks for every monitor that is open in a tab of this browser. It passes each tab its
// monitor's video and cursor; the other tabs send their mouse and keyboard back
// through it. Drag a tab out to another monitor to see several remote screens at once.
const TAB_KEY = params.get("tab") || "";
const FOLLOWER = /^[0-9a-f-]{8,64}$/.test(TAB_KEY);
const tabKey = FOLLOWER ? TAB_KEY : (crypto.randomUUID?.() || String(Math.random()).slice(2));
let channel = null;
const tabs = new Map(); // follower id -> { display, visible, seen }
const shapes = new Map(); // cursor shape id -> its event, for tabs that open later
let lastStats = "";

// (An older cached copy of the connection code has no stream_displays.)
const canOpenTabs = () => !FOLLOWER && "BroadcastChannel" in window && typeof S?.stream_displays === "function" && !matchMedia("(pointer: coarse)").matches;

function tabChannel() {
  if (!channel && "BroadcastChannel" in window) {
    channel = new BroadcastChannel(`daldaldesk-tab-${tabKey}`);
    channel.onmessage = (m) => (FOLLOWER ? fromLeader(m.data) : fromFollower(m.data));
  }
  return channel;
}
function tabSend(m) { try { tabChannel()?.postMessage(m); } catch { /* closed */ } }

// Shows display `d` in this tab, keeping the other tabs' displays coming.
function showDisplay(d) {
  if (FOLLOWER) {
    const q = quality();
    S?.stream(d, q.fps, q.kbps);
    return;
  }
  if (tabs.size) {
    if (d !== display) { display = d; resetVideo(); setDisplays(displays, d); }
    restream();
    return;
  }
  const q = quality();
  S?.stream(d, q.fps, q.kbps);
}

/** The displays of this tab and of the visible tabs. */
function onView() {
  const want = [];
  if (document.visibilityState === "visible" || !tabs.size) want.push(display);
  for (const f of tabs.values()) if (f.visible && !want.includes(f.display)) want.push(f.display);
  if (!want.length) want.push(display);
  return want;
}

// One display at a time: several keyframes at once would not fit the direct path's queue.
function askEach(want) {
  want.forEach((d, i) => (i ? setTimeout(() => S?.request_keyframe(d), i * 150) : S.request_keyframe(d)));
}

/** The computer cannot show its screen: until the next picture, the one here looks old. */
function oldPicture() {
  $("session").classList.add("old");
  // It may be about one display only. Another that merely stands still sends nothing by itself.
  const want = onView();
  if (!FOLLOWER && want.length > 1) askEach(want);
}

// Asks the computer for what is on view.
function restream() {
  if (!S || FOLLOWER) return;
  const q = quality();
  const want = onView();
  if (want.length === 1 && want[0] === display) S.stream(display, q.fps, q.kbps);
  else S.stream_displays(Uint8Array.from(want), q.fps, q.kbps);
  askEach(want);
}

function openTab(d) {
  if (!S) return;
  tabChannel();
  const url = new URL(location.href);
  url.search = "";
  url.searchParams.set("tab", tabKey);
  url.searchParams.set("display", String(d));
  if (LANG) url.searchParams.set("lang", LANG);
  if (!window.open(url.href, "_blank")) {
    toast(L("새 탭을 열지 못했습니다. 브라우저의 팝업 차단을 해제하십시오.", "Could not open a new tab. Allow pop-ups for this site in the browser."));
  }
}

// Leader: passes what the computer sends on to the tabs that show it.
function relay(e) {
  switch (e.type) {
    case "frame":
      if (e.display !== display || document.visibilityState !== "visible") {
        for (const f of tabs.values()) if (f.visible && f.display === e.display) { tabSend({ t: "ev", e }); break; }
      }
      break;
    case "cursor":
    case "clipboard":
    case "clipboardImage":
    case "clipboardFiles":
    case "notice":
    case "done":
      tabSend({ t: "ev", e });
      break;
    case "cursorShape":
      shapes.set(e.id, e);
      if (shapes.size > 64) shapes.delete(shapes.keys().next().value);
      if (tabs.size) tabSend({ t: "ev", e });
      break;
    case "welcome":
    case "displays":
      for (const [id, f] of tabs) tabSend({ t: "ev", to: id, e: { type: "displays", displays: e.displays, streaming: f.display } });
      break;
    case "ended":
      tabSend({ t: "ended", text: e.text });
      break;
  }
}

// Leader: what the other tabs ask for.
const TAB_CALLS = new Set(["mouse_move", "mouse_button", "wheel", "key", "release_all", "clipboard_then", "clipboard_image_then", "sas", "chat"]);
function fromFollower(m) {
  if (!m || typeof m.from !== "string") return;
  const f = tabs.get(m.from);
  switch (m.t) {
    case "hello": {
      if (!S) { tabSend({ t: "ended", to: m.from, text: L("연결이 끝났습니다.", "The connection has ended.") }); return; }
      tabs.set(m.from, { display: m.display | 0, visible: !!m.visible, seen: Date.now() });
      tabSend({ t: "ev", to: m.from, e: { type: "welcome", id: target?.id, host: document.title, displays, streaming: m.display | 0 } });
      for (const e of shapes.values()) tabSend({ t: "ev", to: m.from, e });
      tabSend({ t: "privacy", to: m.from, on: hidesScreen });
      restream();
      break;
    }
    case "ping":
      if (f) f.seen = Date.now();
      else tabSend({ t: "reset", to: m.from }); // the first tab was reloaded: join again
      break;
    case "want":
      if (f) { f.display = m.display | 0; restream(); relay({ type: "displays", displays }); }
      break;
    case "visible":
      if (f && f.visible !== !!m.on) { f.visible = !!m.on; restream(); }
      break;
    case "key":
      if (S) S.request_keyframe(m.display | 0);
      break;
    case "call":
      if (!f || !S || !TAB_CALLS.has(m.name) || !Array.isArray(m.args)) break;
      if (m.name === "clipboard_then") {
        m.args[2] = hostText === m.args[0]; // this tab knows what the others sent
        hostText = m.args[0];
        remote = { ...NOTHING, text: hostText };
      } else if (m.name === "clipboard_image_then") remote = NOTHING;
      S[m.name](...m.args);
      break;
    case "files":
      if (f && S && Array.isArray(m.files)) sendFiles(m.files.filter((x) => x?.file instanceof Blob && typeof x.path === "string"), m.kind >>> 0);
      break;
    case "fetch":
      if (f && S) fetchFiles(m.from);
      break;
    case "cancel":
      if (f) cancelTransfer(m.id);
      break;
    case "hide":
      if (f) choosePrivacy(!!m.on);
      break;
    case "bye":
      if (tabs.delete(m.from)) restream();
      break;
  }
}

// Leader: forget tabs that went quiet (closed without saying so).
setInterval(() => {
  if (FOLLOWER || !tabs.size) return;
  const now = Date.now();
  let gone = false;
  for (const [id, f] of tabs) if (now - f.seen > 10000) { tabs.delete(id); gone = true; }
  if (gone) restream();
  tabSend({ t: "stats", text: $("stats").textContent });
}, 2000);
addEventListener("pagehide", () => {
  if (FOLLOWER) tabSend({ t: "bye", from: tabKey + ":" + myTab });
  else if (tabs.size) tabSend({ t: "ended", text: L("첫 탭이 닫혀 연결이 끝났습니다.", "The first tab was closed, so the connection ended.") });
});

// ----- Follower tab -----
const myTab = crypto.randomUUID?.() || String(Math.random()).slice(2);
let leaderSeen = 0;

// Stands in for the connection: the calls go to the first tab.
function tabSession() {
  const from = tabKey + ":" + myTab;
  const call = (name) => (...args) => tabSend({ t: "call", from, name, args });
  return {
    from,
    mouse_move: call("mouse_move"),
    mouse_button: call("mouse_button"),
    wheel: call("wheel"),
    key: (code, down) => { tabSend({ t: "call", from, name: "key", args: [code, down] }); return !!code && code !== "Unidentified"; },
    release_all: call("release_all"),
    clipboard_then: call("clipboard_then"),
    clipboard_image_then: call("clipboard_image_then"),
    sas: call("sas"),
    chat: call("chat"),
    request_keyframe: (d) => tabSend({ t: "key", from, display: d }),
    stream: (d) => tabSend({ t: "want", from, display: d }),
    stream_displays() {},
    visible: (on) => tabSend({ t: "visible", from, on }),
    rtt_ms: () => 0,
    rtc_open() {}, rtc_datagram() {}, rtc_attach() {}, rtc_offer() {},
    close: () => tabSend({ t: "bye", from }),
  };
}

function joinTab() {
  if (!tabChannel()) { setStatus(L("이 브라우저에서는 모니터를 탭으로 나눠 볼 수 없습니다.", "This browser cannot show monitors in separate tabs."), true); followerButtons(); return; }
  display = Math.max(0, Math.min(255, Number(params.get("display")) | 0));
  document.body.classList.add("in-session");
  $("session").hidden = false;
  const end = $("tb-end");
  const label = L("이 탭 닫기", "Close this tab");
  end.setAttribute("aria-label", label);
  end.title = label;
  resetVideo();
  setStatus(L("첫 탭에서 화면을 받는 중입니다…", "Receiving the screen from the first tab…"));
  S = tabSession();
  const hello = () => tabSend({ t: "hello", from: S.from, display, visible: document.visibilityState === "visible" });
  hello();
  leaderSeen = Date.now();
  clearInterval(statsTimer);
  statsTimer = setInterval(() => {
    if (!S) return;
    tabSend({ t: "ping", from: S.from });
    $("stats").textContent = lastStats.replace(/\d+fps/, `${frames}fps`);
    frames = 0;
    if (Date.now() - leaderSeen > 30000) {
      endSession(L("첫 탭과 연결이 끊어졌습니다. 이 탭을 닫고 첫 탭에서 다시 여십시오.", "Lost the first tab. Close this tab and open it again from the first tab."));
      followerButtons();
    }
  }, 1000);
  joinTab.hello = hello;
}

function fromLeader(m) {
  if (!m || (m.to && m.to !== S?.from)) return;
  leaderSeen = Date.now();
  switch (m.t) {
    case "ev":
      if (m.e.type === "frame" && m.e.display !== display) return;
      if (m.e.type === "welcome") {
        if (m.e.host) document.title = m.e.host;
        joinTab.host = m.e.id;
        setDisplays(m.e.displays, m.e.streaming);
        return;
      }
      onEvent(m.e);
      break;
    case "stats":
      lastStats = m.text || "";
      break;
    case "privacy":
      setPrivacy(!!m.on);
      break;
    case "transfers":
      showTransfers(m.rows);
      break;
    case "say":
      toast(m.text, null, null, m.ms);
      break;
    case "save":
      saveBlob(m.blob, m.name);
      break;
    case "reset":
      // The first tab is connected again; a tab of another computer stays as it is.
      if (m.host && m.host !== joinTab.host) break;
      if (S) joinTab.hello?.();
      else joinTab();
      break;
    case "ended":
      if (!S) return;
      endSession(m.text || L("연결이 끝났습니다.", "The connection has ended."));
      followerButtons();
      break;
  }
}

function followerButtons() {
  $("reconnect").hidden = true;
  const b = $("to-list");
  b.textContent = L("이 탭 닫기", "Close this tab");
}

function closeTab() {
  try { S?.release_all(); S?.close(); } catch { /* closed */ }
  S = null;
  window.close();
  // Tabs the page did not open itself cannot close themselves.
  setTimeout(() => { setStatus(L("이 탭을 닫아도 됩니다.", "You can close this tab."), true); $("status-actions").hidden = true; }, 300);
}

// ---------- Start ----------
async function main() {
  if (!isSecureContext || !("VideoDecoder" in window)) {
    const n = $("unsupported");
    n.textContent = L("이 브라우저에서는 원격 화면을 재생할 수 없습니다. 최신 Chrome, Edge 또는 Safari(16.4 이상)를 사용하십시오.", "This browser cannot play the remote screen. Use a recent Chrome, Edge or Safari (16.4 or later).");
    n.hidden = false;
  }
  await init({ module_or_path: new URL("./pkg/peerdesk_web_bg.wasm?v=4efc8ba1d5", import.meta.url) });
  set_language(LANG);
  if (FOLLOWER) { joinTab(); window.peerdesk = { ready: true }; return; }
  renderMe();
  renderList();
  window.peerdesk = { ready: true }; // for tests
}
main().catch((x) => {
  const n = $("unsupported");
  n.textContent = LF("달달데스크를 불러오지 못했습니다: {0}", "Could not load daldalDesk: {0}", [x]);
  n.hidden = false;
});
