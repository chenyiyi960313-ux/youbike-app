# 單車快找

在地圖上顯示台北市、新北市 YouBike 站點的即時車輛數與空位。

- 「借車」模式：數字是可借的車輛數。「還車」模式：數字是可還車的空位數。
- 顏色：綠色 4 以上、橘色 1–3、紅色 0、灰色暫停營運。
- 下方清單列出地圖中心附近最近的 15 個站，點一下會跳到該站。
- 每 60 秒自動更新一次車輛數。站點清單一天更新一次。

## 資料來源

交通部 TDX 運輸資料流通服務平台（https://tdx.transportdata.tw）

- 站點：`/api/basic/v2/Bike/Station/City/{Taipei|NewTaipei}`
- 即時車輛數：`/api/basic/v2/Bike/Availability/City/{Taipei|NewTaipei}`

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

地圖底圖：© OpenStreetMap contributors
