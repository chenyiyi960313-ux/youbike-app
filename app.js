{
// ===== 設定 =====
const TDX = 'https://tdx.transportdata.tw';
const TOKEN_URL = TDX + '/auth/realms/TDXConnect/protocol/openid-connect/token';
const CITIES = ['Taipei', 'NewTaipei'];      // 台北市、新北市
const BIKE_REFRESH_MS = 60 * 1000;           // 單車：每 60 秒更新
const BUS_REFRESH_MS = 30 * 1000;            // 公車到站：每 30 秒更新
const DAY_MS = 24 * 3600 * 1000;             // 站點、路線清單一天更新一次
const MIN_ZOOM = 14;                         // 地圖放大到這個程度才顯示站點
const BUS_RADIUS_M = 500;                    // 找地圖中心多少公尺內的公車站牌
const WALK_M_PER_MIN = 75;
const DEFAULT_VIEW = [25.0478, 121.5170];    // 台北車站

// ===== 小工具 =====
const $ = (id) => document.getElementById(id);
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} },
};
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cleanName = (s) => String(s || '').replace(/^YouBike\s*[\d.]*_/i, '');
function distM(a, b) {
  const R = 6371000, r = Math.PI / 180;
  const dLat = (b[0] - a[0]) * r, dLon = (b[1] - a[1]) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const fmtDist = (m) => (m < 1000 ? Math.round(m) + ' 公尺' : (m / 1000).toFixed(1) + ' 公里');
const fmtTime = (d) => d.toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' });
const center = () => { const c = map.getCenter(); return [c.lat, c.lng]; };
const BEARING = { E: '往東', W: '往西', S: '往南', N: '往北', NE: '往東北', NW: '往西北', SE: '往東南', SW: '往西南' };
const friendlyError = (e) => (e instanceof TypeError ? '連不上 TDX，請檢查網路。' : e.message);

// ===== 狀態 =====
let tab = store.get('tab') === 'bus' ? 'bus' : 'bike';
let mode = store.get('mode') === 'return' ? 'return' : 'rent';   // 單車：借車 / 還車
let bikes = new Map();          // StationUID -> 單車站
let busStations = [];           // 附近的公車站牌（同名、同方向、很近的合併成一個）
let busQueryAt = null;          // 上次查公車站牌的位置
let busSel = null;              // 目前打開的公車站牌
let busEta = [];                // 打開站牌的到站資料
let me = null;                  // 我的位置 [lat, lon]
const demo = () => !creds();

// ===== TDX 連線 =====
function creds() { return store.get('tdxCreds'); }

async function getToken(force) {
  const c = creds();
  const t = store.get('tdxToken');
  if (!force && t && t.exp > Date.now() + 60000) return t.token;
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: c.id, client_secret: c.secret }),
  });
  if (!res.ok) throw new Error(res.status === 400 || res.status === 401 ? '金鑰不正確，請到設定檢查 Client Id 和 Client Secret。' : `取得授權失敗（${res.status}）`);
  const j = await res.json();
  store.set('tdxToken', { token: j.access_token, exp: Date.now() + j.expires_in * 1000 });
  return j.access_token;
}

async function tdx(path) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await getToken(attempt > 0);
    const sep = path.includes('?') ? '&' : '?';
    const res = await fetch(TDX + path + sep + '$format=JSON', { headers: { authorization: 'Bearer ' + token } });
    if (res.status === 401 && attempt === 0) continue;   // token 過期就重拿一次
    if (res.status === 429) throw new Error('查詢太頻繁，請稍後再試。');
    if (!res.ok) throw new Error(`TDX 回應錯誤（${res.status}）`);
    return res.json();
  }
}

// 一天只抓一次的清單（存在瀏覽器裡）
async function cached(key, load) {
  const c = store.get(key);
  if (c && Date.now() - c.at < DAY_MS) return c.data;
  const data = await load();
  store.set(key, { at: Date.now(), data });
  return data;
}

