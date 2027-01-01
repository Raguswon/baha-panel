# 巴哈修正面板

巴哈姆特的 Tampermonkey 腳本：黑名單、自訂背景、隱藏推噓數、樓層導覽與高度、X 推文卡片、貼圖最愛、我的圖片、發文輪播修正、回到最新一樓、頂部列訂閱／推薦、收起左側欄。各功能是獨立模組，可在面板「區塊」分頁個別開關。

## 安裝

1. 先在瀏覽器安裝使用者腳本管理器 [Tampermonkey](https://www.tampermonkey.net/)（Chrome、Edge、Firefox、Safari 皆有）。
2. 點 [安裝腳本](https://raw.githubusercontent.com/Raguswon/baha-panel/main/baha-panel.user.js)，在跳出的畫面按「安裝」。之後會自動更新。

Chrome / Edge 新版需在「擴充功能」頁面開啟「開發人員模式」，Tampermonkey 才能執行腳本。

腳本只針對 Tampermonkey 開發與測試。安裝時會要求連線 X 推文資料的網站（api.vxtwitter.com、api.fxtwitter.com、video.twimg.com），用於 X 推文卡片。

## 開啟面板

- 哈啦區：上方選單的「介面設定」。
- 小屋：登入後，右上角頭像旁 ▾ 選單裡的「介面設定」。
- 快捷鍵：Alt+B（Mac 為 Option+B）。

## 右上角按鈕位置

「區塊」分頁的「往左移 %」可以把通知、聊天、頭像那排按鈕往左移，0 是巴哈原本的位置。

## 黑名單與推噓數

- 自動帶入巴哈官方黑名單，也可以在「黑名單」分頁手動加 ID。名單內的人的文章、留言、搜尋結果和推噓都會隱藏。
- 滑鼠移到文章列表的某一篇，按 ⊘ 只隱藏那篇文章（搜尋結果也會隱藏）；在文章裡移到作者 ID，按 ⊘ 把作者加入黑名單。兩種都能在「黑名單」分頁取消。
- 推噓數預設照常顯示，要隱藏請在「黑名單」分頁勾選。

## 隱私

- 沒有統計或追蹤。設定、黑名單、背景圖、最愛貼圖、推文快取都只存在你的瀏覽器。
- 黑名單和訂閱／推薦用你的登入狀態讀取巴哈自己的資料，不會送到別的網站。
- 頁面上有 X 推文時，會把推文編號送到 VxTwitter / FxTwitter（第三方服務）取得內容。不想要的話，在「區塊」分頁關掉 X 推文卡片。

## 致謝

X 推文解析移植自 [ermiana](https://github.com/canaria3406/ermiana)（MIT License）。

頂部列訂閱／推薦的構想參考 [bahamut-modern-ui](https://github.com/udeyubi/bahamut-modern-ui)，程式碼為自行撰寫。
