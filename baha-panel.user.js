// ==UserScript==
// @name         巴哈姆特全能整合面板
// @namespace    https://github.com/Raguswon/baha-panel
// @author       Raguswon
// @license      MIT
// @homepageURL  https://github.com/Raguswon/baha-panel
// @downloadURL  https://raw.githubusercontent.com/Raguswon/baha-panel/main/baha-panel.user.js
// @updateURL    https://raw.githubusercontent.com/Raguswon/baha-panel/main/baha-panel.user.js
// @version      3.60
// @description  黑名單、自訂背景、樓層導覽與高度、X 推文卡片、貼圖最愛、我的圖片、發文輪播修正。Alt+B 開啟面板
// @match        https://*.gamer.com.tw/*
// @noframes
// @run-at       document-end
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @grant        unsafeWindow
// @connect      home.gamer.com.tw
// @connect      api.vxtwitter.com
// @connect      api.fxtwitter.com
// @connect      video.twimg.com
// ==/UserScript==

(function () {
    'use strict';

    // --- 儲存鍵（沿用舊版設定與資料） ---
    const STORAGE_KEY = 'baha_custom_ui_config_v24';
    const BG_IMG_KEY = 'baha_custom_ui_bg_img_v1';
    const LOCAL_IMG_TOKEN = '__LOCAL_IMG__';

    const BL_CACHE_KEY = 'BHBlackList_Lite';
    const BL_CUSTOM_KEY = 'BHCustomBlackList_V2';
    const BL_GP_KEY = 'BHHideGPCount';
    const BL_BP_KEY = 'BHHideBPCount';

    const STYLE_ID = 'baha-cui-user-style';
    const ROOT_ID = 'baha-cui-root';
    const BG_ID = 'baha-cui-bg';
    const NAV_BTN_ID = 'baha-cui-nav-btn';

    const IS_FORUM_BL_PAGE =
        location.hostname === 'forum.gamer.com.tw' &&
        /^\/(C|Co|search)\.php$/i.test(location.pathname);

    const IS_FORUM_POST_PAGE =
        location.hostname === 'forum.gamer.com.tw' &&
        /^\/(C|Co)\.php$/i.test(location.pathname);

    // 小屋（創作頁）的留言也套用黑名單
    const IS_BL_PAGE = IS_FORUM_BL_PAGE || location.hostname === 'home.gamer.com.tw';


    const DEFAULT_CONFIG = {
        blacklist: { enabled: true },
        navExtras: { enabled: true },
        layoutTweaks: { enabled: true },
        editorSwiper: { enabled: true },
        myImages: { enabled: true },
        tweetCard: { enabled: true },
        floorNav: { enabled: true },
        floorHeight: { enabled: true, sizeVh: 200, padShort: false },
        spoilerAll: { enabled: true },
        stickerFav: { enabled: true },
        background: {
            enabled: false,
            imageUrl: '',
            maskColor: '#000000',
            maskOpacity: 0.65,
            blur: 0,
            size: 'cover',
            scrollMode: 'auto', // auto | sync | fixed
            translucentCards: true,
            cardAlpha: 0.78
        },
    };

    // --- 通用工具 ---
    function safeParseJSON(value, fallback) {
        try {
            return JSON.parse(value);
        } catch {
            return fallback;
        }
    }

    function deepMerge(base, override) {
        if (!override || typeof override !== 'object') return JSON.parse(JSON.stringify(base));
        const out = JSON.parse(JSON.stringify(base));
        for (const k of Object.keys(override)) {
            if (Array.isArray(override[k])) {
                out[k] = override[k];
            } else if (override[k] && typeof override[k] === 'object' && base[k] && typeof base[k] === 'object') {
                out[k] = deepMerge(base[k], override[k]);
            } else if (override[k] !== undefined) {
                out[k] = override[k];
            }
        }
        return out;
    }

    function h(tag, attrs, children) {
        const node = document.createElement(tag);
        const deferred = {};
        if (attrs) {
            for (const [k, v] of Object.entries(attrs)) {
                if (v === undefined || v === null) continue;
                if (k === 'className') node.className = v;
                else if (k === 'style') node.style.cssText = v;
                else if (k === 'text') node.textContent = v;
                else if (k.startsWith('on') && typeof v === 'function') {
                    node.addEventListener(k.slice(2).toLowerCase(), v);
                } else if (k === 'checked' || k === 'value' || k === 'disabled') {
                    deferred[k] = v;
                } else {
                    node.setAttribute(k, String(v));
                }
            }
        }
        for (const [k, v] of Object.entries(deferred)) node[k] = v;
        if (children) {
            for (const child of Array.isArray(children) ? children : [children]) {
                if (child === null || child === undefined) continue;
                node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
            }
        }
        return node;
    }

    // --- 設定讀寫（本機背景圖獨立儲存） ---
    function loadConfig() {
        const raw = GM_getValue(STORAGE_KEY, null);
        if (!raw) return JSON.parse(JSON.stringify(DEFAULT_CONFIG));
        const parsed = typeof raw === 'string' ? safeParseJSON(raw, null) : raw;
        const cfg = deepMerge(DEFAULT_CONFIG, parsed);
        if (cfg.background.imageUrl && cfg.background.imageUrl.startsWith('data:')) {
            GM_setValue(BG_IMG_KEY, cfg.background.imageUrl);
            cfg.background.imageUrl = LOCAL_IMG_TOKEN;
            GM_setValue(STORAGE_KEY, JSON.stringify(cfg));
        }
        return cfg;
    }

    let config = loadConfig();
    let cachedLocalImg = null;
    let saveTimer = null;

    function getResolvedBgUrl() {
        const u = (config.background.imageUrl || '').trim();
        if (!u) return '';
        if (u === LOCAL_IMG_TOKEN) {
            if (cachedLocalImg === null) cachedLocalImg = GM_getValue(BG_IMG_KEY, '') || '';
            return cachedLocalImg;
        }
        return u;
    }

    function setLocalBgImage(dataUrl) {
        cachedLocalImg = dataUrl;
        GM_setValue(BG_IMG_KEY, dataUrl);
        config.background.imageUrl = dataUrl ? LOCAL_IMG_TOKEN : '';
    }

    function persistConfig(immediate = false) {
        clearTimeout(saveTimer);
        if (immediate) {
            GM_setValue(STORAGE_KEY, JSON.stringify(config));
        } else {
            saveTimer = setTimeout(() => GM_setValue(STORAGE_KEY, JSON.stringify(config)), 250);
        }
    }

    // =========================================================================
    // 模組一：黑名單留言隱藏與 B 樓層重排
    // =========================================================================
    let officialBlackList = [];
    let blackListSet = new Set();
    let blObserver = null;
    let blOn = false;      // 黑名單模組是否啟用
    let blCtl = null;      // 由 initUI 設定：{ start, stop }
    let pendingContainers = new Set();
    let pendingFullScan = false;
    let blRaf = 0;

    function getUserIdFromHref(href) {
        if (!href) return '';
        return String(href).split('?')[0].split('#')[0].replace(/\/+$/, '').split('/').pop().toLowerCase();
    }

    // localStorage 依子網域分開，手動名單以 GM 儲存為準；各子網域舊名單第一次載入時併入一次
    const BL_MIGRATED_KEY = 'BHCustomBlackList_V2_migrated';

    function readLocalBlackList() {
        const parsed = safeParseJSON(localStorage.getItem(BL_CUSTOM_KEY) || '[]', []);
        return Array.isArray(parsed) ? parsed : [];
    }

    function readCustomBlackList() {
        const shared = safeParseJSON(GM_getValue(BL_CUSTOM_KEY, '[]'), []);
        const list = Array.isArray(shared) ? shared : [];
        if (localStorage.getItem(BL_MIGRATED_KEY)) return list;
        const idOf = x => String((x && x.id) || '').toLowerCase();
        const seen = new Set(list.map(idOf));
        const merged = list.concat(readLocalBlackList().filter(x => idOf(x) && !seen.has(idOf(x))));
        writeCustomBlackList(merged);
        return merged;
    }

    function writeCustomBlackList(list) {
        GM_setValue(BL_CUSTOM_KEY, JSON.stringify(list));
        localStorage.setItem(BL_CUSTOM_KEY, JSON.stringify(list));
        localStorage.setItem(BL_MIGRATED_KEY, '1');
    }

    function rebuildBlackListSet() {
        const next = new Set(officialBlackList);
        for (const item of readCustomBlackList()) {
            if (item && item.enabled !== false && item.id) {
                next.add(String(item.id).trim().toLowerCase());
            }
        }
        blackListSet = next;
    }

    function loadOfficialBlackList(forceRefresh = false) {
        return new Promise(resolve => {
            if (!forceRefresh) {
                const cached = safeParseJSON(localStorage.getItem(BL_CACHE_KEY), null);
                const midnight = new Date().setHours(0, 0, 0, 0);
                if (cached && cached.time > midnight && Array.isArray(cached.BlackList)) {
                    resolve(cached.BlackList.map(id => String(id).toLowerCase()));
                    return;
                }
            }
            GM_xmlhttpRequest({
                method: 'GET',
                url: 'https://home.gamer.com.tw/ajax/friend_getData.php?here=0',
                onload: res => {
                    const matches = res.responseText.match(/data-gamercard-userid="([^"]+)"/g) || [];
                    const list = matches
                        .map(m => {
                            const sub = m.match(/"([^"]+)"/);
                            return sub ? sub[1].toLowerCase() : '';
                        })
                        .filter(Boolean);
                    localStorage.setItem(BL_CACHE_KEY, JSON.stringify({ time: Date.now(), BlackList: list }));
                    resolve(list);
                },
                onerror: () => resolve([])
            });
        });
    }

    // 依 ID 查目前暱稱（與滑鼠移到頭像時出現的玩家名片同一個資料來源，不會進入對方小屋），快取 7 天
    const NICK_CACHE_KEY = 'BHNickCache_V1';
    const NICK_TTL = 7 * 24 * 3600 * 1000;
    const nickPending = new Map();

    function readNickCache() {
        const c = safeParseJSON(GM_getValue(NICK_CACHE_KEY, '{}'), {});
        return c && typeof c === 'object' ? c : {};
    }

    function cachedNick(id) {
        const hit = readNickCache()[id];
        return hit ? hit.name : '';
    }

    function fetchNick(id, force = false) {
        const hit = readNickCache()[id];
        if (!force && hit && Date.now() - hit.time < NICK_TTL) return Promise.resolve(hit.name);
        if (nickPending.has(id)) return nickPending.get(id);
        const p = new Promise(resolve => {
            GM_xmlhttpRequest({
                method: 'GET',
                url: `https://home.gamer.com.tw/ajax/gamercard.php?u=${encodeURIComponent(id)}`,
                anonymous: true, // 不帶登入 cookie
                onload: res => {
                    const data = safeParseJSON(res.responseText, null);
                    const name = data && typeof data.nickname === 'string' ? data.nickname.trim() : '';
                    if (name) {
                        const c = readNickCache();
                        c[id] = { name, time: Date.now() };
                        GM_setValue(NICK_CACHE_KEY, JSON.stringify(c));
                    }
                    resolve(name || (hit ? hit.name : ''));
                },
                onerror: () => resolve(hit ? hit.name : '')
            });
        }).finally(() => nickPending.delete(id));
        nickPending.set(id, p);
        return p;
    }

    function filterNonCommentElements() {
        document.querySelectorAll('section.c-section').forEach(sec => {
            let hit = false;

            const useridEl = sec.querySelector('.c-post__header__author .userid');
            if (useridEl && blackListSet.has(useridEl.textContent.trim().toLowerCase())) {
                hit = true;
            }

            if (!hit) {
                for (const a of sec.querySelectorAll('.c-post__header__author a[href]')) {
                    const uid = getUserIdFromHref(a.getAttribute('href'));
                    if (uid && blackListSet.has(uid)) {
                        hit = true;
                        break;
                    }
                }
            }

            if (!hit) {
                const sideUid = sec.querySelector('.c-section__side [data-gamercard-userid]')?.getAttribute('data-gamercard-userid');
                if (sideUid && blackListSet.has(sideUid.trim().toLowerCase())) {
                    hit = true;
                }
            }

            sec.classList.toggle('BLHidden', hit);
        });

        document.querySelectorAll('.search-result_article').forEach(art => {
            const imgBox = art.querySelector('.img-box');
            if (!imgBox) return;
            let hit = false;
            for (const a of art.querySelectorAll('a[href]')) {
                if (blackListSet.has(getUserIdFromHref(a.getAttribute('href')))) {
                    hit = true;
                    break;
                }
            }
            imgBox.classList.toggle('BLSearchHide', hit);
        });

        // 小屋創作留言；回覆串包在母留言裡，母留言隱藏時整串一起隱藏
        document.querySelectorAll('.dynamic-reply__row').forEach(row => {
            const data = safeParseJSON(row.getAttribute('data-comment-data') || 'null', null);
            const userA = row.querySelector('a.dynamic-reply-user[href]');
            const uid = String((data && data.userid) || getUserIdFromHref(userA && userA.getAttribute('href'))).toLowerCase();
            row.classList.toggle('BLHidden', !!uid && blackListSet.has(uid));
        });

        // 推/噓名單：巴哈每個彈窗都用同一個 id，所以要全部掃
        document.querySelectorAll('[id="gpbpList"]').forEach(gpbpList => {
            gpbpList.querySelectorAll('a[href], img[data-gamercard-userid], .gamercard[data-gamercard-userid]').forEach(el => {
                const uid = (el.getAttribute('data-gamercard-userid') || getUserIdFromHref(el.getAttribute('href'))).toLowerCase();
                el.classList.toggle('BLHidden', !!uid && blackListSet.has(uid));
            });
        });

        document.querySelectorAll('[data-tippy-root]').forEach(tip => {
            if (tip.querySelector('#gpbpList')) return;
            const card = tip.querySelector('.gamercard[data-gamercard-userid]');
            const uid = card ? String(card.getAttribute('data-gamercard-userid') || '').toLowerCase() : '';
            tip.classList.toggle('BLHidden', !!uid && blackListSet.has(uid));
        });
    }


    function isReplyBlacklisted(el) {
        const avatarHref = el.querySelector('a.reply-avatar[href]')?.getAttribute('href');
        if (avatarHref && blackListSet.has(getUserIdFromHref(avatarHref))) return true;
        const userHref = el.querySelector('a.reply-content__user[href]')?.getAttribute('href');
        if (userHref && blackListSet.has(getUserIdFromHref(userHref))) return true;
        const imgUid = el.querySelector('img[data-gamercard-userid]')?.getAttribute('data-gamercard-userid');
        return !!imgUid && blackListSet.has(imgUid.toLowerCase());
    }

    function getReplyTargets(raw, parsed) {
        const targetCommentIds = [];
        const targetOriginalFloors = [];
        const seenIds = new Set();
        const seenFloors = new Set();
        const content = parsed && typeof parsed.content === 'string' ? parsed.content : raw;
        const source = `${content}\n${raw}`;
        const regex = /#B\s*(\d+)\s*:\s*(\d+)#/gi;
        let match;
        while ((match = regex.exec(source)) !== null) {
            const floor = parseInt(match[1], 10);
            const commentId = match[2];
            if (!seenFloors.has(floor)) { seenFloors.add(floor); targetOriginalFloors.push(floor); }
            if (!seenIds.has(commentId)) { seenIds.add(commentId); targetCommentIds.push(commentId); }
        }
        return { targetCommentIds, targetOriginalFloors };
    }

    function getOriginalFloor(floorEl) {
        if (!floorEl) return NaN;
        let orig = floorEl.getAttribute('data-orig-b');
        if (!orig) {
            orig = floorEl.textContent.trim();
            floorEl.setAttribute('data-orig-b', orig);
        }
        const match = orig.match(/B\s*(\d+)/i);
        return match ? parseInt(match[1], 10) : NaN;
    }

    function updateDisplayedReplyReference(record, recordByCommentId, floorMap) {
        const mappedFloors = [];
        for (const cid of record.targetCommentIds) {
            const target = recordByCommentId.get(cid);
            if (target && !target.hidden && Number.isFinite(target.newFloor)) {
                mappedFloors.push(target.newFloor);
            }
        }
        if (mappedFloors.length === 0) {
            for (const origFloor of record.targetOriginalFloors) {
                const mapped = floorMap[origFloor];
                if (mapped !== undefined && mapped !== 'X') mappedFloors.push(mapped);
            }
        }
        if (mappedFloors.length === 0) return;

        const contentRoot =
            record.el.querySelector('.reply-content__article') ||
            record.el.querySelector('.reply-content');
        if (!contentRoot) return;

        let idx = 0;
        const walker = document.createTreeWalker(contentRoot, NodeFilter.SHOW_TEXT);
        let textNode;
        while ((textNode = walker.nextNode()) && idx < mappedFloors.length) {
            const val = textNode.nodeValue || '';
            if (!/B\s*\d+\s*(?=[(（])/i.test(val)) continue;
            textNode.nodeValue = val.replace(/B\s*\d+\s*(?=[(（])/gi, matched => {
                if (idx >= mappedFloors.length) return matched;
                return `B${mappedFloors[idx++]}`;
            });
        }
    }

    function processCommentContainer(container) {
        if (!container || !container.isConnected) return;
        const replies = Array.from(container.children).filter(el => el.classList.contains('c-reply__item'));
        if (replies.length === 0) return;

        const records = [];
        const recordByCommentId = new Map();

        for (const el of replies) {
            el.classList.remove('BLReplyHidden');
            const floorEl = el.querySelector('div[name="comment_floor"]');
            if (!floorEl) continue;

            const raw = el.getAttribute('data-comment') || '';
            const parsed = safeParseJSON(raw, null);
            const idMatch = (el.id || '').match(/^Commendcontent_(\d+)$/i);
            const commentId = idMatch ? idMatch[1] : (parsed && parsed.sn !== undefined ? String(parsed.sn) : '');
            const { targetCommentIds, targetOriginalFloors } = getReplyTargets(raw, parsed);

            const record = {
                el,
                floorEl,
                commentId,
                originalFloor: getOriginalFloor(floorEl),
                targetCommentIds,
                targetOriginalFloors,
                directHidden: isReplyBlacklisted(el) || el.classList.contains('BlockHide'),
                hidden: false,
                newFloor: NaN
            };
            records.push(record);
            if (commentId) recordByCommentId.set(commentId, record);
        }

        if (records.length === 0) return;

        const hiddenCommentIds = new Set();
        const hiddenOriginalFloors = new Set();

        for (const r of records) {
            if (!r.directHidden) continue;
            r.hidden = true;
            if (r.commentId) hiddenCommentIds.add(r.commentId);
            if (Number.isFinite(r.originalFloor)) hiddenOriginalFloors.add(r.originalFloor);
        }

        let changed = true;
        while (changed) {
            changed = false;
            for (const r of records) {
                if (r.hidden) continue;
                const hit =
                    r.targetCommentIds.some(id => hiddenCommentIds.has(id)) ||
                    r.targetOriginalFloors.some(fl => hiddenOriginalFloors.has(fl));
                if (!hit) continue;
                r.hidden = true;
                changed = true;
                if (r.commentId) hiddenCommentIds.add(r.commentId);
                if (Number.isFinite(r.originalFloor)) hiddenOriginalFloors.add(r.originalFloor);
            }
        }

        const firstValid = records.find(r => Number.isFinite(r.originalFloor));
        const moreBtn = container.closest('.c-reply')?.querySelector('.more-reply');
        const hasMoreBtn = moreBtn && getComputedStyle(moreBtn).display !== 'none' && !moreBtn.classList.contains('is-hide');

        let expectedFloor = hasMoreBtn && firstValid ? firstValid.originalFloor : 1;
        const floorMap = Object.create(null);

        for (const r of records) {
            if (r.hidden) {
                r.el.classList.add('BLReplyHidden');
                if (Number.isFinite(r.originalFloor)) floorMap[r.originalFloor] = 'X';
                continue;
            }
            if (!Number.isFinite(r.originalFloor)) continue;
            r.newFloor = expectedFloor;
            floorMap[r.originalFloor] = expectedFloor;
            const nextLabel = `B${expectedFloor}`;
            if (r.floorEl.textContent !== nextLabel) r.floorEl.textContent = nextLabel;
            expectedFloor++;
        }

        for (const r of records) {
            if (!r.hidden) updateDisplayedReplyReference(r, recordByCommentId, floorMap);
        }
    }

    function runBlacklistProcessing(fullScan, containers) {
        if (!IS_BL_PAGE || !blOn) return;
        if (blObserver) blObserver.disconnect();
        try {
            filterNonCommentElements();
            if (fullScan) {
                document.querySelectorAll('div[id^="Commendlist_"]').forEach(processCommentContainer);
            } else {
                containers.forEach(processCommentContainer);
            }
        } finally {
            if (blObserver && document.body) {
                blObserver.observe(document.body, { childList: true, subtree: true });
            }
        }
    }

    function scheduleBlacklistFlush() {
        if (blRaf) return;
        blRaf = requestAnimationFrame(() => {
            blRaf = 0;
            const isFull = pendingFullScan;
            const batch = pendingContainers;
            pendingFullScan = false;
            pendingContainers = new Set();
            runBlacklistProcessing(isFull, batch);
            scheduleBgScroll();
        });
    }

    function applyBlacklistUpdate() {
        rebuildBlackListSet();
        runBlacklistProcessing(true, new Set());
    }

    // =========================================================================
    // 模組：X/Twitter 解析卡片（VxTwitter / FxTwitter，邏輯移植自 ermiana）
    // =========================================================================
    const TweetCard = (function () {
        const TW_STYLE_ID = 'baha-fx-tweet-style';
        const STATUS_RE = /(?:twitter|x)\.com\/([^/?#]+)\/status\/(\d+)/i;
        const HANDLE_RE = /^[A-Za-z0-9_]{1,15}$/;
        const MAX_MEDIA = 4;
        const CACHE_TTL = 3600 * 1000; // 同 ermiana：快取 1 小時
        const cache = new Map();       // id -> { t, promise }

        function injectStyles() {
            if (document.getElementById(TW_STYLE_ID)) return;
            const style = document.createElement('style');
            style.id = TW_STYLE_ID;
            style.textContent = `
                .bfx-card {
                    max-width: 550px; margin: 8px 0; padding: 12px 14px;
                    background: rgba(21, 24, 28, 0.88); border: 1px solid #38444d;
                    border-radius: 12px; color: #e7e9ea; font-size: 14px; line-height: 1.5;
                    font-family: system-ui, -apple-system, "Microsoft JhengHei", sans-serif;
                    box-sizing: border-box;
                }
                .bfx-head { display: flex; align-items: center; gap: 10px; margin-bottom: 8px; }
                .bfx-avatar { width: 38px; height: 38px; border-radius: 50%; object-fit: cover; flex-shrink: 0; background: #2f3336; }
                .bfx-author { display: flex; flex-direction: column; min-width: 0; flex: 1; }
                .bfx-name { font-weight: 700; color: #f7f9f9; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
                .bfx-handle { font-size: 12px; color: #8b98a5; }
                .bfx-open { font-size: 12px; color: #1d9bf0; text-decoration: none; white-space: nowrap; }
                .bfx-open:hover { text-decoration: underline; }
                .bfx-text { white-space: pre-wrap; word-break: break-word; margin-bottom: 8px; }
                .bfx-media { display: grid; gap: 4px; margin-top: 8px; border-radius: 10px; overflow: hidden; }
                .bfx-media.cols-2 { grid-template-columns: 1fr 1fr; }
                .bfx-media img { width: 100%; max-height: 520px; object-fit: cover; display: block; cursor: zoom-in; background: #0f1419; }
                .bfx-media.cols-1 img { object-fit: contain; max-height: 560px; }
                .bfx-media video { width: 100%; max-height: 520px; display: block; background: #000; border-radius: 8px; }
                .bfx-quote {
                    margin-top: 8px; padding: 10px 12px; border: 1px solid #38444d;
                    border-radius: 10px; background: rgba(255, 255, 255, 0.03); font-size: 13px;
                }
                .bfx-foot { display: flex; gap: 14px; margin-top: 8px; font-size: 12px; color: #8b98a5; }
                .bfx-status { color: #8b98a5; font-size: 13px; display: flex; justify-content: space-between; align-items: center; gap: 8px; }
            `;
            (document.head || document.documentElement).appendChild(style);
        }

        function gmFetchJson(url) {
            return new Promise((resolve, reject) => {
                GM_xmlhttpRequest({
                    method: 'GET',
                    url,
                    timeout: 10000,
                    anonymous: true,
                    // VxTwitter 會對一般瀏覽器 UA 回 403；改用非瀏覽器 UA（ermiana 伺服端也是如此）
                    headers: { 'User-Agent': 'baha-fx-tweet/1.5', 'Accept': 'application/json' },
                    onload: res => {
                        if (res.status >= 200 && res.status < 300) {
                            try { resolve(JSON.parse(res.responseText)); }
                            catch (e) {
                                // VxTwitter 對查不到的推文會回 HTML 錯誤頁
                                reject(new Error(/^\s*</.test(res.responseText) ? 'NOT_FOUND' : 'Invalid JSON'));
                            }
                        } else {
                            reject(new Error(`HTTP ${res.status}`));
                        }
                    },
                    onerror: () => reject(new Error('Network error')),
                    ontimeout: () => reject(new Error('Timeout'))
                });
            });
        }

        // ───────── 以下解析邏輯移植自 ermiana src/providers/twitter.js ─────────

        const isHttp = u => typeof u === 'string' && /^https?:\/\//.test(u);

        // 圖片一律要 ?name=large（ermiana twitterImageUrl）
        function twitterImageUrl(url, size = 'large') {
            return isHttp(url) ? `${url.split(/[?#]/, 1)[0]}?name=${size}` : undefined;
        }

        function normalizeHandle(v) {
            if (typeof v !== 'string') return '';
            const u = v.trim().replace(/^@/, '');
            return HANDLE_RE.test(u) ? u : '';
        }

        // 只接受 x.com / twitter.com 且 id 相符的網址，否則退回 /i/status/<id>
        function canonicalTwitterUrl(value, id) {
            const fallback = `https://x.com/i/status/${id}`;
            try {
                const url = new URL(value);
                const host = url.hostname.toLowerCase().replace(/^www\./, '');
                const m = /^\/([A-Za-z0-9_]{1,15})\/status\/([0-9]+)\/?$/.exec(url.pathname);
                if ((host !== 'x.com' && host !== 'twitter.com') || m?.[2] !== id) return fallback;
                return `https://x.com/${m[1]}/status/${id}`;
            } catch { return fallback; }
        }

        // FxTwitter 影片：優先 url，否則挑 bitrate 最高的 mp4 variant
        function fxVideoUrl(video) {
            if (isHttp(video?.url)) return video.url;
            const variants = [...(video?.variants ?? []), ...(video?.formats ?? [])]
                .filter(v => (v?.content_type === 'video/mp4' || v?.container === 'mp4') && isHttp(v.url))
                .sort((a, b) => Number(b.bitrate ?? 0) - Number(a.bitrate ?? 0));
            return variants[0]?.url;
        }

        // 去重 + 圖/影片各自上限
        function uniqueMedia(entries) {
            const seen = new Set();
            const counts = { photo: 0, video: 0, gif: 0 };
            const out = [];
            for (const e of entries) {
                if (!e || !e.url) continue;
                const bucket = e.type === 'photo' ? 'photo' : 'video';
                const url = e.type === 'photo' ? twitterImageUrl(e.url) : (isHttp(e.url) ? e.url : undefined);
                if (!url) continue;
                const key = `${bucket}:${url}`;
                if (seen.has(key) || counts[bucket] >= MAX_MEDIA) continue;
                seen.add(key);
                counts[bucket]++;
                out.push({ ...e, url });
            }
            return out;
        }

        function fxMedia(t) {
            const all = (t.media?.all ?? []).map(m => m?.type === 'photo'
                ? { type: 'photo', url: m.url }
                : { type: m?.type === 'gif' ? 'gif' : 'video', url: fxVideoUrl(m), thumb: m?.thumbnail_url || '', w: m?.width, h: m?.height });
            const photos = (t.media?.photos ?? []).map(p => ({ type: 'photo', url: p?.url }));
            return uniqueMedia([...all, ...photos]);
        }

        function vxMedia(list) {
            return uniqueMedia((list ?? []).map(m => ({
                type: m?.type === 'image' ? 'photo' : (m?.type === 'gif' ? 'gif' : 'video'),
                url: m?.url,
                thumb: m?.thumbnail_url || '',
                w: m?.size?.width, h: m?.size?.height
            })));
        }

        function normalizeFx(t, id, isQuote = false) {
            const media = fxMedia(t);
            const quote = !isQuote && t.quote ? normalizeFx(t.quote, t.quote.id || id, true) : null;
            return {
                url: canonicalTwitterUrl(t.url, id),
                name: t.author?.name || '',
                handle: normalizeHandle(t.author?.screen_name),
                avatar: t.author?.avatar_url || '',
                text: t.text || '',
                ts: t.created_timestamp ? t.created_timestamp * 1000 : 0,
                likes: t.likes, retweets: t.retweets, replies: t.replies,
                media,
                quote
            };
        }

        function normalizeVx(t, id, isQuote = false) {
            const media = vxMedia(t.media_extended);
            const qid = t.qrt?.tweetID || id;
            const quote = !isQuote && t.qrt ? normalizeVx(t.qrt, qid, true) : null;
            return {
                url: canonicalTwitterUrl(t.tweetURL, id),
                name: t.user_name || '',
                handle: normalizeHandle(t.user_screen_name),
                avatar: t.user_profile_image_url || '',
                text: t.text || '',
                ts: t.date_epoch ? t.date_epoch * 1000 : 0,
                likes: t.likes, retweets: t.retweets, replies: t.replies,
                media,
                quote
            };
        }

        async function fxFetch(id, user) {
            const data = await gmFetchJson(`https://api.fxtwitter.com/${user}/status/${id}`);
            if (!data?.tweet) throw new Error('FXTwitter response has no tweet');
            return normalizeFx(data.tweet, id);
        }

        async function vxFetch(id, user) {
            const data = await gmFetchJson(`https://api.vxtwitter.com/${user}/status/${id}`);
            if (!data?.tweetURL && !data?.user_screen_name && !data?.text) throw new Error('VXTwitter response has no tweet');
            return normalizeVx(data, id);
        }

        // ermiana 順序：VX 優先 → FX 備援；先用 /i/status/<id>，不行再帶真實使用者名稱重試
        function fetchTweet(id, user) {
            const hit = cache.get(id);
            if (hit && Date.now() - hit.t < CACHE_TTL) return hit.promise;
            const users = ['i'];
            if (user && user !== 'i' && HANDLE_RE.test(user)) users.push(user);
            const attempts = [];
            for (const u of users) {
                attempts.push(['vx/' + u, () => vxFetch(id, u)], ['fx/' + u, () => fxFetch(id, u)]);
            }
            const promise = (async () => {
                const errors = [];
                for (const [label, run] of attempts) {
                    try { return await run(); }
                    catch (e) { errors.push(`${label}: ${e.message}`); }
                }
                // 所有來源都是「查無此推文」(HTTP 404 / HTML 錯誤頁)→ 顯示簡短提示
                if (errors.every(e => /NOT_FOUND|HTTP 40[14]|has no tweet/.test(e))) {
                    const priv = errors.some(e => /HTTP 401/.test(e)); // FxTwitter: PRIVATE_TWEET
                    const err = new Error(priv
                        ? '此推文來自不公開（受保護）的帳號，無法預覽'
                        : '推文不存在、已刪除、帳號已停權或不公開');
                    err.detail = errors.join(' | ');
                    throw err;
                }
                throw new Error(errors.join(' | '));
            })();
            cache.set(id, { t: Date.now(), promise });
            promise.catch(() => cache.delete(id)); // 失敗不快取
            return promise;
        }

        // ───────── 渲染 ─────────

        function renderMedia(media) {
            if (!media || media.length === 0) return null;
            const cols = media.length > 1 ? 'cols-2' : 'cols-1';
            const items = media.map(m => {
                if (m.type === 'photo') {
                    return h('a', { href: m.url, target: '_blank', rel: 'noopener noreferrer' }, [
                        h('img', { src: m.url, loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' })
                    ]);
                }
                const isGif = m.type === 'gif';
                const wrap = h('div', null);
                const fail = (code) => {
                    if (wrap.querySelector('.bfx-status')) return;
                    wrap.appendChild(h('div', { className: 'bfx-status', style: 'margin-top:6px' }, [
                        h('span', { text: `⚠️ 影片載入失敗（${code}）` }),
                        h('a', { className: 'bfx-open', href: m.url, target: '_blank', rel: 'noopener noreferrer', text: '直接開影片 ↗' })
                    ]));
                };

                // 備援：Tampermonkey 無 Referer 下載成 blob 後播放（需整支下載完）
                const blobFallback = (mount) => {
                    const note = h('div', { className: 'bfx-status', style: 'margin-top:6px' }, [h('span', { text: '串流失敗，改用下載模式載入中...' })]);
                    wrap.appendChild(note);
                    GM_xmlhttpRequest({
                        method: 'GET', url: m.url, responseType: 'blob', anonymous: true, timeout: 120000,
                        headers: { 'User-Agent': 'baha-fx-tweet/1.8' },
                        onload: res => {
                            note.remove();
                            if (res.status >= 200 && res.status < 300 && res.response) {
                                const v = h('video', { controls: '', playsinline: '', preload: 'metadata', poster: m.thumb || undefined });
                                if (isGif) { v.loop = true; v.muted = true; v.autoplay = true; }
                                v.addEventListener('error', () => fail('blob 無法播放'), { once: true });
                                v.src = URL.createObjectURL(res.response);
                                mount(v);
                            } else fail(`HTTP ${res.status}`);
                        },
                        onerror: () => { note.remove(); fail('Network error'); },
                        ontimeout: () => { note.remove(); fail('Timeout'); }
                    });
                };

                // 主要：iframe(srcdoc) + no-referrer → 影片請求不帶巴哈 Referer，可直接串流
                const esc = t => String(t).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
                const doc = '<!doctype html><meta name="referrer" content="no-referrer">' +
                    '<style>html,body{margin:0;height:100%;background:#000;overflow:hidden}' +
                    'video{width:100%;height:100%;object-fit:contain;display:block}</style>' +
                    `<video src="${esc(m.url)}" controls playsinline preload="metadata"` +
                    (m.thumb ? ` poster="${esc(m.thumb)}"` : '') +
                    (isGif ? ' loop muted autoplay' : '') + '></video>';
                const ratio = (m.w > 0 && m.h > 0) ? `${m.w} / ${m.h}` : '16 / 9';
                const frame = h('iframe', {
                    srcdoc: doc,
                    referrerpolicy: 'no-referrer',
                    allow: 'fullscreen',
                    allowfullscreen: '',
                    style: `width:100%;aspect-ratio:${ratio};max-height:560px;border:0;display:block;border-radius:8px;background:#000`
                });
                wrap.appendChild(frame);

                frame.addEventListener('load', () => {
                    let v;
                    try { v = frame.contentDocument?.querySelector('video'); } catch { v = null; }
                    if (!v) return; // 無法存取內容時不做備援，使用者仍可看到播放器本身
                    const onError = () => {
                        console.warn('[baha-fx-tweet] iframe video failed', v.error?.code, m.url);
                        frame.remove();
                        blobFallback(el => wrap.prepend(el));
                    };
                    if (v.error) onError();
                    else v.addEventListener('error', onError, { once: true });
                }, { once: true });
                return wrap;
            });
            return h('div', { className: `bfx-media ${cols}` }, items);
        }

        function renderTweetBody(tweet, isQuote = false) {
            const children = [
                h('div', { className: 'bfx-head' }, [
                    tweet.avatar ? h('img', { className: 'bfx-avatar', src: tweet.avatar, loading: 'lazy', referrerpolicy: 'no-referrer' }) : null,
                    h('div', { className: 'bfx-author' }, [
                        h('span', { className: 'bfx-name', text: tweet.name || (tweet.handle ? `@${tweet.handle}` : 'X / Twitter') }),
                        h('span', {
                            className: 'bfx-handle',
                            text: [tweet.handle ? `@${tweet.handle}` : '', tweet.ts ? new Date(tweet.ts).toLocaleString() : '']
                                .filter(Boolean).join(' · ')
                        })
                    ]),
                    !isQuote ? h('a', { className: 'bfx-open', href: tweet.url, target: '_blank', rel: 'noopener noreferrer', text: '前往 X ↗' }) : null
                ])
            ];

            if (tweet.text) {
                children.push(h('div', { className: 'bfx-text', text: tweet.text }));
            }

            const mediaEl = renderMedia(tweet.media);
            if (mediaEl) children.push(mediaEl);

            // 引用推文自帶媒體，會顯示在引用卡片內
            if (!isQuote && tweet.quote) {
                children.push(h('div', { className: 'bfx-quote' }, renderTweetBody(tweet.quote, true)));
            }

            if (!isQuote) {
                const stats = [
                    `💬 ${tweet.replies ?? 0}`,
                    `🔁 ${tweet.retweets ?? 0}`,
                    `❤️ ${tweet.likes ?? 0}`
                ];
                children.push(h('div', { className: 'bfx-foot' }, stats.map(s => h('span', { text: s }))));
            }
            return children;
        }

        // 巴哈的外部連結會包成 ref.gamer.com.tw/redir.php?url=<編碼後網址>，要先解開
        function realUrl(a) {
            const u = new URL(a.href);
            return (u.hostname === 'ref.gamer.com.tw' && u.searchParams.get('url')) || a.href;
        }

        function infoFromLink(a) {
            const url = realUrl(a);
            const m = url.match(STATUS_RE);
            return m ? { user: m[1], id: m[2], url } : null;
        }

        function extractTweetInfo(el) {
            // 1. 從內含的連結抓取
            for (const a of el.querySelectorAll('a[href]')) {
                const info = infoFromLink(a);
                if (info) return info;
            }
            // 2. 從官方 iframe src 抓取 id
            const frame = el.tagName === 'IFRAME' ? el : el.querySelector('iframe[src*="platform.twitter.com"]');
            if (frame) {
                const id = new URL(frame.src).searchParams.get('id');
                if (id) return { user: 'i', id, url: `https://x.com/i/status/${id}` };
            }
            // 3. 從緊鄰下方的網址抓取（對應巴哈把原連結放在嵌入框下方的結構）
            let sib = el.nextElementSibling;
            for (let i = 0; i < 3 && sib; i++, sib = sib.nextElementSibling) {
                const link = sib.tagName === 'A' ? sib : sib.querySelector?.('a[href]');
                const info = link ? infoFromLink(link) : null;
                if (info) return info;
            }
            return null;
        }

        const observer = new IntersectionObserver(entries => {
            for (const entry of entries) {
                if (!entry.isIntersecting) continue;
                const card = entry.target;
                observer.unobserve(card);
                const { bfxId, bfxUser, bfxUrl } = card.dataset;

                fetchTweet(bfxId, bfxUser)
                    .then(tweet => {
                        card.textContent = '';
                        for (const child of renderTweetBody(tweet, false)) {
                            if (child) card.appendChild(child);
                        }
                    })
                    .catch(err => {
                        console.error('[baha-fx-tweet]', bfxId, err.detail || err);
                        card.textContent = '';
                        card.appendChild(h('div', { className: 'bfx-status' }, [
                            h('span', { text: err?.detail ? `⚠️ ${err.message}` : `⚠️ 無法解析推文（${err?.message || err}，id=${bfxId}）` }),
                            h('a', { className: 'bfx-open', href: bfxUrl, target: '_blank', rel: 'noopener noreferrer', text: '直接開 X ↗' })
                        ]));
                    });
            }
        }, { rootMargin: '600px 0px' });

        function makeCard(info) {
            return h('div', {
                className: 'bfx-card',
                'data-bfx-id': info.id,
                'data-bfx-user': info.user,
                'data-bfx-url': info.url
            }, [
                h('div', { className: 'bfx-status' }, [
                    h('span', { text: '載入 X 推文中...' }),
                    h('a', { className: 'bfx-open', href: info.url, target: '_blank', rel: 'noopener noreferrer', text: '原網址 ↗' })
                ])
            ]);
        }

        function scanAndReplace(root = document) {
            const targets = root.querySelectorAll(
                'blockquote.twitter-tweet, blockquote.bcui-lazy-tweet, div.twitter-tweet-rendered, iframe[src*="platform.twitter.com/embed/"]'
            );
            for (const el of targets) {
                if (!el.isConnected || el.dataset.bfxProcessed) continue;
                // 若是 iframe 且外層已是 .twitter-tweet-rendered，交給外層處理
                if (el.tagName === 'IFRAME' && el.closest('.twitter-tweet-rendered')) continue;

                const info = extractTweetInfo(el);
                if (!info) continue;

                el.dataset.bfxProcessed = '1';
                const card = makeCard(info);

                el.replaceWith(card);
                observer.observe(card);
            }
        }


        let mo = null;
        let started = false;

        function start() {
            if (started) return;
            started = true;
            injectStyles();
            scanAndReplace(document);
            mo = new MutationObserver(mutations => {
                for (const m of mutations) {
                    for (const node of m.addedNodes) {
                        if (node.nodeType === 1) scanAndReplace(node);
                    }
                }
            });
            if (document.body) mo.observe(document.body, { childList: true, subtree: true });
        }

        function stop() {
            started = false;
            if (mo) { mo.disconnect(); mo = null; }
        }

        return { setEnabled: on => (on ? start() : stop()) };
    })();

    // 固定樓層內文高度，長文在框內捲動
    const FloorHeight = (function () {
        const FH_STYLE_ID = 'baha-floor-height-style';
        function apply(cfg) {
            let st = document.getElementById(FH_STYLE_ID);
            if (!cfg || !cfg.enabled) { if (st) st.remove(); return; }
            if (!st) {
                st = document.createElement('style');
                st.id = FH_STYLE_ID;
                (document.head || document.documentElement).appendChild(st);
            }
            const vh = Math.min(200, Math.max(30, Number(cfg.sizeVh) || 200));
            st.textContent = `
                section.c-section .c-post__body .c-article__content {
                    ${cfg.padShort ? 'height' : 'max-height'}: ${vh}vh !important;
                    overflow-y: auto !important;
                    scrollbar-width: thin;
                }
            `;
        }
        return { apply };
    })();


    // =========================================================================
    // 模組：暴雷一鍵全開
    // 巴哈原生：點某個 .is-spoiler-text 會把它拆開顯示。這裡在你點下去時，
    // 順便對「同一樓」其餘的暴雷也觸發原生的點擊（Shift+點擊 = 整頁全開）。
    // 不改動原生邏輯，只是代為多按幾次，所以巴哈改展開方式也不會壞。
    // =========================================================================
    const SpoilerAll = (function () {
        const SPOILER_SEL = '.c-article__content .is-spoiler-text';
        let on = false;
        let busy = false;

        function scopeOf(el, wholePage) {
            if (wholePage) return document;
            return el.closest('section.c-section') || document;
        }

        function onClick(e) {
            if (!on || busy || !e.isTrusted) return;
            const hit = e.target && e.target.closest ? e.target.closest('.is-spoiler-text') : null;
            if (!hit) return;
            const scope = scopeOf(hit, e.shiftKey);
            // 等原生對被點的那個處理完，再代按其餘的（巢狀暴雷可能要多跑幾輪）
            setTimeout(() => {
                busy = true;
                try {
                    for (let round = 0; round < 5; round++) {
                        const rest = [...scope.querySelectorAll(SPOILER_SEL)].filter(el => el !== hit);
                        if (rest.length === 0) break;
                        rest.forEach(el => el.click());
                    }
                } finally {
                    busy = false;
                }
            }, 0);
        }

        function setEnabled(v) {
            on = !!v;
            document.removeEventListener('click', onClick, true);
            if (on) document.addEventListener('click', onClick, true);
        }
        return { setEnabled };
    })();

    // =========================================================================
    // 模組：編輯器輪播圖片修正
    // 巴哈編輯器的「建立輪播圖片」在所見即所得模式下，用 execCommand('inserthtml') 插入
    // <bahamut-swiper-image><img>…</…>，瀏覽器會把這個自訂標籤攤平成 <div><img><br><img>…，
    // 存出去就變成 [div][img]…[/div]（直排）。這裡攔截那一次插入，改用 DOM 直接放入真正的
    // <bahamut-swiper-image>，之後巴哈自己的轉換就會存成 [bahamut-swiper-image][item]…[/item]…。
    // =========================================================================
    const EditorSwiperFix = (function () {
        const TAG = 'bahamut-swiper-image';
        const RE = new RegExp('^\\s*<' + TAG + '>', 'i');

        function insertSwiper(rte, html) {
            const doc = rte.doc;
            const el = doc.createElement(TAG);
            const holder = doc.createElement('div');
            holder.innerHTML = html;
            const inner = holder.querySelector(TAG);
            (inner ? [...inner.querySelectorAll('img')] : []).forEach(i => {
                const im = doc.createElement('img');
                im.setAttribute('src', i.getAttribute('src'));
                el.appendChild(im);
            });
            if (!el.firstChild) return false;
            const sel = rte.win.getSelection();
            if (sel && sel.rangeCount) {
                const range = sel.getRangeAt(0);
                range.deleteContents();
                range.insertNode(el);
                range.setStartAfter(el);
                range.collapse(true);
                sel.removeAllRanges();
                sel.addRange(range);
            } else {
                doc.body.appendChild(el);
            }
            return true;
        }

        function patch(rte) {
            const u = rte && rte.utility;
            if (!u || typeof u.insertHtml !== 'function' || u.insertHtml.__bswPatched) return false;
            const orig = u.insertHtml;
            const wrapped = function (html) {
                if (typeof html === 'string' && RE.test(html)) {
                    if (insertSwiper(rte, html)) return;
                }
                return orig.apply(this, arguments);
            };
            wrapped.__bswPatched = true;
            wrapped.__bswOrig = orig;
            u.insertHtml = wrapped;
            return true;
        }

        let pollTimer = null;
        function start() {
            if (pollTimer) return;
            let n = 0;
            pollTimer = setInterval(() => {
                const rte = unsafeWindow.bahaRte;
                if (rte && rte.utility && patch(rte)) { clearInterval(pollTimer); pollTimer = null; return; }
                if (++n > 120) { clearInterval(pollTimer); pollTimer = null; } // 最多等約 1 分鐘
            }, 500);
        }
        function stop() {
            if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
            const u = unsafeWindow.bahaRte && unsafeWindow.bahaRte.utility;
            if (u && u.insertHtml.__bswPatched) u.insertHtml = u.insertHtml.__bswOrig;
        }
        return { start, stop, _patch: patch };
    })();

    // =========================================================================
    // 模組：頂部列「訂閱」「推薦」按鈕
    // 新版頂部列把「訂閱」收進通知彈窗的分頁、「推薦」整個拿掉。這裡在通知旁加回兩顆按鈕：
    // 兩顆按鈕都是在按鈕下面開一個清單面板，資料來自巴哈頂部列的 topBar.php（light_1 訂閱、light_2 推薦），不依賴原生通知彈窗。
    // =========================================================================
    const NavExtras = (function () {
        const STYLE_ID = 'bnx-style';
        const ICON_RSS = "url(\"data:image/svg+xml,%3Csvg%20xmlns%3D%27http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%27%20viewBox%3D%270%200%2024%2024%27%3E%3Cdefs%3E%3Cmask%20id%3D%27m%27%3E%3Crect%20width%3D%2724%27%20height%3D%2724%27%20fill%3D%27white%27%2F%3E%3Cg%20transform%3D%27translate%282.8%202.8%29%20scale%28.78%29%27%20fill%3D%27black%27%3E%3Ccircle%20cx%3D%276.18%27%20cy%3D%2717.82%27%20r%3D%272.18%27%2F%3E%3Cpath%20d%3D%27M4%204.44v2.83c7.03%200%2012.73%205.7%2012.73%2012.73h2.83c0-8.59-6.97-15.56-15.56-15.56zm0%205.66v2.83c3.9%200%207.07%203.17%207.07%207.07h2.83c0-5.47-4.43-9.9-9.9-9.9z%27%2F%3E%3C%2Fg%3E%3C%2Fmask%3E%3C%2Fdefs%3E%3Crect%20x%3D%273%27%20y%3D%273%27%20width%3D%2718%27%20height%3D%2718%27%20rx%3D%272.6%27%20mask%3D%27url%28%23m%29%27%2F%3E%3C%2Fsvg%3E\")";
        const ICON_THUMB = "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M2 20h3.6V9.5H2V20zm19.5-9.5c0-1-.85-1.85-1.85-1.85h-5.85l.88-4.23.03-.3c0-.38-.16-.73-.41-.98L13.3 2 7.2 8.1c-.34.34-.55.8-.55 1.32v8.73c0 1.02.83 1.85 1.85 1.85h8.35c.77 0 1.43-.46 1.7-1.13l2.8-6.54c.09-.21.15-.44.15-.68v-1.15z'/%3E%3C/svg%3E\")";
        let mo = null;
        let vo = null;

        function injectStyles() {
            if (document.getElementById(STYLE_ID)) return;
            const st = document.createElement('style');
            st.id = STYLE_ID;
            st.textContent = `
                .tool__icon.bnx-icon { background-image: none !important; background-color: var(--secondary-text, #f7f7f7); mask-repeat: no-repeat; mask-position: center; mask-size: 24px 24px; -webkit-mask-repeat: no-repeat; -webkit-mask-position: center; -webkit-mask-size: 24px 24px; }
                .tool__icon.bnx-sub { mask-image: ${ICON_RSS}; -webkit-mask-image: ${ICON_RSS}; }
                .tool__icon.bnx-rec { mask-image: ${ICON_THUMB}; -webkit-mask-image: ${ICON_THUMB}; }
                .main-nav__btn:hover .tool__icon.bnx-icon { background-color: var(--secondary, #fff); }
                .main-nav-primary-color .tool__icon.bnx-icon { background-color: #f7f7f7; }
                .main-nav-primary-color .main-nav__btn:hover .tool__icon.bnx-icon { background-color: #fff; }
                .bnx-panel { position: fixed; z-index: 2147483000; width: 360px; max-width: 100vw; max-height: calc(100vh - 72px); display: flex; flex-direction: column; background: #262626; color: #e5e5e5; border-radius: 0 0 6px 6px; box-shadow: 0 8px 24px rgba(0,0,0,.5); font-size: 14px; }
                .bnx-head { padding: 12px 16px; font-weight: 600; border-bottom: 1px solid rgba(255,255,255,.12); }
                .bnx-list { list-style: none; margin: 0; padding: 0; overflow-y: auto; }
                .bnx-item { border-bottom: 1px solid rgba(255,255,255,.06); }
                .bnx-item a { display: flex; gap: 10px; padding: 10px 14px; color: inherit; text-decoration: none; }
                .bnx-item a:hover { background: #333; }
                .bnx-item.new { background: rgba(0,170,180,.16); }
                .bnx-item img { flex: 0 0 48px; width: 48px; height: 48px; object-fit: cover; border-radius: 4px; background: #1b1b1b; }
                .bnx-msg { line-height: 1.45; word-break: break-word; }
                .bnx-name { color: #26b4bf; }
                .bnx-title { display: block; color: #e5e5e5; }
                .bnx-time { margin-top: 2px; color: #999; font-size: 12px; }
                .bnx-state { padding: 24px 16px; text-align: center; color: #999; }
                .bnx-state button { margin-left: 8px; padding: 2px 10px; border: 1px solid #555; border-radius: 4px; background: transparent; color: inherit; cursor: pointer; }
                .bnx-foot { display: block; padding: 10px 16px; text-align: center; color: #26b4bf; text-decoration: none; border-top: 1px solid rgba(255,255,255,.12); }
                .bnx-foot:hover { background: #333; }
            `;
            (document.head || document.documentElement).appendChild(st);
        }

        function makeItem(cls, label, onClick, withBadge) {
            const li = h('li', { className: 'main-nav__item bnx-navitem' }, [
                h('button', { type: 'button', className: 'main-nav__btn', title: label, 'aria-label': label }, [
                    h('div', { className: `tool__icon bnx-icon ${cls}`, 'aria-hidden': 'true' }),
                    withBadge ? h('data', { className: 'notification-badge nav-notification-badge bnx-sub-badge', style: 'display:none' }) : null
                ])
            ]);
            li.querySelector('button').addEventListener('click', e => {
                e.preventDefault();
                e.stopPropagation();
                onClick(e.currentTarget);
            });
            return li;
        }

        // ---- 推薦清單面板 ----
        // 巴哈的頂部列清單：light_1 = 訂閱、light_2 = 推薦，兩者回傳同樣格式
        const LISTS = {
            sub: { title: '訂閱', url: 'https://api.gamer.com.tw/ajax/common/topBar.php?type=light_1', empty: '目前沒有訂閱訊息' },
            rec: { title: '推薦', url: 'https://api.gamer.com.tw/ajax/common/topBar.php?type=light_2', empty: '目前沒有推薦', footer: '看所有推薦' }
        };
        const FALLBACK_COVER = 'https://i2.bahamut.com.tw/icon_notice-hala-b.png';
        let panel = null;
        let seq = 0;

        const ownerUrl = () => {
            const m = document.cookie.match(/(?:^|;\s*)BAHAID=([^;]+)/);
            return 'https://home.gamer.com.tw/profile/notification.php?' + (m ? `owner=${encodeURIComponent(decodeURIComponent(m[1]))}&` : '') + 't=C';
        };

        // 回傳每一列推薦：{ href, cover, nodes(訊息文字，人名以 span 標出), title, meta, isNew }
        function parseRecommend(html) {
            const doc = new DOMParser().parseFromString(html, 'text/html');
            const items = [];
            for (const row of doc.body.children) {
                if (row.tagName !== 'DIV') continue;
                const link = row.querySelector('a:not(.msg-ellipsis)');
                if (!link) continue;
                const href = new URL(link.getAttribute('href'), 'https://home.gamer.com.tw/').href;
                const msg = link.cloneNode(true);
                msg.querySelectorAll('.TOP-msgpic, p.title').forEach(n => n.remove());
                msg.querySelectorAll('div').forEach(d => { if (d.querySelector('.time, .board')) d.remove(); });
                const board = link.querySelector('.board')?.textContent.trim();
                const time = link.querySelector('.time')?.textContent.trim();
                items.push({
                    href,
                    cover: link.querySelector('.TOP-msgpic img')?.getAttribute('src') || FALLBACK_COVER,
                    nodes: [...msg.childNodes],
                    title: link.querySelector('p.title')?.textContent.trim() || '',
                    meta: [board, time].filter(Boolean).join(' · '),
                    isNew: row.classList.contains('new')
                });
            }
            return items;
        }

        function renderItems(list, items, emptyText) {
            list.textContent = '';
            if (!items.length) { list.appendChild(h('li', { className: 'bnx-state', text: emptyText })); return; }
            for (const it of items) {
                const msg = h('div', { className: 'bnx-msg' });
                for (const n of it.nodes) {
                    const text = n.textContent.replace(/\s+/g, ' ');
                    if (!text.trim()) continue;
                    msg.appendChild(n.nodeType === 1 && n.classList.contains('msgname')
                        ? h('span', { className: 'bnx-name', text: text.trim() + ' ' })
                        : document.createTextNode(text));
                }
                if (it.title) msg.appendChild(h('span', { className: 'bnx-title', text: it.title }));
                const cover = h('img', { src: it.cover, loading: 'lazy', alt: '' });
                cover.addEventListener('error', () => { cover.src = FALLBACK_COVER; }, { once: true });
                list.appendChild(h('li', { className: 'bnx-item' + (it.isNew ? ' new' : '') }, [
                    h('a', { href: it.href, target: '_blank', rel: 'noopener' }, [
                        cover,
                        h('div', {}, [msg, h('div', { className: 'bnx-time', text: it.meta })])
                    ])
                ]));
            }
        }

        async function load(list, kind) {
            const cfg = LISTS[kind];
            const mine = ++seq;
            list.textContent = '';
            list.appendChild(h('li', { className: 'bnx-state', text: `載入${cfg.title}中…` }));
            try {
                const res = await fetch(cfg.url, { credentials: 'include' });
                if (!res.ok) throw new Error('HTTP ' + res.status);
                const items = parseRecommend(await res.text());
                if (mine !== seq) return;
                renderItems(list, items, cfg.empty);
                if (kind === 'sub') { // 已經看過了，先把紅點收掉；之後原生數字再變就會重新顯示
                    const dst = document.querySelector('.bnx-sub-badge');
                    if (dst) dst.style.display = 'none';
                }
            } catch (err) {
                if (mine !== seq) return;
                const retry = h('button', { type: 'button', text: '重新載入' });
                retry.addEventListener('click', () => load(list, kind));
                list.textContent = '';
                list.appendChild(h('li', { className: 'bnx-state' }, ['載入失敗', retry]));
            }
        }

        function closePanel() {
            if (!panel) return;
            panel.remove();
            panel = null;
            seq++;
            document.removeEventListener('mousedown', onOutside, true);
            document.removeEventListener('keydown', onKey, true);
        }
        const onOutside = e => { if (panel && !panel.contains(e.target) && !e.target.closest('.bnx-navitem')) closePanel(); };
        const onKey = e => { if (e.key === 'Escape') closePanel(); };

        function openList(btn, kind) {
            const cfg = LISTS[kind];
            const reopen = !panel || panel.dataset.kind !== kind;
            closePanel();
            if (!reopen) return; // 再按同一顆就是收起
            // 原生通知彈窗開著就先關掉
            const noticeLi = document.querySelector('li.main-nav__item.notification');
            const popover = document.querySelector('.main-nav .notice-popover');
            if (popover && getComputedStyle(popover).display !== 'none') (noticeLi.querySelector('button') || noticeLi).click();

            const list = h('ul', { className: 'bnx-list' });
            panel = h('div', { className: 'bnx-panel' }, [
                h('div', { className: 'bnx-head', text: cfg.title }),
                list,
                cfg.footer ? h('a', { className: 'bnx-foot', href: ownerUrl(), target: '_blank', rel: 'noopener', text: cfg.footer }) : null
            ]);
            panel.dataset.kind = kind;
            document.body.appendChild(panel);
            // 位置和原生通知彈窗一樣：頂部列正下方、靠頂部列右緣
            const nav = document.querySelector('.main-nav');
            const nr = nav ? nav.getBoundingClientRect() : btn.getBoundingClientRect();
            panel.style.top = nr.bottom + 'px';
            panel.style.right = Math.max(0, document.documentElement.clientWidth - nr.right) + 'px';
            document.addEventListener('mousedown', onOutside, true);
            document.addEventListener('keydown', onKey, true);
            load(list, kind);
        }

        function inject() {
            const noticeLi = document.querySelector('li.main-nav__item.notification');
            if (!noticeLi || document.querySelector('.bnx-navitem')) return;
            const sub = makeItem('bnx-sub', '訂閱', btn => openList(btn, 'sub'), true);
            const rec = makeItem('bnx-rec', '推薦', btn => openList(btn, 'rec'));
            noticeLi.after(sub);
            sub.after(rec);
            // 未登入時原生通知項目是隱藏的，我們的跟著隱藏
            vo = new MutationObserver(syncVisibility);
            vo.observe(noticeLi, { attributes: true, attributeFilter: ['style'] });
            syncVisibility();
        }

        // 訂閱的未讀數：照抄巴哈通知彈窗裡「訂閱」分頁上的數字，所以不需要另外發任何請求
        let badgeSrc = null;
        let badgeObs = null;
        function syncSubBadge() {
            const dst = document.querySelector('.bnx-sub-badge');
            if (!dst || !badgeSrc) return;
            const n = parseInt(badgeSrc.textContent, 10) || 0;
            dst.textContent = n;
            dst.style.display = n > 0 && badgeSrc.style.display !== 'none' ? '' : 'none';
        }
        function bindBadge() {
            const src = document.querySelector('.notice-popover__item[data-target="#subscribeTab"] .notification-badge');
            if (!src || src === badgeSrc) return;
            if (badgeObs) badgeObs.disconnect();
            badgeSrc = src;
            badgeObs = new MutationObserver(syncSubBadge);
            badgeObs.observe(src, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['style'] });
            syncSubBadge();
        }

        function syncVisibility() {
            const noticeLi = document.querySelector('li.main-nav__item.notification');
            if (!noticeLi) return;
            const display = noticeLi.style.display === 'none' ? 'none' : '';
            document.querySelectorAll('.bnx-navitem').forEach(li => { li.style.display = display; });
        }

        function start() {
            if (mo) return;
            injectStyles();
            const tick = () => { inject(); bindBadge(); };
            tick();
            mo = new MutationObserver(tick);
            mo.observe(document.body, { childList: true, subtree: true });
        }

        function stop() {
            if (mo) { mo.disconnect(); mo = null; }
            if (vo) { vo.disconnect(); vo = null; }
            if (badgeObs) { badgeObs.disconnect(); badgeObs = null; }
            badgeSrc = null;
            closePanel();
            document.querySelectorAll('.bnx-navitem').forEach(li => li.remove());
        }

        return { start, stop };
    })();

    // =========================================================================
    // 模組：貼圖最愛
    // 巴哈貼圖選單的貼圖都是 <img data-sticker-group data-sticker-image>，點擊由原生程式處理插入。
    // 這裡做兩件事：在每張貼圖右上角加 ☆ 切換最愛；在貼圖包列「最近使用」旁加一個 ★ 分頁，
    // 點開後用原生的貼圖格子結構顯示最愛，所以插入、最近使用等行為都交給巴哈原生。
    // =========================================================================
    const StickerFav = (function () {
        const KEY = 'BHStickerFavs_V1';
        const SF_STYLE_ID = 'baha-sticker-fav-style';
        const TAB = '.tab-content_sticker';
        let on = false;
        let favOn = true;   // ☆ 與 ★ 最愛分頁
        let mineOn = true;  // 🖼 我的圖片分頁
        let mo = null;
        let timer = null;

        function read() {
            const a = safeParseJSON(GM_getValue(KEY, '[]'), []);
            return Array.isArray(a) ? a.filter(x => x && x.g && x.i) : [];
        }
        const write = list => GM_setValue(KEY, JSON.stringify(list));
        const isFav = (list, g, i) => list.some(x => x.g === g && x.i === i);
        const urlOf = (g, i) => `https://im.bahamut.com.tw/sticker/${g}/${i}.png`;

        function injectStyles() {
            if (document.getElementById(SF_STYLE_ID)) return;
            const st = document.createElement('style');
            st.id = SF_STYLE_ID;
            st.textContent = `
                .bfav-host { position: relative; }
                .bfav-star {
                    position: absolute; top: 2px; right: 6px; z-index: 3; cursor: pointer;
                    font-size: 18px; line-height: 1; user-select: none;
                    color: rgba(255,255,255,.9); text-shadow: 0 0 3px #000, 0 0 3px #000;
                    opacity: 0; transition: opacity .12s;
                }
                .bfav-star::before { content: '\\2606'; }
                .bfav-star.is-fav { opacity: 1; color: #ffc933; }
                .bfav-star.is-fav::before { content: '\\2605'; }
                .bfav-host:hover .bfav-star { opacity: 1; }
                .bfav-navitem .sticker-item .material-icons { color: #ffc933; }
                .bfav-empty { font-size: 13px; color: #999; padding: 24px 12px; text-align: center; line-height: 1.6; }
                .bmi-navitem .sticker-item .material-icons { color: #4dd0e1; }
                /* 內容頁排成不換行的一橫排：就算 slick 算錯軌道寬度，最後一頁也不會掉到第二排把選單撐高 */
                .sticker-list-content .slick-track { display: flex !important; flex-wrap: nowrap !important; }
                .sticker-list-content .slick-track::before, .sticker-list-content .slick-track::after { display: none !important; }
                .sticker-list-content .slick-slide { flex: 0 0 auto !important; }
                .bmi-slide { box-sizing: border-box !important; height: 320px !important; max-height: 320px !important; overflow-y: auto !important; padding: 6px 8px; }
                .bfav-slide { box-sizing: border-box; max-height: 320px !important; overflow-y: auto !important; }
                .bmi-bar { display: flex; gap: 6px; margin-bottom: 8px; }
                .bmi-bar button { flex: 1; padding: 4px 6px; border: 1px solid rgba(128,128,128,.5); border-radius: 4px; background: transparent; color: inherit; cursor: pointer; font-size: 12px; }
                .bmi-bar button:hover { background: rgba(128,128,128,.2); }
                .bmi-addbox { display: none; margin-bottom: 8px; }
                .bmi-addbox.open { display: block; }
                .bmi-addbox textarea { width: 100%; height: 56px; box-sizing: border-box; resize: none; background: rgba(0,0,0,.25); color: inherit; border: 1px solid rgba(128,128,128,.5); border-radius: 4px; padding: 4px 6px; font-size: 12px; }
                .bmi-addbox button { margin-top: 4px; padding: 3px 12px; border: 1px solid rgba(128,128,128,.5); border-radius: 4px; background: transparent; color: inherit; cursor: pointer; font-size: 12px; }
                .bmi-msg { font-size: 12px; color: #4dd0e1; min-height: 16px; margin-bottom: 4px; }
                .bmi-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; }
                .bmi-item { position: relative; aspect-ratio: 1; border-radius: 4px; background: rgba(128,128,128,.15); cursor: pointer; overflow: hidden; }
                .bmi-item img { width: 100%; height: 100%; object-fit: contain; display: block; }
                .bmi-item:hover { outline: 2px solid #4dd0e1; }
                .bmi-del { position: absolute; top: 2px; right: 2px; width: 18px; height: 18px; border: 0; border-radius: 50%; background: rgba(0,0,0,.7); color: #fff; font-size: 12px; line-height: 18px; padding: 0; cursor: pointer; display: none; }
                .bmi-item:hover .bmi-del { display: block; }
            `;
            (document.head || document.documentElement).appendChild(st);
        }

        function makeStar(g, i) {
            const star = h('span', { className: 'bfav-star', title: '加入 / 移出最愛' });
            star.dataset.g = g;
            star.dataset.i = i;
            return star;
        }

        function refreshStars() {
            const list = read();
            document.querySelectorAll(`${TAB} .bfav-star`).forEach(star => {
                star.classList.toggle('is-fav', isFav(list, star.dataset.g, star.dataset.i));
            });
        }

        function fillSlide(slide) {
            const list = read();
            slide.textContent = '';
            if (list.length === 0) {
                slide.appendChild(h('div', { className: 'bfav-empty', text: '還沒有最愛貼圖。到其他貼圖包，把滑鼠移到貼圖右上角，點 ☆ 加入。' }));
                return;
            }
            const ul = h('ul', { className: 'sticker-list row' });
            for (const f of list) {
                const img = h('img', { src: urlOf(f.g, f.i) });
                img.dataset.stickerGroup = f.g;
                img.dataset.stickerImage = f.i;
                const li = h('li', { className: 'sticker-list__item col-3 col-padding bfav-host' }, [
                    h('a', { className: 'sticker-list__link', href: 'javascript:;' }, [img]),
                    makeStar(f.g, f.i)
                ]);
                li.querySelector('.bfav-star').classList.add('is-fav');
                ul.appendChild(li);
            }
            slide.appendChild(ul);
        }

        // ---- 我的圖片：存常用圖片 / GIF 的網址，放在 ★ 旁邊的分頁 ----
        const IMG_KEY = 'BHMyImages_V1';
        const IMG_MAX = 300;
        const readImgs = () => {
            const a = safeParseJSON(GM_getValue(IMG_KEY, '[]'), []);
            return Array.isArray(a) ? a.filter(u => typeof u === 'string') : [];
        };
        const writeImgs = list => GM_setValue(IMG_KEY, JSON.stringify(list.slice(0, IMG_MAX)));

        // 借用巴哈 GIF 分頁的原生插入：點 .gif-wall 裡帶 data-url 的 img，
        // 巴哈會依目前輸入框（編輯器 / 留言框）決定怎麼插入，並自己關掉選單。
        function insertImg(url, fromEl) {
            const tab = fromEl.closest(TAB);
            const wall = tab && tab.parentElement && tab.parentElement.querySelector('.gif-wall');
            if (!wall) { console.warn('[MyImages] 找不到 .gif-wall，無法插入'); return; }
            const proxy = h('img', { style: 'display:none' });
            proxy.dataset.url = url;
            proxy.dataset.id = 'my-image';
            wall.appendChild(proxy);
            try { proxy.click(); } finally { proxy.remove(); }
        }

        function addImgs(urls) {
            const list = readImgs();
            let n = 0;
            for (const u of urls) {
                if (!/^https:\/\/[^\s"'<>\[\]]+$/i.test(u) || list.includes(u)) continue;
                list.unshift(u);
                n++;
            }
            if (n) writeImgs(list);
            return n;
        }

        function editorImgs() {
            const r = unsafeWindow.bahaRte;
            if (!r || !r.doc) return null;
            const out = [];
            r.doc.body.querySelectorAll('img').forEach(i => {
                const u = i.getAttribute('src') || '';
                if (/^https:\/\//i.test(u) && !/\/\/im\.bahamut\.com\.tw\//i.test(u) && !out.includes(u)) out.push(u);
            });
            return out.reverse();
        }

        function fillMine(slide, msg) {
            slide.textContent = '';
            const ta = h('textarea', { placeholder: '貼上圖片網址（https），可一次貼多行' });
            const okBtn = h('button', { type: 'button', text: '新增' });
            const box = h('div', { className: 'bmi-addbox' }, [ta, okBtn]);
            const toggle = h('button', { type: 'button', text: '＋ 新增網址' });
            toggle.addEventListener('click', () => { box.classList.toggle('open'); if (box.classList.contains('open')) ta.focus(); });
            okBtn.addEventListener('click', () => {
                const n = addImgs(ta.value.split(/\s+/).filter(Boolean));
                refillMine(n ? `已新增 ${n} 張` : '沒有新增：網址需為 https，且不能重複');
            });
            const bar = h('div', { className: 'bmi-bar' }, [toggle]);
            if (editorImgs() !== null) {
                const col = h('button', { type: 'button', text: '收藏編輯器內的圖' });
                col.addEventListener('click', () => {
                    const found = editorImgs() || [];
                    const n = addImgs(found);
                    refillMine(found.length ? `編輯器內 ${found.length} 張，新增 ${n} 張` : '編輯器內沒有可收藏的圖');
                });
                bar.appendChild(col);
            }
            slide.append(bar, box, h('div', { className: 'bmi-msg', text: msg || '' }));
            const list = readImgs();
            if (!list.length) {
                slide.appendChild(h('div', { className: 'bfav-empty', text: '還沒有圖片。按「＋ 新增網址」貼上常用圖片或 GIF 的網址。' }));
                return;
            }
            const grid = h('div', { className: 'bmi-grid' });
            for (const u of list) {
                const del = h('button', { className: 'bmi-del', type: 'button', title: '移除', text: '×' });
                del.addEventListener('click', e => {
                    e.stopPropagation();
                    writeImgs(readImgs().filter(x => x !== u));
                    refillMine();
                });
                const item = h('div', { className: 'bmi-item', title: '點一下插入' }, [h('img', { src: u, loading: 'lazy' }), del]);
                item.addEventListener('click', () => insertImg(u, item));
                grid.appendChild(item);
            }
            slide.appendChild(grid);
        }
        function refillMine(msg) {
            document.querySelectorAll('.bmi-slide').forEach(sl => fillMine(sl, msg));
        }

        // 用巴哈自己的 slick 加一個「真的」分頁：貼圖包列在「最近使用」後面插一個 ★，
        // 內容區在「最近使用」後面插一頁最愛。兩邊同位置各加一個，原生的「第 N 個圖示 ↔ 第 N-2 頁」對應不變。
        function ensureFavTab(wrapper) {
            if (wrapper.querySelector('.bfav-navitem, .bmi-navitem')) return true;
            const $ = unsafeWindow.jQuery;
            const nav = wrapper.querySelector('.sticker-index');
            const content = wrapper.querySelector('.sticker-list-content');
            if (!$ || !$.fn || !$.fn.slick || !nav || !content) return false;
            if (!nav.classList.contains('slick-initialized') || !content.classList.contains('slick-initialized')) return false; // 還沒初始化完，稍後再試
            // 巴哈的貼圖包列設了 asNavFor：翻頁（按 ›）時會把內容區跳到「同樣的 index」，
            // 但兩邊本來就差 2 頁，加了最愛/我的圖片後差更多，內容就亂跳。點選對應由巴哈自己的 click 處理，這裡把同步關掉。
            $(nav).slick('slickSetOption', 'asNavFor', null, false);
            // slickAdd(內容, 位置)：加在該位置「之後」。貼圖包列 index 2 = 時鐘；內容區 index 0 = 最近使用。
            let navAt = 2, contentAt = 0;
            if (favOn) {
                const slide = h('div', { className: 'sticker-content bfav-slide' });
                fillSlide(slide);
                $(content).slick('slickAdd', slide, contentAt);
                $(nav).slick('slickAdd', h('li', { className: 'tab-item bfav-navitem', title: '最愛貼圖' }, [
                    h('a', { className: 'sticker-item', href: 'javascript:;' }, [
                        h('i', { className: 'material-icons', text: 'star' })
                    ])
                ]), navAt);
                navAt++; contentAt++;
            }
            if (mineOn) {
                const mine = h('div', { className: 'sticker-content bmi-slide' });
                fillMine(mine);
                $(content).slick('slickAdd', mine, contentAt);
                $(nav).slick('slickAdd', h('li', { className: 'tab-item bmi-navitem', title: '我的圖片' }, [
                    h('a', { className: 'sticker-item', href: 'javascript:;' }, [
                        h('i', { className: 'material-icons', text: 'photo_library' })
                    ])
                ]), navAt);
            }
            // 請 slick 依目前實際寬度重算位置
            $(content).slick('setPosition');
            $(nav).slick('setPosition');
            return true;
        }

        function decorate() {
            timer = null;
            if (!on) return;
            let pending = false;
            document.querySelectorAll(TAB).forEach(tab => {
                const wrapper = tab.querySelector('.sticker-wrapper');
                if (!wrapper) return; // 還沒載入完
                if (!ensureFavTab(wrapper)) pending = true;
                if (!favOn) return;
                tab.querySelectorAll('.sticker-list__item').forEach(li => {
                    if (li.querySelector(':scope > .bfav-star')) return;
                    const img = li.querySelector('img[data-sticker-group]');
                    if (!img) return;
                    li.classList.add('bfav-host');
                    li.appendChild(makeStar(img.dataset.stickerGroup, img.dataset.stickerImage));
                });
            });
            refreshStars();
            // 貼圖包列（slick）可能比貼圖格子晚初始化，沒好就每 0.25 秒再試，最多約 6 秒
            if (pending && retries < 24) {
                retries++;
                timer = setTimeout(decorate, 250);
            }
        }

        let retries = 0;
        function schedule() {
            retries = 0;
            if (!timer) timer = setTimeout(decorate, 50);
        }

        function onClick(e) {
            const t = e.target;
            if (!t || !t.closest) return;

            const star = t.closest('.bfav-star');
            if (star) {
                e.preventDefault();
                e.stopPropagation();
                const { g, i } = star.dataset;
                const list = read();
                const idx = list.findIndex(x => x.g === g && x.i === i);
                if (idx >= 0) list.splice(idx, 1); else list.unshift({ g, i });
                write(list);
                document.querySelectorAll('.bfav-slide').forEach(fillSlide);
                refreshStars();
            }
        }

        function start() {
            if (on) return;
            on = true;
            injectStyles();
            document.addEventListener('click', onClick, true);
            mo = new MutationObserver(muts => {
                for (const m of muts) {
                    for (const n of m.addedNodes) {
                        if (n.nodeType !== 1 || n.closest?.('.bfav-slide')) continue;
                        if (n.matches?.(`${TAB}, .sticker-wrapper, .sticker-list__item`) ||
                            n.querySelector?.('.sticker-wrapper, .sticker-list__item')) {
                            schedule();
                            return;
                        }
                    }
                }
            });
            if (document.body) mo.observe(document.body, { childList: true, subtree: true });
            schedule();
        }

        function stop() {
            on = false;
            document.removeEventListener('click', onClick, true);
            if (mo) { mo.disconnect(); mo = null; }
            // 已開著的選單裡，最愛分頁留到選單關閉（巴哈每次開啟都會重建）
            document.querySelectorAll('.bfav-star').forEach(el => el.remove());
            document.querySelectorAll('.bfav-host').forEach(el => el.classList.remove('bfav-host'));
        }

        function setParts(fav, mine) {
            favOn = !!fav;
            mineOn = !!mine;
            if (favOn || mineOn) start(); else stop();
        }
        return { setEnabled: v => (v ? start() : stop()), setParts };
    })();

    // =========================================================================
    // 模組：樓層導覽按鈕（推噓旁的 ▲ 上一樓 / ▼ 下一樓）
    // 點擊後捲動頁面，讓目標樓層的按鈕停在目前按鈕所在的視窗位置，可連續點擊
    // =========================================================================
    const FloorNav = (function () {
        const FN_STYLE_ID = 'baha-floor-nav-style';
        const SEC_SEL = 'section.c-section[id^="post_"]';
        let mo = null;
        let started = false;
        let scanTimer = null;

        function injectStyles() {
            if (document.getElementById(FN_STYLE_ID)) return;
            const st = document.createElement('style');
            st.id = FN_STYLE_ID;
            st.textContent = `
                .bfn-group { display: inline-flex; gap: 4px; margin-left: 10px; vertical-align: middle; }
                .bfn-btn {
                    cursor: pointer; user-select: none; line-height: 1; padding: 3px 7px;
                    border: 1px solid rgba(128,128,128,.55); border-radius: 4px;
                    background: rgba(128,128,128,.12); color: inherit; font-size: 12px;
                }
                .bfn-btn:hover { background: rgba(29,155,240,.25); border-color: #1d9bf0; }
                .bfn-btn:active { transform: translateY(1px); }
            `;
            (document.head || document.documentElement).appendChild(st);
        }

        function isVisible(sec) {
            return sec.getClientRects().length > 0 && getComputedStyle(sec).display !== 'none';
        }

        function visibleSections() {
            return [...document.querySelectorAll(SEC_SEL)].filter(isVisible);
        }

        function anchorOf(sec) {
            return sec.querySelector('.bfn-group') || sec.querySelector('.c-post__header') || sec;
        }

        function go(sec, dir) {
            const list = visibleSections();
            const i = list.indexOf(sec);
            const target = i < 0 ? null : list[i + dir];
            if (!target) return;
            // 讓目標樓層的按鈕列落在目前按鈕列的同一個視窗位置
            const startTop = anchorOf(sec).getBoundingClientRect().top;
            const delta = anchorOf(target).getBoundingClientRect().top - startTop;
            window.scrollBy({ top: delta, left: 0, behavior: 'instant' });
            hold(target, startTop);
        }

        // 跳過去之後圖片、卡片可能還在載入把版面推開：持續把目標樓層釘在原位，使用者一有操作就放手
        const HOLD_MS = 2500;
        const RELEASE_EVENTS = ['wheel', 'touchstart', 'mousedown', 'keydown'];
        let release = null;

        function hold(target, top) {
            if (release) release();
            let raf = 0;
            const end = Date.now() + HOLD_MS;
            const stopHold = () => {
                cancelAnimationFrame(raf);
                RELEASE_EVENTS.forEach(ev => window.removeEventListener(ev, stopHold, true));
                release = null;
            };
            const tick = () => {
                if (!target.isConnected || Date.now() > end) { stopHold(); return; }
                const fix = anchorOf(target).getBoundingClientRect().top - top;
                if (Math.abs(fix) > 1) window.scrollBy({ top: fix, left: 0, behavior: 'instant' });
                raf = requestAnimationFrame(tick);
            };
            RELEASE_EVENTS.forEach(ev => window.addEventListener(ev, stopHold, { capture: true, passive: true }));
            release = stopHold;
            raf = requestAnimationFrame(tick);
        }

        function attach(sec) {
            if (sec.querySelector('.bfn-group')) return;
            const host = sec.querySelector('.postcount') || sec.querySelector('.c-post__header');
            if (!host) return;
            const mk = (text, title, dir) => h('span', {
                className: 'bfn-btn', title, role: 'button', text,
                onClick: e => { e.preventDefault(); e.stopPropagation(); go(sec, dir); }
            });
            host.appendChild(h('span', { className: 'bfn-group' }, [
                mk('▲', '上一樓', -1),
                mk('▼', '下一樓', 1)
            ]));
        }

        function scan() {
            scanTimer = null;
            if (!started) return;
            document.querySelectorAll(SEC_SEL).forEach(attach);
        }

        function scheduleScan() {
            if (scanTimer) return;
            scanTimer = setTimeout(scan, 200);
        }

        function start() {
            if (started) return;
            started = true;
            injectStyles();
            scan();
            mo = new MutationObserver(muts => {
                for (const m of muts) {
                    for (const n of m.addedNodes) {
                        if (n.nodeType === 1 && !n.closest?.('.bfn-group') &&
                            (n.matches?.(SEC_SEL) || n.querySelector?.(SEC_SEL))) {
                            scheduleScan();
                            return;
                        }
                    }
                }
            });
            if (document.body) mo.observe(document.body, { childList: true, subtree: true });
        }

        function stop() {
            started = false;
            if (mo) { mo.disconnect(); mo = null; }
            document.querySelectorAll('.bfn-group').forEach(el => el.remove());
        }

        return { setEnabled: on => (on ? start() : stop()) };
    })();

    // =========================================================================
    // 模組二：GPU 背景與直圖捲動同步
    // =========================================================================
    const bgState = { url: '', natW: 0, natH: 0, scrollBound: false, rafId: 0 };

    // 背景層（position:fixed; inset:0）的實際尺寸；window.innerWidth/innerHeight 含捲軸，會讓圖片底部短一截
    function bgViewSize() {
        const wrap = document.getElementById(BG_ID);
        const w = (wrap && wrap.clientWidth) || document.documentElement.clientWidth || window.innerWidth;
        const hh = (wrap && wrap.clientHeight) || document.documentElement.clientHeight || window.innerHeight;
        return { w, h: hh };
    }

    function isScrollPanning() {
        const bg = config.background;
        if (!bg.enabled || bg.size !== 'cover' || !bgState.natW || !bgState.natH) return false;
        const mode = bg.scrollMode || 'auto';
        if (mode === 'fixed') return false;
        const view = bgViewSize();
        const tallerThanViewport = bgState.natH / bgState.natW > view.h / view.w;
        if (mode === 'sync') return tallerThanViewport;
        return bgState.natH > bgState.natW && tallerThanViewport;
    }

    function updateBgTransform() {
        bgState.rafId = 0;
        const imgEl = document.getElementById('baha-cui-bg-img');
        if (!imgEl || !config.background.enabled) return;

        const blur = Number(config.background.blur) || 0;
        const scale = blur > 0 ? 1.04 : 1;

        if (isScrollPanning()) {
            const view = bgViewSize();
            const vw = view.w;
            const vh = view.h;
            const renderedH = vw * (bgState.natH / bgState.natW);
            // 多留 1px，避免小數誤差在捲到底時露出縫隙
            const overflowY = Math.max(0, renderedH - vh + 1);
            const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
            const ratio = Math.max(0, Math.min(1, window.scrollY / maxScroll));
            const offsetY = -(ratio * overflowY);

            imgEl.style.width = '100%';
            imgEl.style.height = 'auto';
            imgEl.style.objectFit = '';
            // 捲動模式：固定多放大 1%（以頂端為基準向下延伸），吸收小數像素捨入，避免捲到底時圖片底部露縫
            const panScale = Math.max(scale, 1.01);
            imgEl.style.transform = `translate3d(0, ${offsetY.toFixed(1)}px, 0) scale(${panScale})`;
            imgEl.style.transformOrigin = 'center top';
        } else {
            const size = config.background.size || 'cover';
            imgEl.style.width = size === 'auto' ? 'auto' : '100%';
            imgEl.style.height = size === 'auto' ? 'auto' : '100%';
            imgEl.style.objectFit = size === 'contain' ? 'contain' : (size === 'cover' ? 'cover' : 'none');
            imgEl.style.transform = `translate3d(0, 0, 0) scale(${scale})`;
            imgEl.style.transformOrigin = 'center center';
        }
    }

    function scheduleBgScroll() {
        if (!bgState.rafId) bgState.rafId = requestAnimationFrame(updateBgTransform);
    }

    function syncScrollListener() {
        const need = config.background.enabled && (config.background.scrollMode !== 'fixed');
        if (need && !bgState.scrollBound) {
            window.addEventListener('scroll', scheduleBgScroll, { passive: true });
            window.addEventListener('resize', scheduleBgScroll, { passive: true });
            bgState.scrollBound = true;
        } else if (!need && bgState.scrollBound) {
            window.removeEventListener('scroll', scheduleBgScroll);
            window.removeEventListener('resize', scheduleBgScroll);
            bgState.scrollBound = false;
        }
    }

    function applyBackgroundLayer() {
        if (!document.body) return;
        const bg = config.background;
        let wrap = document.getElementById(BG_ID);

        if (!bg.enabled) {
            if (wrap) wrap.style.display = 'none';
            syncScrollListener();
            return;
        }

        if (!wrap) {
            const imgNode = h('img', {
                id: 'baha-cui-bg-img',
                alt: '',
                decoding: 'async',
                style: 'position:absolute;top:0;left:0;display:block;will-change:transform;pointer-events:none;'
            });
            imgNode.addEventListener('load', () => {
                bgState.natW = imgNode.naturalWidth || 0;
                bgState.natH = imgNode.naturalHeight || 0;
                updateBgTransform();
            });
            wrap = h('div', {
                id: BG_ID,
                style: 'position:fixed;inset:0;z-index:-1;pointer-events:none;overflow:hidden;display:flex;align-items:center;justify-content:center;'
            }, [
                imgNode,
                h('div', { id: 'baha-cui-bg-mask', style: 'position:absolute;inset:0;' })
            ]);
            document.body.insertBefore(wrap, document.body.firstChild);
        }

        const imgEl = document.getElementById('baha-cui-bg-img');
        const maskEl = document.getElementById('baha-cui-bg-mask');

        wrap.style.display = 'flex';
        const url = getResolvedBgUrl();
        if (bgState.url !== url) {
            bgState.url = url;
            bgState.natW = 0;
            bgState.natH = 0;
            if (url) {
                imgEl.style.display = 'block';
                imgEl.src = url;
            } else {
                imgEl.removeAttribute('src');
                imgEl.style.display = 'none';
            }
        }

        imgEl.style.filter = bg.blur > 0 ? `blur(${bg.blur}px)` : 'none';
        maskEl.style.backgroundColor = bg.maskColor || '#000000';
        maskEl.style.opacity = String(Math.max(0, Math.min(1, Number(bg.maskOpacity) ?? 0.65)));

        syncScrollListener();
        updateBgTransform();
    }

    // =========================================================================
    // 模組三：頂部搜尋欄靠左、左側抽屜與空隙掃描
    // =========================================================================
    const STRUCTURAL_TAGS = new Set(['BODY', 'DIV', 'MAIN', 'SECTION', 'HEADER', 'NAV', 'ASIDE']);
    const SKIP_CLASSES = ['c-section', 'c-post', 'b-list', 'c-reply'];

    const layoutTweaksOn = () => config.layoutTweaks.enabled !== false;

    function clearSearchLeftFix() {
        document.querySelectorAll('[data-bcui-search-slot]').forEach(el => {
            el.removeAttribute('data-bcui-search-slot');
            el.style.removeProperty('--bcui-search-abs-left');
        });
        document.querySelectorAll('[data-bcui-search-inner]').forEach(el => el.removeAttribute('data-bcui-search-inner'));
        document.querySelectorAll('[data-bcui-logo-slot]').forEach(el => el.removeAttribute('data-bcui-logo-slot'));
        document.querySelectorAll('[data-bcui-topbar-grid]').forEach(el => el.removeAttribute('data-bcui-topbar-grid'));
    }

    function applySearchBarLeft() {
        clearSearchLeftFix();
        if (!layoutTweaksOn()) return;

        const isVisibleTopSearch = el => {
            if (!el || el.closest(`#${ROOT_ID}`)) return false;
            const r = el.getBoundingClientRect();
            if (r.width < 80 || r.height < 16 || r.top < 0 || r.bottom > 80) return false;
            const s = getComputedStyle(el);
            return s.display !== 'none' && s.visibility !== 'hidden';
        };

        // 優先找可見的頂部搜尋框（涵蓋原生 input、.header__search 與偽裝成按鈕的搜尋框）
        const searchTarget =
            Array.from(document.querySelectorAll('input[type="text"], input[type="search"], input:not([type])')).find(isVisibleTopSearch) ||
            Array.from(document.querySelectorAll('.header__search, [class*="search"]')).find(el => {
                const r = el.getBoundingClientRect();
                return isVisibleTopSearch(el) && r.width < window.innerWidth * 0.7;
            }) ||
            Array.from(document.querySelectorAll('button, a, div, span')).find(el =>
                el.children.length === 0 && el.textContent.includes('搜尋') && isVisibleTopSearch(el)
            );

        let barHeight = 48;
        const headerEl = searchTarget
            ? (() => {
                let p = searchTarget.parentElement;
                while (p && p !== document.body) {
                    const r = p.getBoundingClientRect();
                    if (r.width >= window.innerWidth * 0.8 && r.height >= 36 && r.height <= 80 && r.top <= 5) return p;
                    p = p.parentElement;
                }
                return null;
            })()
            : document.querySelector('.TOP-bh, header');

        if (headerEl) {
            const hr = headerEl.getBoundingClientRect();
            if (hr.height >= 32 && hr.height <= 80) barHeight = Math.round(hr.bottom);
        }
        document.documentElement.style.setProperty('--bcui-topbar-h', `${barHeight}px`);

        if (!searchTarget) return;

        // 往上找頂部列直接子層，並沿途標記內層置中容器
        const inners = [];
        let slot = searchTarget;
        while (slot && slot !== document.body && slot.parentElement && slot.parentElement !== document.body) {
            const parentStyle = getComputedStyle(slot.parentElement);
            const parentRect = slot.parentElement.getBoundingClientRect();
            const slotStyle = getComputedStyle(slot);

            if (slotStyle.position === 'absolute' || slotStyle.position === 'fixed') {
                let logoRight = 210;
                for (const a of slot.parentElement.querySelectorAll('a, img')) {
                    if (slot.contains(a)) continue;
                    const ar = a.getBoundingClientRect();
                    if (ar.left >= 30 && ar.right > 80 && ar.right < 320 && ar.height > 16) {
                        logoRight = Math.max(logoRight, Math.round(ar.right));
                    }
                }
                slot.style.setProperty('--bcui-search-abs-left', `${logoRight + 18}px`);
                slot.setAttribute('data-bcui-search-slot', 'abs');
                inners.forEach(el => el.setAttribute('data-bcui-search-inner', '1'));
                return;
            }

            const isRowLayout = parentStyle.display.includes('flex') || parentStyle.display.includes('grid');
            if (isRowLayout && parentRect.width >= window.innerWidth * 0.7) {
                slot.setAttribute('data-bcui-search-slot', 'flow');
                inners.forEach(el => el.setAttribute('data-bcui-search-inner', '1'));
                if (slot.previousElementSibling) {
                    slot.previousElementSibling.setAttribute('data-bcui-logo-slot', '1');
                }
                if (parentStyle.display.includes('grid')) {
                    slot.parentElement.setAttribute('data-bcui-topbar-grid', '1');
                }
                return;
            }

            inners.push(slot);
            slot = slot.parentElement;
        }
    }


    function clearAutoFix() {
        document.querySelectorAll('[data-bcui-clear-left]').forEach(el => el.removeAttribute('data-bcui-clear-left'));
    }

    function runAutoFixLeft() {
        clearAutoFix();
        const stats = { offsets: 0 };
        if (!document.body || !layoutTweaksOn()) return stats;

        const minWide = Math.min(480, window.innerWidth * 0.45);
        const queue = [{ el: document.body, depth: 0 }];

        while (queue.length > 0) {
            const { el, depth } = queue.shift();
            if (!el || !STRUCTURAL_TAGS.has(el.tagName)) continue;
            if (el.id === ROOT_ID || el.id === BG_ID) continue;
            if (depth > 0 && SKIP_CLASSES.some(c => el.classList.contains(c))) continue;

            const s = getComputedStyle(el);
            if (s.display === 'none') continue;

            const r = el.getBoundingClientRect();
            if (r.width >= minWide && r.height >= 28) {
                const pl = parseFloat(s.paddingLeft) || 0;
                const ml = parseFloat(s.marginLeft) || 0;
                const lf = (s.position === 'fixed' || s.position === 'sticky' || s.position === 'absolute')
                    ? (parseFloat(s.left) || 0) : 0;
                if ((pl >= 100 && pl <= 380) || (ml >= 100 && ml <= 380) || (lf >= 100 && lf <= 380)) {
                    el.setAttribute('data-bcui-clear-left', '1');
                    stats.offsets++;
                }
            }

            if (depth < 4) {
                for (const child of el.children) {
                    if (STRUCTURAL_TAGS.has(child.tagName)) {
                        queue.push({ el: child, depth: depth + 1 });
                    }
                }
            }
        }
        return stats;
    }

    function buildCss() {
        const rules = [];
        const bg = config.background;

        // 黑名單與推噓數隱藏樣式
        rules.push('.BlockHide, .BLHidden, .BLReplyHidden { display: none !important; }\n.BLSearchHide { visibility: hidden !important; }');

        if (localStorage.getItem(BL_GP_KEY) !== 'false') {
            rules.push(
                '.postcount .postgp > span, .c-post__body__buttonbar .gp .count, .c-reply__item .gp-count { font-size: 0 !important; color: transparent !important; }\n' +
                '.postcount .postgp > span::after, .c-post__body__buttonbar .gp .count::after, .c-reply__item .gp-count::after { content: "-" !important; font-size: 13px !important; color: #999 !important; }\n' +
                '.search-result_article .forum-textinfo > span:nth-of-type(2) { font-size: 0 !important; }\n' +
                '.search-result_article .forum-textinfo > span:nth-of-type(2)::after { content: "GP -"; font-size: 13px !important; color: #999 !important; }'
            );
        }
        if (localStorage.getItem(BL_BP_KEY) !== 'false') {
            rules.push(
                '.postcount .postbp > span, .c-post__body__buttonbar .bp .count, .c-reply__item .bp-count { font-size: 0 !important; color: transparent !important; }\n' +
                '.postcount .postbp > span::after, .c-post__body__buttonbar .bp .count::after, .c-reply__item .bp-count::after { content: "-" !important; font-size: 13px !important; color: #999 !important; }'
            );
        }

        // 頂部搜尋欄靠左樣式
        const layoutOn = layoutTweaksOn();
        if (layoutOn) {
            rules.push(
                '[data-bcui-topbar-grid="1"] { grid-template-columns: auto 1fr auto !important; }\n' +
                '[data-bcui-logo-slot="1"] { flex: 0 0 auto !important; margin-right: 0 !important; }\n' +
                '[data-bcui-search-slot="flow"] { margin-left: 18px !important; margin-right: auto !important; justify-self: start !important; justify-content: flex-start !important; }\n' +
                '[data-bcui-search-inner="1"] { margin-left: 0 !important; margin-right: auto !important; justify-content: flex-start !important; }\n' +
                '[data-bcui-search-slot="abs"] { left: var(--bcui-search-abs-left, 220px) !important; right: auto !important; transform: none !important; margin-left: 0 !important; }'
            );
        }

        // 清除大塊內容上多餘的左側位移（由 runAutoFixLeft 標記）
        if (layoutOn) rules.push('[data-bcui-clear-left="1"] { margin-left: 0 !important; padding-left: 0 !important; left: 0 !important; }');

        // 窄視窗自適應：巴哈在 ≤1440px 時把主欄固定 938px、右欄 300px 並設 min-width: max-content，
        // 視窗窄於約 1254px 就會出現橫向捲軸、右側被切掉。這裡讓中欄與右欄可以縮小。
        if (layoutOn) rules.push(
                '.global-container .main-container__main { min-width: 0 !important; }\n' +
                '.global-container .main-container__row { overflow-x: visible !important; max-width: 100% !important; }\n' +
                '.global-container .main-container__row .main-container__center { width: auto !important; flex: 1 1 0 !important; min-width: 0 !important; max-width: 938px !important; }\n' +
                '.global-container .main-container__row .main-container__right#BH-slave { flex: 0 1 300px !important; width: auto !important; min-width: 0 !important; }'
        );

        // 中欄縮窄後，文章裡寫死寬度的圖片/影片會超出樓層面板，限制在內容寬度內
        if (layoutOn) rules.push('.c-article img, .c-post__body img, .c-reply__item img, .c-article iframe, .c-post__body iframe { max-width: 100% !important; height: auto; }');

        // 隱藏頁面底部的橫向捲軸（clip 不會建立捲動容器，不影響 sticky 與捲動位置）
        if (layoutOn) rules.push('html, body { overflow-x: clip !important; }');

        if (bg.enabled) {
            rules.push(
                'html, body, #BH-background, .BH-background, .main-container, #BH-wrapper, #BH-master, .BH-forum-main, .c-section {\n' +
                '  background-color: transparent !important;\n' +
                '  background-image: none !important;\n' +
                '}'
            );
            if (bg.translucentCards) {
                const alpha = Math.max(0.15, Math.min(1, Number(bg.cardAlpha) || 0.78));
                rules.push(
                    `.c-section__main, .b-list__row, .b-list__head, .BH-lbox, .BH-rbox { background-color: rgba(24, 26, 27, ${alpha}) !important; }\n` +
                    '.c-section__main .c-post, .c-section__main .c-post__header, .c-section__main .c-post__body, .c-section__main .c-reply, .c-section__main .c-reply__head, .c-section__main .c-reply__item { background-color: transparent !important; }\n' +
                    '.c-section__main .c-post__footer { background-color: rgba(0, 0, 0, 0.18) !important; }\n' +
                    `.bcui-tint { background-color: rgba(24, 26, 27, ${alpha}) !important; box-sizing: border-box !important; padding-left: 24px !important; padding-right: 24px !important; }`
                );
            }
        }

        return rules.join('\n\n');
    }

    // 搜尋結果頁等沒有列在半透明名單的大面積不透明底板：執行時找出來，套半透明
    function tintOpaquePanels() {
        const on = config.background.enabled && config.background.translucentCards;
        document.querySelectorAll('.bcui-tint').forEach(el => { if (!on) el.classList.remove('bcui-tint'); });
        if (!on || !/^\/search\.php$/i.test(location.pathname)) return;
        const wrap = document.querySelector('.main-container__wrap');
        if (!wrap) return;
        for (const el of wrap.querySelectorAll('*')) {
            if (el.classList.contains('bcui-tint') || el.parentElement?.closest('.bcui-tint')) continue;
            if (el.getBoundingClientRect().width < 500) continue;
            const m = getComputedStyle(el).backgroundColor.match(/^rgba?\(([^)]+)\)$/);
            if (!m) continue;
            const parts = m[1].split(',').map(Number);
            if ((parts.length < 4 || parts[3] >= 0.9) && parts[3] !== 0) el.classList.add('bcui-tint');
        }
    }

    function applyUserStyles() {
        const parent = document.head || document.documentElement;
        if (!parent) return;
        let styleEl = document.getElementById(STYLE_ID);
        if (!styleEl) {
            styleEl = document.createElement('style');
            styleEl.id = STYLE_ID;
            parent.appendChild(styleEl);
        }
        styleEl.textContent = buildCss();
        applyBackgroundLayer();
        applySearchBarLeft();
        tintOpaquePanels();
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', tintOpaquePanels, { once: true });
        }
        setTimeout(tintOpaquePanels, 800);
    }

    function injectTopNavButton(onOpen) {
        if (document.getElementById(NAV_BTN_ID)) return true;
        const navList =
            document.querySelector('ul.BH-menuE.rwd-nav-main-items') ||
            document.querySelector('a[data-gtm="選單-板規"], a[data-gtm="選單-文章列表"]')?.closest('ul');
        if (!navList) return false;

        navList.appendChild(h('li', { id: NAV_BTN_ID }, [
            h('a', {
                href: 'javascript:;',
                text: '介面設定',
                onClick: e => {
                    e.preventDefault();
                    e.stopPropagation();
                    onOpen();
                }
            })
        ]));
        return true;
    }

    // =========================================================================
    // 模組登錄表：每個功能都是獨立模組，各有開關；某個模組啟動失敗只會停掉它自己，
    // 並在面板上標出原因，其他模組照常運作。「安全模式」可一次暫停全部模組。
    // =========================================================================
    const Mods = (function () {
        const hostOk = () => location.hostname === 'forum.gamer.com.tw' || location.hostname === 'home.gamer.com.tw';
        const want = cfg => config[cfg].enabled !== false;
        const stickerRun = () => StickerFav.setParts(want('stickerFav'), want('myImages'));

        const LIST = [
            { id: 'blacklist', cfg: 'blacklist', ui: 'bl-en', name: '黑名單',
              desc: '隱藏黑單的人的文章、留言與推噓名單',
              where: () => IS_BL_PAGE, run: w => (w ? (blCtl && blCtl.start()) : (blCtl && blCtl.stop())) },
            { id: 'layoutTweaks', cfg: 'layoutTweaks', ui: 'lt-en', name: '版面微調',
              desc: '窄視窗自適應、隱藏底部橫向捲軸、頂部搜尋欄靠左、清除左側多餘空隙',
              where: () => true, run: () => { applyUserStyles(); runAutoFixLeft(); } },
            { id: 'navExtras', cfg: 'navExtras', ui: 'nx-en', name: '訂閱與推薦按鈕',
              desc: '頂部列通知旁加回「訂閱」「推薦」按鈕',
              where: () => true, run: w => (w ? NavExtras.start() : NavExtras.stop()) },
            { id: 'tweetCard', cfg: 'tweetCard', ui: 'tw-en', name: 'X 推文卡片',
              desc: '以輕量卡片取代 X 官方嵌入',
              where: () => IS_FORUM_POST_PAGE, run: w => TweetCard.setEnabled(w) },
            { id: 'floorNav', cfg: 'floorNav', ui: 'fn-en', name: '樓層導覽',
              desc: '在推噓旁顯示 ▲上一樓 / ▼下一樓',
              where: () => IS_FORUM_POST_PAGE, run: w => FloorNav.setEnabled(w) },
            { id: 'floorHeight', cfg: 'floorHeight', ui: 'fh-en', name: '樓層高度',
              desc: '固定內文高度，長文在框內捲動',
              where: () => IS_FORUM_POST_PAGE, always: true,
              run: w => FloorHeight.apply(w ? config.floorHeight : Object.assign({}, config.floorHeight, { enabled: false })) },
            { id: 'spoilerAll', cfg: 'spoilerAll', ui: 'sp-en', name: '暴雷一鍵全開',
              desc: '點一個暴雷，同一樓全部展開，Shift+點擊整頁全開',
              where: () => IS_FORUM_POST_PAGE, run: w => SpoilerAll.setEnabled(w) },
            { id: 'editorSwiper', cfg: 'editorSwiper', ui: 'esw-en', name: '輪播圖片修正（發文）',
              desc: '修正編輯器「建立輪播圖片」存成直排的問題',
              where: hostOk, run: w => (w ? EditorSwiperFix.start() : EditorSwiperFix.stop()) },
            { id: 'stickerFav', cfg: 'stickerFav', ui: 'sf-en', name: '貼圖最愛',
              desc: '貼圖加星號，貼圖包列多一個 ★ 最愛分頁',
              where: hostOk, always: true, run: stickerRun },
            { id: 'myImages', cfg: 'myImages', ui: 'mi-en', name: '我的圖片',
              desc: '貼圖包列多一個 🖼 分頁，存常用圖片與 GIF，點一下插入',
              where: hostOk, always: true, run: stickerRun }
        ];

        const applied = {};

        // 每個模組各自 try/catch：某個模組出錯只會在 Console 留紀錄，不會擋住其他模組
        function applyAll() {
            for (const d of LIST) {
                if (!d.where()) continue;
                const w = want(d.cfg);
                if (!d.always && applied[d.id] === w) continue;
                if (!d.always && !w && applied[d.id] === undefined) { applied[d.id] = false; continue; } // 從沒啟動過就不必停
                try {
                    d.run(w);
                    applied[d.id] = w;
                } catch (err) {
                    console.error(`[BahaCUI] 模組「${d.name}」失敗`, err);
                }
            }
        }

        return { list: LIST, applyAll };
    })();

    // =========================================================================
    // 模組四：統一控制面板 UI
    // =========================================================================


    function initUI() {
        if (!document.body || document.getElementById(ROOT_ID)) return;
        applyUserStyles();

        const uiStyle = document.createElement('style');
        uiStyle.textContent = `
            #${ROOT_ID} { font-family: system-ui, -apple-system, "Microsoft JhengHei", sans-serif !important; font-size: 13px !important; color: #e5e7eb !important; line-height: 1.4 !important; }
            #baha-cui-panel {
                position: fixed !important; top: 96px !important; right: 20px !important; width: 420px; max-width: 94vw; max-height: 82vh;
                z-index: 2147483641 !important; background: #181a1b; border: 1px solid #3f4448;
                border-radius: 8px; box-shadow: 0 8px 28px rgba(0,0,0,0.75);
                display: none; flex-direction: column; overflow: hidden;
            }
            #baha-cui-panel.open { display: flex !important; }
            .bcui-header {
                display: flex; justify-content: space-between; align-items: center;
                padding: 10px 12px; background: #202325; border-bottom: 1px solid #333; font-weight: 600;
            }
            .bcui-tabs { display: flex; background: #1c1f21; border-bottom: 1px solid #333; }
            .bcui-tab {
                flex: 1; padding: 8px 2px; text-align: center; cursor: pointer; background: none;
                border: none; color: #9ca3af; font-size: 12px; border-bottom: 2px solid transparent;
            }
            .bcui-tab.active { color: #38bdf8; border-bottom-color: #38bdf8; font-weight: 600; }
            .bcui-body { padding: 12px; overflow-y: auto; display: flex; flex-direction: column; gap: 12px; }
            .bcui-pane { display: none; flex-direction: column; gap: 12px; }
            .bcui-pane.active { display: flex; }
            .bcui-card {
                background: #202325; border: 1px solid #303437; border-radius: 6px;
                padding: 10px; display: flex; flex-direction: column; gap: 8px;
            }
            .bcui-title { font-weight: 600; color: #38bdf8; display: flex; justify-content: space-between; align-items: center; }
            .bcui-row { display: flex; gap: 6px; align-items: center; }
            .bcui-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
            .bcui-field { display: flex; flex-direction: column; gap: 3px; font-size: 12px; color: #cbd5e1; }
            .bcui-status { font-size: 11px; color: #94a3b8; }
            .bcui-btn {
                background: #2b3035; color: #f1f5f9; border: 1px solid #475569; border-radius: 4px;
                padding: 4px 8px; cursor: pointer; font-size: 12px; white-space: nowrap;
            }
            .bcui-btn:hover { background: #3b4248; }
            .bcui-btn.primary { background: #0284c7; border-color: #0369a1; }
            .bcui-btn.danger { background: #991b1b; border-color: #b91c1c; }
            .bcui-input, .bcui-select, .bcui-textarea {
                width: 100%; box-sizing: border-box; background: #111315; color: #e2e8f0;
                border: 1px solid #3f4448; border-radius: 4px; padding: 4px 7px;
                font-family: ui-monospace, monospace; font-size: 12px;
            }
            .bcui-range { width: 100%; accent-color: #38bdf8; cursor: pointer; }
            .bcui-color { width: 42px; height: 28px; border: 1px solid #475569; border-radius: 4px; background: none; cursor: pointer; padding: 0; }
            .bcui-textarea { min-height: 80px; resize: vertical; }
            .bcui-list { display: flex; flex-direction: column; gap: 4px; max-height: 180px; overflow-y: auto; }
            .bcui-item {
                display: flex; align-items: center; gap: 6px; background: #141719;
                padding: 4px 6px; border-radius: 4px; font-family: ui-monospace, monospace; font-size: 11px;
            }
            .bcui-item.disabled { color: #777; text-decoration: line-through; }
            .bcui-item span { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        `;
        (document.head || document.documentElement).appendChild(uiStyle);

        const ui = {};
        const makeCheck = (id, labelText) => {
            const cb = h('input', { type: 'checkbox', id });
            ui[id] = cb;
            return h('label', { className: 'bcui-row' }, [cb, labelText]);
        };
        const makeInput = (id, type, extra) => {
            const inp = h('input', { className: 'bcui-input', id, type: type || 'text', ...(extra || {}) });
            ui[id] = inp;
            return inp;
        };
        const makeField = (labelText, inputEl) => h('label', { className: 'bcui-field' }, [labelText, inputEl]);
        // --- Tab 1: 區塊 ---
        const modRows = Mods.list.map(d => h('div', { style: 'margin-bottom: 8px;' }, [
            makeCheck(d.ui, d.name),
            h('div', { style: 'margin-left: 22px; font-size: 11px; color: #94a3b8; line-height: 1.4;', text: d.desc })
        ]));
        const paneBlocks = h('div', { className: 'bcui-pane active' }, [
            h('div', { className: 'bcui-card' }, [
                h('div', { className: 'bcui-title' }, [h('span', { text: '功能模組' })])
            ].concat(modRows)),
            h('div', { className: 'bcui-card' }, [
                h('div', { className: 'bcui-title' }, [h('span', { text: '樓層高度設定' })]),
                makeCheck('fh-pad', '短文也補到同樣高度'),
                h('div', { className: 'bcui-grid' }, [
                    makeField('高度 %', makeInput('fh-vh', 'number', { step: '5' }))
                ])
            ])
        ]);

        // --- Tab 3: 背景與遮罩 ---
        const bgOpacityVal = h('span', { className: 'bcui-status' });
        const bgBlurVal = h('span', { className: 'bcui-status' });
        const bgCardAlphaVal = h('span', { className: 'bcui-status' });

        const bgSizeSelect = h('select', { className: 'bcui-select', id: 'bg-size' }, [
            h('option', { value: 'cover', text: '填滿畫面' }),
            h('option', { value: 'contain', text: '完整顯示' }),
            h('option', { value: 'auto', text: '原始尺寸' })
        ]);
        ui['bg-size'] = bgSizeSelect;

        const bgScrollSelect = h('select', { className: 'bcui-select', id: 'bg-scroll' }, [
            h('option', { value: 'auto', text: '自動' }),
            h('option', { value: 'sync', text: '強制隨捲軸滾動' }),
            h('option', { value: 'fixed', text: '固定不動' })
        ]);
        ui['bg-scroll'] = bgScrollSelect;

        const bgColorInput = h('input', { className: 'bcui-color', id: 'bg-mask-color', type: 'color' });
        ui['bg-mask-color'] = bgColorInput;

        const bgOpacityInput = h('input', { className: 'bcui-range', id: 'bg-mask-op', type: 'range', min: '0', max: '1', step: '0.02' });
        ui['bg-mask-op'] = bgOpacityInput;

        const bgBlurInput = h('input', { className: 'bcui-range', id: 'bg-blur', type: 'range', min: '0', max: '20', step: '1' });
        ui['bg-blur'] = bgBlurInput;

        const bgCardAlphaInput = h('input', { className: 'bcui-range', id: 'bg-card-alpha', type: 'range', min: '0.2', max: '1', step: '0.02' });
        ui['bg-card-alpha'] = bgCardAlphaInput;

        const bgFileInput = h('input', {
            type: 'file',
            accept: 'image/*',
            style: 'display:none;',
            onChange: e => {
                const file = e.target.files?.[0];
                if (!file) return;
                if (file.size > 6 * 1024 * 1024 && !confirm('圖片超過 6MB，存檔可能較慢，仍要載入？')) {
                    e.target.value = '';
                    return;
                }
                const reader = new FileReader();
                reader.onload = () => {
                    setLocalBgImage(String(reader.result || ''));
                    config.background.enabled = true;
                    persistConfig(true);
                    applyUserStyles();
                    renderPanel();
                };
                reader.readAsDataURL(file);
                e.target.value = '';
            }
        });

        const paneBg = h('div', { className: 'bcui-pane' }, [
            h('div', { className: 'bcui-card' }, [
                h('div', { className: 'bcui-title' }, [
                    h('span', { text: '自訂背景圖' }),
                    makeCheck('bg-en', '啟用')
                ]),
                makeField('圖片網址', makeInput('bg-url', 'text', { placeholder: 'https://... 或本機上傳' })),
                h('div', { className: 'bcui-row' }, [
                    bgFileInput,
                    h('button', { className: 'bcui-btn primary', text: '📁 上傳本機圖片', onClick: () => bgFileInput.click() }),
                    h('button', {
                        className: 'bcui-btn',
                        text: '清除圖片',
                        onClick: () => {
                            setLocalBgImage('');
                            persistConfig(true);
                            applyUserStyles();
                            renderPanel();
                        }
                    })
                ]),
                h('div', { className: 'bcui-grid' }, [
                    makeField('縮放方式', bgSizeSelect),
                    makeField('捲動方式', bgScrollSelect)
                ])
            ]),
            h('div', { className: 'bcui-card' }, [
                h('div', { className: 'bcui-title', text: '遮罩與樓層透明度' }),
                h('div', { className: 'bcui-row', style: 'justify-content: space-between;' }, [
                    h('span', { text: '遮罩顏色' }),
                    bgColorInput
                ]),
                h('div', { className: 'bcui-field' }, [
                    h('div', { className: 'bcui-row', style: 'justify-content: space-between;' }, [
                        h('span', { text: '遮罩不透明度' }),
                        bgOpacityVal
                    ]),
                    bgOpacityInput
                ]),
                h('div', { className: 'bcui-field' }, [
                    h('div', { className: 'bcui-row', style: 'justify-content: space-between;' }, [
                        h('span', { text: '背景模糊度' }),
                        bgBlurVal
                    ]),
                    bgBlurInput
                ]),
                makeCheck('bg-cards', '樓層與文章列表半透明'),
                h('div', { className: 'bcui-field' }, [
                    h('div', { className: 'bcui-row', style: 'justify-content: space-between;' }, [
                        h('span', { text: '樓層底色不透明度' }),
                        bgCardAlphaVal
                    ]),
                    bgCardAlphaInput
                ])
            ])
        ]);

        // --- Tab 4: 黑名單與推噓隱藏 ---
        const blStatusEl = h('div', { className: 'bcui-status' });
        const blListEl = h('div', { className: 'bcui-list' });
        const blAddInput = h('input', { className: 'bcui-input', placeholder: '輸入 ID，多筆用逗號隔開' });

        const blGpCheck = h('input', {
            type: 'checkbox',
            onChange: e => {
                localStorage.setItem(BL_GP_KEY, e.target.checked ? 'true' : 'false');
                applyUserStyles();
            }
        });
        const blBpCheck = h('input', {
            type: 'checkbox',
            onChange: e => {
                localStorage.setItem(BL_BP_KEY, e.target.checked ? 'true' : 'false');
                applyUserStyles();
            }
        });

        function nickSpan(id) {
            const el = h('span', { title: id });
            const show = name => {
                el.textContent = name && name.toLowerCase() !== id ? `${name}（${id}）` : id;
                el.title = el.textContent;
            };
            show(cachedNick(id));
            fetchNick(id).then(show);
            return el;
        }

        function renderBlacklistTab() {
            blGpCheck.checked = localStorage.getItem(BL_GP_KEY) !== 'false';
            blBpCheck.checked = localStorage.getItem(BL_BP_KEY) !== 'false';
            blStatusEl.textContent = `官方黑名單：${officialBlackList.length} 人（每日自動更新）`;

            blListEl.textContent = '';
            const list = readCustomBlackList();
            if (list.length === 0) {
                blListEl.appendChild(h('div', { style: 'color:#888;font-size:12px;', text: '目前沒有手動隱藏 ID' }));
                return;
            }
            for (const item of list) {
                const id = String(item.id || '').toLowerCase();
                if (!id) continue;
                const enabled = item.enabled !== false;
                const row = h('div', { className: `bcui-item ${enabled ? '' : 'disabled'}` }, [
                    h('input', {
                        type: 'checkbox',
                        checked: enabled,
                        onChange: e => {
                            const cur = readCustomBlackList();
                            const target = cur.find(x => String(x.id || '').toLowerCase() === id);
                            if (target) {
                                target.enabled = e.target.checked;
                                writeCustomBlackList(cur);
                                row.classList.toggle('disabled', !target.enabled);
                                applyBlacklistUpdate();
                            }
                        }
                    }),
                    nickSpan(id),
                    h('button', {
                        className: 'bcui-btn',
                        style: 'padding:1px 6px;',
                        text: '刪',
                        onClick: () => {
                            writeCustomBlackList(readCustomBlackList().filter(x => String(x.id || '').toLowerCase() !== id));
                            renderBlacklistTab();
                            applyBlacklistUpdate();
                        }
                    })
                ]);
                blListEl.appendChild(row);
            }
        }

        function addBlacklistIds() {
            const newIds = blAddInput.value.split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
            if (newIds.length === 0) return;
            const cur = readCustomBlackList();
            const existing = new Set(cur.map(x => String(x.id || '').toLowerCase()));
            let added = false;
            for (const id of newIds) {
                if (!existing.has(id)) {
                    cur.push({ id, enabled: true });
                    existing.add(id);
                    added = true;
                }
            }
            if (added) {
                writeCustomBlackList(cur);
                renderBlacklistTab();
                applyBlacklistUpdate();
            }
            blAddInput.value = '';
        }

        blAddInput.addEventListener('keydown', e => {
            if (e.key === 'Enter') addBlacklistIds();
        });

        const paneBlacklist = h('div', { className: 'bcui-pane' }, [
            h('div', { className: 'bcui-card' }, [
                h('div', { className: 'bcui-title', text: '推 / 噓數顯示' }),
                h('div', { className: 'bcui-grid' }, [
                    h('label', { className: 'bcui-row' }, [blGpCheck, '隱藏推數']),
                    h('label', { className: 'bcui-row' }, [blBpCheck, '隱藏噓數'])
                ])
            ]),
            h('div', { className: 'bcui-card' }, [
                h('div', { className: 'bcui-title' }, [
                    h('span', { text: '手動隱藏清單' }),
                    h('button', {
                        className: 'bcui-btn',
                        text: '同步官方名單',
                        onClick: () => {
                            blStatusEl.textContent = '同步中...';
                            loadOfficialBlackList(true).then(list => {
                                officialBlackList = list;
                                applyBlacklistUpdate();
                                renderBlacklistTab();
                            });
                        }
                    })
                ]),
                blStatusEl,
                h('div', { className: 'bcui-row' }, [
                    blAddInput,
                    h('button', { className: 'bcui-btn primary', text: '加入', onClick: addBlacklistIds })
                ]),
                blListEl
            ])
        ]);

        const tabs = [
            { label: '區塊', pane: paneBlocks },
            { label: '背景', pane: paneBg },
            { label: '黑名單', pane: paneBlacklist }
        ];
        const tabBtns = tabs.map((t, idx) => h('button', {
            className: idx === 0 ? 'bcui-tab active' : 'bcui-tab',
            text: t.label,
            onClick: () => {
                tabBtns.forEach((b, i) => b.classList.toggle('active', i === idx));
                tabs.forEach((item, i) => item.pane.classList.toggle('active', i === idx));
                if (t.label === '黑名單') renderBlacklistTab();
            }
        }));

        const panel = h('div', { id: 'baha-cui-panel' }, [
            h('div', { className: 'bcui-header' }, [
                h('span', { text: `巴哈全能整合面板 v${GM_info.script.version}` }),
                h('button', { className: 'bcui-btn', text: '✕', onClick: () => togglePanel(false) })
            ]),
            h('div', { className: 'bcui-tabs' }, tabBtns),
            h('div', { className: 'bcui-body' }, [paneBlocks, paneBg, paneBlacklist])
        ]);

        document.body.appendChild(h('div', { id: ROOT_ID }, [panel]));

        function togglePanel(force) {
            const next = typeof force === 'boolean' ? force : !panel.classList.contains('open');
            panel.classList.toggle('open', next);
            if (next) renderPanel();
        }

        function ensureNavBtn() {
            injectTopNavButton(() => togglePanel());
        }

        function updateBgLabels() {
            bgOpacityVal.textContent = `${Math.round(config.background.maskOpacity * 100)}%`;
            bgBlurVal.textContent = `${config.background.blur}px`;
            bgCardAlphaVal.textContent = `${Math.round(config.background.cardAlpha * 100)}%`;
        }

        function renderPanel() {
            const bg = config.background;

            Mods.list.forEach(d => { ui[d.ui].checked = config[d.cfg].enabled !== false; });
            ui['fh-pad'].checked = !!config.floorHeight.padShort;
            ui['fh-vh'].value = config.floorHeight.sizeVh;


            ui['bg-en'].checked = bg.enabled;
            ui['bg-url'].value = bg.imageUrl === LOCAL_IMG_TOKEN ? '[已載入本機圖片]' : bg.imageUrl;
            ui['bg-size'].value = bg.size;
            ui['bg-scroll'].value = bg.scrollMode || 'auto';
            ui['bg-mask-color'].value = bg.maskColor;
            ui['bg-mask-op'].value = bg.maskOpacity;
            ui['bg-blur'].value = bg.blur;
            ui['bg-cards'].checked = bg.translucentCards;
            ui['bg-card-alpha'].value = bg.cardAlpha;
            updateBgLabels();

            renderBlacklistTab();
        }

        const BG_LAYER_ONLY_IDS = new Set(['bg-mask-color', 'bg-mask-op', 'bg-blur', 'bg-size', 'bg-scroll']);

        function syncFromInputs(e) {
            const srcId = e?.target?.id || '';
            const bg = config.background;

            Mods.list.forEach(d => { config[d.cfg].enabled = ui[d.ui].checked; });
            config.floorHeight.padShort = ui['fh-pad'].checked;
            config.floorHeight.sizeVh = Math.min(200, Math.max(30, Number(ui['fh-vh'].value) || 200));
            Mods.applyAll();


            bg.enabled = ui['bg-en'].checked;
            const urlVal = ui['bg-url'].value.trim();
            if (urlVal !== '[已載入本機圖片]') bg.imageUrl = urlVal;
            bg.size = ui['bg-size'].value;
            bg.scrollMode = ui['bg-scroll'].value;
            bg.maskColor = ui['bg-mask-color'].value;
            bg.maskOpacity = Number(ui['bg-mask-op'].value);
            bg.blur = Number(ui['bg-blur'].value) || 0;
            bg.translucentCards = ui['bg-cards'].checked;
            bg.cardAlpha = Number(ui['bg-card-alpha'].value) || 0.78;
            updateBgLabels();

            persistConfig(false);

            if (BG_LAYER_ONLY_IDS.has(srcId)) {
                applyBackgroundLayer();
            } else {
                applyUserStyles();
            }
        }

        Object.values(ui).forEach(el => {
            el.addEventListener('input', syncFromInputs);
            el.addEventListener('change', syncFromInputs);
        });

        window.addEventListener('keydown', e => {
            if (e.altKey && (e.key === 'b' || e.key === 'B')) {
                e.preventDefault();
                togglePanel();
            }
        });

        ensureNavBtn();
        renderPanel();
        runAutoFixLeft();
        setTimeout(() => {
            ensureNavBtn();
            applySearchBarLeft();
            runAutoFixLeft();
        }, 600);

        let blStarted = false;
        blCtl = {
            start() {
                if (!IS_BL_PAGE) return;
                blOn = true;
                if (blStarted) { applyBlacklistUpdate(); return; }
                blStarted = true;
                return loadOfficialBlackList(false).then(list => {
                    if (!blOn) return; // 載入期間被關掉了
                    officialBlackList = list;
                    rebuildBlackListSet();

                    blObserver = new MutationObserver(mutations => {
                        let needTrigger = false;
                        for (const m of mutations) {
                            if (m.type !== 'childList' || m.addedNodes.length === 0) continue;
                            const target = m.target;
                            if (!target || target.nodeType !== 1) continue;
                            if (target.id === ROOT_ID || target.id === BG_ID || target.closest?.(`#${ROOT_ID}`)) continue;

                            // 推/噓名單是彈窗開啟後才用 AJAX 填入，新增的節點本身比對不到，要看父層
                            if (target.closest?.('#gpbpList')) {
                                pendingFullScan = true;
                                needTrigger = true;
                                continue;
                            }

                            const closestList = target.closest?.('div[id^="Commendlist_"]');
                            if (closestList) {
                                pendingContainers.add(closestList);
                                needTrigger = true;
                                continue;
                            }
                            for (const node of m.addedNodes) {
                                if (node.nodeType !== 1) continue;
                                if (node.matches?.('div[id^="Commendlist_"]')) {
                                    pendingContainers.add(node);
                                    needTrigger = true;
                                } else if (
                                    node.matches?.('section.c-section, .search-result_article, [data-tippy-root], #gpbpList, .dynamic-reply__row') ||
                                    node.querySelector?.('div[id^="Commendlist_"], section.c-section, #gpbpList, .dynamic-reply__row')
                                ) {
                                    pendingFullScan = true;
                                    needTrigger = true;
                                }
                            }
                        }
                        if (needTrigger) scheduleBlacklistFlush();
                    });

                    runBlacklistProcessing(true, new Set());
                    renderBlacklistTab();
                });
            },
            stop() {
                blOn = false;
                blStarted = false;
                if (blObserver) { blObserver.disconnect(); blObserver = null; }
            }
        };

        // --- 啟動各功能模組（彼此獨立，單一模組失敗不影響其他）---
        Mods.applyAll();
        renderPanel();
    }

    initUI();
})();
