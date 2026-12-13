# 單車快找

在地圖上顯示台北市、新北市 YouBike 站點的即時車輛數與空位，以及附近公車站牌的即時到站時間。

## 單車分頁

- 「借車」模式：數字是可借的車輛數。「還車」模式：數字是可還車的空位數。
- 顏色：綠色 4 以上、橘色 1–3、紅色 0、灰色暫停營運。
- 下方清單列出地圖中心附近最近的 15 個站，點一下會跳到該站。
- 每 60 秒自動更新一次車輛數。站點清單一天更新一次。

## 公車分頁

- 地圖上的方塊是地圖中心 500 公尺內的公車站牌，方塊裡的字是站牌方向（東、西、南、北）。
- 點站牌會列出經過的所有路線、開往哪裡、幾分鐘後到站；打開時每 30 秒自動更新。
- 台北市和新北市資料裡重複的站牌（同名、同方向、40 公尺內）會合併成一個。

## 資料來源

交通部 TDX 運輸資料流通服務平台（https://tdx.transportdata.tw）

- 站點：`/api/basic/v2/Bike/Station/City/{Taipei|NewTaipei}`
- 即時車輛數：`/api/basic/v2/Bike/Availability/City/{Taipei|NewTaipei}`
- 公車站牌：`/api/basic/v2/Bus/Station/City/{City}?$spatialFilter=nearby(lat,lon,500)`
- 公車到站：`/api/basic/v2/Bus/EstimatedTimeOfArrival/City/{City}/PassThrough/Station/{StationID}`
- 公車路線起訖站：`/api/basic/v2/Bus/Route/City/{City}`

沒有金鑰時會使用 `demo-data.js` 裡的示範資料（假資料）。
金鑰（Client Id / Client Secret）由使用者在 App 的設定中輸入，只存在該瀏覽器的 localStorage，不寫進程式碼。

## 本機執行

```bash
python3 -m http.server 8000
```

然後用瀏覽器打開 http://localhost:8000

## 檔案

- `index.html`：畫面結構
- `style.css`：外觀
- `app.js`：程式邏輯（TDX 連線、地圖、清單）
- `demo-data.js`：示範資料
- `vendor/leaflet/`：地圖套件 Leaflet 1.9.4（BSD-2-Clause）

地圖底圖：© OpenStreetMap contributors © CARTO（Voyager 底圖）

配色：莫蘭迪色系（低飽和的鼠尾草綠、灰藍、霧粉），支援深色模式。
