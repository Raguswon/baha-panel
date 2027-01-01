// ==UserScript==
// @name         巴哈修正面板
// @namespace    http://tampermonkey.net/
// @author       Raguswon
// @license      MIT
// @homepageURL  https://github.com/Raguswon/baha-panel
// @downloadURL  https://raw.githubusercontent.com/Raguswon/baha-panel/main/baha-panel.user.js
// @updateURL    https://raw.githubusercontent.com/Raguswon/baha-panel/main/baha-panel.user.js
// @version      3.95
// @description  黑名單、自訂背景、樓層導覽與高度、X 推文卡片、貼圖最愛、我的圖片、發文輪播修正、隱藏推噓數、收起左側欄。Alt+B 開啟面板
// @match        https://forum.gamer.com.tw/*
// @match        https://home.gamer.com.tw/*
// @noframes
// @run-at       document-start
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

    // 哈啦區首頁是巴哈重寫的 React 新版：頁面接手前改動 DOM 會讓它整頁重畫、畫面壞掉，整支腳本在這頁不執行
    if (location.hostname === 'forum.gamer.com.tw' && location.pathname === '/') return;

    // 功能在網頁還在載入時就啟動；需要完整頁面的動作用這個等解析完再做
    const isParsing = () => document.readyState === 'loading';
    const whenParsed = fn => {
        if (isParsing()) document.addEventListener('DOMContentLoaded', fn, { once: true });
        else fn();
    };

    // --- 儲存鍵（沿用舊版設定與資料） ---
    const STORAGE_KEY = 'baha_custom_ui_config_v24';
    const BG_IMG_KEY = 'baha_custom_ui_bg_img_v1';
    const LOCAL_IMG_TOKEN = '__LOCAL_IMG__';

    const BL_CACHE_KEY = 'BHBlackList_Lite';
    const BL_CUSTOM_KEY = 'BHCustomBlackList_V2';
    const HIDDEN_THREADS_KEY = 'BHHiddenThreads';

    const STYLE_ID = 'baha-cui-user-style';
    const ROOT_ID = 'baha-cui-root';
    const BG_ID = 'baha-cui-bg';
    const COUNT_STYLE_ID = 'baha-cui-counts';
    const NAV_BTN_ID = 'baha-cui-nav-btn';

    const IS_HOME = location.hostname === 'home.gamer.com.tw'; // 小屋

    const IS_FORUM_POST_PAGE = !IS_HOME && /^\/(C|Co)\.php$/i.test(location.pathname);

    // 套用黑名單的頁面：文章列表、文章、搜尋、小屋（創作留言）
    const IS_BL_PAGE = IS_HOME || /^\/(B|C|Co|search)\.php$/i.test(location.pathname);

    const DEFAULT_CONFIG = {
        blacklist: { enabled: true, quickBlockBtn: true },
        counts: null, // 隱藏推噓數 { hideGp, hideBp }，第一次執行時決定
        navExtras: { enabled: true },
        layoutTweaks: { enabled: true },
        navRow: { shift: 0 }, // 右上角按鈕往左移，視窗寬度的 %
        sidebar: { enabled: true },
        editorSwiper: { enabled: true },
        myImages: { enabled: true },
        tweetCard: { enabled: true },
        floorNav: { enabled: true },
        floorHeight: { enabled: true, sizeVh: 200, padShort: false },
        spoilerAll: { enabled: true },
        fullThread: { enabled: true },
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

    const saveConfig = () => GM_setValue(STORAGE_KEY, JSON.stringify(config));

    // 改設定前先讀最新的，只動要改的那一項，其他分頁剛存的才不會被蓋掉
    function updateConfig(change) {
        config = loadConfig();
        change(config);
        saveConfig();
    }

    // 舊版預設隱藏推噓數，開關存在 localStorage：用過舊版的人維持原樣，新安裝的預設顯示
    if (!config.counts) {
        const usedBefore = !!(GM_getValue(STORAGE_KEY, null) || GM_getValue(BL_CUSTOM_KEY, null));
        config.counts = { hideGp: usedBefore, hideBp: usedBefore };
        saveConfig();
    }
    for (const [key, name] of [['BHHideGPCount', 'hideGp'], ['BHHideBPCount', 'hideBp']]) {
        const old = localStorage.getItem(key);
        if (old === null) continue;
        config.counts[name] = old !== 'false';
        localStorage.removeItem(key);
        saveConfig();
    }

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
    }

    // =========================================================================
    // 模組一：黑名單
    // 隱藏名單內的人的文章、留言（連同回覆他們的留言）、搜尋結果、名片與推噓名單
    // =========================================================================
    let officialBlackList = [];
    let blackListSet = new Set();
    let blObserver = null;
    let blockWatch = null;
    let blOn = false;      // 黑名單模組是否啟用
    let blCtl = null;      // 由 initUI 設定：{ start, stop }
    let pendingContainers = new Set();
    let pendingFilter = false;
    let blRaf = 0;
    const REPLY_LIST_SEL = 'div[id^="Commendlist_"]';

    // 小屋連結 → 帳號：home.gamer.com.tw/帳號、home.php?owner=帳號
    function getUserIdFromHref(href) {
        if (!href) return '';
        const owner = /[?&]owner=(\w+)/.exec(href);
        return (owner ? owner[1] : href.split(/[?#]/)[0].replace(/\/+$/, '').split('/').pop()).toLowerCase();
    }

    const idOf = item => String(item.id || '').toLowerCase(); // 手動名單的一筆 → 帳號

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

    // 隱藏的文章：[{ key: 'bsn=看板&snA=文章編號', title }]
    let hiddenThreads = new Set();
    const readHiddenThreads = () => safeParseJSON(GM_getValue(HIDDEN_THREADS_KEY, '[]'), []);

    function changeHiddenThreads(list) {
        GM_setValue(HIDDEN_THREADS_KEY, JSON.stringify(list));
        applyBlacklistUpdate();
        onBlacklistMutated();
    }

    const threadLink = row => row.querySelector('a[href*="C.php?"][href*="snA="]');

    function threadKey(a) {
        const p = new URL(a.href).searchParams;
        return `bsn=${p.get('bsn')}&snA=${p.get('snA')}`;
    }

    const isHiddenThread = row => !!threadLink(row) && hiddenThreads.has(threadKey(threadLink(row)));

    function rebuildBlackListSet() {
        hiddenThreads = new Set(readHiddenThreads().map(x => x.key));
        blackListSet = new Set(officialBlackList);
        for (const item of readCustomBlackList()) {
            if (item.id && item.enabled !== false) blackListSet.add(idOf(item));
        }
    }

    const BL_TTL = 3600 * 1000; // 官方名單隔一小時重抓；在網頁上封鎖 / 解除則馬上重抓

    function readOfficialCache() {
        const c = safeParseJSON(GM_getValue(BL_CACHE_KEY, null) || localStorage.getItem(BL_CACHE_KEY), null); // 舊版存在 localStorage
        return c && Array.isArray(c.BlackList) ? c : { time: 0, BlackList: [] };
    }

    // 抓不到（連線失敗、未登入）時回傳 null，不動原本的快取
    function fetchOfficialBlackList() {
        return new Promise(resolve => {
            GM_xmlhttpRequest({
                method: 'GET',
                url: 'https://home.gamer.com.tw/ajax/friend_getData.php?here=0',
                onload: res => {
                    if (res.status !== 200 || res.responseText.startsWith('MSG_')) { resolve(null); return; }
                    const list = [...res.responseText.matchAll(/data-gamercard-userid="([^"]+)"/g)].map(m => m[1].toLowerCase());
                    GM_setValue(BL_CACHE_KEY, JSON.stringify({ time: Date.now(), BlackList: list }));
                    resolve(list);
                },
                onerror: () => resolve(null)
            });
        });
    }

    // 呼叫巴哈官方黑名單 API（與小屋頁 home_profile.js 的 blackList() 同一支）
    async function addOfficialBlackList(id) {
        const bytes = new Uint8Array(8);
        crypto.getRandomValues(bytes);
        const token = [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
        document.cookie = `ckBahamutCsrfToken=${token}; domain=.gamer.com.tw; path=/; secure`;
        const body = new FormData();
        body.append('uid', id);
        body.append('category', 'bad');
        const res = await fetch('https://api.gamer.com.tw/user/v1/friend_add.php', {
            method: 'POST',
            credentials: 'include',
            headers: { 'X-Bahamut-Csrf-Token': token },
            body
        });
        const data = await res.json();
        if (data && data.error) throw new Error(data.error.message || '加入失敗');
        return data;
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

    const isBlacklistedLink = a => !!a && blackListSet.has(getUserIdFromHref(a.getAttribute('href')));

    function filterNonCommentElements() {
        document.querySelectorAll('section.c-section').forEach(sec => {
            if (config.blacklist.quickBlockBtn !== false) ensurePostQuickBlockButton(sec);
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
            art.classList.toggle('BLHidden', [...art.querySelectorAll('a[href]')].some(a => isBlacklistedLink(a)) || isHiddenThread(art));
        });

        // 文章列表：看發文者，不看最後回覆的人
        document.querySelectorAll('.b-list__row').forEach(row => {
            if (config.blacklist.quickBlockBtn !== false) ensureHideThreadButton(row);
            row.classList.toggle('BLHidden', isBlacklistedLink(row.querySelector('.b-list__count__user a[href]')) || isHiddenThread(row));
        });

        // 小屋創作留言；回覆串包在母留言裡，母留言隱藏時整串一起隱藏
        document.querySelectorAll('.dynamic-reply__row').forEach(row => {
            const data = safeParseJSON(row.getAttribute('data-comment-data') || 'null', null);
            const userA = row.querySelector('a.dynamic-reply-user[href]');
            const uid = String((data && data.userid) || getUserIdFromHref(userA && userA.getAttribute('href'))).toLowerCase();
            row.classList.toggle('BLHidden', !!uid && blackListSet.has(uid));
        });

        hideBlacklistedVoters();

        document.querySelectorAll('[data-tippy-root]').forEach(tip => {
            if (tip.querySelector('#gpbpList')) return;
            const card = tip.querySelector('.gamercard[data-gamercard-userid]');
            const uid = card ? String(card.getAttribute('data-gamercard-userid') || '').toLowerCase() : '';
            tip.classList.toggle('BLHidden', !!uid && blackListSet.has(uid));
        });
    }

    function isReplyBlacklisted(el) {
        if (isBlacklistedLink(el.querySelector('a.reply-avatar[href]')) || isBlacklistedLink(el.querySelector('a.reply-content__user[href]'))) return true;
        const imgUid = el.querySelector('img[data-gamercard-userid]')?.getAttribute('data-gamercard-userid');
        return !!imgUid && blackListSet.has(imgUid.toLowerCase());
    }

    // 留言內文用「#B樓號:留言編號#」標記在回覆誰
    const repliesTo = el => [...(el.getAttribute('data-comment') || '').matchAll(/#B\s*\d+\s*:\s*(\d+)#/gi)].map(m => 'Commendcontent_' + m[1]);

    function processCommentContainer(container) {
        const replies = [...container.children].filter(el => el.classList.contains('c-reply__item'));
        const hidden = new Set(replies.filter(isReplyBlacklisted).map(el => el.id));
        // 回覆被隱藏的留言也跟著隱藏，一層一層找到沒有新的為止
        for (let size = -1; size !== hidden.size;) {
            size = hidden.size;
            for (const el of replies) if (repliesTo(el).some(id => hidden.has(id))) hidden.add(el.id);
        }
        replies.forEach(el => el.classList.toggle('BLReplyHidden', hidden.has(el.id)));
    }

    // filterPage：重新比對樓層、列表、搜尋結果、小屋留言、名片；containers：要重新比對的留言區
    function runBlacklistProcessing(filterPage, containers) {
        if (!blOn) return;
        if (filterPage) filterNonCommentElements();
        containers.forEach(processCommentContainer);
    }

    // 推/噓名單：巴哈每個彈窗都用同一個 id，所以要全部掃
    function hideBlacklistedVoters() {
        document.querySelectorAll('[id="gpbpList"]').forEach(gpbpList => {
            gpbpList.querySelectorAll('a[href], img[data-gamercard-userid], .gamercard[data-gamercard-userid]').forEach(el => {
                const uid = (el.getAttribute('data-gamercard-userid') || getUserIdFromHref(el.getAttribute('href'))).toLowerCase();
                el.classList.toggle('BLHidden', !!uid && blackListSet.has(uid));
            });
        });
    }

    function scheduleBlacklistFlush() {
        if (blRaf) return;
        blRaf = requestAnimationFrame(() => {
            blRaf = 0;
            const filterPage = pendingFilter;
            const batch = pendingContainers;
            pendingFilter = false;
            pendingContainers = new Set();
            runBlacklistProcessing(filterPage, batch);
            scheduleBgScroll();
        });
    }

    function applyBlacklistUpdate() {
        rebuildBlackListSet();
        runBlacklistProcessing(true, document.querySelectorAll(REPLY_LIST_SEL));
    }

    let onBlacklistMutated = null;
    let qblToastEl = null;
    let qblToastTimer = 0;

    function checkAuthorEgg(id) {
        if (String(id || '').toLowerCase() !== 'nowsugar') return;
        const m = document.cookie.match(/(?:^|;\s*)BAHAID=([^;]+)/);
        const myId = m ? decodeURIComponent(m[1]).toLowerCase() : '';
        const show = name => alert(`這是我的腳本，${name}你竟敢拿我的魔法對付我`);
        if (myId) fetchNick(myId).then(name => show(name || myId));
        else show('');
    }

    function showQuickBlockToast(text, undo) {
        clearTimeout(qblToastTimer);
        if (qblToastEl) qblToastEl.remove();
        const close = () => qblToastEl.classList.remove('show');
        qblToastEl = h('div', { className: 'bcui-qbl-toast show' }, [
            h('span', { className: 'bcui-qbl-msg', text }),
            h('button', { type: 'button', className: 'bcui-qbl-undo', text: '復原', onClick: () => { undo(); close(); } })
        ]);
        document.body.appendChild(qblToastEl);
        qblToastTimer = setTimeout(close, 5000);
    }

    function quickBlockUser(id) {
        const list = readCustomBlackList();
        const existing = list.find(x => idOf(x) === id);
        if (existing) {
            existing.enabled = true;
        } else {
            list.push({ id, enabled: true });
        }
        writeCustomBlackList(list);
        applyBlacklistUpdate();
        if (onBlacklistMutated) onBlacklistMutated();
        showQuickBlockToast(`已加入黑名單：${id}`, () => {
            writeCustomBlackList(readCustomBlackList().filter(x => idOf(x) !== id));
            applyBlacklistUpdate();
            onBlacklistMutated();
        });
        checkAuthorEgg(id);
    }

    // 文章列表：只隱藏這一篇，不動作者
    function hideThread(row) {
        const key = threadKey(threadLink(row));
        const title = row.querySelector('.b-list__main__title').textContent.trim();
        const others = () => readHiddenThreads().filter(x => x.key !== key);
        changeHiddenThreads([{ key, title }, ...others()]);
        showQuickBlockToast(`已隱藏文章：${title}`, () => changeHiddenThreads(others()));
    }

    function ensureHideThreadButton(row) {
        const cell = row.querySelector('.b-list__count__user');
        if (!cell || cell.querySelector('.bcui-qbl') || !threadLink(row)) return;
        cell.classList.add('bcui-qbl-cell');
        cell.prepend(h('button', {
            type: 'button',
            className: 'bcui-qbl',
            title: '隱藏這篇文章',
            'aria-label': '隱藏這篇文章',
            text: '⊘',
            onClick: e => {
                e.preventDefault();
                e.stopPropagation();
                hideThread(row);
            }
        }));
    }

    function ensurePostQuickBlockButton(sec) {
        const author = sec.querySelector('.c-post__header__author');
        if (!author || author.querySelector('.bcui-qbl')) return;
        const useridEl = author.querySelector('.userid');
        if (!useridEl) return;
        const uid = (useridEl.textContent || getUserIdFromHref(useridEl.getAttribute('href'))).trim().toLowerCase();
        if (!/^\w+$/.test(uid)) return;
        const btn = h('button', {
            type: 'button',
            className: 'bcui-qbl bcui-qbl-post',
            title: `將 ${uid} 加入黑名單`,
            'aria-label': `將 ${uid} 加入黑名單`,
            text: '⊘',
            onClick: e => {
                e.preventDefault();
                e.stopPropagation();
                quickBlockUser(uid);
            }
        });
        useridEl.after(btn);
    }

    // =========================================================================
    // 模組：X/Twitter 解析卡片（VxTwitter / FxTwitter）
    // 解析邏輯移植自 ermiana（https://github.com/canaria3406/ermiana）
    // Copyright (c) 2023 canaria3406，MIT License，全文見本專案 LICENSE
    // =========================================================================
    const TweetCard = (function () {
        const TW_STYLE_ID = 'baha-fx-tweet-style';
        const STATUS_RE = /(?:twitter|x)\.com\/([^/?#]+)\/status\/(\d+)/i;
        const HANDLE_RE = /^[A-Za-z0-9_]{1,15}$/;
        const MAX_MEDIA = 4;
        const CACHE_KEY = 'BHTweetCache'; // 解析結果存起來，重新整理或再點進來直接顯示
        const CACHE_TTL = 24 * 3600 * 1000;
        const CACHE_MAX = 200;
        const FX_DELAY = 1500;            // VX 超過這個時間沒回應就同時問 FX
        const pending = new Map();        // id -> promise
        let saved = null;                 // id -> { t, tweet }
        let saveTimer = 0;

        function cachedTweet(id) {
            saved = saved || safeParseJSON(GM_getValue(CACHE_KEY, '{}'), {});
            const hit = saved[id];
            return hit && Date.now() - hit.t < CACHE_TTL ? hit.tweet : null;
        }

        function saveTweet(id, tweet) {
            saved[id] = { t: Date.now(), tweet };
            clearTimeout(saveTimer);
            saveTimer = setTimeout(() => {
                // 先併入其他分頁存的，只留最新的幾則
                const all = Object.entries({ ...safeParseJSON(GM_getValue(CACHE_KEY, '{}'), {}), ...saved });
                saved = Object.fromEntries(all.sort((a, b) => b[1].t - a[1].t).slice(0, CACHE_MAX));
                GM_setValue(CACHE_KEY, JSON.stringify(saved));
            }, 500);
        }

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
                .bfx-card .bfx-text a { color: #1d9bf0; text-decoration: none; }
                .bfx-card .bfx-text a:hover { text-decoration: underline; }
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

        // VX 優先；VX 失敗或太慢才問 FX，誰先成功就用誰
        function fetchFrom(id, u, errors) {
            const note = label => e => { errors.push(`${label}/${u}: ${e.message}`); throw e; };
            const vx = vxFetch(id, u).catch(note('vx'));
            const fx = new Promise(go => {
                const timer = setTimeout(go, FX_DELAY);
                vx.then(() => clearTimeout(timer), go);
            }).then(() => fxFetch(id, u)).catch(note('fx'));
            return Promise.any([vx, fx]);
        }

        // 先用 /i/status/<id>，不行再帶真實使用者名稱重試
        function fetchTweet(id, user) {
            if (pending.has(id)) return pending.get(id);
            const users = ['i'];
            if (user && user !== 'i' && HANDLE_RE.test(user)) users.push(user);
            const promise = (async () => {
                const errors = [];
                for (const u of users) {
                    try {
                        const tweet = await fetchFrom(id, u, errors);
                        saveTweet(id, tweet);
                        return tweet;
                    } catch { /* 原因已記在 errors */ }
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
            pending.set(id, promise);
            promise.catch(() => {}).finally(() => pending.delete(id));
            return promise;
        }

        // ───────── 渲染 ─────────

        function renderMedia(media) {
            if (!media || media.length === 0) return null;
            const cols = media.length > 1 ? 'cols-2' : 'cols-1';
            const items = media.map(m => {
                if (m.type === 'photo') {
                    return h('a', { href: m.url, target: '_blank', rel: 'noopener noreferrer' }, [
                        h('img', { src: media.length > 1 ? twitterImageUrl(m.url, 'small') : m.url, loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' })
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

        // 內文裡的網址、@帳號、#標籤做成連結，其餘照原文
        const LINK_RE = /https?:\/\/[\w\-.~:/?#[\]@!$&'()*+,;=%]*[\w\-~/#=&%+]|(?<![\w@＠/.])[@＠](\w{1,15})(?!\w)|(?<![\p{L}\p{N}_&/])[#＃]([\p{L}\p{M}\p{N}_～〜・]*\p{L}[\p{L}\p{M}\p{N}_～〜・]*)/gu;

        function linkify(text) {
            const out = [];
            let end = 0;
            for (const m of text.matchAll(LINK_RE)) {
                const [all, user, tag] = m;
                const href = user ? `https://x.com/${user}` : tag ? `https://x.com/hashtag/${encodeURIComponent(tag)}` : all;
                out.push(text.slice(end, m.index), h('a', { href, target: '_blank', rel: 'noopener noreferrer', text: all }));
                end = m.index + all.length;
            }
            out.push(text.slice(end));
            return out;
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
                children.push(h('div', { className: 'bfx-text' }, linkify(tweet.text)));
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
            // 網址來自文章內容，只保留 X 的帳號與推文編號重組，不直接拿來當連結
            return m ? { user: m[1], id: m[2], url: canonicalTwitterUrl(url, m[2]) } : null;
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

        function fillCard(card, tweet) {
            card.textContent = '';
            for (const child of renderTweetBody(tweet, false)) {
                if (child) card.appendChild(child);
            }
        }

        // 快捲到時就先抓，捲到時通常已經好了
        const observer = new IntersectionObserver(entries => {
            for (const entry of entries) {
                if (!entry.isIntersecting) continue;
                const card = entry.target;
                observer.unobserve(card);
                const { bfxId, bfxUser, bfxUrl } = card.dataset;

                fetchTweet(bfxId, bfxUser)
                    .then(tweet => fillCard(card, tweet))
                    .catch(err => {
                        console.error('[baha-fx-tweet]', bfxId, err.detail || err);
                        card.textContent = '';
                        card.appendChild(h('div', { className: 'bfx-status' }, [
                            h('span', { text: err?.detail ? `⚠️ ${err.message}` : `⚠️ 無法解析推文（${err?.message || err}，id=${bfxId}）` }),
                            h('a', { className: 'bfx-open', href: bfxUrl, target: '_blank', rel: 'noopener noreferrer', text: '直接開 X ↗' })
                        ]));
                    });
            }
        }, { rootMargin: '2000px 0px' });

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

        const TARGET_SEL = 'blockquote.twitter-tweet, div.twitter-tweet-rendered, iframe[src*="platform.twitter.com/embed/"]';
        const originals = new Map(); // 卡片 → 被它取代的官方嵌入，關閉模組時換回去

        // 趁等推文資料時先和 X 的圖片主機連線
        function preconnectImages() {
            if (document.getElementById('bfx-preconnect')) return;
            document.head.appendChild(h('link', { id: 'bfx-preconnect', rel: 'preconnect', href: 'https://pbs.twimg.com' }));
        }

        function scanAndReplace(root = document) {
            const targets = [...root.querySelectorAll(TARGET_SEL)];
            if (root !== document && root.matches(TARGET_SEL)) targets.unshift(root);
            for (const el of targets) {
                if (!el.isConnected) continue;
                // 若是 iframe 且外層已是 .twitter-tweet-rendered，交給外層處理
                if (el.tagName === 'IFRAME' && el.closest('.twitter-tweet-rendered')) continue;

                const info = extractTweetInfo(el);
                if (!info) continue;

                const card = makeCard(info);
                originals.set(card, el);

                const tweet = cachedTweet(info.id);
                if (tweet) fillCard(card, tweet);
                el.replaceWith(card);
                if (!tweet) observer.observe(card);
                preconnectImages();
            }
        }


        let mo = null;
        let started = false;

        function start() {
            if (started) return;
            started = true;
            injectStyles();
            whenParsed(() => scanAndReplace(document)); // 載入途中可能抓到只解析一半的推文，最後補掃一次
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
            originals.forEach((el, card) => card.replaceWith(el));
            originals.clear();
            unsafeWindow.twttr?.widgets?.load(); // 讓 X 的程式把換回去的嵌入畫出來
        }

        return { setEnabled: on => (on ? start() : stop()) };
    })();

    // 固定樓層內文高度，長文在框內捲動
    const FloorHeight = (function () {
        const FH_STYLE_ID = 'baha-floor-height-style';
        function apply(cfg) {
            let st = document.getElementById(FH_STYLE_ID);
            if (!cfg.enabled) { if (st) st.remove(); return; }
            // 圖片提早載入（巴哈預設只提早 500px），捲到時樓層已經是最後的高度
            (unsafeWindow.lazySizesConfig ||= {}).expand = 2500;
            if (!st) {
                st = document.createElement('style');
                st.id = FH_STYLE_ID;
                (document.head || document.documentElement).appendChild(st);
            }
            const vh = Math.min(200, Math.max(30, Number(cfg.sizeVh) || 200));
            const css = `
                section.c-section .c-post__body .c-article__content {
                    ${cfg.padShort ? 'height' : 'max-height'}: ${vh}vh !important;
                    overflow-y: auto !important;
                    overflow-anchor: none !important; /* 框內圖片載入時，瀏覽器會為了對齊框內的位置而捲動整頁 */
                    scrollbar-width: thin;
                }
            `;
            if (st.textContent !== css) st.textContent = css;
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
    // 模組：回到最新一樓
    // 單篇頁（Co.php）的「查看全文」連到 switch.php，它查不到樓層時會轉回同一篇，看起來像沒反應。
    // 按下時直接改連整串的最新一樓（與文章列表的「最新回覆」連結同格式，#down 在最後一樓前面）。
    // =========================================================================
    const FullThread = (function () {
        const latest = p => `https://forum.gamer.com.tw/C.php?bsn=${p.get('bsn')}&snA=${p.get('snA')}&last=1#down`;

        function onClick(e) {
            const a = e.target.closest?.('a[href*="/switch.php?"]');
            if (!a) return;
            const p = new URL(a.href).searchParams;
            if (p.get('bsn') && p.get('snA')) a.href = latest(p);
        }

        // 編輯完發表，巴哈會轉回編輯前網址上的頁數；從「最新」進來的網址沒有頁數，就變成第一頁
        function afterEdit() {
            const p = new URLSearchParams(location.search);
            if (location.pathname === '/C.php' && !p.has('last') &&
                /\/post1\.php\?.*type=3|\/post2\.php|\/post\/\d+\/edit\//.test(document.referrer)) location.replace(latest(p));
        }

        function setEnabled(v) {
            for (const type of ['click', 'auxclick']) { // auxclick：中鍵開新分頁
                document.removeEventListener(type, onClick, true);
                if (v) document.addEventListener(type, onClick, true);
            }
            if (v) afterEdit();
        }
        return { setEnabled };
    })();

    // =========================================================================
    // 模組：收起左側欄
    // 巴哈在寬視窗會把左側欄固定在旁邊；收起後滑鼠碰到左緣又會自動滑出，蓋住文章。
    // 改成平常收著，點 ☰ 滑出，再點 ☰ 或點旁邊就收起（窄視窗巴哈本來就是這樣）。
    // =========================================================================
    const Sidebar = (function () {
        const SB_STYLE_ID = 'baha-sidebar-style';
        const WIDE = 1500; // 巴哈寬視窗的界線

        function onClick(e) {
            const side = document.querySelector('.main-sidebar__left');
            if (!side || innerWidth < WIDE) return;
            if (e.target.closest('.main-nav__toggle')) {
                e.preventDefault();
                e.stopPropagation(); // 巴哈自己的處理會把側欄固定在旁邊
                side.classList.toggle('bsb-open');
            } else if (!side.contains(e.target)) {
                side.classList.remove('bsb-open');
            }
        }

        function setEnabled(v) {
            document.removeEventListener('click', onClick, true);
            document.getElementById(SB_STYLE_ID)?.remove();
            document.querySelector('.main-sidebar__left')?.classList.remove('bsb-open');
            if (!v) return;
            document.addEventListener('click', onClick, true);
            (document.head || document.documentElement).appendChild(h('style', { id: SB_STYLE_ID, text: `
                @media (min-width: ${WIDE}px) {
                    .main-sidebar__left { position: fixed !important; left: 0; transform: translateX(-100%) !important; transition: transform .3s; }
                    .main-sidebar__left.bsb-open { transform: none !important; }
                }
            ` }));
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
        let subItem = null;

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
                .bnx-panel { --bnx-bg: #fff; --bnx-fg: #333; --bnx-border: rgba(0,0,0,.12); --bnx-sep: rgba(0,0,0,.07); --bnx-hover: #f2f2f2; --bnx-new: rgba(0,170,180,.10); --bnx-img-bg: #eee; --bnx-accent: #008c99; --bnx-muted: #777; --bnx-btn-border: #bbb; --bnx-shadow: 0 8px 24px rgba(0,0,0,.18); position: fixed; z-index: 2147483000; width: 360px; max-width: 100vw; max-height: calc(100vh - 72px); display: flex; flex-direction: column; background: var(--bnx-bg); color: var(--bnx-fg); border-radius: 0 0 6px 6px; box-shadow: var(--bnx-shadow); font-size: 14px; }
                html[data-theme="dark"] .bnx-panel { --bnx-bg: #262626; --bnx-fg: #e5e5e5; --bnx-border: rgba(255,255,255,.12); --bnx-sep: rgba(255,255,255,.06); --bnx-hover: #333; --bnx-new: rgba(0,170,180,.16); --bnx-img-bg: #1b1b1b; --bnx-accent: #26b4bf; --bnx-muted: #999; --bnx-btn-border: #555; --bnx-shadow: 0 8px 24px rgba(0,0,0,.5); }
                .bnx-head { padding: 12px 16px; font-weight: 600; border-bottom: 1px solid var(--bnx-border); }
                .bnx-list { list-style: none; margin: 0; padding: 0; overflow-y: auto; }
                .bnx-item { border-bottom: 1px solid var(--bnx-sep); }
                .bnx-item a { display: flex; gap: 10px; padding: 10px 14px; color: inherit; text-decoration: none; }
                .bnx-item a:hover { background: var(--bnx-hover); }
                .bnx-item.new { background: var(--bnx-new); }
                .bnx-item img { flex: 0 0 48px; width: 48px; height: 48px; object-fit: cover; border-radius: 4px; background: var(--bnx-img-bg); }
                .bnx-msg { line-height: 1.45; word-break: break-word; }
                .bnx-name { color: var(--bnx-accent); }
                .bnx-title { display: block; color: var(--bnx-fg); }
                .bnx-time { margin-top: 2px; color: var(--bnx-muted); font-size: 12px; }
                .bnx-state { padding: 24px 16px; text-align: center; color: var(--bnx-muted); }
                .bnx-state button { margin-left: 8px; padding: 2px 10px; border: 1px solid var(--bnx-btn-border); border-radius: 4px; background: transparent; color: inherit; cursor: pointer; }
                .bnx-foot { display: block; padding: 10px 16px; text-align: center; color: var(--bnx-accent); text-decoration: none; border-top: 1px solid var(--bnx-border); }
                .bnx-foot:hover { background: var(--bnx-hover); }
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
            // 原生彈窗（通知、聊天、會員選單）開著就先關掉
            for (const [liSel, popSel] of [
                ['li.main-nav__item.notification', '.notice-popover'],
                ['li.main-nav__item.bahamut-now', '.chat-popover'],
                ['li.main-nav__item.member__content', '.member-popover']
            ]) {
                const li = document.querySelector(liSel);
                const pop = document.querySelector(popSel);
                if (li && pop && getComputedStyle(pop).display !== 'none') (li.querySelector('button, a') || li).click();
            }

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
            panel.style.right = `calc(${Math.max(0, document.documentElement.clientWidth - nr.right)}px + var(--bcui-nav-shift, 0px))`;
            document.addEventListener('mousedown', onOutside, true);
            document.addEventListener('keydown', onKey, true);
            load(list, kind);
        }

        function inject() {
            const noticeLi = document.querySelector('li.main-nav__item.notification');
            if (!noticeLi || document.querySelector('.bnx-navitem')) return;
            const sub = subItem = makeItem('bnx-sub', '訂閱', btn => openList(btn, 'sub'), true);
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
            const tick = () => {
                if (subItem?.isConnected && badgeSrc?.isConnected) return; // 都已就位
                inject();
                bindBadge();
            };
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

        // 用巴哈自己的 Swiper 加「真的」分頁：貼圖包列在「最近使用」後面插 ★ / 🖼，
        // 內容區在「最近使用」後面插對應的頁。兩邊同位置各加，原生的「第 N 個圖示 ↔ 第 N-2 頁」對應不變。
        function ensureFavTab(wrapper) {
            if (wrapper.querySelector('.bfav-navitem, .bmi-navitem')) return true;
            const content = wrapper.querySelector('.sticker-list-content');
            const navSwiper = wrapper.querySelector('.sticker-index .swiper')?.swiper;
            const contentSwiper = content?.swiper;
            if (!navSwiper || !contentSwiper) return false; // 還沒初始化完，稍後再試
            // 貼圖包列 index 2 = 時鐘（加在它後面）；內容區 index 0 = 最近使用
            let navAt = 3, contentAt = 1;
            const addTab = (cls, icon, title, inner) => {
                contentSwiper.addSlide(contentAt++, h('div', { className: 'swiper-slide' }, [inner]));
                navSwiper.addSlide(navAt++, h('li', { className: `tab-item swiper-slide ${cls}`, title }, [
                    h('a', { className: 'sticker-item', href: 'javascript:;' }, [h('i', { className: 'material-icons', text: icon })])
                ]));
            };
            if (favOn) {
                const slide = h('div', { className: 'sticker-content bfav-slide' });
                fillSlide(slide);
                addTab('bfav-navitem', 'star', '最愛貼圖', slide);
            }
            if (mineOn) {
                const mine = h('div', { className: 'sticker-content bmi-slide' });
                fillMine(mine);
                addTab('bmi-navitem', 'photo_library', '我的圖片', mine);
            }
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
            // 貼圖包列（Swiper）可能比貼圖格子晚初始化，沒好就每 0.25 秒再試，最多約 6 秒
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
            const target = list[list.indexOf(sec) + dir];
            if (!target) {
                // 這頁到底了：翻到下一頁，或上一頁的最後一樓（#down 是巴哈放在最後一樓前的錨點）
                const page = document.querySelector(`#BH-pagebtn a.${dir > 0 ? 'next' : 'prev'}[href]`);
                if (page) location.href = page.href + (dir > 0 ? '' : '#down');
                return;
            }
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
            for (const sec of document.querySelectorAll(SEC_SEL)) {
                if (isParsing() && !sec.nextElementSibling) continue; // 這樓還沒解析完
                attach(sec);
            }
        }

        function scheduleScan() {
            if (scanTimer) return;
            scanTimer = requestAnimationFrame(scan);
        }

        function start() {
            if (started) return;
            started = true;
            injectStyles();
            whenParsed(scan);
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

    // 本機圖片縮到螢幕夠用的大小再存回去，之後每頁不必載入、解碼原圖。
    // 存成 WebP 後不會再進來，每張只做一次；GIF 會動，不處理
    function shrinkLocalBg(img) {
        if (!/^data:image\/(jpeg|png)/.test(img.src) || config.background.size === 'auto') return;
        const { naturalWidth: w, naturalHeight: hh } = img;
        const scale = Math.min(1, Math.max(
            Math.max(2560, screen.width * devicePixelRatio) / w,
            Math.max(1440, screen.height * devicePixelRatio) / hh
        ));
        if (scale === 1 && img.src.length < 1.5e6) return;
        if (!h('canvas').toDataURL('image/webp').startsWith('data:image/webp')) return; // Safari 不能輸出 WebP，照用原圖
        const canvas = h('canvas', { width: Math.round(w * scale), height: Math.round(hh * scale) });
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        setLocalBgImage(canvas.toDataURL('image/webp', 0.9));
        bgState.url = cachedLocalImg; // 這一頁繼續用已經載入的原圖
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
                shrinkLocalBg(imgNode);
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
    // 模組三：頁面樣式（搜尋欄靠左、半透明卡片）
    // =========================================================================

    function buildCss() {
        const rules = [];
        const bg = config.background;

        // 黑名單
        rules.push('.BLHidden, .BLReplyHidden { display: none !important; }');
        if (config.blacklist.quickBlockBtn !== false) {
            rules.push(
                '.b-list__count__user.bcui-qbl-cell { display: inline-flex !important; align-items: center; justify-content: flex-end; gap: 4px; max-width: 100%; }\n' +
                '.bcui-qbl { opacity: 0; pointer-events: none; flex: 0 0 auto; width: 18px; height: 18px; padding: 0; margin: 0; border-radius: 4px; border: 1px solid rgba(220,38,38,.35); background: rgba(220,38,38,.10); color: #dc2626; font-size: 11px; line-height: 1; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; transition: opacity .12s; }\n' +
                'html[data-theme="dark"] .bcui-qbl { border-color: rgba(239,68,68,.45); background: rgba(239,68,68,.16); color: #f87171; }\n' +
                '.b-list__row:hover .bcui-qbl, .bcui-qbl:focus-visible { opacity: 1; pointer-events: auto; }\n' +
                '.bcui-qbl-post { margin-left: 6px; vertical-align: middle; }\n' +
                '.c-post__header__author:hover .bcui-qbl-post { opacity: 1; pointer-events: auto; }\n' +
                '.bcui-qbl:hover { filter: brightness(1.15); }\n' +
                '.bcui-qbl-toast { position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%); z-index: 2147483642; display: none; align-items: center; gap: 10px; padding: 8px 14px; border-radius: 8px; background: #ffffff; color: #1e293b; border: 1px solid #cbd5e1; box-shadow: 0 6px 20px rgba(0,0,0,.18); font-size: 13px; }\n' +
                'html[data-theme="dark"] .bcui-qbl-toast { background: #202325; color: #e5e7eb; border-color: #3f4448; box-shadow: 0 6px 20px rgba(0,0,0,.6); }\n' +
                '.bcui-qbl-toast.show { display: flex; }\n' +
                '.bcui-qbl-msg { max-width: 60vw; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n' +
                '.bcui-qbl-undo { padding: 2px 8px; border-radius: 4px; border: 1px solid #cbd5e1; background: transparent; color: #0284c7; font-size: 12px; cursor: pointer; }\n' +
                'html[data-theme="dark"] .bcui-qbl-undo { border-color: #475569; color: #38bdf8; }'
            );
        } else {
            rules.push('.bcui-qbl { display: none !important; }');
        }

        // 頂部搜尋欄靠左樣式
        if (config.layoutTweaks.enabled) {
            rules.push(
                '.main-nav__left { flex: 0 0 auto !important; }\n' +
                '.main-nav > .main-nav__form { margin-left: 18px !important; margin-right: auto !important; }'
            );
        }

        // 右上角那排按鈕往左移，底下跳出的清單（含訂閱、推薦）跟著移
        if (config.navRow.shift > 0) {
            rules.push(
                '@media (min-width: 768px) {\n' +
                `  html { --bcui-nav-shift: ${config.navRow.shift}vw; }\n` +
                '  .main-nav .main-nav__row { margin-right: calc(24px + var(--bcui-nav-shift)) !important; }\n' +
                '  .main-nav .member-service { right: var(--bcui-nav-shift) !important; }\n' +
                '}'
            );
        }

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
                    // 底色跟著巴哈的闇黑模式走
                    `html { --bcui-card: rgba(255, 255, 255, ${alpha}); --bcui-foot: rgba(0, 0, 0, 0.04); }\n` +
                    `html[data-theme="dark"] { --bcui-card: rgba(24, 26, 27, ${alpha}); --bcui-foot: rgba(0, 0, 0, 0.18); }\n` +
                    '.b-list-wrap { background: transparent !important; }\n' +
                    '.c-section__main, .b-list__row, .BH-lbox, .BH-rbox { background-color: var(--bcui-card) !important; }\n' +
                    // 列表標題在淺色模式是白字，保留巴哈原本的底色
                    ':where(html[data-theme="dark"]) .b-list__head { background-color: var(--bcui-card) !important; }\n' +
                    '.c-section__main .c-post, .c-section__main .c-post__header, .c-section__main .c-post__body, .c-section__main .c-reply, .c-section__main .c-reply__head, .c-section__main .c-reply__item { background-color: transparent !important; }\n' +
                    '.c-section__main .c-post__footer { background-color: var(--bcui-foot) !important; }\n' +
                    '.bcui-tint { background-color: var(--bcui-card) !important; box-sizing: border-box !important; padding-left: 24px !important; padding-right: 24px !important; }'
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

    // 推噓數隱藏規則放在獨立的 <style>，內容沒變就不重寫，避免其他功能重建樣式時數字又閃出來
    function applyCountHideStyle() {
        const rules = [];
        if (config.counts.hideGp) {
            rules.push(
                '.postcount .postgp > span, .c-post__body__buttonbar .gp .count, .c-reply__item .gp-count { font-size: 0 !important; color: transparent !important; }\n' +
                '.postcount .postgp > span::after, .c-post__body__buttonbar .gp .count::after, .c-reply__item .gp-count::after { content: "-" !important; font-size: 13px !important; color: #999 !important; }\n' +
                '.search-result_article .forum-textinfo > span:nth-of-type(2) { font-size: 0 !important; }\n' +
                '.search-result_article .forum-textinfo > span:nth-of-type(2)::after { content: "GP -"; font-size: 13px !important; color: #999 !important; }'
            );
        }
        if (config.counts.hideBp) {
            rules.push(
                '.postcount .postbp > span, .c-post__body__buttonbar .bp .count, .c-reply__item .bp-count { font-size: 0 !important; color: transparent !important; }\n' +
                '.postcount .postbp > span::after, .c-post__body__buttonbar .bp .count::after, .c-reply__item .bp-count::after { content: "-" !important; font-size: 13px !important; color: #999 !important; }'
            );
        }
        const css = rules.join('\n');
        const parent = document.head || document.documentElement;
        let el = document.getElementById(COUNT_STYLE_ID);
        if (!el) {
            el = document.createElement('style');
            el.id = COUNT_STYLE_ID;
            parent.appendChild(el);
        }
        if (el.textContent !== css) el.textContent = css;
    }

    let tintTimer = 0;
    function applyUserStyles() {
        applyCountHideStyle();
        const parent = document.head || document.documentElement;
        if (!parent) return;
        let styleEl = document.getElementById(STYLE_ID);
        if (!styleEl) {
            styleEl = document.createElement('style');
            styleEl.id = STYLE_ID;
            parent.appendChild(styleEl);
        }
        const css = buildCss();
        if (styleEl.textContent !== css) styleEl.textContent = css;
        applyBackgroundLayer();
        tintOpaquePanels();
        clearTimeout(tintTimer);
        tintTimer = setTimeout(tintOpaquePanels, 800);
    }

    // 「介面設定」入口：哈啦區放在上方選單；小屋沒有那排選單，放在頭像旁 ▾ 的選單
    function injectEntry(onOpen) {
        if (document.getElementById(NAV_BTN_ID)) return true;

        if (IS_HOME) {
            const dark = document.getElementById('darkSwitch');
            if (!dark) return false;
            dark.closest('li').after(h('li', { id: NAV_BTN_ID, className: 'member-popover__item' }, [
                h('a', {
                    className: 'member-popover__link',
                    href: 'javascript:;',
                    onClick: e => {
                        e.preventDefault();
                        dark.closest('.member-popover').style.display = 'none'; // 巴哈不會自己收起
                        onOpen();
                    }
                }, [
                    h('div', { className: 'tool__icon icon-skin member-popover__icon' }),
                    h('span', { className: 'member-popover__link-text', text: '介面設定' })
                ])
            ]));
            return true;
        }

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
    // 模組登錄表：每個功能都是獨立模組，各有開關；某個模組出錯只影響它自己，其他照常運作
    // =========================================================================
    const Mods = (function () {
        const want = cfg => config[cfg].enabled;
        const stickerRun = () => StickerFav.setParts(want('stickerFav'), want('myImages'));

        const LIST = [
            { id: 'blacklist', cfg: 'blacklist', ui: 'bl-en', name: '黑名單',
              desc: '隱藏黑名單的人的文章、留言（連同回覆他們的留言）、搜尋結果與推噓名單，也能單獨隱藏文章',
              where: () => IS_BL_PAGE, run: w => (w ? blCtl.start() : blCtl.stop()) },
            { id: 'layoutTweaks', cfg: 'layoutTweaks', ui: 'lt-en', name: '搜尋欄置左',
              desc: '頂部列的搜尋欄靠左排列',
              where: () => true, run: () => applyUserStyles() },
            { id: 'sidebar', cfg: 'sidebar', ui: 'sb-en', name: '收起左側欄',
              desc: '滑鼠移到左邊不會自動滑出，點 ☰ 才開',
              where: () => true, run: w => Sidebar.setEnabled(w) },
            { id: 'navExtras', cfg: 'navExtras', ui: 'nx-en', name: '訂閱與推薦按鈕',
              desc: '頂部列通知旁加回「訂閱」「推薦」按鈕',
              where: () => true, run: w => (w ? NavExtras.start() : NavExtras.stop()) },
            { id: 'tweetCard', cfg: 'tweetCard', ui: 'tw-en', name: 'X 推文卡片',
              desc: '以輕量卡片取代 X 官方嵌入',
              where: () => IS_FORUM_POST_PAGE, run: w => TweetCard.setEnabled(w) },
            { id: 'floorNav', cfg: 'floorNav', ui: 'fn-en', name: '樓層導覽',
              desc: '在推噓旁顯示 ▲上一樓 / ▼下一樓，到底時翻頁',
              where: () => /^\/C\.php$/i.test(location.pathname), run: w => FloorNav.setEnabled(w) }, // 單篇頁只有一樓，不需要
            { id: 'floorHeight', cfg: 'floorHeight', ui: 'fh-en', name: '樓層高度',
              desc: '固定內文高度，長文在框內捲動',
              where: () => IS_FORUM_POST_PAGE, always: true,
              run: () => FloorHeight.apply(config.floorHeight) },
            { id: 'spoilerAll', cfg: 'spoilerAll', ui: 'sp-en', name: '暴雷一鍵全開',
              desc: '點一個暴雷，同一樓全部展開，Shift+點擊整頁全開',
              where: () => IS_FORUM_POST_PAGE, run: w => SpoilerAll.setEnabled(w) },
            { id: 'fullThread', cfg: 'fullThread', ui: 'ft-en', name: '回到最新一樓',
              desc: '單篇頁按「查看全文」、編輯完文章發表後，都直接到整串的最新一樓',
              where: () => IS_FORUM_POST_PAGE, run: w => FullThread.setEnabled(w) },
            { id: 'editorSwiper', cfg: 'editorSwiper', ui: 'esw-en', name: '輪播圖片修正',
              desc: '修正編輯器「建立輪播圖片」存成直排的問題',
              where: () => true, run: w => (w ? EditorSwiperFix.start() : EditorSwiperFix.stop()) },
            { id: 'stickerFav', cfg: 'stickerFav', ui: 'sf-en', name: '貼圖最愛',
              desc: '貼圖加星號，貼圖包列多一個 ★ 最愛分頁',
              where: () => true, always: true, run: stickerRun },
            { id: 'myImages', cfg: 'myImages', ui: 'mi-en', name: '我的圖片',
              desc: '貼圖包列多一個 🖼 分頁，存常用圖片與 GIF，點一下插入',
              where: () => true, always: true, run: stickerRun }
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
            #${ROOT_ID} {
                --bcui-bg: #ffffff; --bcui-fg: #1e293b; --bcui-border: #cbd5e1; --bcui-sep: #e2e8f0;
                --bcui-head-bg: #f1f5f9; --bcui-tabs-bg: #f8fafc; --bcui-card-bg: #f8fafc; --bcui-card-border: #e2e8f0;
                --bcui-muted: #64748b; --bcui-field: #334155; --bcui-accent: #0284c7;
                --bcui-btn-bg: #e2e8f0; --bcui-btn-fg: #0f172a; --bcui-btn-border: #cbd5e1; --bcui-btn-hover: #cbd5e1;
                --bcui-input-bg: #ffffff; --bcui-input-fg: #0f172a; --bcui-item-bg: #ffffff;
                --bcui-shadow: 0 8px 28px rgba(0,0,0,0.18);
                font-family: system-ui, -apple-system, "Microsoft JhengHei", sans-serif !important; font-size: 13px !important; color: var(--bcui-fg) !important; line-height: 1.4 !important;
            }
            html[data-theme="dark"] #${ROOT_ID} {
                --bcui-bg: #181a1b; --bcui-fg: #e5e7eb; --bcui-border: #3f4448; --bcui-sep: #333;
                --bcui-head-bg: #202325; --bcui-tabs-bg: #1c1f21; --bcui-card-bg: #202325; --bcui-card-border: #303437;
                --bcui-muted: #94a3b8; --bcui-field: #cbd5e1; --bcui-accent: #38bdf8;
                --bcui-btn-bg: #2b3035; --bcui-btn-fg: #f1f5f9; --bcui-btn-border: #475569; --bcui-btn-hover: #3b4248;
                --bcui-input-bg: #111315; --bcui-input-fg: #e2e8f0; --bcui-item-bg: #141719;
                --bcui-shadow: 0 8px 28px rgba(0,0,0,0.75);
            }
            #baha-cui-panel {
                position: fixed !important; top: 96px !important; right: 20px !important; width: 420px; max-width: 94vw; max-height: 82vh;
                z-index: 2147483641 !important; background: var(--bcui-bg); border: 1px solid var(--bcui-border);
                border-radius: 8px; box-shadow: var(--bcui-shadow);
                display: none; flex-direction: column; overflow: hidden;
            }
            #baha-cui-panel.open { display: flex !important; }
            .bcui-header {
                display: flex; justify-content: space-between; align-items: center;
                padding: 10px 12px; background: var(--bcui-head-bg); border-bottom: 1px solid var(--bcui-sep); font-weight: 600;
            }
            .bcui-tabs { display: flex; background: var(--bcui-tabs-bg); border-bottom: 1px solid var(--bcui-sep); }
            .bcui-tab {
                flex: 1; padding: 8px 2px; text-align: center; cursor: pointer; background: none;
                border: none; color: var(--bcui-muted); font-size: 12px; border-bottom: 2px solid transparent;
            }
            .bcui-tab.active { color: var(--bcui-accent); border-bottom-color: var(--bcui-accent); font-weight: 600; }
            .bcui-body { padding: 12px; overflow-y: auto; display: flex; flex-direction: column; gap: 12px; }
            .bcui-pane { display: none; flex-direction: column; gap: 12px; }
            .bcui-pane.active { display: flex; }
            .bcui-card {
                background: var(--bcui-card-bg); border: 1px solid var(--bcui-card-border); border-radius: 6px;
                padding: 10px; display: flex; flex-direction: column; gap: 8px;
            }
            .bcui-title { font-weight: 600; color: var(--bcui-accent); display: flex; justify-content: space-between; align-items: center; }
            .bcui-row { display: flex; gap: 6px; align-items: center; }
            .bcui-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
            .bcui-field { display: flex; flex-direction: column; gap: 3px; font-size: 12px; color: var(--bcui-field); }
            .bcui-status { font-size: 11px; color: var(--bcui-muted); }
            .bcui-btn {
                background: var(--bcui-btn-bg); color: var(--bcui-btn-fg); border: 1px solid var(--bcui-btn-border); border-radius: 4px;
                padding: 4px 8px; cursor: pointer; font-size: 12px; white-space: nowrap;
            }
            .bcui-btn:hover { background: var(--bcui-btn-hover); }
            .bcui-btn.primary { background: #0284c7; border-color: #0369a1; color: #fff; }
            .bcui-btn.danger { background: #991b1b; border-color: #b91c1c; color: #fff; }
            .bcui-input, .bcui-select, .bcui-textarea {
                width: 100%; box-sizing: border-box; background: var(--bcui-input-bg); color: var(--bcui-input-fg);
                border: 1px solid var(--bcui-border); border-radius: 4px; padding: 4px 7px;
                font-family: ui-monospace, monospace; font-size: 12px;
            }
            .bcui-range { width: 100%; accent-color: var(--bcui-accent); cursor: pointer; }
            .bcui-color { width: 42px; height: 28px; border: 1px solid var(--bcui-btn-border); border-radius: 4px; background: none; cursor: pointer; padding: 0; }
            .bcui-textarea { min-height: 80px; resize: vertical; }
            .bcui-list { display: flex; flex-direction: column; gap: 4px; max-height: 180px; overflow-y: auto; }
            .bcui-item {
                display: flex; align-items: center; gap: 6px; background: var(--bcui-item-bg);
                padding: 4px 6px; border-radius: 4px; font-family: ui-monospace, monospace; font-size: 11px;
            }
            .bcui-item.disabled { color: #777; text-decoration: line-through; }
            .bcui-item span { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        `;
        (document.head || document.documentElement).appendChild(uiStyle);

        const applySettings = () => {
            Mods.applyAll();
            applyUserStyles();
            if (blOn && config.blacklist.quickBlockBtn !== false) filterNonCommentElements();
        };

        // 改設定一律走這裡：存檔、套用、更新面板
        function change(fn) {
            updateConfig(fn);
            applySettings();
            renderPanel();
        }

        // 輸入欄 ↔ config[section][key]；滑桿和調色盤拖動時只預覽，放開才存檔
        const renders = [];
        function bind(el, section, key, { parse = v => v, format = v => v } = {}) {
            const isCheck = el.type === 'checkbox';
            const read = () => (isCheck ? el.checked : parse(el.value));
            el.addEventListener('change', () => {
                const value = read();
                change(c => { c[section][key] = value; });
            });
            if (el.type === 'range' || el.type === 'color') {
                el.addEventListener('input', () => {
                    config[section][key] = read();
                    applyUserStyles();
                    renders.forEach(fn => fn());
                });
            }
            renders.push(() => {
                if (isCheck) el.checked = config[section][key];
                else el.value = format(config[section][key]);
            });
            return el;
        }

        const checkbox = (id, text, section, key) => h('label', { className: 'bcui-row' }, [
            bind(h('input', { type: 'checkbox', id }), section, key),
            text
        ]);
        const field = (text, el) => h('label', { className: 'bcui-field' }, [text, el]);
        const spread = (left, right) => h('div', { className: 'bcui-row', style: 'justify-content: space-between;' }, [h('span', { text: left }), right]);
        const bgSelect = (id, key, options) => bind(
            h('select', { className: 'bcui-select', id }, Object.entries(options).map(([value, text]) => h('option', { value, text }))),
            'background', key
        );
        const bgSlider = (id, text, key, [min, max, step], show) => {
            const val = h('span', { className: 'bcui-status' });
            renders.push(() => { val.textContent = show(config.background[key]); });
            return h('div', { className: 'bcui-field' }, [
                spread(text, val),
                bind(h('input', { className: 'bcui-range', id, type: 'range', min, max, step }), 'background', key, { parse: Number })
            ]);
        };
        const percent = v => `${Math.round(v * 100)}%`;

        // --- 分頁：區塊 ---
        const paneBlocks = h('div', { className: 'bcui-pane active' }, [
            h('div', { className: 'bcui-card' }, [
                h('div', { className: 'bcui-title' }, [h('span', { text: '功能模組' })]),
                ...Mods.list.map(d => h('div', { style: 'margin-bottom: 8px;' }, [
                    checkbox(d.ui, d.name, d.cfg, 'enabled'),
                    h('div', { style: 'margin-left: 22px; font-size: 11px; color: #94a3b8; line-height: 1.4;', text: d.desc })
                ]))
            ]),
            h('div', { className: 'bcui-card' }, [
                h('div', { className: 'bcui-title' }, [h('span', { text: '右上角按鈕位置' })]),
                h('div', { className: 'bcui-grid' }, [
                    field('往左移 %（0 為原位）', bind(
                        h('input', { className: 'bcui-input', id: 'nav-shift', type: 'number', min: '0', max: '50', step: '1' }),
                        'navRow', 'shift', { parse: v => Math.min(50, Math.max(0, Number(v) || 0)) }
                    ))
                ])
            ]),
            h('div', { className: 'bcui-card' }, [
                h('div', { className: 'bcui-title' }, [h('span', { text: '樓層高度設定' })]),
                checkbox('fh-pad', '短文也補到同樣高度', 'floorHeight', 'padShort'),
                h('div', { className: 'bcui-grid' }, [
                    field('高度 %', bind(
                        h('input', { className: 'bcui-input', id: 'fh-vh', type: 'number', step: '5' }),
                        'floorHeight', 'sizeVh', { parse: v => Math.min(200, Math.max(30, Number(v) || 200)) }
                    ))
                ])
            ])
        ]);

        // --- 分頁：背景 ---
        const LOCAL_IMG_LABEL = '[已載入本機圖片]';

        const bgFileInput = h('input', {
            type: 'file',
            accept: 'image/*',
            style: 'display:none;',
            onChange: () => {
                const file = bgFileInput.files[0];
                bgFileInput.value = '';
                if (!file) return;
                // JPG、PNG 載入後會自動縮小（shrinkLocalBg），GIF 等其他格式照原檔存
                if (file.size > 6 * 1024 * 1024 && !/jpeg|png/.test(file.type) &&
                    !confirm('這張圖超過 6MB，每次開頁都要載入，會變慢。仍要使用？')) return;
                const reader = new FileReader();
                reader.onload = () => {
                    setLocalBgImage(reader.result);
                    change(c => Object.assign(c.background, { enabled: true, imageUrl: LOCAL_IMG_TOKEN }));
                };
                reader.readAsDataURL(file);
            }
        });

        const paneBg = h('div', { className: 'bcui-pane' }, [
            h('div', { className: 'bcui-card' }, [
                h('div', { className: 'bcui-title' }, [
                    h('span', { text: '自訂背景圖' }),
                    checkbox('bg-en', '啟用', 'background', 'enabled')
                ]),
                field('圖片網址', bind(
                    h('input', { className: 'bcui-input', id: 'bg-url', type: 'text', placeholder: 'https://... 或本機上傳' }),
                    'background', 'imageUrl', {
                        parse: v => (v === LOCAL_IMG_LABEL ? LOCAL_IMG_TOKEN : v.trim()),
                        format: v => (v === LOCAL_IMG_TOKEN ? LOCAL_IMG_LABEL : v)
                    }
                )),
                h('div', { className: 'bcui-row' }, [
                    bgFileInput,
                    h('button', { className: 'bcui-btn primary', text: '📁 上傳本機圖片', onClick: () => bgFileInput.click() }),
                    h('button', {
                        className: 'bcui-btn',
                        text: '清除圖片',
                        onClick: () => {
                            setLocalBgImage('');
                            change(c => { c.background.imageUrl = ''; });
                        }
                    })
                ]),
                h('div', { className: 'bcui-grid' }, [
                    field('縮放方式', bgSelect('bg-size', 'size', { cover: '填滿畫面', contain: '完整顯示', auto: '原始尺寸' })),
                    field('捲動方式', bgSelect('bg-scroll', 'scrollMode', { auto: '自動', sync: '強制隨捲軸滾動', fixed: '固定不動' }))
                ])
            ]),
            h('div', { className: 'bcui-card' }, [
                h('div', { className: 'bcui-title', text: '遮罩與樓層透明度' }),
                spread('遮罩顏色', bind(h('input', { className: 'bcui-color', id: 'bg-mask-color', type: 'color' }), 'background', 'maskColor')),
                bgSlider('bg-mask-op', '遮罩不透明度', 'maskOpacity', [0, 1, 0.02], percent),
                bgSlider('bg-blur', '背景模糊度', 'blur', [0, 20, 1], v => `${v}px`),
                checkbox('bg-cards', '樓層與文章列表半透明', 'background', 'translucentCards'),
                bgSlider('bg-card-alpha', '樓層底色不透明度', 'cardAlpha', [0.2, 1, 0.02], percent)
            ])
        ]);

        // --- 分頁：黑名單與推噓數 ---
        const blStatusEl = h('div', { className: 'bcui-status' });
        const blListEl = h('div', { className: 'bcui-list' });
        const threadListEl = h('div', { className: 'bcui-list' });
        const blAddInput = h('input', {
            className: 'bcui-input',
            placeholder: '輸入 ID 或貼小屋網址，可一次多筆',
            onKeydown: e => { if (e.key === 'Enter') addBlacklistIds(); }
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

        function changeBlacklist(list) {
            writeCustomBlackList(list);
            applyBlacklistUpdate();
            renderBlacklistTab();
        }
        onBlacklistMutated = renderBlacklistTab;

        // 只有正在看這一頁時才畫（每一列都要查暱稱，平常載入頁面不該做）
        function renderBlacklistTab() {
            if (!panel.classList.contains('open') || !paneBlacklist.classList.contains('active')) return;
            blStatusEl.textContent = `官方黑名單：${officialBlackList.length} 人（自動更新）`;

            const rows = readCustomBlackList().filter(item => item.id).map(item => {
                const id = idOf(item);
                const enabled = item.enabled !== false;
                const inOfficial = officialBlackList.includes(id);
                const officialBtn = h('button', {
                    className: 'bcui-btn',
                    style: 'padding:1px 6px;',
                    title: inOfficial ? '已在官方黑名單' : '加入巴哈官方黑名單',
                    text: inOfficial ? '已黑' : '黑',
                    disabled: inOfficial,
                    onClick: async e => {
                        const btn = e.currentTarget;
                        btn.disabled = true;
                        btn.textContent = '...';
                        try {
                            await addOfficialBlackList(id);
                            checkAuthorEgg(id);
                            if (!officialBlackList.includes(id)) officialBlackList.push(id);
                            changeBlacklist(readCustomBlackList().filter(x => idOf(x) !== id));
                            blStatusEl.textContent = `已將 ${id} 加入巴哈官方黑名單`;
                            refreshOfficialBlackList();
                        } catch (err) {
                            btn.disabled = false;
                            btn.textContent = '黑';
                            blStatusEl.textContent = `加入官方黑名單失敗：${err.message || err}`;
                        }
                    }
                });
                return h('div', { className: `bcui-item ${enabled ? '' : 'disabled'}` }, [
                    h('input', {
                        type: 'checkbox',
                        checked: enabled,
                        onChange: e => changeBlacklist(readCustomBlackList().map(x => (idOf(x) === id ? { ...x, enabled: e.target.checked } : x)))
                    }),
                    nickSpan(id),
                    officialBtn,
                    h('button', {
                        className: 'bcui-btn',
                        style: 'padding:1px 6px;',
                        text: '刪',
                        onClick: () => changeBlacklist(readCustomBlackList().filter(x => idOf(x) !== id))
                    })
                ]);
            });
            blListEl.replaceChildren(...(rows.length ? rows : [h('div', { style: 'color:#888;font-size:12px;', text: '目前沒有手動隱藏 ID' })]));

            const threads = readHiddenThreads();
            threadListEl.replaceChildren(...(threads.length ? threads.map(({ key, title }) => h('div', { className: 'bcui-item' }, [
                h('span', { title }, [h('a', { href: `https://forum.gamer.com.tw/C.php?${key}`, target: '_blank', style: 'color:inherit;', text: title })]),
                h('button', {
                    className: 'bcui-btn',
                    style: 'padding:1px 6px;',
                    text: '刪',
                    onClick: () => changeHiddenThreads(readHiddenThreads().filter(x => x.key !== key))
                })
            ])) : [h('div', { style: 'color:#888;font-size:12px;', text: '在文章列表按 ⊘ 隱藏的文章會列在這裡' })]));
        }

        function addBlacklistIds() {
            const list = readCustomBlackList();
            const invalid = [];
            let hitAuthor = false;
            for (const text of blAddInput.value.split(/[\s,，、;；]+/).filter(Boolean)) {
                const id = getUserIdFromHref(text);
                if (!/^\w+$/.test(id)) invalid.push(text);
                else if (!list.some(x => idOf(x) === id)) {
                    list.push({ id, enabled: true });
                    if (id.toLowerCase() === 'nowsugar') hitAuthor = true;
                }
            }
            changeBlacklist(list);
            // 不是帳號的留在輸入欄，讓使用者看到哪個沒加進去
            blAddInput.value = invalid.join(' ');
            if (invalid.length) blStatusEl.textContent = `沒加入：${invalid.join('、')}。請用帳號 ID（英數字）或小屋網址，不能用暱稱`;
            if (hitAuthor) checkAuthorEgg('nowsugar');
        }

        const paneBlacklist = h('div', { className: 'bcui-pane' }, [
            h('div', { className: 'bcui-card' }, [
                h('div', { className: 'bcui-title', text: '推 / 噓數顯示' }),
                h('div', { className: 'bcui-grid' }, [
                    checkbox('hide-gp', '隱藏推數', 'counts', 'hideGp'),
                    checkbox('hide-bp', '隱藏噓數', 'counts', 'hideBp')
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
                            refreshOfficialBlackList();
                        }
                    })
                ]),
                blStatusEl,
                checkbox('qbl-btn', '顯示快速遮蔽按鈕', 'blacklist', 'quickBlockBtn'),
                h('div', { className: 'bcui-row' }, [
                    blAddInput,
                    h('button', { className: 'bcui-btn primary', text: '加入', onClick: addBlacklistIds })
                ]),
                blListEl
            ]),
            h('div', { className: 'bcui-card' }, [
                h('div', { className: 'bcui-title', text: '隱藏的文章' }),
                threadListEl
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
                renderBlacklistTab();
            }
        }));

        const panel = h('div', { id: 'baha-cui-panel' }, [
            h('div', { className: 'bcui-header' }, [
                h('span', { text: `巴哈修正面板 v${GM_info.script.version}` }),
                h('button', { className: 'bcui-btn', text: '✕', onClick: () => togglePanel() })
            ]),
            h('div', { className: 'bcui-tabs' }, tabBtns),
            h('div', { className: 'bcui-body' }, [paneBlocks, paneBg, paneBlacklist])
        ]);

        document.body.appendChild(h('div', { id: ROOT_ID }, [panel]));

        function togglePanel() {
            if (!panel.classList.toggle('open')) return;
            // 其他分頁可能改過設定，打開時換成最新的
            config = loadConfig();
            cachedLocalImg = null;
            applySettings();
            renderPanel();
        }

        function renderPanel() {
            renders.forEach(fn => fn());
            renderBlacklistTab();
        }

        window.addEventListener('keydown', e => {
            if (e.altKey && e.code === 'KeyB') { // 不能用 key：Mac 的 Option+B 是「∫」
                e.preventDefault();
                togglePanel();
            }
        });

        // 上方選單是巴哈用 JS 後來才產生的，一出現就把入口放上去
        const addEntry = () => injectEntry(togglePanel);
        if (!addEntry()) {
            const navWatch = new MutationObserver(() => { if (addEntry()) navWatch.disconnect(); });
            navWatch.observe(document.body, { childList: true, subtree: true });
            setTimeout(() => navWatch.disconnect(), 15000); // 有些頁面沒有這排選單
        }

        function refreshOfficialBlackList() {
            return fetchOfficialBlackList().then(list => {
                if (list) {
                    officialBlackList = list;
                    applyBlacklistUpdate();
                }
                renderBlacklistTab();
                if (!list) blStatusEl.textContent = '同步失敗：請確認已登入巴哈';
            });
        }

        blCtl = {
            start() {
                blOn = true;
                const PAGE_SEL = 'section.c-section, .b-list__row, .search-result_article, [data-tippy-root], #gpbpList, .dynamic-reply__row';
                blObserver = new MutationObserver(mutations => {
                    let voters = false;
                    for (const m of mutations) {
                        if (m.addedNodes.length === 0) continue;
                        // 推/噓名單是彈窗開啟後才用 AJAX 填入，新增的節點本身比對不到，要看父層
                        if (m.target.closest('#gpbpList')) { voters = true; continue; }
                        const list = m.target.closest(REPLY_LIST_SEL);
                        if (list) { pendingContainers.add(list); continue; }
                        for (const node of m.addedNodes) {
                            if (node.nodeType !== 1) continue;
                            if (node.matches(REPLY_LIST_SEL)) { pendingContainers.add(node); continue; }
                            node.querySelectorAll(REPLY_LIST_SEL).forEach(c => pendingContainers.add(c));
                            if (node.matches(PAGE_SEL) || node.querySelector(PAGE_SEL)) pendingFilter = true;
                        }
                    }
                    if (voters) hideBlacklistedVoters(); // 同步處理，趕在畫面繪製前，不用等下一個 frame
                    if (pendingFilter || pendingContainers.size) scheduleBlacklistFlush();
                });
                blObserver.observe(document.body, { childList: true, subtree: true });

                // 在網頁上封鎖或解除封鎖時，馬上重抓官方名單
                blockWatch = new PerformanceObserver(list => {
                    if (list.getEntries().some(e => /\/friend_(new|add|del)\.php/.test(e.name))) refreshOfficialBlackList();
                });
                blockWatch.observe({ type: 'resource' });

                // 先用手上的名單立刻處理，舊了才在背景更新
                const cached = readOfficialCache();
                officialBlackList = cached.BlackList;
                applyBlacklistUpdate();
                if (isParsing()) whenParsed(applyBlacklistUpdate);
                if (Date.now() - cached.time > BL_TTL) refreshOfficialBlackList();
            },
            stop() {
                blOn = false;
                blObserver.disconnect();
                blockWatch.disconnect();
                document.querySelectorAll('.BLHidden, .BLReplyHidden').forEach(el => el.classList.remove('BLHidden', 'BLReplyHidden'));
                document.querySelectorAll('.bcui-qbl').forEach(el => el.remove());
                document.querySelectorAll('.bcui-qbl-cell').forEach(el => el.classList.remove('bcui-qbl-cell'));
                if (qblToastEl) { clearTimeout(qblToastTimer); qblToastEl.remove(); qblToastEl = null; }
            }
        };

        // --- 啟動各功能模組（彼此獨立，單一模組失敗不影響其他）---
        Mods.applyAll();
    }

    // 樣式在 document-start 就套上；<body> 一出現就啟動所有功能，不等整頁載完
    applyUserStyles();
    if (document.body) initUI();
    else {
        const bodyWatch = new MutationObserver(() => {
            if (!document.body) return;
            bodyWatch.disconnect();
            initUI();
        });
        bodyWatch.observe(document.documentElement, { childList: true });
    }
    whenParsed(tintOpaquePanels);
})();
