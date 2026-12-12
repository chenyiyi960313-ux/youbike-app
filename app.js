{
// ===== 設定 =====
const TDX = 'https://tdx.transportdata.tw';
const TOKEN_URL = TDX + '/auth/realms/TDXConnect/protocol/openid-connect/token';
const CITIES = ['Taipei', 'NewTaipei'];      // 台北市、新北市
const REFRESH_MS = 60 * 1000;                // 每 60 秒更新一次車輛數
const STATION_CACHE_MS = 24 * 3600 * 1000;   // 站點清單一天更新一次就好
const MIN_ZOOM = 14;                         // 地圖放大到這個程度才顯示站點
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

// ===== 狀態 =====
let mode = store.get('mode') || 'rent';   // 'rent' 借車 / 'return' 還車
let stations = new Map();                 // StationUID -> 站點資料（含車輛數）
let me = null;                            // 我的位置 [lat, lon]
let demo = false;
let timer = null;

// ===== TDX 連線 =====
function creds() { return store.get('tdxCreds'); }

async function getToken(force) {
  const c = creds();
  if (!c) return null;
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
    const res = await fetch(TDX + path, { headers: { authorization: 'Bearer ' + token } });
    if (res.status === 401 && attempt === 0) continue;   // token 過期就重拿一次
    if (res.status === 429) throw new Error('查詢太頻繁，請稍後再試。');
    if (!res.ok) throw new Error(`TDX 回應錯誤（${res.status}）`);
    return res.json();
  }
}

async function loadStationList() {
  const cached = store.get('stationList');
  if (cached && Date.now() - cached.at < STATION_CACHE_MS) return cached.list;
  const sel = '$select=StationUID,StationName,StationPosition,BikesCapacity,ServiceType&$format=JSON';
  const parts = await Promise.all(CITIES.map((c) => tdx(`/api/basic/v2/Bike/Station/City/${c}?${sel}`)));
  const list = parts.flat().map((s) => ({
    uid: s.StationUID,
    name: cleanName(s.StationName?.Zh_tw),
    lat: s.StationPosition?.PositionLat,
    lon: s.StationPosition?.PositionLon,
    cap: s.BikesCapacity,
    v2: s.ServiceType === 2,
  }));
  store.set('stationList', { at: Date.now(), list });
  return list;
}

async function loadAvailability() {
  const parts = await Promise.all(CITIES.map((c) => tdx(`/api/basic/v2/Bike/Availability/City/${c}?$format=JSON`)));
  return parts.flat();
}

// 把站點清單和車輛數合在一起
function merge(list, avail) {
  const prev = stations;
  stations = new Map();
  for (const s of list) {
    if (typeof s.lat !== 'number') continue;
    stations.set(s.uid, { ...s, ...(prev.get(s.uid) ? pickAvail(prev.get(s.uid)) : {}) });
  }
  for (const a of avail) {
    const s = stations.get(a.StationUID);
    if (!s) continue;
    s.status = a.ServiceStatus;                       // 0 停止營運、1 正常、2 暫停
    s.bikes = a.AvailableRentBikes ?? 0;
    s.ebikes = a.AvailableRentBikesDetail?.ElectricBikes ?? 0;
    s.docks = a.AvailableReturnBikes ?? 0;
    s.time = a.SrcUpdateTime || a.UpdateTime;
  }
}
const pickAvail = (s) => ({ status: s.status, bikes: s.bikes, ebikes: s.ebikes, docks: s.docks, time: s.time });

// ===== 地圖 =====
const map = L.map('map', { zoomControl: false }).setView(store.get('view') || DEFAULT_VIEW, 16);
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
}).addTo(map);
const layer = L.layerGroup().addTo(map);
let meMarker = null;
let openUid = null;

function level(s) {
  if (s.status !== 1 || s.bikes == null) return 'off';
  const n = mode === 'rent' ? s.bikes : s.docks;
  return n === 0 ? 'none' : n <= 3 ? 'low' : 'good';
}
const count = (s) => (s.bikes == null ? '–' : mode === 'rent' ? s.bikes : s.docks);