// ===================================================================
// 單車
// ===================================================================
async function loadBikes() {
  let list, avail;
  if (demo()) {
    const d = makeDemoData();
    list = d.stations; avail = d.availability;
  } else {
    const sel = '$select=StationUID,StationName,StationPosition,BikesCapacity,ServiceType';
    [list, avail] = await Promise.all([
      cached('stationList2', async () => (await Promise.all(CITIES.map((c) => tdx(`/api/basic/v2/Bike/Station/City/${c}?${sel}`)))).flat()),
      Promise.all(CITIES.map((c) => tdx(`/api/basic/v2/Bike/Availability/City/${c}`))).then((p) => p.flat()),
    ]);
  }
  const next = new Map();
  for (const s of list) {
    const lat = s.StationPosition?.PositionLat, lon = s.StationPosition?.PositionLon;
    if (typeof lat !== 'number') continue;
    next.set(s.StationUID, { uid: s.StationUID, name: cleanName(s.StationName?.Zh_tw), lat, lon, cap: s.BikesCapacity });
  }
  for (const a of avail) {
    const s = next.get(a.StationUID);
    if (!s) continue;
    s.status = a.ServiceStatus;                        // 0 停止營運、1 正常、2 暫停
    s.bikes = a.AvailableRentBikes ?? 0;
    s.ebikes = a.AvailableRentBikesDetail?.ElectricBikes ?? 0;
    s.docks = a.AvailableReturnBikes ?? 0;
    s.time = a.SrcUpdateTime || a.UpdateTime;
  }
  bikes = next;
}

function bikeLevel(s) {
  if (s.status !== 1 || s.bikes == null) return 'off';
  const n = mode === 'rent' ? s.bikes : s.docks;
  return n === 0 ? 'none' : n <= 3 ? 'low' : 'good';
}
const bikeCount = (s) => (s.bikes == null ? '–' : mode === 'rent' ? s.bikes : s.docks);

function bikePopup(s) {
  const d = me ? distM(me, [s.lat, s.lon]) : null;
  const status = s.status === 2 ? '<p><b>暫停營運</b></p>' : s.status === 0 ? '<p><b>停止營運</b></p>' : '';
  const time = s.time ? `資料時間 ${fmtTime(new Date(s.time))}` : '';
  const walk = d != null ? `・離你 ${fmtDist(d)}（走路約 ${Math.max(1, Math.round(d / WALK_M_PER_MIN))} 分鐘）` : '';
  const nav = `https://www.google.com/maps/dir/?api=1&destination=${s.lat},${s.lon}&travelmode=walking`;
  return `<div class="pop"><h3>${esc(s.name)}</h3>${status}
    <div class="nums">
      <div>可借<b>${esc(s.bikes ?? '–')}</b></div>
      <div>電輔車<b>${esc(s.ebikes ?? '–')}</b></div>
      <div>可還<b>${esc(s.docks ?? '–')}</b></div>
    </div>
    <div class="meta">${esc(time)}${esc(walk)}</div>
    <a href="${nav}" target="_blank" rel="noopener">用 Google 地圖走過去 ↗</a></div>`;
}

function bikeList() {
  const ref = center();
  const near = [...bikes.values()].map((s) => ({ s, d: distM(ref, [s.lat, s.lon]) }))
    .sort((a, b) => a.d - b.d).slice(0, 15);
  $('sheetTitle').textContent = mode === 'rent' ? '附近可借的車' : '附近可還的空位';
  if (!near.length) return '<li class="empty">還沒有站點資料。</li>';
  const unit = mode === 'rent' ? '輛' : '位';
  return near.map(({ s, d }) => {
    const sub = s.status !== 1 && s.status != null ? '暫停服務' :
      mode === 'rent' ? `其中電輔車 ${s.ebikes ?? 0} 輛・可還 ${s.docks ?? '–'}` : `可借 ${s.bikes ?? '–'} 輛`;
    return `<li><button data-uid="${esc(s.uid)}">
      <span class="badge ${bikeLevel(s)}">${esc(bikeCount(s))}<small>${unit}</small></span>
      <span><span class="name">${esc(s.name)}</span><span class="sub">${esc(sub)}</span></span>
      <span class="dist">${fmtDist(d)}</span></button></li>`;
  }).join('');
}

