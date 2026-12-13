// 示範資料：還沒有 TDX 金鑰時使用。格式與 TDX API 回傳的格式相同，
// 但站名、位置與車輛數都是隨機產生的，不是真實站點。
window.makeDemoData = function () {
  let seed = 7;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const centers = [
    { lat: 25.0478, lon: 121.5170, city: 'TPE' }, // 台北車站一帶
    { lat: 25.0143, lon: 121.4637, city: 'NWT' }, // 板橋車站一帶
  ];
  const stations = [], availability = [];
  let n = 0;
  for (const c of centers) {
    for (let i = 0; i < 90; i++) {
      n++;
      const uid = `${c.city}DEMO${n}`;
      const cap = 10 + Math.floor(rand() * 30);
      const bikes = rand() < 0.15 ? 0 : Math.floor(rand() * cap);
      const ebikes = Math.floor(bikes * rand() * 0.3);
      stations.push({
        StationUID: uid,
        StationID: String(n),
        StationName: { Zh_tw: `YouBike2.0_示範站點 ${n}`, En: `Demo ${n}` },
        StationPosition: {
          PositionLat: c.lat + (rand() - 0.5) * 0.025,
          PositionLon: c.lon + (rand() - 0.5) * 0.025,
        },
        StationAddress: { Zh_tw: '示範地址' },
        BikesCapacity: cap,
        ServiceType: 2,
      });
      availability.push({
        StationUID: uid,
        ServiceStatus: rand() < 0.03 ? 2 : 1,
        AvailableRentBikes: bikes,
        AvailableReturnBikes: cap - bikes,
        AvailableRentBikesDetail: { GeneralBikes: bikes - ebikes, ElectricBikes: ebikes },
        UpdateTime: new Date().toISOString(),
      });
    }
  }
  return { stations, availability };
};

// 公車示範資料：在指定位置附近產生假的站牌、路線和到站時間（格式與 TDX 相同）。
window.makeDemoBus = function (lat, lon) {
  const routes = ['示範1', '示範12', '示範33', '示範207', '示範262', '示範307', '示範綠1', '示範藍5'];
  const bearings = ['E', 'W', 'S', 'N'];
  // 以 0.004 度為格子，讓同一區域每次產生的站牌都一樣
  const gx = Math.round(lat / 0.004), gy = Math.round(lon / 0.004);
  const stations = [];
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
    let seed = Math.abs((gx + dx) * 92821 + (gy + dy) * 68917) % 2147483646 + 1;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const id = `${gx + dx}_${gy + dy}`;
    const n = 2 + Math.floor(rand() * 3);
    const stops = [];
    for (let i = 0; i < n; i++) {
      const r = routes[Math.floor(rand() * routes.length)];
      if (!stops.some((s) => s.RouteName.Zh_tw === r)) stops.push({ RouteUID: 'DEMO' + r, RouteName: { Zh_tw: r } });
    }
    stations.push({
      StationUID: 'DEMO' + id, StationID: id,
      StationName: { Zh_tw: `示範站牌 ${Math.abs(gx + dx) % 100}-${Math.abs(gy + dy) % 100}` },
      StationPosition: { PositionLat: (gx + dx) * 0.004 + rand() * 0.003, PositionLon: (gy + dy) * 0.004 + rand() * 0.003 },
      Bearing: bearings[Math.floor(rand() * 4)],
      Stops: stops,
    });
  }
  return stations;
};

window.makeDemoEta = function (station) {
  const out = [];
  for (const s of station.Stops) {
    for (const dir of [0, 1]) {
      const r = Math.random();
      out.push({
        RouteUID: s.RouteUID, RouteName: s.RouteName, Direction: dir,
        StopStatus: r < 0.1 ? 1 : r < 0.13 ? 3 : 0,
        EstimateTime: r < 0.13 ? undefined : Math.floor(Math.random() * 1500),
        NextBusTime: r < 0.1 ? new Date(Date.now() + 40 * 60000).toISOString() : undefined,
      });
    }
  }
  return out;
};

window.DEMO_ROUTES = { DEP: '示範起點', DEST: '示範終點' };