function popupHtml(s) {
  const from = me || null;
  const d = from ? distM(from, [s.lat, s.lon]) : null;
  const status = s.status === 1 ? '' : s.status === 2 ? '<p><b>⚠ 暫停營運</b></p>' : s.status === 0 ? '<p><b>⚠ 停止營運</b></p>' : '';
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

const markers = new Map();   // StationUID -> { m: Leaflet marker, key: 目前圖示內容 }

function renderMarkers() {
  const show = new Set();
  if (map.getZoom() >= MIN_ZOOM) {
    const b = map.getBounds().pad(0.2);
    for (const s of stations.values()) {
      if (b.contains([s.lat, s.lon])) show.add(s.uid);
      if (show.size >= 400) break;
    }
  }
  if (openUid) show.add(openUid);
  for (const [uid, x] of markers) {
    if (!show.has(uid) || !stations.has(uid)) { layer.removeLayer(x.m); markers.delete(uid); }
  }
  for (const uid of show) {
    const s = stations.get(uid);
    if (!s) continue;
    const key = level(s) + '|' + count(s);
    let x = markers.get(uid);
    if (x && x.key === key) { if (x.m.isPopupOpen()) x.m.setPopupContent(popupHtml(s)); continue; }
    const icon = L.divIcon({ className: 'pin', html: `<span class="${level(s)}">${esc(count(s))}</span>`, iconSize: [30, 30] });
    if (x) { x.m.setIcon(icon); x.key = key; if (x.m.isPopupOpen()) x.m.setPopupContent(popupHtml(s)); continue; }
    const m = L.marker([s.lat, s.lon], { icon, title: s.name }).addTo(layer);
    m.bindPopup(() => popupHtml(stations.get(uid) || s));
    m.on('popupopen', () => (openUid = uid));
    m.on('popupclose', () => openUid === uid && (openUid = null));
    markers.set(uid, { m, key });
  }
}

function openStation(uid) {
  const s = stations.get(uid);
  if (!s) return;
  openUid = uid;
  map.setView([s.lat, s.lon], Math.max(map.getZoom(), 17));
  renderMarkers();
  markers.get(uid)?.m.openPopup();
}

function renderList() {
  const c = map.getCenter();
  const ref = [c.lat, c.lng];
  const near = [...stations.values()]
    .map((s) => ({ s, d: distM(ref, [s.lat, s.lon]) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, 15);
  $('sheetTitle').textContent = mode === 'rent' ? '附近可借的車' : '附近可還車的空位';
  if (!near.length) { $('list').innerHTML = '<li class="empty">還沒有站點資料。</li>'; return; }
  $('list').innerHTML = near.map(({ s, d }) => {
    const unit = mode === 'rent' ? '輛' : '位';
    const sub = s.status !== 1 && s.status != null ? '暫停服務' :
      mode === 'rent' ? `其中電輔車 ${s.ebikes ?? 0} 輛・可還 ${s.docks ?? '–'}` : `可借 ${s.bikes ?? '–'} 輛`;
    return `<li><button data-uid="${esc(s.uid)}">
      <span class="badge ${level(s)}">${esc(count(s))}<small>${unit}</small></span>
      <span><span class="name">${esc(s.name)}</span><br><span class="sub">${esc(sub)}</span></span>
      <span class="dist">${fmtDist(d)}</span></button></li>`;
  }).join('');
}

function render() { renderMarkers(); renderList(); }

// ===== 資料更新 =====
function banner(html) {
  const el = $('banner');
  el.hidden = !html;
  el.innerHTML = html || '';
}

async function refresh() {
  $('btnRefresh').classList.add('spin');
  try {
    if (!creds()) {
      demo = true;
      const d = makeDemoData();
      merge(d.stations.map((s) => ({
        uid: s.StationUID, name: cleanName(s.StationName.Zh_tw), lat: s.StationPosition.PositionLat,
        lon: s.StationPosition.PositionLon, cap: s.BikesCapacity, v2: true,
      })), d.availability);
      banner('目前顯示的是<b>示範資料</b>（站點和車輛數都是假的）。<button id="bannerSet">輸入 TDX 金鑰</button>改看真實資料。');
      $('bannerSet').onclick = openSettings;
    } else {
      demo = false;
      const [list, avail] = await Promise.all([loadStationList(), loadAvailability()]);
      merge(list, avail);
      banner('');
    }
    $('updated').textContent = '更新於 ' + fmtTime(new Date());
    render();
  } catch (e) {
    const msg = e instanceof TypeError ? '連不上 TDX，請檢查網路。' : e.message;
    banner(`⚠ ${esc(msg)} <button id="bannerSet">設定</button>`);
    $('bannerSet').onclick = openSettings;
  } finally {
    $('btnRefresh').classList.remove('spin');
  }
}

function schedule() {
  clearInterval(timer);
  timer = setInterval(() => { if (!document.hidden && !demo) refresh(); }, REFRESH_MS);
}

// ===== 定位 =====
function locate(center) {
  if (!navigator.geolocation) return;
  navigator.geolocation.getCurrentPosition((p) => {
    me = [p.coords.latitude, p.coords.longitude];
    const icon = L.divIcon({ className: 'me', html: '<span></span>', iconSize: [18, 18] });
    if (meMarker) meMarker.setLatLng(me); else meMarker = L.marker(me, { icon, interactive: false, zIndexOffset: 1000 }).addTo(map);
    if (center) map.setView(me, Math.max(map.getZoom(), 16));
  }, () => {
    if (center) banner('拿不到你的位置，請確認瀏覽器允許「位置」權限。');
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
    stations = new Map();
    await refresh();
  } catch (e) {
    store.del('tdxCreds');
    msg.textContent = e instanceof TypeError ? '連不上 TDX，請檢查網路。' : e.message;
    msg.className = 'msg err';
  }
};
$('btnClear').onclick = () => {
  ['tdxCreds', 'tdxToken', 'stationList'].forEach(store.del);
  $('settings').close();
  stations = new Map();
  refresh();
};

// ===== 事件 =====
function setMode(m) {
  mode = m;
  store.set('mode', m);
  $('modeRent').classList.toggle('on', m === 'rent');
  $('modeReturn').classList.toggle('on', m === 'return');
  $('modeRent').setAttribute('aria-pressed', m === 'rent');
  $('modeReturn').setAttribute('aria-pressed', m === 'return');
  render();
}
$('modeRent').onclick = () => setMode('rent');
$('modeReturn').onclick = () => setMode('return');
$('btnSettings').onclick = openSettings;
$('btnRefresh').onclick = refresh;
$('btnLocate').onclick = () => locate(true);
$('sheetHandle').onclick = () => {
  const collapsed = document.body.classList.toggle('collapsed');
  $('sheetHandle').setAttribute('aria-expanded', !collapsed);
  setTimeout(() => map.invalidateSize(), 50);
};
$('list').onclick = (e) => {
  const btn = e.target.closest('button[data-uid]');
  if (btn) openStation(btn.dataset.uid);
};
map.on('moveend', () => {
  const c = map.getCenter();
  store.set('view', [c.lat, c.lng]);
  render();
});
document.addEventListener('visibilitychange', () => { if (!document.hidden && !demo) refresh(); });

// ===== 開始 =====
setMode(mode);
refresh();
schedule();
locate(true);
}