// ===================================================================
// 公車
// ===================================================================
async function routeInfo(city) {
  return cached('busRoutes_' + city, async () => {
    const list = await tdx(`/api/basic/v2/Bus/Route/City/${city}?$select=RouteUID,DepartureStopNameZh,DestinationStopNameZh`);
    const out = {};
    for (const r of list) out[r.RouteUID] = [r.DepartureStopNameZh || '', r.DestinationStopNameZh || ''];
    return out;
  });
}

// 找地圖中心附近的公車站牌
async function loadBusStations() {
  const [lat, lon] = center();
  let raw;
  if (demo()) {
    raw = makeDemoBus(lat, lon).map((s) => ({ ...s, city: 'Demo' }));
  } else {
    const q = `$spatialFilter=nearby(${lat.toFixed(6)},${lon.toFixed(6)},${BUS_RADIUS_M})`;
    const parts = await Promise.all(CITIES.map((c) =>
      tdx(`/api/basic/v2/Bus/Station/City/${c}?${q}`).then((l) => l.map((s) => ({ ...s, city: c })))));
    raw = parts.flat();
  }
  // 台北市和新北市的資料常常有同一個站牌，同名、同方向、距離 40 公尺內就合併
  const merged = [];
  for (const s of raw) {
    const p = [s.StationPosition?.PositionLat, s.StationPosition?.PositionLon];
    if (typeof p[0] !== 'number') continue;
    const name = s.StationName?.Zh_tw || '（未命名站牌）';
    const routes = (s.Stops || []).map((x) => x.RouteName?.Zh_tw).filter(Boolean);
    const same = merged.find((m) => m.name === name && m.bearing === (s.Bearing || '') && distM(m.pos, p) < 40);
    if (same) {
      same.refs.push({ city: s.city, id: s.StationID, raw: s });
      for (const r of routes) if (!same.routes.includes(r)) same.routes.push(r);
    } else {
      merged.push({ key: s.city + ':' + s.StationID, name, bearing: s.Bearing || '', pos: p, routes: [...new Set(routes)], refs: [{ city: s.city, id: s.StationID, raw: s }] });
    }
  }
  busStations = merged;
  busQueryAt = [lat, lon];
}

// 查一個站牌所有路線的到站時間
async function loadBusEta(st) {
  let rows = [];
  if (demo()) {
    rows = st.refs.flatMap((r) => makeDemoEta(r.raw).map((e) => ({ ...e, dirName: DEMO_ROUTES[e.Direction ? 'DEP' : 'DEST'] })));
  } else {
    const parts = await Promise.all(st.refs.map(async (r) => {
      const [eta, info] = await Promise.all([
        tdx(`/api/basic/v2/Bus/EstimatedTimeOfArrival/City/${r.city}/PassThrough/Station/${encodeURIComponent(r.id)}`),
        routeInfo(r.city).catch(() => ({})),
      ]);
      return eta.map((e) => {
        const ends = info[e.RouteUID];
        // 去程（0）開往終點站，返程（1）開往起點站
        return { ...e, dirName: ends ? (e.Direction === 1 ? ends[0] : ends[1]) : '' };
      });
    }));
    rows = parts.flat();
  }
  // 同一路線同方向只留一筆（取最快到的）
  const best = new Map();
  for (const e of rows) {
    const k = (e.RouteName?.Zh_tw || e.RouteUID) + '|' + e.Direction;
    const old = best.get(k);
    if (!old || etaSort(e) < etaSort(old)) best.set(k, e);
  }
  busEta = [...best.values()].sort((a, b) => etaSort(a) - etaSort(b));
}

// 排序：有預估時間的照秒數排，沒有的排後面
const etaSort = (e) => (e.EstimateTime != null ? e.EstimateTime : 1e6 + (e.StopStatus ?? 9));

