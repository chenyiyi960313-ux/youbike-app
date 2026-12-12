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
