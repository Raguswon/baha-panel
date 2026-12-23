# 巴哈姆特全能整合面板

巴哈姆特的 Tampermonkey 腳本：黑名單、自訂背景、樓層導覽與高度、X 推文卡片、貼圖最愛、我的圖片、發文輪播修正、查看全文修正、頂部列訂閱／推薦。各功能是獨立模組，可在面板「區塊」分頁個別開關。Alt+B 開啟面板。

## 安裝

1. 先在瀏覽器安裝使用者腳本管理器 [Tampermonkey](https://www.tampermonkey.net/)（Chrome、Edge、Firefox、Safari 皆有）。
2. 點 [安裝腳本](https://raw.githubusercontent.com/Raguswon/baha-panel/main/baha-panel.user.js)，在跳出的畫面按「安裝」。之後會自動更新。

Chrome / Edge 新版需在「擴充功能」頁面開啟「開發人員模式」，Tampermonkey 才能執行腳本。

腳本只針對 Tampermonkey 開發與測試。安裝時會要求連線 X 推文資料的網站（api.vxtwitter.com、api.fxtwitter.com、video.twimg.com），用於 X 推文卡片。

## 隱私

- 沒有統計或追蹤。設定、黑名單、最愛貼圖、推文快取都只存在你的瀏覽器。
- 黑名單和訂閱／推薦用你的登入狀態讀取巴哈自己的資料，不會送到別的網站。
- 頁面上有 X 推文時，會把推文編號送到 VxTwitter / FxTwitter（第三方服務）取得內容。不想要的話，在「區塊」分頁關掉 X 推文卡片。

## 致謝

X 推文解析移植自 [ermiana](https://github.com/canaria3406/ermiana)（MIT License）。

頂部列訂閱／推薦的構想參考 [bahamut-modern-ui](https://github.com/udeyubi/bahamut-modern-ui)，程式碼為自行撰寫。