function etaLabel(e) {
  if (e.EstimateTime != null) {
    const t = e.EstimateTime;
    if (t < 30) return ['進站中', 'none'];
    if (t < 120) return ['即將進站', 'low'];
    return [Math.round(t / 60) + ' 分', t < 600 ? 'good' : 'off'];
  }
  switch (e.StopStatus) {
    case 1: return [e.NextBusTime ? fmtTime(new Date(e.NextBusTime)) + ' 發車' : '尚未發車', 'off'];
    case 2: return ['交管不停靠', 'off'];
    case 3: return ['末班已過', 'off'];
    case 4: return ['今日未營運', 'off'];
    default: return ['暫無資料', 'off'];
  }
}

function busList() {
  if (busSel) {
    $('sheetTitle').textContent = busSel.name + (BEARING[busSel.bearing] ? `（${BEARING[busSel.bearing]}）` : '');
    if (!busEta.length) return '<li class="empty">這個站牌目前沒有到站資料。</li>';
    return busEta.map((e) => {
      const [txt, cls] = etaLabel(e);
      const dir = e.dirName ? '往 ' + e.dirName : (e.Direction === 1 ? '返程' : '去程');
      return `<li class="eta-row"><span><span class="route">${esc(e.RouteName?.Zh_tw || '')}</span><span class="dir">${esc(dir)}</span></span>
        <span class="eta ${cls}">${esc(txt)}</span></li>`;
    }).join('');
  }
  $('sheetTitle').textContent = '附近的公車站牌';
  if (!busStations.length) return `<li class="empty">${busQueryAt ? `地圖中心 ${BUS_RADIUS_M} 公尺內沒有公車站牌。` : '載入中…'}</li>`;
  const ref = center();
  return busStations
    .map((s) => ({ s, d: distM(ref, s.pos) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, 20)
    .map(({ s, d }) => `<li><button data-bus="${esc(s.key)}">
      <span class="badge bus">${esc(BEARING[s.bearing]?.slice(1) || '站')}</span>
      <span><span class="name">${esc(s.name)}</span><span class="sub">${esc(s.routes.join('、') || '—')}</span></span>
      <span class="dist">${fmtDist(d)}</span></button></li>`).join('');
}

// ===================================================================
// 地圖
// ===================================================================
const map = L.map('map', { zoomControl: false }).setView(store.get('view') || DEFAULT_VIEW, 16);
L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', {
  maxZoom: 19, subdomains: 'abcd',
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>',
}).addTo(map);
const layer = L.layerGroup().addTo(map);
const markers = new Map();   // key -> { m, sig }
let meMarker = null;
let openUid = null;

function pinIcon(cls, text, extra = '') {
  return L.divIcon({ className: 'pin ' + extra, html: `<span class="${cls}">${esc(text)}</span>`, iconSize: [30, 30] });
}

// 只畫畫面範圍內的標記；已經在的標記只更新內容，不重畫（打開的泡泡才不會被關掉）
function renderMarkers() {
  const want = new Map();   // key -> { pos, sig, icon, popup }
  if (map.getZoom() >= MIN_ZOOM) {
    const b = map.getBounds().pad(0.2);
    if (tab === 'bike') {
      for (const s of bikes.values()) {
        if (!b.contains([s.lat, s.lon]) && s.uid !== openUid) continue;
        const sig = bikeLevel(s) + bikeCount(s);
        want.set('b:' + s.uid, { s, pos: [s.lat, s.lon], sig, icon: () => pinIcon(bikeLevel(s), bikeCount(s)), popup: () => bikePopup(bikes.get(s.uid) || s) });
        if (want.size >= 400) break;
      }
    } else {
      for (const s of busStations) {
        const sel = busSel?.key === s.key;
        want.set('s:' + s.key, { s, pos: s.pos, sig: String(sel), icon: () => pinIcon('bus', BEARING[s.bearing]?.slice(1) || '站', 'stop' + (sel ? ' sel' : '')), click: () => openBus(s.key) });
      }
    }
  }
  for (const [k, x] of markers) if (!want.has(k)) { layer.removeLayer(x.m); markers.delete(k); }
  for (const [k, w] of want) {
    const x = markers.get(k);
    if (x) {
      if (x.sig !== w.sig) { x.m.setIcon(w.icon()); x.sig = w.sig; }
      if (x.m.isPopupOpen() && w.popup) x.m.setPopupContent(w.popup());
      continue;
    }
    const m = L.marker(w.pos, { icon: w.icon(), title: w.s.name }).addTo(layer);
    if (w.popup) {
      m.bindPopup(w.popup);
      m.on('popupopen', () => (openUid = w.s.uid));
      m.on('popupclose', () => openUid === w.s.uid && (openUid = null));
    }
    if (w.click) m.on('click', w.click);
    markers.set(k, { m, sig: w.sig });
  }
}

function renderList() {
  const bike = tab === 'bike';
  $('bikeMode').hidden = !bike;
  $('back').hidden = bike || !busSel;
  $('list').innerHTML = bike ? bikeList() : busList();
}

function render() { renderMarkers(); renderList(); }

// ===================================================================
// 資料更新
// ===================================================================
function banner(html) {
  $('banner').hidden = !html;
  $('banner').innerHTML = html || '';
  const b = $('bannerSet');
  if (b) b.onclick = openSettings;
}
function demoBanner() {
  banner(demo() ? '目前顯示的是<b>示範資料</b>（站點、路線和數字都是假的）。<button id="bannerSet">輸入 TDX 金鑰</button>改看真實資料。' : '');
}

let busy = 0;
async function run(job) {
  busy++;
  $('btnRefresh').classList.add('spin');
  try {
    await job();
    demoBanner();
    $('updated').textContent = '更新於 ' + fmtTime(new Date());
  } catch (e) {
    banner(`⚠ ${esc(friendlyError(e))} <button id="bannerSet">設定</button>`);
  } finally {
    if (--busy === 0) $('btnRefresh').classList.remove('spin');
    render();
  }
}

function refresh() {
  if (tab === 'bike') return run(loadBikes);
  return run(async () => {
    await loadBusStations();
    if (busSel) {
      busSel = busStations.find((s) => s.key === busSel.key) || busSel;
      await loadBusEta(busSel);
    }
  });
}

function openBus(key) {
  const s = busStations.find((x) => x.key === key);
  if (!s) return;
  busSel = s;
  busEta = [];
  if (document.body.classList.contains('collapsed')) toggleSheet();
  render();
  $('list').innerHTML = '<li class="empty">查詢到站時間中…</li>';
  run(() => loadBusEta(s));
}

function closeBus() {
  busSel = null;
  busEta = [];
  render();
}

// 自動更新：單車 60 秒、公車站牌打開時 30 秒
setInterval(() => {
  if (document.hidden || demo()) return;
  if (tab === 'bike') refresh();
}, BIKE_REFRESH_MS);
setInterval(() => {
  if (document.hidden || tab !== 'bus' || !busSel) return;
  run(() => loadBusEta(busSel));
}, BUS_REFRESH_MS);

// 公車模式下移動地圖：離上次查詢超過 250 公尺就重查附近站牌
let moveTimer = null;
function busMoved() {
  if (tab !== 'bus' || map.getZoom() < MIN_ZOOM) return;
  if (busQueryAt && distM(busQueryAt, center()) < 250) return;
  clearTimeout(moveTimer);
  moveTimer = setTimeout(() => run(loadBusStations), 400);
}

// ===== 定位 =====
function locate(go) {
  if (!navigator.geolocation) return;
  navigator.geolocation.getCurrentPosition((p) => {
    me = [p.coords.latitude, p.coords.longitude];
    const icon = L.divIcon({ className: 'me', html: '<span></span>', iconSize: [18, 18] });
    if (meMarker) meMarker.setLatLng(me); else meMarker = L.marker(me, { icon, interactive: false, zIndexOffset: 1000 }).addTo(map);
    if (go) map.setView(me, Math.max(map.getZoom(), 16));
  }, () => {
    if (go) banner('拿不到你的位置，請確認瀏覽器允許「位置」權限。');
  }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 });
}

// ===== 設定視窗 =====
function openSettings() {
  const c = creds();
  $('cid').value = c?.id || '';
  $('csecret').value = c?.secret || '';
  $('settingsMsg').textContent = '';
  $('settingsMsg').className = 'msg';
  $('settings').showModal();
}
function resetData() {
  bikes = new Map(); busStations = []; busQueryAt = null; busSel = null; busEta = [];
}
$('btnSave').onclick = async () => {
  const id = $('cid').value.trim(), secret = $('csecret').value.trim();
  const msg = $('settingsMsg');
  if (!id || !secret) { msg.textContent = '兩個欄位都要填。'; msg.className = 'msg err'; return; }
  store.set('tdxCreds', { id, secret });
  store.del('tdxToken');
  msg.textContent = '測試連線中…'; msg.className = 'msg';
  try {
    await getToken(true);
    $('settings').close();
    resetData();
    refresh();
  } catch (e) {
    store.del('tdxCreds');
    msg.textContent = friendlyError(e);
    msg.className = 'msg err';
  }
};
$('btnClear').onclick = () => {
  ['tdxCreds', 'tdxToken'].forEach(store.del);
  $('settings').close();
  resetData();
  refresh();
};

// ===== 事件 =====
function setTab(t) {
  tab = t;
  store.set('tab', t);
  for (const [id, v] of [['tabBike', 'bike'], ['tabBus', 'bus']]) {
    $(id).classList.toggle('on', t === v);
    $(id).setAttribute('aria-pressed', t === v);
  }
  openUid = null;
  map.closePopup();
  render();
  if (t === 'bike' && !bikes.size) refresh();
  if (t === 'bus' && (!busQueryAt || distM(busQueryAt, center()) > 250)) refresh();
}
function setMode(m) {
  mode = m;
  store.set('mode', m);
  $('modeRent').classList.toggle('on', m === 'rent');
  $('modeReturn').classList.toggle('on', m === 'return');
  $('modeRent').setAttribute('aria-pressed', m === 'rent');
  $('modeReturn').setAttribute('aria-pressed', m === 'return');
  render();
}
function toggleSheet() {
  const collapsed = document.body.classList.toggle('collapsed');
  $('sheetHandle').setAttribute('aria-expanded', !collapsed);
  setTimeout(() => map.invalidateSize(), 50);
}
$('tabBike').onclick = () => setTab('bike');
$('tabBus').onclick = () => setTab('bus');
$('modeRent').onclick = () => setMode('rent');
$('modeReturn').onclick = () => setMode('return');
$('btnSettings').onclick = openSettings;
$('btnRefresh').onclick = () => (tab === 'bus' && busSel ? run(() => loadBusEta(busSel)) : refresh());
$('btnLocate').onclick = () => locate(true);
$('sheetHandle').onclick = toggleSheet;
$('back').onclick = closeBus;
$('list').onclick = (e) => {
  const b = e.target.closest('button[data-uid]');
  if (b) {
    const s = bikes.get(b.dataset.uid);
    if (!s) return;
    openUid = s.uid;
    map.setView([s.lat, s.lon], Math.max(map.getZoom(), 17));
    renderMarkers();
    markers.get('b:' + s.uid)?.m.openPopup();
    return;
  }
  const s = e.target.closest('button[data-bus]');
  if (s) {
    const st = busStations.find((x) => x.key === s.dataset.bus);
    if (st) map.setView(st.pos, Math.max(map.getZoom(), 17));
    openBus(s.dataset.bus);
  }
};
map.on('moveend', () => {
  store.set('view', center());
  render();
  busMoved();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden || demo()) return;
  if (tab === 'bike') refresh();
  else if (busSel) run(() => loadBusEta(busSel));
});

// ===== 開始 =====
store.del('stationList');   // 第一版的舊快取，格式不同
setMode(mode);
setTab(tab);
locate(true);
}
