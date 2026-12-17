let oaActivePlayer = null;
// ==========================================
// 1. ТЕСТОВАЯ КОПИЯ: пользовательские данные Supabase отключены
// ==========================================
const supabaseClient = null;

let MY_ID = null, MY_PUBLIC_ID = null, MY_NAME = 'Гость', MY_PHOTO_URL = '';
let ACTIVE_BANNER_URL = '', ACTIVE_TITLE_DATA = null, ACTIVE_EFFECT_CSS = '', ACTIVE_BADGE_URL = '';
let currentFriendsTab = 'friends';

// Глобальные контроллеры для отмены запросов
const abortRegistry = new Map();
function makeAbort(key) {
    if (abortRegistry.has(key)) {
        try { abortRegistry.get(key).abort(); } catch {}
    }
    const ctrl = new AbortController();
    abortRegistry.set(key, ctrl);
    return ctrl;
}

function escapeHTML(str) {
    if (str == null) return '';
    return String(str).replace(/[&<>'"]/g, t => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[t] || t));
}

function safeUrl(url) {
    if (!url || typeof url !== 'string') return '';
    if (url.startsWith('/') && !url.startsWith('//')) return 'https://shikimori.io' + url;
    try {
        const u = new URL(url, location.origin);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
        // Shikimori API may return image links with the retired .one hostname.
        if (u.hostname === 'shikimori.one' || u.hostname.endsWith('.shikimori.one')) {
            u.hostname = u.hostname.replace(/shikimori\.one$/, 'shikimori.io');
        }
        return u.href;
    } catch { return ''; }
}

// Заглушка для битых/отсутствующих постеров
const PLACEHOLDER_POSTER = "data:image/svg+xml;charset=UTF-8,%3Csvg xmlns='http://www.w3.org/2000/svg' width='200' height='300' fill='%23222'%3E%3Crect width='200' height='300'/%3E%3Ctext x='50%25' y='50%25' fill='%23666' font-family='sans-serif' font-size='14' text-anchor='middle'%3EНет фото%3C/text%3E%3C/svg%3E";

window._previewCache = {};
function cachePreviewItem(item) {
    const key = 'p_' + Math.random().toString(36).slice(2, 10);
    window._previewCache[key] = item;
    return key;
}

// Очередь тостов
const toastQueue = [];
let toastActive = 0;
const TOAST_MAX = 3;

function showToast(msg) {
    if (toastActive >= TOAST_MAX) { toastQueue.push(msg); return; }
    toastActive++;
    const t = document.createElement('div');
    t.textContent = msg;
    t.style.cssText = `position:fixed;bottom:80px;left:50%;transform:translate(-50%,0);background:linear-gradient(135deg,#5b5bff,#7d7dff);color:#fff;padding:12px 22px;border-radius:24px;font-weight:700;font-size:14px;z-index:99999;box-shadow:0 8px 30px rgba(91,91,255,0.5);text-align:center;max-width:85vw;animation:toastIn 0.4s cubic-bezier(0.22,1,0.36,1);`;
    document.body.appendChild(t);
    setTimeout(() => {
        t.style.animation = 'toastOut 0.3s ease forwards';
        setTimeout(() => {
            t.remove();
            toastActive--;
            if (toastQueue.length) showToast(toastQueue.shift());
        }, 300);
    }, 2200);
}

function hidePreloader() {
    const p = document.getElementById('app-preloader');
    if (p) { p.classList.add('hidden'); setTimeout(() => p.remove(), 700); }
}

// ==========================================
// 1.1 АВТОРИЗАЦИЯ
// ==========================================
let authMode = 'login';

function switchAuthTab(mode) {
    authMode = mode;
    document.getElementById('tab-login').classList.toggle('active', mode === 'login');
    document.getElementById('tab-register').classList.toggle('active', mode === 'register');
    document.getElementById('form-login').style.display = mode === 'login' ? 'block' : 'none';
    document.getElementById('form-register').style.display = mode === 'register' ? 'block' : 'none';

    showAuthError('');
}

function showAuthError(msg) {
    const el = document.getElementById('authError');
    if (!el) return;
    if (!msg) { el.classList.remove('active'); el.textContent = ''; return; }
    el.textContent = msg;
    el.classList.add('active');
}

let oaTestAccount = null;
let oaTestAuthBusy = false;
const oaTestOrigin = 'https://onika-api-test.relaxdev.ru';

async function oaTestRequest(action, payload) {
    if (location.origin !== oaTestOrigin) throw new Error('Вход доступен только на тестовом домене RelaxDev');
    const options = {credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(15000)};
    if (payload !== undefined) {
        options.method = 'POST';
        options.headers = {'Content-Type': 'application/json', 'X-Onika-Test': '1'};
        options.body = JSON.stringify(payload);
    }
    const response = await fetch('/test-auth/' + action, options);
    if (action === 'me' && response.status === 401) return null;
    if (action === 'logout' && response.status === 204) return null;
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new Error(data?.error || `Тестовый вход недоступен (${response.status})`);
    if (typeof data?.id !== 'string' || typeof data.email !== 'string') throw new Error('Не удалось прочитать тестовую сессию');
    return data;
}

let oaTestProfile = null;
let oaTestProfileOperation = null;

const oaAvatarUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function oaValidAvatarRevision(revision) {
    return revision === null || (typeof revision === 'string' && oaAvatarUUID.test(revision));
}
function oaPaintAvatar(profile) {
    const image = document.getElementById('oa-avatar-image');
    const fallback = document.getElementById('oa-avatar-fallback');
    const revision = profile?.avatar_revision;
    fallback.textContent = Array.from(profile?.nickname || 'П')[0].toLocaleUpperCase('ru');
    document.getElementById('oa-avatar-remove').hidden = !revision;
    if (!revision) {
        image.onload = image.onerror = null;
        image.removeAttribute('src');
        image.hidden = true;
        fallback.hidden = false;
        return;
    }
    const url = '/test-auth/profile/avatar/image?v=' + encodeURIComponent(revision);
    if (image.getAttribute('src') === url) return;
    image.hidden = true;
    fallback.hidden = false;
    image.onload = () => { image.hidden = false; fallback.hidden = true; };
    image.onerror = () => { image.hidden = true; fallback.hidden = false; image.removeAttribute('src'); };
    image.src = url;
}

async function oaChangeAvatar(event, remove = false) {
    event.preventDefault();
    const account = oaTestAccount?.id;
    if (!account || !oaTestProfile || oaTestProfileOperation || location.origin !== oaTestOrigin) return;
    const form = document.getElementById('oa-avatar-form');
    const fieldset = form.querySelector('fieldset');
    const profileForm = document.getElementById('oa-profile-form');
    const input = form.elements.avatar_file;
    const status = document.getElementById('oa-avatar-status');
    const file = input.files[0];
    if (!remove && (!file || !file.size || file.size > 1024 * 1024)) {
        status.textContent = 'Выбери файл размером не больше 1 МБ.';
        return;
    }
    const operation = oaTestProfileOperation = new AbortController();
    fieldset.disabled = profileForm.elements.save_profile.disabled = true;
    status.textContent = remove ? 'Удаление…' : 'Загрузка фото…';
    try {
        const payload = { action:remove ? 'remove' : 'upload' };
        if (!remove) {
            // Encode in small chunks to avoid passing a large array as function arguments.
            const bytes = new Uint8Array(await file.arrayBuffer());
            const chunks = [];
            for (let p = 0; p < bytes.length; p += 8192) chunks.push(String.fromCharCode(...bytes.subarray(p,p+8192)));
            payload.data = btoa(chunks.join(''));
        }
        if (oaTestProfileOperation !== operation) return;
        const res = await fetch('/test-auth/profile/avatar',{
            method:'POST', credentials:'same-origin', cache:'no-store',
            signal:AbortSignal.any([operation.signal,AbortSignal.timeout(20000)]),
            headers:{'Content-Type':'application/json','X-Onika-Test':'1','X-Onika-Profile-Account':account},
            body:JSON.stringify(payload)
        });
        const data = await res.json().catch(() => null);
        if (oaTestProfileOperation !== operation) return;
        if (!res.ok) {
            if (res.status === 401) void initAuth();
            throw new Error(data?.error || `Не удалось изменить аватар (${res.status}).`);
        }
        if (data?.account !== account || !oaValidAvatarRevision(data.avatar_revision)) throw new Error('Не удалось подтвердить изменение. Обнови страницу.');
        oaTestProfile = { ...oaTestProfile, avatar_revision:data.avatar_revision };
        oaPaintAvatar(oaTestProfile);
        input.value = '';
        status.textContent = remove ? 'Аватар удалён.' : 'Аватар сохранён.';
    } catch (error) {
        if (oaTestProfileOperation !== operation) return;
        status.textContent = error.name === 'TimeoutError' || error instanceof TypeError ? 'Нет ответа от сервера. Обнови страницу, чтобы проверить результат.' : error.message;
    } finally {
        if (oaTestProfileOperation === operation) {
            oaTestProfileOperation = null;
            fieldset.disabled = profileForm.elements.save_profile.disabled = false;
        }
    }
}

function oaResetTestProfile() {
    oaTestProfileOperation?.abort();
    oaTestProfileOperation = null;
    oaTestProfile = null;
    const avatarForm = document.getElementById('oa-avatar-form');
    avatarForm.reset();
    avatarForm.hidden = true;
    avatarForm.querySelector('fieldset').disabled = false;
    setElText('oa-avatar-status', '');
    oaPaintAvatar(null);
    const form = document.getElementById('oa-profile-form');
    form.reset();
    form.hidden = true;
    form.elements.save_profile.disabled = form.elements.nickname.disabled = form.elements.show_continue.disabled = false;
    document.getElementById('oa-profile-retry').hidden = true;
    setElText('oa-profile-status', '');
    setElText('oa-profile-email', '');
    setElText('oa-profile-name', 'Профиль');
}

function oaPaintTestProfile(profile) {
    const form = document.getElementById('oa-profile-form');
    form.elements.nickname.value = profile.nickname;
    form.elements.show_continue.checked = profile.show_continue;
    setElText('oa-profile-name', profile.nickname || 'Профиль');
    form.hidden = false;
    document.getElementById('oa-avatar-form').hidden = false;
    oaPaintAvatar(profile);
    oaRenderTestAccount();
    oaRenderContinueHome();
}

async function oaProfileRequest(account, payload, operation) {
    if (location.origin !== oaTestOrigin) throw new Error('Профиль доступен только на тестовом домене.');
    const options = {credentials:'same-origin', cache:'no-store', signal:AbortSignal.any([operation.signal, AbortSignal.timeout(10000)])};
    if (payload !== undefined) Object.assign(options, {method:'POST', headers:{
        'Content-Type':'application/json', 'X-Onika-Test':'1','X-Onika-Profile-Account':account
    }, body:JSON.stringify(payload)});
    const response = await fetch('/test-auth/profile', options);
    const data = await response.json().catch(() => null);
    if (!response.ok) {
        if (response.status === 401) void initAuth();
        throw new Error(data?.error || `Не удалось открыть профиль (${response.status}).`);
    }
    if (data?.account !== account || typeof data.nickname !== 'string' || typeof data.show_continue !== 'boolean' || !oaValidAvatarRevision(data.avatar_revision)) {
        void initAuth();
        throw new Error('Не удалось подтвердить аккаунт. Обнови страницу.');
    }
    return data;
}

async function oaLoadTestProfile() {
    const account = oaTestAccount?.id;
    if (!account || oaTestProfile || oaTestProfileOperation) return;
    const operation = oaTestProfileOperation = new AbortController();
    const status = document.getElementById('oa-profile-status');
    const retry = document.getElementById('oa-profile-retry');
    retry.hidden = true;
    status.textContent = 'Загрузка профиля…';
    try {
        const profile = await oaProfileRequest(account, undefined, operation);
        if (oaTestProfileOperation !== operation) return;
        oaTestProfile = profile;
        oaPaintTestProfile(profile);
        status.textContent = '';
    } catch (error) {
        if (oaTestProfileOperation !== operation) return;
        status.textContent = error instanceof TypeError || error.name === 'TimeoutError' ? 'Не удалось связаться с сервером.' : error.message;
        retry.hidden = false;
    } finally {
        if (oaTestProfileOperation === operation) oaTestProfileOperation = null;
    }
}

async function oaSaveTestProfile(event) {
    event.preventDefault();
    const account = oaTestAccount?.id;
    if (!account || !oaTestProfile || oaTestProfileOperation) return;
    const form = event.currentTarget;
    const input = form.elements.nickname;
    const toggle = form.elements.show_continue;
    const save = form.elements.save_profile;
    const payload = {nickname:input.value,show_continue:toggle.checked};
    const status = document.getElementById('oa-profile-status');
    const operation = oaTestProfileOperation = new AbortController();
    const avatarFields = document.querySelector('#oa-avatar-form fieldset');
    avatarFields.disabled = save.disabled = input.disabled = toggle.disabled = true;
    status.textContent = 'Сохранение…';
    try {
        const profile = await oaProfileRequest(account, payload, operation);
        if (oaTestProfileOperation !== operation) return;
        oaTestProfile = profile;
        oaPaintTestProfile(profile);
        status.textContent = 'Изменения сохранены.';
    } catch (error) {
        if (oaTestProfileOperation !== operation) return;
        status.textContent = error instanceof TypeError || error.name === 'TimeoutError' ? 'Не удалось связаться с сервером. Попробуй ещё раз.' : error.message;
    } finally {
        if (oaTestProfileOperation === operation) {
            oaTestProfileOperation = null;
            avatarFields.disabled = save.disabled = input.disabled = toggle.disabled = false;
        }
    }
}

function oaOpenTestProfile() {
    hideAuthScreen();
    switchTab('profile');
}

let oaInventoryOperation = null;

let oaShopOperation = null;

function oaPaintBadgeShop(shop) {
    const section = document.getElementById('oa-badge-shop');
    section.hidden = !shop;
    const button = document.getElementById('oa-badge-shop-buy');
    button.disabled = !shop || !!oaShopOperation || shop.owned || BigInt(shop.balance) < 100n;
    button.textContent = shop?.owned ? 'Уже куплено' : 'Купить за 100 монет';
    document.getElementById('oa-badge-shop-balance').textContent = shop ? `Баланс: ${shop.balance} монет` : '';
    if (!shop) document.getElementById('oa-badge-shop-status').textContent = '';
}

async function oaBuyTestBadge() {
    const account = oaTestAccount?.id;
    const detail = document.getElementById('oa-test-inventory');
    const status = document.getElementById('oa-badge-shop-status');
    const button = document.getElementById('oa-badge-shop-buy');
    if (!account || location.origin !== oaTestOrigin || !detail.open || oaShopOperation || button.disabled) return;
    const operation = oaShopOperation = new AbortController();
    const current = () => oaShopOperation === operation && oaTestAccount?.id === account && detail.open;
    let message = '';
    button.disabled = true;
    status.textContent = 'Покупка…';
    try {
        const response = await fetch('/test-auth/inventory/buy', {
            method: 'POST', credentials: 'same-origin', cache: 'no-store',
            headers: {'Content-Type': 'application/json', 'X-Onika-Test': '1', 'X-Onika-Shop-Account': account},
            body: JSON.stringify({item: 'shop_onika_star'}),
            signal: AbortSignal.any([operation.signal, AbortSignal.timeout(12000)])
        });
        const data = await response.json().catch(() => null);
        if (!current()) return;
        if (response.status === 401 || response.status === 409) {
            void initAuth();
            message = 'Войди снова, чтобы купить значок.';
        } else if (response.ok && data?.result === 'purchased') {
            message = 'Значок «Звезда Onika» добавлен в инвентарь.';
        } else if (response.ok && data?.result === 'already_owned') {
            message = 'Значок уже есть в инвентаре.';
        } else if (response.ok && data?.result === 'not_enough') {
            message = 'Не хватает монет.';
        } else {
            message = 'Не удалось подтвердить покупку. Проверь список предметов и баланс.';
        }
    } catch {
        message = 'Не удалось подтвердить покупку. Проверь список предметов и баланс.';
    } finally {
        if (current()) {
            oaShopOperation = null;
            await oaLoadTestInventory();
            if (oaTestAccount?.id === account && detail.open && !oaShopOperation && !document.getElementById('oa-badge-shop').hidden) {
                status.textContent = message;
            }
        }
    }
}

function oaClearInventory() {
    oaShopOperation?.abort();
    oaShopOperation = null;
    oaPaintBadgeShop(null);
    oaInventoryOperation?.abort();
    oaInventoryOperation = null;
    document.getElementById('oa-inventory-items').replaceChildren();
    document.getElementById('oa-inventory-status').textContent = '';
    const reward = document.getElementById('oa-inventory-next');
    reward.textContent = '';
    reward.hidden = true;
    document.getElementById('oa-inventory-retry').hidden = true;
}

function oaResetTestInventory() {
    oaClearInventory();
    document.getElementById('oa-test-inventory').open = false;
}

function oaBadgeImage(value) {
    if (typeof value !== 'string' || value.length > 2048) return null;
    let url;
    try { url = new URL(value); } catch { return null; }
    if (!['https://relaxdev.ru', 'https://cdn.relaxdev.ru'].includes(url.origin) || url.username || url.password) return null;
    const img = document.createElement('img');
    img.className = 'oa-badge-image';
    img.alt = '';
    img.width = img.height = 40;
    img.decoding = 'async';
    img.loading = 'lazy';
    img.referrerPolicy = 'no-referrer';
    img.addEventListener('error', () => img.remove(), { once: true });
    img.src = url.href;
    return img;
}

async function oaLoadTestInventory() {
    const account = oaTestAccount?.id;
    if (!account || location.origin !== oaTestOrigin || !document.getElementById('oa-test-inventory').open) return;
    oaClearInventory();
    const operation = oaInventoryOperation = new AbortController();
    const status = document.getElementById('oa-inventory-status');
    const isCurrent = () => oaInventoryOperation === operation && oaTestAccount?.id === account && document.getElementById('oa-test-inventory').open;
    status.textContent = 'Загрузка инвентаря…';
    try {
        const response = await fetch('/test-auth/inventory', {
            credentials: 'same-origin', cache: 'no-store',
            signal: AbortSignal.any([operation.signal, AbortSignal.timeout(10000)])
        });
        const data = await response.json().catch(() => null);
        if (!isCurrent()) return;
        if (response.status === 401 || (response.ok && typeof data?.account === 'string' && data.account !== account)) {
            void initAuth();
            throw new Error('Сессия закончилась или аккаунт сменился. Войди снова.');
        }
        const next = data?.next_reward;
        const validNext = next === null || (Number.isInteger(next?.level) && next.level >= 2 && next.level <= 999 && typeof next.name === 'string');
        if (!response.ok || data?.account !== account || !Array.isArray(data.items) || data.items.length > 200 || !validNext ||
            !data.items.every(item => typeof item?.name === 'string') || typeof data.more !== 'boolean') {
            throw new Error('Не удалось загрузить инвентарь.');
        }
        const items = data.items.map(item => {
            const li = document.createElement('li');
            const picture = oaBadgeImage(item.image_url);
            if (picture) li.append(picture);
            li.append(document.createTextNode(item.name));
            return li;
        });
        document.getElementById('oa-inventory-items').replaceChildren(...items);
        status.textContent = !items.length ? 'Здесь будут появляться награды за уровни.' :
            (data.more ? 'Показаны последние 200 предметов.' : 'Предметов: ' + items.length);
        const shop = data.shop;
        oaPaintBadgeShop(shop && typeof shop.balance === 'string' && /^[0-9]{1,19}$/.test(shop.balance) && typeof shop.owned === 'boolean' ? shop : null);
        const reward = document.getElementById('oa-inventory-next');
        reward.textContent = next ? `Следующая награда — на ${next.level}-м уровне: ${next.name}.` : 'Все награды за уровни собраны.';
        const preview = oaBadgeImage(next?.image_url);
        if (preview) reward.prepend(preview);
        reward.hidden = false;
    } catch (error) {
        if (!isCurrent()) return;
        status.textContent = error.name === 'TimeoutError' || error instanceof TypeError ? 'Не удалось связаться с сервером.' : error.message;
        document.getElementById('oa-inventory-retry').hidden = false;
    } finally {
        if (oaInventoryOperation === operation) oaInventoryOperation = null;
    }
}

function oaToggleTestInventory(section) {
    if (section.open) void oaLoadTestInventory();
    else oaClearInventory();
}

function oaSetTestAccount(account) {
    const changed = (oaTestAccount?.id ?? null) !== (account?.id ?? null);
    if (changed) {
        const wasWatching = document.getElementById('screen-watch')?.classList.contains('active');
        if (wasWatching) disposeAniLibertyPlayer();
        oaTestAccount = account;
        oaResetTestProfile();
        oaResetTestInventory();
        oaTestXPReset();
        oaResetProgressSync(account);
        oaPullProgress(true);
        closeStatusSheet();
        const grid = document.getElementById('my-grid');
        grid.oaMyListRequest = null;
        grid.replaceChildren();
        grid.removeAttribute('aria-busy');
        currentMyListFilter = 'all';
        document.querySelectorAll('.my-list-tab').forEach((tab, i) => tab.classList.toggle('active', i === 0));
        const historyGrid = document.getElementById('history-grid');
        historyGrid.oaHistoryRequest = null;
        historyGrid.replaceChildren();
        historyGrid.removeAttribute('aria-busy');
        const playerHistory = document.getElementById('oa-player-history');
        playerHistory.replaceChildren();
        playerHistory.hidden = true;
        document.getElementById('oa-episodes-history')?.remove();
        if (wasWatching || document.querySelector('#screen-my.active, #screen-history.active, #screen-achievements.active, #screen-test-profile.active')) {
            switchTab('home');
        } else {
            oaRenderContinueHome();
            if (document.getElementById('screen-episodes')?.classList.contains('active')) renderEpisodesSelection();
        }
        const button = document.querySelector('.oa-detail-save');
        if (button) {
            oaPaintListButton(button, null);
            if (document.getElementById('screen-detail')?.classList.contains('active')) void oaLoadListButton(button);
        }
    }
    oaRenderTestAccount();
    if (oaTestAccount) void oaLoadTestProfile();
}

function oaRenderTestAccount() {
    const signedIn = Boolean(oaTestAccount);
    document.getElementById('oa-test-auth-forms').hidden = signedIn;
    document.getElementById('oa-test-account').hidden = !signedIn;
    document.getElementById('oa-test-email').textContent = oaTestAccount?.email || '';
    setElText('oa-profile-email', oaTestAccount?.email || '');
    document.getElementById('oa-test-login-label').textContent = signedIn ? 'Тестовый аккаунт' : 'Войти';
    document.getElementById('oa-guest-login').ariaLabel = signedIn ? 'Тестовый аккаунт' : 'Войти или зарегистрироваться';
}

async function oaTestAuthAction(action) {
    if (oaTestAuthBusy) return;
    const prefix = action === 'register' ? 'reg' : 'login';
    const email = document.getElementById(prefix + '-email');
    const password = document.getElementById(prefix + '-password');
    const invite = document.getElementById('reg-invite');
    if (action !== 'logout') {
        if (!email.value.trim() || !email.validity.valid) { showAuthError('Введи тестовый email'); return; }
        if (password.value.length < 12) { showAuthError('Введи пароль от 12 символов'); return; }
        if (action === 'register' && !invite.value) { showAuthError('Введи код приглашения'); return; }
    }
    const payload = action === 'logout' ? {} : {email: email.value.trim(), password: password.value};
    if (action === 'register') payload.invite = invite.value;
    ++oaTestCheckId;
    oaTestAuthBusy = true;
    const btn = document.getElementById(({login:'login-btn',register:'register-btn',logout:'oa-test-logout'})[action]);
    btn.disabled = true;
    showAuthError('');
    try {
        oaSetTestAccount(await oaTestRequest(action, payload));
        password.value = '';
        invite.value = '';
        if (!oaTestAccount) switchAuthTab('login');
        else btn.disabled = false;
        if (document.getElementById('authScreen').classList.contains('active')) {
            (oaTestAccount ? document.getElementById('oa-test-logout') : document.getElementById('login-email')).focus();
        }
        if (!oaTestAccount) showToast('Ты вышел из тестового аккаунта');
    } catch (error) {
        showAuthError(error.name === 'TypeError' || error.name === 'TimeoutError' ? 'Не удалось связаться с тестовым сервером' : error.message);
    } finally {
        btn.disabled = false;
        oaTestAuthBusy = false;
    }
}
function handleLogin() { return oaTestAuthAction('login'); }
function handleRegister() { return oaTestAuthAction('register'); }

const OA_LOGIN_REQUIRED = 'Войди в тестовый аккаунт, чтобы открыть профиль, список, историю и XP';
const OA_PRIVATE_TABS = new Set(['profile', 'my', 'friends', 'friend-profile', 'history', 'shop', 'settings', 'preview', 'achievements']);
let oaAuthReturnFocus = null;

function showAuthScreen(message = '') {
    const dialog = document.getElementById('authScreen');
    if (!dialog || dialog.classList.contains('active') || MY_ID) return;
    oaAuthReturnFocus = document.activeElement;
    document.getElementById('authPrompt').textContent = message || 'Тестовый вход RelaxDev. Используй только тестовые данные.';
    document.querySelectorAll('.screen, .bottom-nav').forEach(node => { node.inert = true; });
    dialog.classList.add('active');
    const first = oaTestAccount ? document.getElementById('oa-test-logout') :
        document.getElementById(authMode === 'register' ? 'reg-email' : 'login-email');
    first?.focus({preventScroll:true});
    if (!oaTestAuthBusy) void initAuth();
}
function hideAuthScreen() {
    const dialog = document.getElementById('authScreen');
    if (!dialog?.classList.contains('active')) return;
    if (dialog.contains(document.activeElement)) document.activeElement.blur();
    dialog.classList.remove('active');
    document.querySelectorAll('.screen, .bottom-nav').forEach(node => { node.inert = false; });
    if (oaAuthReturnFocus?.isConnected) oaAuthReturnFocus.focus({preventScroll:true});
    oaAuthReturnFocus = null;
}
function oaRequireAccount() {
    if (MY_ID) return true;
    showAuthScreen(OA_LOGIN_REQUIRED);
    return false;
}
document.addEventListener('keydown', event => {
    const dialog = document.getElementById('authScreen');
    if (!dialog?.classList.contains('active')) return;
    event.stopPropagation();
    if (event.key === 'Escape') { event.preventDefault(); hideAuthScreen(); }
    if (event.key === 'Tab') {
        const controls = [...dialog.querySelectorAll('button:not(:disabled), input:not(:disabled)')]
            .filter(el => el.getClientRects().length);
        const index = controls.indexOf(document.activeElement);
        if (index < 0 || (event.shiftKey ? index === 0 : index === controls.length - 1)) {
            event.preventDefault();
            controls[event.shiftKey ? controls.length - 1 : 0]?.focus();
        }
    }
}, true);

let oaTestCheckId = 0;
async function initAuth() {
    const id = ++oaTestCheckId;
    try {
        const account = await oaTestRequest('me');
        if (id !== oaTestCheckId || oaTestAuthBusy) return;
        oaSetTestAccount(account);
        oaPullProgress();
    } catch { /* Не мешаем загрузке каталога при сбое тестового входа. */ }
}
function signOut() { return oaTestAuthAction('logout'); }

// ==========================================
// 2. SKELETONS + RIPPLE
// ==========================================
const Skeletons = {
    cards(count = 6) {
        let h = '';
        for (let i = 0; i < count; i++) h += `<div class="skeleton-card"><div class="skeleton skeleton-poster"></div><div class="skeleton-card-title"></div></div>`;
        return h;
    },
    friends(count = 3) {
        let h = '';
        for (let i = 0; i < count; i++) h += `<div class="skeleton-friend"><div class="skeleton skeleton-circle"></div><div class="skeleton-friend-info"><div class="skeleton skeleton-text"></div><div class="skeleton skeleton-text short"></div></div></div>`;
        return h;
    },
    shopItems(count = 4) {
        let h = '';
        for (let i = 0; i < count; i++) h += `<div class="skeleton-shop-item"><div class="skeleton skeleton-shop-img"></div><div class="skeleton-shop-info"><div class="skeleton skeleton-text"></div><div class="skeleton skeleton-text short"></div></div></div>`;
        return h;
    }
};

document.addEventListener('pointerdown', function (e) {
    const btn = e.target.closest('.ripple-btn, .btn-primary, .filter-btn, .genre-pill, .my-list-tab, .tab-btn');
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const size = Math.max(rect.width, rect.height);
    const ripple = document.createElement('span');
    ripple.className = 'ripple';
    ripple.style.width = ripple.style.height = size + 'px';
    ripple.style.left = (e.clientX - rect.left - size / 2) + 'px';
    ripple.style.top = (e.clientY - rect.top - size / 2) + 'px';
    if (!btn.classList.contains('ripple-btn')) btn.classList.add('ripple-btn');
    btn.appendChild(ripple);
    setTimeout(() => ripple.remove(), 650);
}, { passive: true });

// ==========================================
// 3. API
// ==========================================
const BACKEND_URL = 'https://onika-api-test.relaxdev.ru';
const SHIKIMORI_API_URL = 'https://shikimori.io/api';

// Images are fetched through the public RelaxDev API, not from the database in the browser.
const CUSTOM_ANIME_IMAGES = new Map();
let customAnimeImagesPromise = null;
async function loadCustomAnimeImages(ids) {
    const missing = [...new Set((ids || []).map(value => Number(String(value).replace(/^shikimori_/, ''))))]
        .filter(id => Number.isSafeInteger(id) && id > 0 && !CUSTOM_ANIME_IMAGES.has(String(id)));
    const pending = [];
    for (let offset = 0; offset < missing.length; offset += 80) {
        const batch = missing.slice(offset, offset + 80);
        pending.push((async () => {
            const endpoint = document.querySelector('meta[name="oa-images-api"]')?.content || '/api/anime-catalog';
            const url = new URL(endpoint, BACKEND_URL);
            url.searchParams.set('ids', batch.join(','));
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 4000);
            const imageUrl = value => {
                if (typeof value !== 'string' || !value.trim()) return '';
                try { const image = new URL(value, url); return /^https?:$/.test(image.protocol) ? image.href : ''; } catch (_) { return ''; }
            };
            try {
                const response = await fetch(url, {signal:controller.signal});
                if (!response.ok) throw new Error(`HTTP ${response.status}`);
                const body = await response.json();
                const data = body?.data ?? body;
                const rows = [data?.anime_imeges, data?.items, data?.animes, data?.results, data].find(Array.isArray);
                if (!rows) return;
                const expected = new Set(batch.map(String));
                for (const row of rows) {
                    const id = String(row?.shikimori_id ?? row?.shikimoriId ?? row?.id ?? '').replace(/^shikimori_/, '');
                    if (!expected.has(id)) continue;
                    const images = row.anime_imeges ?? row;
                    const poster_url = imageUrl(images.poster_url ?? images.poster);
                    const banner_url = imageUrl(images.banner_url ?? images.banner);
                    if (poster_url || banner_url) CUSTOM_ANIME_IMAGES.set(id, {poster_url,banner_url});
                }
                for (const id of expected) if (!CUSTOM_ANIME_IMAGES.has(id)) CUSTOM_ANIME_IMAGES.set(id,null);
            } catch (error) { console.warn('Изображения RelaxDev:', error); }
            finally { clearTimeout(timer); }
        })());
    }
    await Promise.all(pending);
}
function applyCustomAnimeImages(anime) {
    if (!anime) return anime;
    const id = String(anime.shikimoriId || anime.rawId || String(anime.id || '').replace(/^shikimori_/, ''));
    const custom = CUSTOM_ANIME_IMAGES.get(id);
    if (!custom) return anime;
    if (custom.poster_url) {
        anime.poster = custom.poster_url;
        anime.images = anime.images || { jpg: {}, webp: {} };
        anime.images.jpg = { ...(anime.images.jpg || {}), image_url: custom.poster_url };
        anime.images.webp = { ...(anime.images.webp || {}), image_url: custom.poster_url };
        anime.posterCandidates = [custom.poster_url, ...(anime.posterCandidates || []).filter(x => x !== custom.poster_url)];
    }
    if (custom.banner_url) {
        // Keep poster and wide hero/banner image separate: consumers can select the right field.
        anime.banner = custom.banner_url;
        anime.banner_url = custom.banner_url;
    }
    return anime;
}
async function applyCustomAnimeImagesBatch(items) {
    await loadCustomAnimeImages((items || []).map(x => x?.shikimoriId || x?.rawId || x?.id));
    return (items || []).map(applyCustomAnimeImages);
}


const OA_SHIKI_KINDS = new Set(['tv', 'movie', 'ona']);
const OA_SHIKI_AGES = new Map([
    ['g', '0+'], ['pg', '6+'], ['pg_13', '12+'], ['r', '16+'], ['r_plus', '18+']
]);
function oaShikiCode(value) { return typeof value === 'string' ? value.trim().toLowerCase() : ''; }
function oaShikiRating(row) {
    for (const raw of [row?.contentRating, row?.age_rating, row?.content_rating, row?.rating_code, row?.rating]) {
        const code = oaShikiCode(raw).replace(/-/g, '_');
        if (OA_SHIKI_AGES.has(code) || code === 'rx' || code === 'none') return code;
    }
    return '';
}
function oaShikiHasHentai(row) {
    return oaShikiRating(row) === 'rx' || (Array.isArray(row?.genres) && row.genres.some(genre =>
        [genre?.id, genre?.name, genre?.russian, genre].some(value =>
            ['12', 'hentai', 'хентай'].includes(String(value ?? '').trim().toLowerCase()))));
}
function oaShikiListed(row) {
    return OA_SHIKI_KINDS.has(oaShikiCode(row?.kind)) && !oaShikiHasHentai(row);
}
function oaAgeBadge(anime, position = '') {
    const age = OA_SHIKI_AGES.get(oaShikiRating(anime));
    return age ? `<span class="oa-age${position ? ' oa-age--' + position : ''}" aria-label="Возрастная метка ${age}">${age}</span>` : '';
}
const API_Shikimori = {
    async _fetchJson(url, signal) {
        const response = await fetch(url, {
            signal,
            headers: { Accept: 'application/json', 'User-Agent': 'OnikaAnime/1.0' }
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}: ${url}`);
        return response.json();
    },
    async request(path, signal) {
        const cleanPath = String(path || '').replace(/^\/+/, '');
        const directUrl = `${SHIKIMORI_API_URL}/${cleanPath}`;
        try {
            // Сначала используем RelaxDev: там работает серверный кэш Shikimori.
            const backendUrl = `${BACKEND_URL}/api/catalog?path=${encodeURIComponent('/' + cleanPath)}`;
            return await this._fetchJson(backendUrl, signal);
        } catch (backendError) {
            if (signal?.aborted) throw backendError;
            console.warn('Backend request failed; trying Shikimori directly:', backendError);
            return this._fetchJson(directUrl, signal);
        }
    },
    async get(id, signal) {
        const sid = encodeURIComponent(id);
        try {
            // Детали также сначала берём из серверного кэша RelaxDev.
            const row = await this._fetchJson(`${BACKEND_URL}/api/anime/${sid}`, signal);
            return {
                id: row.shikimori_id,
                name: row.title_en,
                russian: row.title_ru,
                description: row.description,
                score: row.rating,
                rates_scores_stats: row.rates_scores_stats,
                rates_count: row.rates_count ?? row.rating_votes,
                episodes: row.episodes,
                aired_on: row.release_year ? `${row.release_year}-01-01` : null,
                status: row.status,
                kind: row.kind,
                contentRating: oaShikiRating(row),
                genres: (row.genres || []).map(genre => typeof genre === 'string' ? { name: genre, russian: genre } : genre),
                image: { original: row.poster_path },
                __cachedScreenshots: row.screenshots || []
            };
        } catch (backendError) {
            if (signal?.aborted) throw backendError;
            console.warn('Backend detail request failed; trying Shikimori directly:', backendError);
            return this._fetchJson(`${SHIKIMORI_API_URL}/animes/${sid}`, signal);
        }
    },
    async list(params, signal) {
        const query = new URLSearchParams(params);
        query.set('kind', [...OA_SHIKI_KINDS].join(','));
        query.set('rating', '!rx');
        query.set('genre', [query.get('genre'), '!12'].filter(Boolean).join(','));
        const body = await this.request(`/animes?${query}`, signal);
        if (!Array.isArray(body)) throw new Error('Unexpected Shikimori list response');
        const eligible = body.filter(oaShikiListed);
        const ids = [...new Set(eligible.map(row => String(row.id)).filter(id => /^[1-9]\d*$/.test(id)))];
        if (!ids.length) return eligible;
        const metadata = await this.listMetadata(ids, signal);
        return eligible.map(row => {
            const extra = metadata.get(String(row.id));
            return extra ? { ...row, poster: extra.poster || row.poster, contentRating: oaShikiRating(extra) || oaShikiRating(row),
                genres: extra.genres?.length ? extra.genres : row.genres } : row;
        }).filter(oaShikiListed);
    },
    async listMetadata(ids, signal) {
        const controller = new AbortController();
        if (signal?.aborted) throw signal.reason;
        const abort = () => controller.abort(signal.reason);
        signal?.addEventListener('abort', abort, { once: true });
        const timer = setTimeout(() => controller.abort(), 2200);
        try {
            const response = await fetch(`${SHIKIMORI_API_URL}/graphql`, {
                method: 'POST', signal: controller.signal,
                headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
                body: JSON.stringify({ query: 'query ($ids: String!, $limit: Int!) { animes(ids: $ids, limit: $limit) { id rating genres { id name russian } poster { mainUrl originalUrl } } }',
                    variables: { ids: ids.join(','), limit: ids.length } })
            });
            if (!response.ok) return new Map();
            const body = await response.json();
            const rows = body?.data?.animes;
            return new Map(Array.isArray(rows) ? rows.map(row => [String(row.id), row]) : []);
        } catch (error) {
            if (signal?.aborted) throw error;
            return new Map();
        } finally {
            clearTimeout(timer);
            signal?.removeEventListener('abort', abort);
        }
    },
    async find(title, signal) {
        const q = String(title || '').trim();
        if (!q) return null;
        const list = await this.list({ search: q, limit: 1 }, signal);
        return Array.isArray(list) ? (list[0] || null) : null;
    }
};

function cleanAnimeDescription(value) {
    value = String(value ?? '')
        .replace(/\[\/?(?:anime|manga|ranobe|character|person|club|user|url|b|i|u|s|quote|spoiler|size|color)(?:=[^\]\r\n]*)?\]/gi, '')
        .replace(/[\t ]*\[([^\[\]\r\n]+)\]/g, (match, label) => /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u.test(label) && !/[\p{Script=Cyrillic}\p{Script=Latin}]/u.test(label) ? '' : match);
    return String(value || 'Описание отсутствует.')
        .replace(/\\[\\[[^\\]]*\\]\\]/g, '').replace(/<[^>]*>/g, '').trim() || 'Описание отсутствует.';
}
function getAnimeRatingVotes(anime) {
    const count = Number(anime.rates_count);
    if (Number.isSafeInteger(count) && count > 0) return count;
    return (Array.isArray(anime.rates_scores_stats) ? anime.rates_scores_stats : [])
        .reduce((total, row) => {
            const votes = Number(row?.value);
            return total + (Number.isSafeInteger(votes) && votes > 0 ? votes : 0);
        }, 0);
}

function formatAnimeRatingVotes(count) {
    return new Intl.NumberFormat('ru-RU').format(count) + ' ' +
        ({one:'оценка', few:'оценки', many:'оценок', other:'оценок'})[new Intl.PluralRules('ru-RU').select(count)];
}

async function loadDetailRatingVotes(anime, label) {
    const id = getAnimeShikimoriId(anime);
    if (!label || !id || anime.ratingVotes > 0) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
        const details = await API_Shikimori._fetchJson(`${SHIKIMORI_API_URL}/animes/${id}`, controller.signal);
        const count = getAnimeRatingVotes(details);
        if (count > 0) {
            anime.ratingVotes = count;
            label.textContent = formatAnimeRatingVotes(count);
            label.hidden = false;
        }
    } catch (error) {
        if (error?.name !== 'AbortError') console.warn('Rating count unavailable:', error);
    } finally {
        clearTimeout(timeout);
    }
}

function oaPosterCandidates(poster, legacy) {
    return [...new Set([poster?.mainUrl, poster?.originalUrl, legacy?.original, legacy?.preview, legacy?.x96]
        .map(safeUrl).filter(url => url && !/(?:^|\/)(?:404|missing|no[-_]?(?:image|poster)|placeholder)(?:[._/-]|$)/i.test(new URL(url).pathname)))];
}

function oaPosterFallbackAttr(anime, current) {
    const candidates = anime.posterCandidates || anime.images?.jpg?.alternatives || [];
    return `data-poster-fallback="${escapeHTML(JSON.stringify([...new Set(candidates.map(safeUrl).filter(url => url && url !== current))]))}"`;
}

function oaUseNextPoster(image) {
    const candidates = JSON.parse(image.dataset.posterFallback || '[]');
    const next = candidates.shift() || PLACEHOLDER_POSTER;
    image.dataset.posterFallback = JSON.stringify(candidates);
    if (image.getAttribute('src') !== next) image.src = next;
}

function normalizeAnime(shiki, _unused = null, screenshots = []) {
    if (!shiki) return null;
    const titleRaw = shiki.name || 'Без названия';
    const titleRu = shiki.russian || titleRaw;
    const posterCandidates = oaPosterCandidates(shiki.poster, shiki.image);
    const poster = posterCandidates[0] || '';
    const rawId = shiki.id;
    if (!rawId) return null;
    const year = shiki.aired_on ? String(shiki.aired_on).slice(0, 4) : '--';
    const ratingVotes = getAnimeRatingVotes(shiki);
    return {
        id: `shikimori_${rawId}`, rawId, shikimoriId: rawId,
        mal_id: shiki.mal_id || null, idMal: shiki.mal_id || null,
        title_ru: titleRu, title_raw: titleRaw, title: titleRu, year,
        premiereDate: shiki.aired_on || shiki.aired?.from || shiki.start_date || null,
        trailerUrl: shiki.trailer?.url || shiki.trailer_url || null,
        episodes: shiki.episodes || '?',
        images: { jpg: { image_url: poster, alternatives: posterCandidates.slice(1) }, webp: { image_url: poster, alternatives: posterCandidates.slice(1) } }, poster, posterCandidates, banner: '',
        description: cleanAnimeDescription(shiki.description),
        screenshots: (screenshots || []).map(x => typeof x === 'string' ? x : (x?.original || x?.preview)).filter(Boolean),
        genres: (shiki.genres || []).map(g => g?.russian || g?.name).filter(Boolean),
        score: shiki.score || 0, ratingVotes, status: shiki.status || '',
        kind: oaShikiCode(shiki.kind), contentRating: oaShikiRating(shiki), trailerId: null,
        nextEpisodeAt: shiki.next_episode_at || null,
        nextEpisodeNumber: shiki.next_episode || null,
        relations: null, nextAiringEpisode: null
    };
}

async function getCachedAnimeBatch(ids, refreshPosters = false) {
    const clean = [...new Set((ids || [])
        .map(x => Number(String(x).replace(/^shikimori_/, '')))
        .filter(x => Number.isSafeInteger(x) && x > 0))];
    if (!clean.length) return new Map();
    try {
        const response = await fetch(`${BACKEND_URL}/api/anime-catalog?ids=${clean.join(',')}`, {
            headers: { Accept: 'application/json' }
        });
        if (!response.ok) return new Map();
        const rows = await response.json();
        const entries = Array.isArray(rows) ? rows : [];
        const posterRows = new Map();
        if (refreshPosters) {
            const ids = [...new Set(entries.map(row => String(row.shikimori_id)).filter(id => /^[1-9]\d*$/.test(id)))];
            const groups = Array.from({length: Math.ceil(ids.length / 50)}, (_, index) => ids.slice(index * 50, index * 50 + 50));
            await processWithLimit(groups, 2, async group => {
                for (const [id, row] of await API_Shikimori.listMetadata(group)) posterRows.set(id, row.poster);
            });
        }
        return new Map(entries.map(x => {
            const posters = oaPosterCandidates(posterRows.get(String(x.shikimori_id)), {original: x.poster_path});
            return [String(x.shikimori_id), {
            title_ru: x.title_ru, title_raw: x.title_en, image_url: refreshPosters ? posters[0] : x.poster_path, posterCandidates: posters,
            year: x.release_year, episodes: x.episodes, description: x.description,
            genres: x.genres || [], score: x.rating, status: x.status, kind: x.kind, contentRating: oaShikiRating(x)
            }];
        }));
    } catch { return new Map(); }
}
async function saveCachedAnimeBatch() {}
async function processWithLimit(items, limit, fn) {
    const out = new Array(items.length); let cursor = 0;
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
        while (cursor < items.length) { const i = cursor++; try { out[i] = await fn(items[i], i); } catch (e) { if (e?.name !== 'AbortError') console.warn('Anime item failed:', e); out[i] = null; } }
    }));
    return out;
}
async function buildAnimeObjectsBatch(items) {
    return (items || []).map(x => normalizeAnime(x?.shiki || x, null, x?.screenshots || [])).filter(Boolean);
}

const API = {
    _cache: new Map(), _CACHE_TTL: 30 * 60 * 1000, _CACHE_MAX: 200,
    _getCache(key) { const x = this._cache.get(key); if (x && Date.now() - x.t < this._CACHE_TTL) return x.d; if (x) this._cache.delete(key); },
    _setCache(key, data) { if (this._cache.size >= this._CACHE_MAX) this._cache.delete(this._cache.keys().next().value); this._cache.set(key, { d: data, t: Date.now() }); },
    async _cached(key, fn) {
        const cached = this._getCache(key);
        if (cached !== undefined) return cached;
        const account = MY_ID;
        const storageKey = `onika:api-cache:posters-v2:${key}`;
        try {
            const stored = account ? JSON.parse(sessionStorage.getItem(storageKey) || 'null') : null;
            if (stored && Array.isArray(stored.data) && Date.now() - stored.time < 10 * 60 * 1000) {
                this._setCache(key, stored.data);
                return stored.data;
            }
        } catch {}
        const data = await fn();
        if (data) {
            this._setCache(key, data);
            try { if (account && MY_ID === account) sessionStorage.setItem(storageKey, JSON.stringify({ time: Date.now(), data })); } catch {}
        }
        return data;
    },
    async _resolve(shiki, signal) {
        if (!shiki || oaShikiHasHentai(shiki) || (shiki.kind && !OA_SHIKI_KINDS.has(oaShikiCode(shiki.kind)))) return null;
        if (!oaShikiRating(shiki) || !shiki.kind) {
            try {
                const detail = await API_Shikimori.request(`/animes/${encodeURIComponent(shiki.id)}`, signal);
                if (detail?.id) shiki = { ...shiki, kind: detail.kind || shiki.kind,
                    contentRating: oaShikiRating(detail) || oaShikiRating(shiki), genres: detail.genres || shiki.genres };
            } catch (error) { if (signal?.aborted) throw error; }
        }
        if (oaShikiHasHentai(shiki) || (shiki.kind && !OA_SHIKI_KINDS.has(oaShikiCode(shiki.kind)))) return null;
        const sid = String(shiki.id ?? '');
        const posterLookup = /^[1-9]\d*$/.test(sid) && !shiki.poster?.mainUrl && !shiki.poster?.originalUrl
            ? API_Shikimori.listMetadata([sid], signal).then(rows => rows.get(sid)?.poster, () => null)
            : Promise.resolve(shiki.poster);
        let shots = shiki.__cachedScreenshots || [];
        if (!shots.length) {
            try { shots = await API_Shikimori.request(`/animes/${encodeURIComponent(shiki.id)}/screenshots`, signal); }
            catch (e) { if (e?.name === 'AbortError') throw e; console.warn('Screenshots request failed:', e); }
        }
        const poster = await posterLookup;
        return normalizeAnime(poster ? { ...shiki, poster } : shiki, null, Array.isArray(shots) ? shots : []);
    },
    async _list(params, signal) {
        const list = await API_Shikimori.list(params, signal);
        return list.map(item => normalizeAnime(item)).filter(Boolean);
    },
    getCatalog(page = 1, limit = 30, filters = {}, signal) {
        const key = `catalog_${page}_${limit}_${JSON.stringify(filters)}`;
        return this._cached(key, async () => {
            const params = new URLSearchParams({ limit: String(Math.min(Number(limit) || 30, 50)), page: String(Math.max(1, Number(page) || 1)), order: filters?.sort === 'ranked' ? 'ranked' : 'popularity' });
            if (filters?.search) params.set('search', filters.search);
            if (filters?.year) params.set('season', `${filters.year}`);
            const genre = GENRES?.find(g => g.name === filters?.genre || g.ru === filters?.genre);
            if (genre) params.set('genre', genre.id);
            if (filters?.status) params.set('status', filters.status);
            return this._list(params, signal);
        });
    },
    getDetails(id, signal) {
        const sid = String(id).replace(/^shikimori_/, '');
        return this._cached(`detail_${sid}`, async () => this._resolve(await API_Shikimori.get(sid, signal), signal));
    },
    async getRandom(limit = 5, signal) {
        const list = [...await this._cached('random_pool', () => this._list({ limit: 50, order: 'popularity' }, signal))];
        for (let i = list.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [list[i], list[j]] = [list[j], list[i]];
        }
        return list.slice(0, limit);
    },
    getSeasonal(limit = 6, signal, page = 1) {
        const d = new Date(), season = ['winter', 'spring', 'summer', 'fall'][Math.floor(d.getMonth() / 3)] + '_' + d.getFullYear();
        return this._cached(`season_${season}_${limit}_${page}`, async () => {
            return this._list({ season, limit, page, order: 'popularity' }, signal);
        });
    },
    getUpcoming(limit = 6, signal, page = 1) {
        return this._cached(`upcoming_${limit}_${page}`, () => this._list({ status: 'anons', limit, page, order: 'popularity' }, signal));
    },
    getTopRated(limit = 6, signal, page = 1) {
        return this._cached(`top_${limit}_${page}`, async () => this._list({ limit, page, order: 'ranked' }, signal));
    }
};

// Старые объявления плеера удалены: используется единый блок AniLiberty ниже.

let catalogPage = 1, isCatalogLoading = false, hasMoreCatalog = true, catalogRequestVersion = 0;
let currentFilters = { search: '', genre: '', year: '', status: '', sort: 'popularity' };
let currentMyListFilter = 'all', previousScreen = 'catalog', searchDebounceTimer;
let currentShopTab = 'banners';
let isPreviewMode = false, previewItem = null, savedStats = null;
let currentShopView = 'catalog';

const GENRES = [
    { id: '1', name: 'Action', ru: 'Экшен' }, { id: '22', name: 'Romance', ru: 'Романтика' },
    { id: '4', name: 'Comedy', ru: 'Комедия' }, { id: '10', name: 'Fantasy', ru: 'Фэнтези' },
    { id: '8', name: 'Drama', ru: 'Драма' }, { id: '2', name: 'Adventure', ru: 'Приключения' },
    { id: '24', name: 'Sci-Fi', ru: 'Фантастика' }, { id: '36', name: 'Slice of Life', ru: 'Повседневность' },
    { id: '41', name: 'Thriller', ru: 'Триллер' }, { id: '14', name: 'Horror', ru: 'Ужасы' },
    { id: '7', name: 'Mystery', ru: 'Детектив' }
];
const YEARS = [{ id: '2024', name: '2024' }, { id: '2023', name: '2023' }, { id: '2022', name: '2022' }, { id: '2021', name: '2021' }, { id: '2020', name: '2020' }];
const STATUSES = [{ id: 'ongoing', name: 'Онгоинг' }, { id: 'released', name: 'Завершено' }, { id: 'anons', name: 'Анонс' }];
const SORTS = [{ id: 'popularity', name: 'По популярности' }, { id: 'ranked', name: 'По рейтингу' }, { id: 'aired_on', name: 'Новинки' }, { id: 'newest', name: 'Сначала новые' }, { id: 'oldest', name: 'Сначала старые' }];

let activeBottomTab = 'home';

function switchTab(tabName) {
    if (tabName === 'profile') tabName = 'test-profile';
    if (tabName === 'test-profile' || tabName === 'my' || tabName === 'history' || (tabName === 'achievements' && oaTestAccount)) {
        if (!oaTestAccount) { showAuthScreen(OA_LOGIN_REQUIRED); return; }
    } else if (OA_PRIVATE_TABS.has(tabName) && !oaRequireAccount()) return;
    if (tabName !== 'home' && document.getElementById('screen-home')?.classList.contains('active')) ++oaHomeVisit;
    if (tabName !== 'watch') disposeAniLibertyPlayer();
    document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
    const scr = document.getElementById(`screen-${tabName}`);
    if (scr) scr.classList.add('active');

    const nav = document.querySelector('.bottom-nav');
    if (nav) {
        if (tabName === 'shop' || tabName === 'settings' || tabName === 'preview' || tabName === 'watch') nav.style.display = 'none';
        else nav.style.display = 'flex';
    }

    if (['home', 'catalog', 'my', 'friends', 'profile'].includes(tabName)) activeBottomTab = tabName;
    if (tabName === 'collection') activeBottomTab = 'home';
    if (tabName === 'history') activeBottomTab = oaHistoryOrigin;
    if (tabName === 'test-profile' || tabName === 'achievements' || tabName === 'settings') activeBottomTab = 'profile';
    nav?.querySelectorAll('[data-tab]').forEach(item => {
        const active = item.dataset.tab === activeBottomTab;
        item.classList.toggle('active', active);
        if (active) item.setAttribute('aria-current', 'true');
        else item.removeAttribute('aria-current');
    });

    if (tabName !== 'home') stopSlideShow();
    else { oaRenderContinueHome(); if (heroData.length) startSlideShow(); }
    if (tabName === 'test-profile') void oaLoadTestProfile();
    if (tabName === 'catalog' && document.getElementById('catalog-grid').children.length === 0) {
        initCatalogFilters();
        loadCatalog(true);
    }
    if (tabName === 'my') renderMyList();
    if (tabName === 'voice') { document.getElementById('voice-title').textContent = 'Выбор озвучки'; renderVoiceSelection(); }
    if (tabName === 'player') { document.getElementById('player-title').textContent = 'Выбор плеера'; renderPlayerSelection(); }
    if (tabName === 'episodes') { document.getElementById('eps-title').textContent = 'Выбор серии'; renderEpisodesSelection(); }
    if (tabName === 'friends') {
        const friendIdEl = document.getElementById('my-friend-id');
        if (friendIdEl) friendIdEl.textContent = MY_PUBLIC_ID || '...';
        loadFriends();
    }
    if (tabName === 'achievements') { renderAchievementsPage(); void oaRefreshAchievements(); }
    if (tabName === 'history') { renderOaPlayerHistory(); renderWatchHistory(); }
    if (tabName === 'shop') {
        currentShopView = 'catalog';
        switchShopView('catalog');
        setElText('shop-coins', getStats().coins);
    }
}

function goBackFromDetail() {
    if (previousScreen === 'collection') {
        switchTab('collection');
        oaCollection?.returnCard?.focus({ preventScroll: true });
        window.scrollTo(0, oaCollection?.returnY || 0);
    } else if (previousScreen === 'history') switchTab('history');
    else if (previousScreen === 'my') switchTab('my');
    else if (previousScreen === 'home') switchTab('home');
    else if (previousScreen === 'friends') switchTab('friends');
    else switchTab('catalog');
}

function toggleFilters() {
    const w = document.getElementById('filters-wrapper');
    const c = document.getElementById('filter-chevron');
    if (!w) return;
    if (w.classList.contains('filters-collapsed')) {
        w.classList.remove('filters-collapsed');
        if (c) c.style.transform = 'rotate(180deg)';
    } else {
        w.classList.add('filters-collapsed');
        if (c) c.style.transform = 'rotate(0deg)';
    }
}

function resetCatalogFilters() {
    currentFilters = { search: '', genre: '', year: '', status: '', sort: 'popularity' };
    document.getElementById('search-input').value = '';
    const y = document.getElementById('filter-btn-year'); if (y) y.innerHTML = 'Год ⌄';
    const s = document.getElementById('filter-btn-status'); if (s) s.innerHTML = 'Статус ⌄';
    const so = document.getElementById('filter-btn-sort'); if (so) so.innerHTML = 'Сортировка ⌄';
    document.querySelectorAll('#genre-filters .genre-pill').forEach(el => el.classList.remove('active'));
    const all = document.querySelector('#genre-filters .genre-pill');
    if (all) { all.classList.add('active'); all.innerHTML = '<div class="dot"></div>Все'; }
    loadCatalog(true);
}

function openUserFromTop(id) { if (!oaRequireAccount()) return; previousScreen = 'home'; openFriendProfile(id); }
function openUserFromComments(id) { if (!oaRequireAccount()) return; previousScreen = 'detail'; openFriendProfile(id); }

function applyTitleToElement(titleEl, titleData) {
    if (!titleEl) return;
    if (!titleData) { titleEl.style.display = 'none'; return; }
    titleEl.style.display = 'inline-flex';
    titleEl.className = 'user-title-display';
    titleEl.removeAttribute('data-title');
    titleEl.style.color = '';
    titleEl.style.border = '';
    titleEl.style.background = '';
    titleEl.style.textShadow = '';
    titleEl.style.webkitTextFillColor = '';
    if (titleData.is_animated) {
        titleEl.className = 'user-title-display animated-title';
        titleEl.setAttribute('data-title', titleData.animation_key || 'gold');
        titleEl.innerHTML = `<span class="title-text">${escapeHTML(titleData.name)}</span>`;
    } else {
        titleEl.style.color = titleData.color || '#fff';
        titleEl.style.borderColor = titleData.color || '#fff';
        titleEl.textContent = titleData.name;
    }
}

function copyMyId() {
    if (MY_PUBLIC_ID == null) { showToast('ID еще не загружен'); return; }
    navigator.clipboard.writeText(MY_PUBLIC_ID.toString()).then(() => showToast('ID скопирован!')).catch(() => showToast('Ошибка копирования'));
}

function shareMyId() {
    if (MY_PUBLIC_ID == null) { showToast('ID еще не загружен'); return; }
    const text = `Добавь меня в друзья на OnikaAnime! Мой ID: ${MY_PUBLIC_ID}`;
    const url = window.location.href;
    if (navigator.share) navigator.share({ title: 'OnikaAnime', text, url }).catch(() => {});
    else navigator.clipboard.writeText(text).then(() => showToast('Текст скопирован!')).catch(() => {});
}

async function loadProfileData() {
    const account = MY_ID;
    if (!account) return;
    let stats = getStats();
    if (stats.active_banner_url) ACTIVE_BANNER_URL = stats.active_banner_url;

    if (MY_ID && supabaseClient) {
        try {
            const { data: dbUser } = await supabaseClient.from('users').select('*').eq('id', MY_ID).single();
            if (account !== MY_ID) return;
            if (dbUser) {
                MY_PUBLIC_ID = dbUser.public_id;
                const cached = getStats();
                if (!cached.xpSnapshot) {
                    stats.xp = Number(dbUser.xp) || 0;
                    stats.coins = Number(dbUser.coins) || 0;
                    stats.minutesWatched = Number(dbUser.minutes_watched) || 0;
                    stats.episodesWatched = Number(dbUser.episodes_watched) || 0;
                    stats.unlockedAchievements = Array.isArray(dbUser.unlocked_achievements) ? dbUser.unlocked_achievements : [];
                }
                stats.active_banner = dbUser.active_banner;
                stats.active_frame = dbUser.active_frame;
                if (!dbUser.active_banner) { ACTIVE_BANNER_URL = ''; stats.active_banner_url = ''; }

                setElText('my-tg-id', MY_PUBLIC_ID || '...');
                setElText('tg-name', dbUser.name || MY_NAME);

                const avEl = document.getElementById('tg-avatar');
                if (avEl) {
                    const u = dbUser.avatar_url || MY_PHOTO_URL;
                    avEl.innerHTML = u
                        ? `<img src="${safeUrl(u)}" style="width:100%;height:100%;object-fit:cover;">`
                        : `<span>${escapeHTML((dbUser.name || '?')[0].toUpperCase())}</span>`;
                }

                if (dbUser.active_banner) {
                    stats.active_banner = dbUser.active_banner;
                    const { data: b } = await supabaseClient.from('banners').select('image_url').eq('id', dbUser.active_banner).single();
                    if (b) { ACTIVE_BANNER_URL = safeUrl(b.image_url); stats.active_banner_url = ACTIVE_BANNER_URL; }
                }

                if (dbUser.active_title) {
                    const { data: t } = await supabaseClient.from('titles').select('*').eq('id', dbUser.active_title).single();
                    if (t) { ACTIVE_TITLE_DATA = t; stats.active_title = t.id; }
                } else { ACTIVE_TITLE_DATA = null; stats.active_title = null; }

                if (dbUser.active_effect) {
                    const { data: e } = await supabaseClient.from('effects').select('*').eq('id', dbUser.active_effect).single();
                    if (e) { ACTIVE_EFFECT_CSS = e.css_class; stats.active_effect = e.id; }
                } else { ACTIVE_EFFECT_CSS = ''; stats.active_effect = null; }

                const nameContainer = document.getElementById('tg-name');
                const oldBadge = document.getElementById('user-badge-img');
                
                if (dbUser.active_badge) {
                    const { data: bd } = await supabaseClient.from('badges').select('image_url').eq('id', dbUser.active_badge).single();
                    const safeBadge = bd ? safeUrl(bd.image_url) : '';
                    
                    if (safeBadge) {
                        ACTIVE_BADGE_URL = safeBadge;
                        stats.active_badge = dbUser.active_badge;
                        if (oldBadge) oldBadge.remove();
                        
                        if (nameContainer) {
                            const newBadge = document.createElement('img');
                            newBadge.id = 'user-badge-img';
                            newBadge.className = 'user-badge-icon';
                            newBadge.src = safeBadge;
                            newBadge.style.cssText = 'width: 24px; height: 24px; object-fit: contain; display: inline-block; margin-left: 8px;';
                            nameContainer.appendChild(newBadge); 
                        }
                    }
                } else {
                    ACTIVE_BADGE_URL = '';
                    stats.active_badge = null;
                    if (oldBadge) oldBadge.remove();
                }

                if (account !== MY_ID) return;
                const latest = getStats();
                if (latest.xpSnapshot) for (const key of OA_XP_FIELDS) stats[key] = latest[key];
                saveStats(stats);
            }
        } catch (e) { console.error(e); }
    }

    if (account !== MY_ID) return;
    oaRenderXP(getStats());
    if (account) {
        await oaXPCall('oa_xp_me').catch(() => {});
        void oaFlushXP();
    }
    if (account !== MY_ID) return;

    const bEl = document.getElementById('profile-banner');
    if (bEl) bEl.style.backgroundImage = ACTIVE_BANNER_URL ? `url('${ACTIVE_BANNER_URL}')` : 'linear-gradient(180deg, #2a2a3e 0%, #14141f 100%)';

    renderEffectParticles(document.getElementById('particle-effect-container'), ACTIVE_EFFECT_CSS);

    const tCont = document.getElementById('user-title-container'), tEl = document.getElementById('user-active-title');
    if (ACTIVE_TITLE_DATA) { tCont.style.display = 'block'; applyTitleToElement(tEl, ACTIVE_TITLE_DATA); }
    else tCont.style.display = 'none';

    const friendIdEl = document.getElementById('my-friend-id');
    if (friendIdEl && MY_PUBLIC_ID) friendIdEl.textContent = MY_PUBLIC_ID;

    loadProfileStats(null, false);
    loadGenreChart(MY_ID, false);
}

async function loadProfileStats(userId = null, isFriend = false) {
    const targetId = userId || MY_ID;
    if (!supabaseClient || !targetId) return;
    const prefix = isFriend ? 'friend-' : '';

    try {
        const { data: lists, error } = await supabaseClient.from('user_lists').select('status').eq('user_id', targetId);
        if (error) throw error;

        const counts = { watching: 0, planned: 0, completed: 0, dropped: 0, favorite: 0 };
        (lists || []).forEach(item => { if (counts[item.status] !== undefined) counts[item.status]++; });

        const el = (id) => document.getElementById(prefix + id);
        if (el('stat-watching')) el('stat-watching').textContent = counts.watching;
        if (el('stat-planned')) el('stat-planned').textContent = counts.planned;
        if (el('stat-completed')) el('stat-completed').textContent = counts.completed;
        if (el('stat-favorite')) el('stat-favorite').textContent = counts.favorite;
        if (el('stat-dropped')) el('stat-dropped').textContent = counts.dropped;

        let minutes = 0;
        if (isFriend) {
            const { data: friendData } = await supabaseClient.from('users').select('minutes_watched').eq('id', targetId).single();
            if (friendData) minutes = friendData.minutes_watched || 0;
        } else {
            minutes = getStats().minutesWatched || 0;
        }

        const totalHours = Math.floor(minutes / 60);
        const days = Math.floor(totalHours / 24);
        const hours = totalHours % 24;
        if (el('stat-total-time')) el('stat-total-time').textContent = `~ ${days} дн. ${hours} ч.`;

        const total = counts.watching + counts.planned + counts.completed + counts.dropped + counts.favorite;
        const donut = el('donut-chart');
        if (!donut) return;

        if (total === 0) { donut.style.background = 'conic-gradient(#2a2a3e 0% 100%)'; return; }

        const pWatching = (counts.watching / total) * 100;
        const pPlanned = (counts.planned / total) * 100;
        const pCompleted = (counts.completed / total) * 100;
        const pDropped = (counts.dropped / total) * 100;
        const pFavorite = (counts.favorite / total) * 100;

        let acc = 0;
        const stops = [];
        if (counts.completed > 0) { stops.push(`#5b5bff ${acc}% ${acc + pCompleted}%`); acc += pCompleted; }
        if (counts.watching > 0) { stops.push(`#6b8e23 ${acc}% ${acc + pWatching}%`); acc += pWatching; }
        if (counts.planned > 0) { stops.push(`#a259ff ${acc}% ${acc + pPlanned}%`); acc += pPlanned; }
        if (counts.favorite > 0) { stops.push(`#ff69b4 ${acc}% ${acc + pFavorite}%`); acc += pFavorite; }
        if (counts.dropped > 0) { stops.push(`#e74c3c ${acc}% ${acc + pDropped}%`); acc += pDropped; }

        donut.style.background = `conic-gradient(${stops.join(', ')})`;
    } catch (e) { console.error('Ошибка загрузки статистики:', e); }
}

async function loadGenreChart(userId, isFriend) {
    const containerId = isFriend ? 'friend-genre-chart-container' : 'genre-chart-container';
    const container = document.getElementById(containerId);
    if (!container || !supabaseClient || !userId) return;

    container.innerHTML = '<div style="color: #888; font-size: 12px; text-align: center; width: 100%;">Загрузка данных...</div>';

    try {
        const { data: lists } = await supabaseClient.from('user_lists').select('anime_id').eq('user_id', userId);
        if (!lists || lists.length === 0) {
            container.innerHTML = '<div style="color: #888; font-size: 12px; text-align: center; width: 100%;">Нет данных для анализа (список пуст).</div>';
            return;
        }

        const animeIds = lists.map(l => String(l.anime_id));
        const cacheMap = await getCachedAnimeBatch(animeIds);

        const missingIds = animeIds.filter(id => {
            const cached = cacheMap.get(id);
            return !cached || !cached.genres || cached.genres.length === 0;
        });

        if (missingIds.length > 0) {
            const toFetch = missingIds.slice(0, 50);
            const fetchedGenres = await Promise.all(toFetch.map(async id => { try { const a = await API.getDetails('shikimori_' + id); return { id, genres: a?.genres || [] }; } catch { return { id, genres: [] }; } }));

            fetchedGenres.forEach(item => {
                if (item.genres && item.genres.length > 0) {
                    const existing = cacheMap.get(String(item.id)) || {};
                    existing.genres = item.genres;
                    cacheMap.set(String(item.id), existing);
                }
            });
        }

        const genreCounts = {};
        cacheMap.forEach(anime => {
            if (anime.genres && Array.isArray(anime.genres)) {
                anime.genres.forEach(g => { genreCounts[g] = (genreCounts[g] || 0) + 1; });
            }
        });

        const sortedGenres = Object.entries(genreCounts).sort((a, b) => b[1] - a[1]).slice(0, 6);

        if (sortedGenres.length === 0) {
            container.innerHTML = '<div style="color: #888; font-size: 12px; text-align: center; width: 100%;">Жанры не найдены.</div>';
            return;
        }

        const maxCount = sortedGenres[0][1];
        const maxBarHeight = 90;

        container.innerHTML = sortedGenres.map(([genre, count], index) => {
            const heightPx = Math.max(28, (count / maxCount) * maxBarHeight);
            const isTop = index === 0;
            const bgColor = 'linear-gradient(180deg, #8A2BE2 0%, #5b5bff 100%)';
            const glow = 'box-shadow: 0 0 15px rgba(138,43,226,0.6);';

            const ruMap = {
                'Slice of Life': 'Повседневность', 'Sci-Fi': 'Фантастика', 'Action': 'Экшен',
                'Romance': 'Романтика', 'Comedy': 'Комедия', 'Fantasy': 'Фэнтези',
                'Drama': 'Драма', 'Adventure': 'Приключения', 'Mystery': 'Детектив',
                'Thriller': 'Триллер', 'Horror': 'Ужасы'
            };
            const displayGenre = ruMap[genre] || genre;

            return `
                <div style="flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: flex-end; height: 100%;">
                    <div style="width: 100%; max-width: 24px; height: ${heightPx}px; background: ${bgColor}; border-radius: 6px; ${glow} position: relative; transition: height 0.5s ease-out; display: flex; align-items: center; justify-content: center;">
                        <div style="font-size: 9px; font-weight: bold; color: #fff; position: absolute; top: 3px; left: 50%; transform: translateX(-50%); z-index: 2; text-shadow: 0 1px 2px rgba(0,0,0,0.5);">${count}</div>
                        ${isTop ? `<div style="position: absolute; top: -20px; left: 50%; transform: translateX(-50%); white-space: nowrap; background: rgba(91,91,255,0.2); border: 1px solid #5b5bff; color: #fff; font-size: 9px; padding: 2px 6px; border-radius: 8px; z-index: 10;">#1</div>` : ''}
                    </div>
                    <div style="font-size: 9px; color: #888; margin-top: 6px; text-align: center; word-break: break-word; line-height: 1.1; height: 22px; display: flex; align-items: center; justify-content: center;">${displayGenre}</div>
                </div>
            `;
        }).join('');

    } catch (e) {
        console.error('Ошибка графика жанров:', e);
        container.innerHTML = '<div style="color: #ff4444; font-size: 12px; text-align: center; width: 100%;">Ошибка загрузки</div>';
    }
}

async function uploadAvatar(event) {
    const file = event.target.files[0];
    if (!file) return;

    if (!supabaseClient) { showToast('Сервис недоступен'); return; }
    if (!MY_ID) { showToast('Сначала войдите в аккаунт'); return; }
    if (file.size > 5 * 1024 * 1024) { showToast('Файл слишком большой (макс. 5 МБ)'); event.target.value = ''; return; }
    if (!file.type.startsWith('image/')) { showToast('Пожалуйста, выберите изображение'); return; }

    showToast('Обработка фото...');

    try {
        const processedFile = await new Promise((resolve, reject) => {
            const img = new Image();
            const url = URL.createObjectURL(file);
            img.onload = () => {
                URL.revokeObjectURL(url);
                const canvas = document.createElement('canvas');
                const MAX_SIZE = 500;
                let width = img.width;
                let height = img.height;

                if (width > height) {
                    if (width > MAX_SIZE) { height *= MAX_SIZE / width; width = MAX_SIZE; }
                } else {
                    if (height > MAX_SIZE) { width *= MAX_SIZE / height; height = MAX_SIZE; }
                }

                canvas.width = width;
                canvas.height = height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0, width, height);

                canvas.toBlob((blob) => {
                    if (!blob) return reject(new Error('Ошибка сжатия'));
                    resolve(new File([blob], 'avatar.jpg', { type: 'image/jpeg' }));
                }, 'image/jpeg', 0.85);
            };
            img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Не удалось прочитать изображение')); };
            img.src = url;
        });

        showToast('Загрузка на сервер...');

        const fileName = `${MY_ID}_${Date.now()}.jpg`;
        const { error: uploadError } = await supabaseClient.storage
            .from('avatars')
            .upload(fileName, processedFile, { cacheControl: '3600', upsert: true, contentType: 'image/jpeg' });

        if (uploadError) throw new Error(uploadError.message);

        const { data: { publicUrl } } = supabaseClient.storage.from('avatars').getPublicUrl(fileName);
        const { error: dbError } = await supabaseClient.from('users').update({ avatar_url: publicUrl }).eq('id', MY_ID);
        if (dbError) throw dbError;

        let s = getStats(); s.avatar_url = publicUrl; saveStats(s);

        const avatarEl = document.getElementById('tg-avatar');
        if (avatarEl) avatarEl.innerHTML = `<img src="${publicUrl}" style="width:100%; height:100%; object-fit:cover;">`;

        showToast('Аватарка обновлена!');
    } catch (error) {
        console.error('Avatar Upload Error:', error);
        showToast('Ошибка: ' + (error.message || 'неизвестная ошибка'));
    } finally {
        event.target.value = '';
    }
}

function renderEffectParticles(container, effectClass) {
    if (!container) return;
    container.innerHTML = '';
    container.className = 'effect-container';
    if (!effectClass) return;
    container.classList.add(effectClass);
    const count = effectClass === 'effect-matrix' ? 50 : 30;
    const animMap = { 'effect-sparks': 'riseUp', 'effect-sakura': 'fallDown', 'effect-stars': 'twinkle', 'effect-snow': 'snowFall', 'effect-bubbles': 'bubbleUp', 'effect-leaves': 'leafFall', 'effect-matrix': 'matrixFall', 'effect-fire': 'fireRise' };
    const animName = animMap[effectClass] || 'riseUp';
    for (let i = 0; i < count; i++) {
        const span = document.createElement('span');
        const size = effectClass === 'effect-matrix' ? 2 : Math.random() * 4 + 2;
        span.style.left = `${Math.random() * 100}%`;
        span.style.width = `${size}px`;
        span.style.height = effectClass === 'effect-matrix' ? '15px' : `${size}px`;
        span.style.animationName = animName;
        span.style.animationDuration = `${Math.random() * 3 + 2}s`;
        span.style.animationDelay = `${Math.random() * 5}s`;
        container.appendChild(span);
    }
}

// ==========================================
// 6. ПРЕДПРОСМОТР
// ==========================================
function startPreview(type, item) {
    if (isPreviewMode || !item) return;
    isPreviewMode = true;
    previewItem = { type, item };
    savedStats = JSON.parse(JSON.stringify(getStats()));
    savedStats._active_banner_url = ACTIVE_BANNER_URL;
    savedStats._active_title_data = ACTIVE_TITLE_DATA;
    savedStats._active_effect_css = ACTIVE_EFFECT_CSS;
    savedStats._active_badge_url = ACTIVE_BADGE_URL;

    if (type === 'banner') ACTIVE_BANNER_URL = safeUrl(item.image_url);
    else if (type === 'title') ACTIVE_TITLE_DATA = item;
    else if (type === 'effect') ACTIVE_EFFECT_CSS = item.css_class;
    else if (type === 'badge') ACTIVE_BADGE_URL = safeUrl(item.image_url);

    document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
    document.getElementById('screen-preview')?.classList.add('active');
    document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
    renderPreviewCard();

    const bar = document.getElementById('previewBar');
    const btn = document.getElementById('preview-btn-buy');
    if (!bar || !btn) return;
    btn.textContent = item.price === 0 ? 'Получить' : `Купить и надеть · ${item.price}`;
    btn.style.opacity = getStats().coins < item.price ? '0.5' : '1';
    bar.classList.add('active');
}

function startPreviewById(type, cacheKey) {
    const item = window._previewCache[cacheKey];
    if (!item) return;
    startPreview(type, item);
}

function renderPreviewCard() {
    const stats = getStats();
    const bannerEl = document.getElementById('preview-banner');
    if (bannerEl) bannerEl.style.backgroundImage = ACTIVE_BANNER_URL ? `url('${ACTIVE_BANNER_URL}')` : 'linear-gradient(180deg, #2a2a3e 0%, #14141f 100%)';

    const avatarEl = document.getElementById('preview-avatar');
    if (avatarEl) {
        const avUrl = safeUrl(stats.avatar_url || MY_PHOTO_URL);
        if (avUrl) avatarEl.innerHTML = `<img src="${avUrl}" style="width:100%; height:100%; object-fit:cover;">`;
        else avatarEl.innerHTML = `<span>${escapeHTML((MY_NAME || '?')[0].toUpperCase())}</span>`;
    }
    setElText('preview-name', MY_NAME || 'Гость');

    const badgeEl = document.getElementById('preview-badge-img');
    if (badgeEl) {
        if (ACTIVE_BADGE_URL) { badgeEl.src = ACTIVE_BADGE_URL; badgeEl.style.display = 'block'; }
        else badgeEl.style.display = 'none';
    }

    const titleContainer = document.getElementById('preview-title-container');
    const titleEl = document.getElementById('preview-active-title');
    if (titleContainer && titleEl) {
        if (ACTIVE_TITLE_DATA) { titleContainer.style.display = 'block'; applyTitleToElement(titleEl, ACTIVE_TITLE_DATA); }
        else titleContainer.style.display = 'none';
    }
    renderEffectParticles(document.getElementById('preview-particle-container'), ACTIVE_EFFECT_CSS);
}

function cancelPreview() {
    if (!isPreviewMode) return;
    if (savedStats) {
        ACTIVE_BANNER_URL = savedStats._active_banner_url || '';
        ACTIVE_TITLE_DATA = savedStats._active_title_data || null;
        ACTIVE_EFFECT_CSS = savedStats._active_effect_css || '';
        ACTIVE_BADGE_URL = savedStats._active_badge_url || '';
    }
    isPreviewMode = false;
    previewItem = null;
    savedStats = null;
    document.getElementById('previewBar')?.classList.remove('active');
    switchTab('shop');
    switchShopView('catalog');
}

async function executePreview() {
    if (!isPreviewMode || !previewItem) return;
    const { type, item } = previewItem;
    const stats = getStats();
    if (stats.coins < item.price) { showToast('Недостаточно монет!'); return; }
    document.getElementById('previewBar')?.classList.remove('active');
    isPreviewMode = false;
    previewItem = null;
    if (type === 'banner') await buyBanner(item.id, item.price);
    else await buyItem(type, item.id, item.price);
    savedStats = null;
    switchTab('shop');
    switchShopView('catalog');
    await loadProfileData();
}

// ==========================================
// 7. МАГАЗИН
// ==========================================
function switchShopView(view) {
    currentShopView = view;
    document.getElementById('btn-shop-catalog').classList.toggle('active', view === 'catalog');
    document.getElementById('btn-shop-inventory').classList.toggle('active', view === 'inventory');
    renderShopTab(currentShopTab);
    setElText('shop-coins', getStats().coins);
}

function switchShopTab(tabName, element) {
    currentShopTab = tabName;
    document.querySelectorAll('.shop-tab').forEach(el => el.classList.remove('active'));
    if (element) element.classList.add('active');
    renderShopTab(tabName);
}

function renderShopTab(tabName) {
    const container = document.getElementById('shop-items-container');
    if (!container) return;
    container.innerHTML = Skeletons.shopItems(4);
    if (tabName === 'banners') renderBannersInShop(container);
    else if (tabName === 'titles') renderTitlesInShop(container);
    else if (tabName === 'frames') renderFramesInShop(container);
    else if (tabName === 'effects') renderEffectsInShop(container);
    else if (tabName === 'badges') renderBadgesInShop(container);
}

async function renderBannersInShop(container) {
    if (!supabaseClient) { container.innerHTML = '<div style="grid-column: 1/-1; text-align: center; color: #888;">Сервис недоступен</div>'; return; }
    try {
        const { data: banners } = await supabaseClient.from('banners').select('*');
        const { data: owned } = await supabaseClient.from('user_banners').select('banner_id').eq('user_id', MY_ID);
        const ownedIds = new Set((owned || []).map(o => o.banner_id));
        if (currentShopTab !== 'banners') return;

        let stats = getStats();
        let itemsToShow = banners || [];
        if (currentShopView === 'inventory') itemsToShow = itemsToShow.filter(b => ownedIds.has(b.id));

        let html = '';
        const rarities = [
            { key: 'common', name: 'Обычные', color: '#ccc', class: 'common' },
            { key: 'rare', name: 'Редкие', color: '#00d2ff', class: 'rare' },
            { key: 'epic', name: 'Эпические', color: '#b44aff', class: 'epic' },
            { key: 'legendary', name: 'Легендарные', color: '#ffd700', class: 'legendary' }
        ];
        rarities.forEach(rarity => {
            const list = itemsToShow.filter(b => (b.rarity || 'common') === rarity.key);
            if (list.length === 0) return;
            html += `<div class="shop-category-header ${rarity.class}"><span style="color: ${rarity.color};">●</span> ${rarity.name}<span class="count">${list.length}</span></div>`;
            list.forEach(b => {
                const isActive = stats.active_banner === b.id;
                const isOwned = ownedIds.has(b.id);
                let btnHtml = isActive
                    ? `<div style="font-size:12px; color:#2ecc71; font-weight:bold; margin-top:5px;">Установлен</div>`
                    : isOwned
                        ? `<div style="font-size:12px; color:#ffd700; font-weight:bold; margin-top:5px;">Надеть</div>`
                        : `<div style="font-size:12px; color:#5b5bff; font-weight:bold; margin-top:5px;">${b.price === 0 ? 'Получить' : b.price + ''}</div>`;
                if (isActive && currentShopView === 'inventory') btnHtml += `<button onclick="event.stopPropagation(); resetBanner();" class="ripple-btn" style="margin-top:5px; background:rgba(255,45,120,0.1); border:1px solid rgba(255,45,120,0.3); color:#ff2d78; padding:4px 8px; border-radius:6px; font-size:11px; width:100%; cursor:pointer;">Снять</button>`;
                const key = cachePreviewItem(b);
                html += `<div class="shop-item" onclick="startPreviewById('banner', '${key}')"><div class="shop-img" style="background-image: url('${safeUrl(b.image_url)}')"></div><div class="shop-info"><div class="shop-name">${escapeHTML(b.name)}</div>${btnHtml}</div></div>`;
            });
        });
        container.innerHTML = html || `<div style="grid-column: 1/-1; text-align: center; color: #888;">${currentShopView === 'inventory' ? 'В инвентаре пусто' : 'Пока нет баннеров'}</div>`;
    } catch (e) {
        console.error(e);
        container.innerHTML = '<div style="grid-column: 1/-1; text-align: center; color: #ff4444;">Ошибка загрузки</div>';
    }
}

async function renderTitlesInShop(container) {
    if (!supabaseClient) { container.innerHTML = '<div style="grid-column: 1/-1; text-align: center; color: #888;">Сервис недоступен</div>'; return; }
    try {
        const { data: items } = await supabaseClient.from('titles').select('*');
        const { data: owned } = await supabaseClient.from('user_inventory').select('item_id').eq('user_id', MY_ID).eq('item_type', 'title');
        const ownedIds = new Set((owned || []).map(o => String(o.item_id)));
        if (currentShopTab !== 'titles') return;

        let stats = getStats();
        let itemsToShow = items || [];
        if (currentShopView === 'inventory') itemsToShow = itemsToShow.filter(t => ownedIds.has(String(t.id)));

        let html = '';
        itemsToShow.forEach(t => {
            const isActive = String(stats.active_title) === String(t.id);
            const isOwned = ownedIds.has(String(t.id));
            let btnHtml = isActive
                ? `<div style="font-size:12px; color:#2ecc71; font-weight:bold; margin-top:5px;">Надет</div>`
                : isOwned
                    ? `<div style="font-size:12px; color:#ffd700; font-weight:bold; margin-top:5px;">Надеть</div>`
                    : `<div style="font-size:12px; color:#5b5bff; font-weight:bold; margin-top:5px;">${t.price}</div>`;
            if (isActive && currentShopView === 'inventory') btnHtml += `<button onclick="event.stopPropagation(); resetTitle();" class="ripple-btn" style="margin-top:5px; background:rgba(255,45,120,0.1); border:1px solid rgba(255,45,120,0.3); color:#ff2d78; padding:4px 8px; border-radius:6px; font-size:11px; width:100%; cursor:pointer;">Снять</button>`;
            const titleHtml = t.is_animated
                ? `<div class="user-title-display animated-title" data-title="${escapeHTML(t.animation_key || 'gold')}" style="position:relative; font-size:11px; padding: 3px 10px;"><span class="title-text">${escapeHTML(t.name)}</span></div>`
                : `<div class="user-title-display" style="color:${escapeHTML(t.color)}; border-color:${escapeHTML(t.color)}; font-size:11px; padding: 3px 10px;">${escapeHTML(t.name)}</div>`;
            const key = cachePreviewItem(t);
            html += `<div class="shop-item" onclick="startPreviewById('title', '${key}')"><div class="shop-img" style="background: #111; display:flex; align-items:center; justify-content:center; padding: 10px; box-sizing: border-box; overflow: hidden;">${titleHtml}</div><div class="shop-info"><div class="shop-name">${escapeHTML(t.name)}${t.is_animated ? ' *' : ''}</div>${btnHtml}</div></div>`;
        });
        container.innerHTML = html || `<div style="grid-column: 1/-1; text-align: center; color: #888;">${currentShopView === 'inventory' ? 'В инвентаре пусто' : 'Пока нет титулов'}</div>`;
    } catch (e) {
        console.error(e);
        container.innerHTML = '<div style="grid-column: 1/-1; text-align: center; color: #ff4444;">Ошибка загрузки</div>';
    }
}

async function renderFramesInShop(container) {
    if (!supabaseClient) { container.innerHTML = '<div style="grid-column: 1/-1; text-align: center; color: #888;">Сервис недоступен</div>'; return; }
    try {
        const { data: items } = await supabaseClient.from('frames').select('*');
        const { data: owned } = await supabaseClient.from('user_inventory').select('item_id').eq('user_id', MY_ID).eq('item_type', 'frame');
        const ownedIds = new Set((owned || []).map(o => String(o.item_id)));
        if (currentShopTab !== 'frames') return;

        let stats = getStats();
        let itemsToShow = items || [];
        if (currentShopView === 'inventory') itemsToShow = itemsToShow.filter(f => ownedIds.has(String(f.id)));

        let html = '';
        itemsToShow.forEach(f => {
            const isActive = String(stats.active_frame) === String(f.id);
            const isOwned = ownedIds.has(String(f.id));
            let btnHtml = isActive
                ? `<div style="font-size:12px; color:#2ecc71; font-weight:bold; margin-top:5px;">Надета</div>`
                : isOwned
                    ? `<div style="font-size:12px; color:#ffd700; font-weight:bold; margin-top:5px;">Надеть</div>`
                    : `<div style="font-size:12px; color:#5b5bff; font-weight:bold; margin-top:5px;">${f.price}</div>`;
            if (isActive && currentShopView === 'inventory') btnHtml += `<button onclick="event.stopPropagation(); applyFrame(null);" class="ripple-btn" style="margin-top:5px; background:rgba(255,45,120,0.1); border:1px solid rgba(255,45,120,0.3); color:#ff2d78; padding:4px 8px; border-radius:6px; font-size:11px; width:100%; cursor:pointer;">Снять</button>`;
            const key = cachePreviewItem(f);
            html += `<div class="shop-item" onclick="startPreviewById('frame', '${key}')"><div class="shop-img" style="background-image: url('${safeUrl(f.image_url)}')"></div><div class="shop-info"><div class="shop-name">${escapeHTML(f.name)}</div>${btnHtml}</div></div>`;
        });
        container.innerHTML = html || `<div style="grid-column: 1/-1; text-align: center; color: #888;">${currentShopView === 'inventory' ? 'В инвентаре пусто' : 'Пока нет рамок'}</div>`;
    } catch (e) {
        console.error(e);
        container.innerHTML = '<div style="grid-column: 1/-1; text-align: center; color: #ff4444;">Ошибка загрузки</div>';
    }
}

async function renderEffectsInShop(container) {
    if (!supabaseClient) { container.innerHTML = '<div style="grid-column: 1/-1; text-align: center; color: #888;">Сервис недоступен</div>'; return; }
    try {
        const { data: items } = await supabaseClient.from('effects').select('*');
        const { data: owned } = await supabaseClient.from('user_inventory').select('item_id').eq('user_id', MY_ID).eq('item_type', 'effect');
        const ownedIds = new Set((owned || []).map(o => String(o.item_id)));
        if (currentShopTab !== 'effects') return;

        let stats = getStats();
        let itemsToShow = items || [];
        if (currentShopView === 'inventory') itemsToShow = itemsToShow.filter(e => ownedIds.has(String(e.id)));

        let html = '';
        itemsToShow.forEach(e => {
            const isActive = String(stats.active_effect) === String(e.id);
            const isOwned = ownedIds.has(String(e.id));
            let btnHtml = isActive
                ? `<div style="font-size:12px; color:#2ecc71; font-weight:bold; margin-top:5px;">Активен</div>`
                : isOwned
                    ? `<div style="font-size:12px; color:#ffd700; font-weight:bold; margin-top:5px;">Надеть</div>`
                    : `<div style="font-size:12px; color:#5b5bff; font-weight:bold; margin-top:5px;">${e.price}</div>`;
            if (isActive && currentShopView === 'inventory') btnHtml += `<button onclick="event.stopPropagation(); resetEffect();" class="ripple-btn" style="margin-top:5px; background:rgba(255,45,120,0.1); border:1px solid rgba(255,45,120,0.3); color:#ff2d78; padding:4px 8px; border-radius:6px; font-size:11px; width:100%; cursor:pointer;">Снять</button>`;
            const key = cachePreviewItem(e);
            html += `<div class="shop-item" onclick="startPreviewById('effect', '${key}')"><div class="shop-img ${e.css_class}" style="background: #111; display:flex; align-items:center; justify-content:center;"><div class="avatar" style="width:40px; height:40px; font-size:12px; background:#333; border:1px solid #555;">AA</div></div><div class="shop-info"><div class="shop-name">${escapeHTML(e.name)}</div>${btnHtml}</div></div>`;
        });
        container.innerHTML = html || `<div style="grid-column: 1/-1; text-align: center; color: #888;">${currentShopView === 'inventory' ? 'В инвентаре пусто' : 'Пока нет эффектов'}</div>`;
    } catch (e) {
        console.error(e);
        container.innerHTML = '<div style="grid-column: 1/-1; text-align: center; color: #ff4444;">Ошибка загрузки</div>';
    }
}

async function renderBadgesInShop(container) {
    if (!supabaseClient) { container.innerHTML = '<div style="grid-column: 1/-1; text-align: center; color: #888;">Сервис недоступен</div>'; return; }
    try {
        const { data: items } = await supabaseClient.from('badges').select('*');
        const { data: owned } = await supabaseClient.from('user_inventory').select('item_id').eq('user_id', MY_ID).eq('item_type', 'badge');
        const ownedIds = new Set((owned || []).map(o => String(o.item_id)));
        if (currentShopTab !== 'badges') return;

        let stats = getStats();
        let itemsToShow = items || [];
        if (currentShopView === 'inventory') itemsToShow = itemsToShow.filter(b => ownedIds.has(String(b.id)));

        let html = '';
        const rarities = [
            { key: 'common', name: 'Обычные', color: '#ccc', class: 'common' },
            { key: 'rare', name: 'Редкие', color: '#00d2ff', class: 'rare' },
            { key: 'epic', name: 'Эпические', color: '#b44aff', class: 'epic' },
            { key: 'legendary', name: 'Легендарные', color: '#ffd700', class: 'legendary' }
        ];
        rarities.forEach(rarity => {
            const list = itemsToShow.filter(b => (b.rarity || 'common') === rarity.key);
            if (list.length === 0) return;
            html += `<div class="shop-category-header ${rarity.class}"><span style="color: ${rarity.color};">●</span> ${rarity.name}<span class="count">${list.length}</span></div>`;
            list.forEach(b => {
                const isActive = String(stats.active_badge) === String(b.id);
                const isOwned = ownedIds.has(String(b.id));
                let btnHtml = isActive
                    ? `<div style="font-size:12px; color:#2ecc71; font-weight:bold; margin-top:5px;">Активен</div>`
                    : isOwned
                        ? `<div style="font-size:12px; color:#ffd700; font-weight:bold; margin-top:5px;">Надеть</div>`
                        : `<div style="font-size:12px; color:#5b5bff; font-weight:bold; margin-top:5px;">${b.price}</div>`;
                if (isActive && currentShopView === 'inventory') btnHtml += `<button onclick="event.stopPropagation(); resetBadge();" class="ripple-btn" style="margin-top:5px; background:rgba(255,45,120,0.1); border:1px solid rgba(255,45,120,0.3); color:#ff2d78; padding:4px 8px; border-radius:6px; font-size:11px; width:100%; cursor:pointer;">Снять</button>`;
                const key = cachePreviewItem(b);
                html += `<div class="shop-item" onclick="startPreviewById('badge', '${key}')"><div class="shop-img" style="background: #222; display:flex; align-items:center; justify-content:center;"><img src="${safeUrl(b.image_url)}" style="width:50px; height:50px; object-fit:contain;"></div><div class="shop-info"><div class="shop-name">${escapeHTML(b.name)}</div>${btnHtml}</div></div>`;
            });
        });
        container.innerHTML = html || `<div style="grid-column: 1/-1; text-align: center; color: #888;">${currentShopView === 'inventory' ? 'В инвентаре пусто' : 'Пока нет значков'}</div>`;
    } catch (e) {
        console.error(e);
        container.innerHTML = '<div style="grid-column: 1/-1; text-align: center; color: #ff4444;">Ошибка загрузки</div>';
    }
}

async function buyItem(type, itemId, price, btnEl = null) {
    if (btnEl) btnEl.disabled = true;
    try {
        const result = await oaXPCall('oa_xp_buy', {p_type:type, p_item:String(itemId)});
        if (!result) return;
        showToast(result.already_owned ? 'Предмет уже в инвентаре' : 'Покупка успешна!');
        const equip = {title:applyTitle, effect:applyEffect, badge:applyBadge, frame:applyFrame}[type];
        if (equip) await equip(itemId);
    } catch (error) {
        showToast(error.message === 'not_enough_coins' ? 'Недостаточно монет!' : 'Не удалось купить предмет');
    } finally { if (btnEl) btnEl.disabled = false; }
}

async function applyTitle(titleId) { if (!supabaseClient) return; let stats = getStats(); try { await supabaseClient.from('users').update({ active_title: titleId }).eq('id', MY_ID); stats.active_title = titleId; saveStats(stats); showToast('Титул надет!'); await loadProfileData(); switchShopView('inventory'); } catch {} }
async function resetTitle() { if (!supabaseClient) return; let stats = getStats(); try { await supabaseClient.from('users').update({ active_title: null }).eq('id', MY_ID); stats.active_title = null; saveStats(stats); ACTIVE_TITLE_DATA = null; showToast('Титул снят'); await loadProfileData(); switchShopView('inventory'); } catch {} }
async function applyEffect(effectId) { if (!supabaseClient) return; let stats = getStats(); try { await supabaseClient.from('users').update({ active_effect: effectId }).eq('id', MY_ID); stats.active_effect = effectId; saveStats(stats); showToast('Эффект надет!'); await loadProfileData(); switchShopView('inventory'); } catch {} }
async function resetEffect() { if (!supabaseClient) return; let stats = getStats(); try { await supabaseClient.from('users').update({ active_effect: null }).eq('id', MY_ID); stats.active_effect = null; saveStats(stats); ACTIVE_EFFECT_CSS = ''; showToast('Эффект снят'); await loadProfileData(); switchShopView('inventory'); } catch {} }
async function applyBadge(badgeId) { if (!supabaseClient) return; let stats = getStats(); try { await supabaseClient.from('users').update({ active_badge: badgeId }).eq('id', MY_ID); stats.active_badge = badgeId; saveStats(stats); showToast('Значок надет!'); await loadProfileData(); switchShopView('inventory'); } catch {} }
async function resetBadge() { if (!supabaseClient) return; let stats = getStats(); try { await supabaseClient.from('users').update({ active_badge: null }).eq('id', MY_ID); stats.active_badge = null; saveStats(stats); ACTIVE_BADGE_URL = ''; showToast('Значок снят'); await loadProfileData(); switchShopView('inventory'); } catch {} }
async function applyFrame(frameId) { if (!supabaseClient) return; let stats = getStats(); try { await supabaseClient.from('users').update({ active_frame: frameId }).eq('id', MY_ID); stats.active_frame = frameId; saveStats(stats); showToast('Рамка обновлена!'); await loadProfileData(); switchShopView('inventory'); } catch {} }

async function buyBanner(bannerId) {
    const account = MY_ID;
    try {
        if (!await oaXPCall('oa_xp_buy', {p_type:'banner', p_item:String(bannerId)}) || account !== MY_ID) return;
        const {error} = await supabaseClient.from('users').update({active_banner:bannerId}).eq('id',account);
        if (error) { showToast('Баннер в инвентаре, но не удалось его надеть'); return; }
        showToast('Баннер надет!');
        await loadProfileData();
        switchShopView('inventory');
    } catch (error) {
        showToast(error.message === 'not_enough_coins' ? 'Недостаточно монет!' : 'Не удалось получить баннер');
    }
}

async function resetBanner() {
    if (!MY_ID || !supabaseClient) return;
    const {error} = await supabaseClient.from('users').update({active_banner:null}).eq('id',MY_ID);
    if (error) { showToast('Не удалось снять баннер'); return; }
    ACTIVE_BANNER_URL = '';
    const bannerEl = document.getElementById('profile-banner');
    if (bannerEl) bannerEl.style.backgroundImage = 'none';
    showToast('Баннер снят');
    await loadProfileData();
    switchShopView('inventory');
}

// ==========================================
// 8. ДРУЗЬЯ
// ==========================================
function switchFriendsTab(tab, element) {
    currentFriendsTab = tab;
    document.querySelectorAll('.my-list-tabs .my-list-tab').forEach(el => el.classList.remove('active'));
    if (element) element.classList.add('active');
    document.getElementById('friends-list-container').style.display = tab === 'friends' ? 'block' : 'none';
    document.getElementById('requests-list-container').style.display = tab === 'requests' ? 'block' : 'none';
    if (tab === 'friends') loadFriends();
    else loadFriendRequests();
}

async function loadFriends() {
    const listContainer = document.getElementById('friends-list-container');
    if (!listContainer || !supabaseClient || !MY_ID) return;
    listContainer.innerHTML = Skeletons.friends(3);
    const friendIdEl = document.getElementById('my-friend-id');
    if (friendIdEl) friendIdEl.textContent = MY_PUBLIC_ID || '...';

    try {
        const { data: accepted } = await supabaseClient.from('friends').select('friend_id').eq('user_id', MY_ID).eq('status', 'accepted');
        if (!accepted || accepted.length === 0) {
            listContainer.innerHTML = `
            <div style="padding: 40px 20px; text-align: center; display: flex; flex-direction: column; align-items: center; justify-content: center;">
                <div style="width: 80px; height: 80px; background: rgba(91,91,255,0.1); border-radius: 50%; display: flex; align-items: center; justify-content: center; margin-bottom: 20px;">
                    <svg style="width: 40px; height: 40px; fill: none; stroke: #5b5bff; stroke-width: 1.5;"><use href="#oa-friends"></use></svg>
                </div>
                <h3 style="color: #fff; font-size: 18px; margin-bottom: 8px;">Пока никого нет</h3>
                <p style="color: #888; font-size: 14px; line-height: 1.5; margin-bottom: 20px;">Здесь будут твои друзья. Попроси друга зайти в профиль, скопировать свой ID и отправь его сюда!</p>
                <button onclick="shareMyId()" class="ripple-btn" style="background: linear-gradient(90deg, #5b5bff, #7d7dff); color: #fff; border: none; padding: 14px 24px; border-radius: 14px; font-size: 15px; font-weight: 700; cursor: pointer; box-shadow: 0 8px 25px rgba(91,91,255,0.4); display: flex; align-items: center; gap: 8px;">
                    <svg style="width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 2;"><use href="#oa-send"></use></svg> Пригласить друга
                </button>
            </div>`;
            return;
        }
        const accIds = accepted.map(f => f.friend_id);
        const { data: accUsers } = await supabaseClient.from('users').select('*').in('id', accIds);
        if (!accUsers || accUsers.length === 0) {
            listContainer.innerHTML = '<div style="padding: 20px; color: #888; text-align: center;">Ошибка загрузки друзей</div>';
            return;
        }
        let html = '';
        accUsers.forEach(friend => {
            const nameChar = friend.name && friend.name[0] ? escapeHTML(friend.name[0].toUpperCase()) : '?';
            const avatarUrl = friend.avatar_url ? safeUrl(friend.avatar_url) : '';
            html += `<div class="friend-card" data-id="${escapeHTML(String(friend.id))}" onclick="openFriendProfileFromCard(this)"><div class="friend-avatar">${avatarUrl ? `<img src="${avatarUrl}" onerror="this.style.display='none'; this.parentElement.innerHTML='${nameChar}';">` : nameChar}</div><div class="friend-info"><h3>${escapeHTML(friend.name)}</h3><p>ID: ${escapeHTML(friend.public_id || '...')} • Ур. ${Math.floor((friend.xp || 0) / 100) + 1}</p></div><div style="margin-left: auto; color: #5b5bff; font-size: 20px;">›</div></div>`;
        });
        listContainer.innerHTML = html;
    } catch (e) {
        console.error(e);
        listContainer.innerHTML = '<div style="padding: 20px; text-align: center; color: #ff4444;">Ошибка</div>';
    }
}

function openFriendProfileFromCard(el) {
    const id = el.dataset.id;
    if (id) openFriendProfile(id);
}

async function loadFriendRequests() {
    const container = document.getElementById('requests-list-container');
    if (!container || !supabaseClient || !MY_ID) return;
    container.innerHTML = Skeletons.friends(2);
    try {
        const { data: incoming } = await supabaseClient.from('friends').select('user_id').eq('friend_id', MY_ID).eq('status', 'pending');
        const { data: outgoing } = await supabaseClient.from('friends').select('friend_id').eq('user_id', MY_ID).eq('status', 'pending');
        let html = '';
        if (incoming && incoming.length > 0) {
            html += '<h3 style="padding: 0 20px 10px; font-size: 16px; color: #ffd700;">Входящие заявки</h3>';
            const inIds = incoming.map(f => f.user_id);
            const { data: inUsers } = await supabaseClient.from('users').select('*').in('id', inIds);
            if (inUsers && inUsers.length > 0) {
                inUsers.forEach(u => {
                    const nameChar = u.name && u.name[0] ? escapeHTML(u.name[0].toUpperCase()) : '?';
                    const avatarUrl = u.avatar_url ? safeUrl(u.avatar_url) : '';
                    html += `<div class="friend-card" style="background: rgba(255,215,0,0.05); border-color: rgba(255,215,0,0.2);"><div class="friend-avatar">${avatarUrl ? `<img src="${avatarUrl}" onerror="this.style.display='none'; this.parentElement.innerHTML='${nameChar}';">` : nameChar}</div><div class="friend-info"><h3>${escapeHTML(u.name)}</h3><p>ID: ${escapeHTML(u.public_id || '...')}</p></div><div style="display: flex; gap: 8px; margin-left: auto;"><button data-action="accept-friend" data-id="${escapeHTML(String(u.id))}" class="ripple-btn" style="background: #2ecc71; color: #fff; border: none; padding: 8px 12px; border-radius: 10px; font-weight: bold; cursor: pointer; display: flex; align-items: center; justify-content: center;"><svg style="width:16px;height:16px;fill:none;stroke:#fff;stroke-width:2;"><use href="#oa-check"></use></svg></button><button data-action="reject-friend" data-id="${escapeHTML(String(u.id))}" class="ripple-btn" style="background: rgba(255,45,120,0.15); color: #ff2d78; border: 1px solid rgba(255,45,120,0.3); padding: 8px 12px; border-radius: 10px; font-weight: bold; cursor: pointer; display: flex; align-items: center; justify-content: center;"><svg style="width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:2;"><use href="#oa-close"></use></svg></button></div></div>`;
                });
            }
        }
        if (outgoing && outgoing.length > 0) {
            html += '<h3 style="padding: 20px 20px 10px; font-size: 16px; color: #00d2ff;">Исходящие заявки</h3>';
            const outIds = outgoing.map(f => f.friend_id);
            const { data: outUsers } = await supabaseClient.from('users').select('*').in('id', outIds);
            if (outUsers && outUsers.length > 0) {
                outUsers.forEach(u => {
                    const nameChar = u.name && u.name[0] ? escapeHTML(u.name[0].toUpperCase()) : '?';
                    const avatarUrl = u.avatar_url ? safeUrl(u.avatar_url) : '';
                    html += `<div class="friend-card" style="opacity: 0.8;"><div class="friend-avatar">${avatarUrl ? `<img src="${avatarUrl}" onerror="this.style.display='none'; this.parentElement.innerHTML='${nameChar}';">` : nameChar}</div><div class="friend-info"><h3>${escapeHTML(u.name)}</h3><p>ID: ${escapeHTML(u.public_id || '...')}</p></div><div style="margin-left: auto; display: flex; align-items: center; gap: 10px;"><span style="font-size: 12px; color: #888;">Ожидает...</span><button data-action="cancel-request" data-id="${escapeHTML(String(u.id))}" class="ripple-btn" style="background: rgba(255,255,255,0.1); border: 1px solid rgba(255,255,255,0.2); color: #ccc; padding: 8px 12px; border-radius: 10px; font-size: 12px; font-weight: 600; cursor: pointer;">Отменить</button></div></div>`;
                });
            }
        }
        if (!html) {
            html = `<div style="padding: 40px 20px; text-align: center;"><div style="width: 60px; height: 60px; background: rgba(91,91,255,0.05); border-radius: 50%; display: flex; align-items: center; justify-content: center; margin: 0 auto 15px;"><svg style="width: 30px; height: 30px; fill: none; stroke: #5b5bff; stroke-width: 1.5;"><use href="#oa-message"></use></svg></div><h3 style="color: #fff; font-size: 16px; margin-bottom: 5px;">Заявок нет</h3><p style="color: #888; font-size: 13px;">Входящие и исходящие заявки будут здесь</p></div>`;
        }
        container.innerHTML = html;
    } catch (e) {
        console.error(e);
        container.innerHTML = '<div style="padding: 20px; text-align: center; color: #ff4444;">Ошибка загрузки</div>';
    }
}

document.addEventListener('click', (e) => {
    const acceptBtn = e.target.closest('[data-action="accept-friend"]');
    if (acceptBtn) { e.stopPropagation(); acceptFriend(acceptBtn.dataset.id); return; }
    const rejectBtn = e.target.closest('[data-action="reject-friend"]');
    if (rejectBtn) { e.stopPropagation(); rejectFriend(rejectBtn.dataset.id); return; }
    const cancelBtn = e.target.closest('[data-action="cancel-request"]');
    if (cancelBtn) { e.stopPropagation(); cancelFriendRequest(cancelBtn.dataset.id); return; }
});

async function searchFriend() {
    const searchId = document.getElementById('friend-search-input').value.trim();
    const resultContainer = document.getElementById('search-result-container');
    if (!searchId) return;
    if (!supabaseClient) return;
    if (String(searchId) === String(MY_PUBLIC_ID)) {
        resultContainer.innerHTML = '<div style="color: #ffd700; text-align: center; font-size: 14px; padding: 10px;">Это ваш ID</div>';
        return;
    }
    resultContainer.innerHTML = '<div style="color: #888; text-align: center; font-size: 14px; padding: 10px;">Поиск...</div>';
    try {
        const { data: userData } = await supabaseClient.from('users').select('*').eq('public_id', searchId).single();
        if (!userData) {
            resultContainer.innerHTML = '<div style="color: #ff4444; text-align: center; font-size: 14px; padding: 10px;">Игрок с таким ID не найден</div>';
            return;
        }
        const nameChar = userData.name && userData.name[0] ? escapeHTML(userData.name[0].toUpperCase()) : '?';
        const avatarUrl = userData.avatar_url ? safeUrl(userData.avatar_url) : '';
        resultContainer.innerHTML = `<div class="friend-card" style="margin: 0; background: rgba(91,91,255,0.1); border-color: #5b5bff;"><div class="friend-avatar">${avatarUrl ? `<img src="${avatarUrl}">` : nameChar}</div><div class="friend-info"><h3>${escapeHTML(userData.name)}</h3><p>ID: ${escapeHTML(userData.public_id || '...')}</p></div><button onclick="sendFriendRequest('${escapeHTML(String(userData.id))}')" style="background: #5b5bff; color: #fff; border: none; padding: 8px 15px; border-radius: 10px; font-weight: bold; margin-left: auto; cursor: pointer;">Заявка</button></div>`;
    } catch {
        resultContainer.innerHTML = '<div style="color: #ff4444; text-align: center; font-size: 14px; padding: 10px;">Ошибка поиска</div>';
    }
}

async function sendFriendRequest(friendId) {
    if (!supabaseClient) { showToast('Нет соединения'); return; }
    if (!MY_ID) { showToast('Сначала войдите в аккаунт'); return; }
    if (String(friendId) === String(MY_ID)) { showToast('Нельзя добавить себя'); return; }

    try {
        const { data: existing, error: exErr } = await supabaseClient
            .from('friends').select('id, status')
            .eq('user_id', MY_ID).eq('friend_id', friendId).maybeSingle();
        if (exErr) console.warn('Ошибка проверки заявки:', exErr);

        if (existing) {
            if (existing.status === 'accepted') showToast('Вы уже друзья!');
            else showToast('Заявка уже отправлена');
            return;
        }

        const { data: reverse } = await supabaseClient
            .from('friends').select('id, status')
            .eq('user_id', friendId).eq('friend_id', MY_ID).maybeSingle();

        if (reverse) {
            if (reverse.status === 'accepted') { showToast('Вы уже друзья!'); return; }
            const { error: acceptErr } = await supabaseClient.from('friends')
                .update({ status: 'accepted' }).eq('id', reverse.id);
            if (acceptErr) { console.error(acceptErr); showToast('Ошибка: ' + acceptErr.message); return; }
            await supabaseClient.from('friends').insert({ user_id: MY_ID, friend_id: friendId, status: 'accepted' });
            showToast('Вы теперь друзья!');
            return;
        }

        const { error } = await supabaseClient.from('friends').insert({
            user_id: MY_ID, friend_id: friendId, status: 'pending'
        });

        if (error) {
            console.error('Ошибка отправки заявки:', error);
            if (error.code === '23505') showToast('Заявка уже отправлена');
            else if (error.code === '42501') showToast('Ошибка прав доступа к БД');
            else showToast('Ошибка: ' + (error.message || 'неизвестно'));
            return;
        }

        document.getElementById('search-result-container').innerHTML = '';
        document.getElementById('friend-search-input').value = '';
        showToast('Заявка отправлена!');

        const reqTab = document.querySelector('.my-list-tabs .my-list-tab:nth-child(2)');
        if (reqTab) switchFriendsTab('requests', reqTab);
    } catch (e) {
        console.error('Критическая ошибка:', e);
        showToast('Ошибка соединения');
    }
}

async function acceptFriend(userId) {
    if (!supabaseClient) return;
    try {
        const { error: upErr } = await supabaseClient.from('friends')
            .update({ status: 'accepted' })
            .eq('user_id', userId).eq('friend_id', MY_ID);
        if (upErr) { console.error(upErr); showToast('Ошибка: ' + upErr.message); return; }

        const { error: insErr } = await supabaseClient.from('friends').insert({
            user_id: MY_ID, friend_id: userId, status: 'accepted'
        });
        if (insErr && insErr.code !== '23505') console.error(insErr);

        showToast('Заявка принята!');
        loadFriendRequests();
        loadFriends();
    } catch (e) { console.error(e); showToast('Ошибка'); }
}

async function rejectFriend(userId) {
    if (!supabaseClient) return;
    try {
        await supabaseClient.from('friends').delete().eq('user_id', userId).eq('friend_id', MY_ID);
        showToast('Заявка отклонена');
        loadFriendRequests();
    } catch (e) { console.error(e); }
}

async function cancelFriendRequest(friendId) {
    if (!supabaseClient) return;
    try {
        await supabaseClient.from('friends').delete().eq('user_id', MY_ID).eq('friend_id', friendId).eq('status', 'pending');
        showToast('Заявка отменена');
        loadFriendRequests();
    } catch (e) { console.error(e); showToast('Ошибка'); }
}

async function removeFriend(friendId) {
    if (!supabaseClient) return;
    try {
        const { error } = await supabaseClient.from('friends').delete().or(`and(user_id.eq.${MY_ID},friend_id.eq.${friendId}),and(user_id.eq.${friendId},friend_id.eq.${MY_ID})`);
        if (error) throw error;
        showToast('Удален из друзей');
        switchTab('friends');
    } catch (e) { console.error(e); showToast('Ошибка удаления'); }
}

async function openFriendProfile(id, name = '') {
    if (!oaRequireAccount()) return;
    if (!supabaseClient) return;
    if (window._currentFriendLoadingId === id) return;
    window._currentFriendLoadingId = id;

    switchTab('friend-profile');
    const container = document.getElementById('friend-profile-content');
    container.innerHTML = '<div style="text-align: center; padding: 40px; color: #888;">Загрузка...</div>';

    try {
        const { data: friend, error } = await supabaseClient.from('users').select('*').eq('id', id).single();
        if (error || !friend) throw new Error('Не найден');

        let friendshipStatus = 'none';
        if (MY_ID && MY_ID !== id) {
            const { data: outReq } = await supabaseClient.from('friends')
                .select('status').eq('user_id', MY_ID).eq('friend_id', id).limit(1);
            if (outReq && outReq.length > 0) {
                friendshipStatus = outReq[0].status === 'accepted' ? 'accepted' : 'pending_out';
            } else {
                const { data: inReq } = await supabaseClient.from('friends')
                    .select('status').eq('user_id', id).eq('friend_id', MY_ID).limit(1);
                if (inReq && inReq.length > 0) {
                    friendshipStatus = inReq[0].status === 'accepted' ? 'accepted' : 'pending_in';
                }
            }
        }

        const {level:lvl, progress:currentLevelXP} = oaLevel(friend.xp);

        let friendBannerUrl = '';
        if (friend.active_banner) {
            const { data: b } = await supabaseClient.from('banners').select('image_url').eq('id', friend.active_banner).single();
            if (b) friendBannerUrl = safeUrl(b.image_url);
        }

        let friendTitleHtml = '';
        if (friend.active_title) {
            const { data: t } = await supabaseClient.from('titles').select('*').eq('id', friend.active_title).single();
            if (t) {
                if (t.is_animated) friendTitleHtml = `<div class="user-title-display animated-title" data-title="${escapeHTML(t.animation_key || 'gold')}" style="margin-top: 10px;"><span class="title-text">${escapeHTML(t.name)}</span></div>`;
                else friendTitleHtml = `<div class="user-title-display" style="color: ${escapeHTML(t.color)}; border-color: ${escapeHTML(t.color)}; margin-top: 10px;">${escapeHTML(t.name)}</div>`;
            }
        }

        let friendEffectClass = '';
        if (friend.active_effect) {
            const { data: e } = await supabaseClient.from('effects').select('css_class').eq('id', friend.active_effect).single();
            if (e) friendEffectClass = e.css_class;
        }

        let friendBadgeHtml = '';
        if (friend.active_badge) {
            const { data: bd } = await supabaseClient.from('badges').select('image_url').eq('id', friend.active_badge).single();
            const safeBadge = bd ? safeUrl(bd.image_url) : '';
            if (safeBadge) friendBadgeHtml = `<img src="${safeBadge}" class="user-badge-icon" alt="badge">`;
        }

        const avatarUrl = friend.avatar_url ? safeUrl(friend.avatar_url) : '';
        const nameChar = friend.name && friend.name[0] ? escapeHTML(friend.name[0].toUpperCase()) : '?';
        const avatarHtml = avatarUrl ? `<img src="${avatarUrl}" style="width: 100%; height: 100%; object-fit: cover;">` : nameChar;

        // ✅ Аватарка теперь 110px, как и в основном профиле
        container.innerHTML = `
            <div style="padding-bottom: 40px;">
                <div id="friend-profile-banner" style="position: relative; width: 100%; height: 280px; background: ${friendBannerUrl ? `url('${friendBannerUrl}')` : 'linear-gradient(180deg, #2a2a3e 0%, #14141f 100%)'}; background-size: cover; background-position: center; border-bottom-left-radius: 24px; border-bottom-right-radius: 24px;">
                    <div class="effect-container" id="friend-particle-container" style="border-radius: 0 0 24px 24px;"></div>
                    <div style="position: absolute; bottom: -55px; left: 50%; transform: translateX(-50%); z-index: 10;">
                        <div class="avatar-container" id="friend-avatar-wrap" style="position: relative; width: 110px; height: 110px; margin: 0;">
                            <div class="avatar" style="width: 100%; height: 100%; border-radius: 50%; background: #222; border: 4px solid #14141f; display: flex; align-items: center; justify-content: center; font-size: 40px; font-weight: bold; overflow: hidden; position: relative; z-index: 2;">
                                ${avatarHtml}
                            </div>
                        </div>
                    </div>
                </div>

                <div style="padding: 70px 20px 20px 20px; text-align: center; position: relative; z-index: 5;">
                    <h1 style="font-size: 28px; font-weight: 900; color: #fff; margin-bottom: 8px; line-height: 1.1; display: flex; align-items: center; justify-content: center; gap: 8px;">
                        ${escapeHTML(friend.name)}
                        ${friendBadgeHtml}
                    </h1>
                    ${friendTitleHtml ? `<div style="margin-bottom: 15px;">${friendTitleHtml}</div>` : ''}
                    <div class="id-container" style="background: transparent; border: 1px solid rgba(255,255,255,0.15); padding: 10px 20px; border-radius: 16px; display: inline-flex; align-items: center; gap: 10px; margin: 0 auto;">
                        <span style="color: #888; font-size: 13px; font-weight: 500;">ID:</span>
                        <span style="color: #fff; font-weight: 700; font-size: 16px; letter-spacing: 1px;">${escapeHTML(friend.public_id || '...')}</span>
                    </div>
                </div>

                <div style="padding: 0 20px;">
                    <div class="xp-capsule">
                        <div style="position: absolute; left: 0; top: 0; bottom: 0; width: ${currentLevelXP}%; background: linear-gradient(90deg, rgba(123,104,238,0.85), rgba(100,149,237,0.85)); z-index: 1; border-radius: 12px;"></div>
                        <div style="position: relative; z-index: 4; display: flex; justify-content: space-between; align-items: center; width: 100%;">
                            <div style="font-size: 12px; font-weight: 900; color: #fff; text-shadow: 0 1px 3px rgba(0,0,0,0.8);">LVL: ${lvl}${OA_XP_MILESTONES.some(([level]) => lvl >= level) ? ` · ${escapeHTML(oaRank(lvl, true))}` : ''}</div>
                            <div style="font-size: 11px; font-weight: 700; color: #fff; text-shadow: 0 1px 3px rgba(0,0,0,0.8);">${lvl === 999 ? 'Макс. уровень' : `${currentLevelXP} / 100 XP`}</div>
                        </div>
                    </div>
                </div>

                <div style="padding: 15px 20px;">
                    <div style="display: flex; gap: 10px; justify-content: space-between;">
                        <div class="ripple-btn" style="flex: 1; background: #14141f; border: 1px solid rgba(255,255,255,0.05); border-radius: 16px; padding: 12px 10px; text-align: center; display: flex; flex-direction: column; justify-content: center; align-items: center; opacity: 0.5;">
                            <svg style="width: 24px; height: 24px; fill: none; stroke: #5b5bff; stroke-width: 2; margin-bottom: 4px;"><use href="#oa-clock"></use></svg>
                            <div style="font-size: 10px; color: #888; text-transform: uppercase; font-weight: 600;">История</div>
                        </div>
                        <div style="flex: 1; background: #14141f; border: 1px solid rgba(255,255,255,0.05); border-radius: 16px; padding: 12px 10px; text-align: center;">
                            <div style="font-size: 20px; font-weight: 900; color: #ff4500; margin-bottom: 2px;">${friend.days_streak || 1}</div>
                            <div style="font-size: 10px; color: #888; text-transform: uppercase; font-weight: 600;">Дней</div>
                        </div>
                        <div class="ripple-btn" style="flex: 1; background: #14141f; border: 1px solid rgba(255,255,255,0.05); border-radius: 16px; padding: 12px 10px; text-align: center; display: flex; flex-direction: column; justify-content: center; align-items: center; opacity: 0.5;">
                            <div style="font-size: 20px; font-weight: 900; color: #ffd700; margin-bottom: 2px;">${(friend.unlocked_achievements || []).length}</div>
                            <div style="font-size: 10px; color: #888; text-transform: uppercase; font-weight: 600;">Ачивок</div>
                        </div>
                    </div>
                </div>

                <div style="padding: 15px 20px 0 20px;">
                    <div style="background: rgba(20, 20, 31, 0.6); border-radius: 20px; padding: 20px; border: 1px solid rgba(255,255,255,0.05); overflow: hidden;">
                        <div style="margin-bottom: 20px;">
                            <h3 style="font-size: 18px; color: #fff; margin: 0; display: flex; align-items: center; gap: 8px;">Статистика</h3>
                        </div>
                        <div style="display: flex; align-items: center; justify-content: space-between; gap: 15px;">
                            <div style="flex: 1; display: flex; flex-direction: column; gap: 12px;">
                                <div style="display: flex; align-items: center; gap: 10px; font-size: 15px; font-weight: 500;"><div style="width: 16px; height: 16px; border-radius: 4px; background: #6b8e23; box-shadow: 0 0 8px rgba(107,142,35,0.6);"></div><span style="color: #aaa; flex: 1;">Смотрю</span><span style="color: #fff; font-weight: 700;" id="friend-stat-watching">0</span></div>
                                <div style="display: flex; align-items: center; gap: 10px; font-size: 15px; font-weight: 500;"><div style="width: 16px; height: 16px; border-radius: 4px; background: #a259ff; box-shadow: 0 0 8px rgba(162,89,255,0.6);"></div><span style="color: #aaa; flex: 1;">В планах</span><span style="color: #fff; font-weight: 700;" id="friend-stat-planned">0</span></div>
                                <div style="display: flex; align-items: center; gap: 10px; font-size: 15px; font-weight: 500;"><div style="width: 16px; height: 16px; border-radius: 4px; background: #5b5bff; box-shadow: 0 0 8px rgba(91,91,255,0.6);"></div><span style="color: #aaa; flex: 1;">Просмотрено</span><span style="color: #fff; font-weight: 700;" id="friend-stat-completed">0</span></div>
                                <div style="display: flex; align-items: center; gap: 10px; font-size: 15px; font-weight: 500;"><div style="width: 16px; height: 16px; border-radius: 4px; background: #ff69b4; box-shadow: 0 0 8px rgba(255,105,180,0.6);"></div><span style="color: #aaa; flex: 1;">Любимое</span><span style="color: #fff; font-weight: 700;" id="friend-stat-favorite">0</span></div>
                                <div style="display: flex; align-items: center; gap: 10px; font-size: 15px; font-weight: 500;"><div style="width: 16px; height: 16px; border-radius: 4px; background: #e74c3c; box-shadow: 0 0 8px rgba(231,76,60,0.6);"></div><span style="color: #aaa; flex: 1;">Заброшено</span><span style="color: #fff; font-weight: 700;" id="friend-stat-dropped">0</span></div>
                            </div>
                            <div style="position: relative; width: 120px; height: 120px; flex-shrink: 0; display: flex; justify-content: center; align-items: center;">
                                <div id="friend-donut-chart" style="width: 100%; height: 100%; border-radius: 50%; background: conic-gradient(#2a2a3e 0% 100%); position: relative; display: flex; align-items: center; justify-content: center; filter: drop-shadow(0 0 10px rgba(255,255,255,0.1));">
                                    <div style="width: 70%; height: 70%; background: #14141f; border-radius: 50%; position: absolute; box-shadow: inset 0 0 15px rgba(0,0,0,0.5);"></div>
                                </div>
                            </div>
                        </div>
                        <div style="margin-top: 20px; border-top: 1px solid rgba(255,255,255,0.05); padding-top: 15px; display: flex; flex-direction: column; gap: 10px;">
                            <div style="display: flex; justify-content: space-between; font-size: 15px; color: #ccc;">
                                <span>Время просмотра:</span>
                                <span style="font-weight: 700; color: #fff;" id="friend-stat-total-time">~ 0 дней 0 часов</span>
                            </div>
                            <div style="display: flex; justify-content: space-between; font-size: 15px; color: #ccc;">
                                <span>Всего серий:</span>
                                <span style="font-weight: 700; color: #fff;">${friend.episodes_watched || 0}</span>
                            </div>
                        </div>
                    </div>
                </div>

                <div style="padding: 20px;">
                    <div style="background: rgba(20, 20, 31, 0.6); border-radius: 20px; padding: 20px; border: 1px solid rgba(255,255,255,0.05); overflow: hidden;">
                        <h3 style="font-size: 18px; color: #fff; margin: 0 0 15px 0; display: flex; align-items: center; gap: 8px;">
                            Любимые жанры
                        </h3>
                        <div id="friend-genre-chart-container" style="display: flex; align-items: flex-end; justify-content: space-between; height: 140px; gap: 8px; padding-bottom: 10px; border-bottom: 1px solid rgba(255,255,255,0.1); margin-bottom: 15px;"></div>
                        <div style="font-size: 12px; color: #888; line-height: 1.5;">
                            На основе списка аниме этого пользователя.
                        </div>
                    </div>
                </div>

                <div style="padding: 0 20px 20px 20px;">
                    ${id !== MY_ID && friendshipStatus === 'accepted' ? `<button onclick="removeFriend('${escapeHTML(String(friend.id))}')" class="ripple-btn" style="width: 100%; padding: 14px; border-radius: 14px; border: 1px solid rgba(255,45,120,0.3); background: rgba(255,45,120,0.1); color: #ff2d78; font-weight: bold; font-size: 15px; cursor: pointer;">Удалить из друзей</button>` : ''}
                </div>
            </div>
        `;

        if (id !== MY_ID) {
            const avatarWrap = document.getElementById('friend-avatar-wrap');
            if (avatarWrap) {
                if (friendshipStatus === 'accepted') {
                    // ничего
                } else if (friendshipStatus === 'pending_out') {
                    const btn = document.createElement('div');
                    btn.style.cssText = 'position: absolute; bottom: 0; right: 0; background: #2ecc71; width: 32px; height: 32px; border-radius: 50%; display: flex; align-items: center; justify-content: center; border: 3px solid #14141f; z-index: 10; box-shadow: 0 4px 10px rgba(0,0,0,0.5); cursor: default;';
                    btn.innerHTML = '<svg style="width: 16px; height: 16px; fill: none; stroke: #fff; stroke-width: 2.5; stroke-linecap: round; stroke-linejoin: round;"><use href="#oa-check"></use></svg>';
                    avatarWrap.appendChild(btn);
                } else if (friendshipStatus === 'pending_in') {
                    const btn = document.createElement('button');
                    btn.className = 'ripple-btn';
                    btn.style.cssText = 'position: absolute; bottom: 0; right: 0; background: #ffd700; width: 32px; height: 32px; border-radius: 50%; display: flex; align-items: center; justify-content: center; border: 3px solid #14141f; z-index: 10; box-shadow: 0 4px 10px rgba(0,0,0,0.5); cursor: pointer;';
                    btn.innerHTML = '<svg style="width: 16px; height: 16px; fill: none; stroke: #14141f; stroke-width: 2.5; stroke-linecap: round; stroke-linejoin: round;"><use href="#oa-check"></use></svg>';
                    btn.onclick = async (e) => {
                        e.stopPropagation();
                        btn.style.pointerEvents = 'none';
                        btn.style.background = '#2ecc71';
                        btn.innerHTML = '<svg style="width: 16px; height: 16px; fill: none; stroke: #fff; stroke-width: 2.5; stroke-linecap: round; stroke-linejoin: round;"><use href="#oa-check"></use></svg>';
                        await acceptFriend(friend.id);
                    };
                    avatarWrap.appendChild(btn);
                } else {
                    const btn = document.createElement('button');
                    btn.className = 'ripple-btn';
                    btn.style.cssText = 'position: absolute; bottom: 0; right: 0; background: #5b5bff; width: 32px; height: 32px; border-radius: 50%; display: flex; align-items: center; justify-content: center; border: 3px solid #14141f; z-index: 10; cursor: pointer; box-shadow: 0 4px 10px rgba(0,0,0,0.5);';
                    btn.innerHTML = '<svg style="width: 16px; height: 16px; fill: none; stroke: #fff; stroke-width: 2.5; stroke-linecap: round; stroke-linejoin: round;"><use href="#oa-plus"></use></svg>';
                    btn.onclick = async (e) => {
                        e.stopPropagation();
                        btn.style.pointerEvents = 'none';
                        btn.style.background = '#2ecc71';
                        btn.innerHTML = '<svg style="width: 16px; height: 16px; fill: none; stroke: #fff; stroke-width: 2.5; stroke-linecap: round; stroke-linejoin: round;"><use href="#oa-check"></use></svg>';
                        await sendFriendRequest(friend.id);
                    };
                    avatarWrap.appendChild(btn);
                }
            }
        }

        setTimeout(() => {
            renderEffectParticles(document.getElementById('friend-particle-container'), friendEffectClass);
            loadProfileStats(id, true);
            loadGenreChart(id, true);
        }, 100);

    } catch (e) {
        console.error(e);
        container.innerHTML = '<div style="text-align: center; padding: 40px; color: #ff4444;">Ошибка загрузки профиля</div>';
    } finally {
        window._currentFriendLoadingId = null;
    }
}

// Берёт английское название из данных карточки или загружает его из Shikimori.
async function getAnimeEnglishTitle(anime) {
    const direct = [anime?.title_english, anime?.english_title, anime?.titleEnglish,
        anime?.titles?.english, anime?.titles?.en, anime?.name_english, anime?.nameEnglish]
        .map(value => playerText(value, '').trim()).find(Boolean);
    if (direct) return direct;

    const shikimoriId = getAnimeShikimoriId(anime);
    if (!shikimoriId) return '';
    try {
        const details = await API_Shikimori.get(shikimoriId);
        return [details?.name, details?.title_english, details?.english,
            details?.titles?.english, details?.titles?.en]
            .map(value => playerText(value, '').trim()).find(Boolean) || '';
    } catch (error) {
        console.warn('Не удалось получить английское название Shikimori:', error);
        return '';
    }
}

// ==========================================
// 9. ПЛЕЕР — AniLiberty API v1 + HLS
// ==========================================
let currentAnimeForPlayer = null, selectedVoice = 'AniLiberty', selectedPlayer = 'HLS.js';
let selectedPlayerId = 'hls';
let currentAniLibertyReleases = [], currentAniLibertyEpisodes = [], currentAniLibertyRelease = null;
let isAniLibertySearchLoading = false;
let currentAniLibertySearchDiagnostics = { anime: null, seasonNumber: null, attempts: [] };
let oaRecentRequest = 0;
let oaWatchBackTab = 'episodes';
let oaHomeVisit = 0;
const ANILIBERTY_API_BASE = 'https://aniliberty.top/api/v1';
const VOICES = [{ id: 'anilibria', name: 'AniLiberty', icon: '🎙️' }];
const PLAYERS = [{ id: 'hls', name: 'Встроенный HLS-плеер', icon: '▶️' }];

function playerText(value, fallback = '') {
    if (value == null) return fallback;
    if (typeof value === 'string' || typeof value === 'number') return String(value);
    if (Array.isArray(value)) return value.map(x => playerText(x)).filter(Boolean).join(', ') || fallback;
    if (typeof value === 'object') {
        for (const key of ['main', 'ru', 'russian', 'english', 'name', 'title', 'value', 'description', 'alternative']) {
            if (value[key] != null) {
                const text = playerText(value[key]);
                if (text) return text;
            }
        }
    }
    return fallback;
}

async function aniLibertyRequest(path, signal) {
    const response = await fetch(ANILIBERTY_API_BASE + path, { signal, headers: { Accept: 'application/json' } });
    const text = await response.text();
    let data;
    try { data = JSON.parse(text); }
    catch (_) { throw new Error(`API вернул не JSON (HTTP ${response.status}).`); }
    if (!response.ok) throw new Error(`AniLiberty API: HTTP ${response.status}`);
    return data;
}

function collectPlayerArrays(root, predicate, maxDepth = 8) {
    const found = [], seen = new Set();
    function visit(value, depth) {
        if (!value || typeof value !== 'object' || depth > maxDepth || seen.has(value)) return;
        seen.add(value);
        if (Array.isArray(value)) {
            if (value.length && value.some(item => item && typeof item === 'object') && predicate(value)) found.push(value);
            value.forEach(item => visit(item, depth + 1));
        } else Object.values(value).forEach(item => visit(item, depth + 1));
    }
    visit(root, 0);
    return found;
}

function getAniLibertyReleaseList(data) {
    const arrays = collectPlayerArrays(data, arr => arr.some(item => item && typeof item === 'object' && (item.id != null || item.alias || item.release_id)));
    if (arrays.length) return arrays.sort((a, b) => b.length - a.length)[0];
    if (Array.isArray(data)) return data;
    return data && typeof data === 'object' ? [data] : [];
}

function getAniLibertyReleaseKey(release) {
    return release?.alias ?? release?.id ?? release?.release_id ?? release?.code ?? null;
}

function getAniLibertyReleaseTitle(release) {
    return playerText(release?.name, '') || playerText(release?.title, '') || playerText(release?.name_english, '') || playerText(release?.alias, '') || `Релиз ${release?.id ?? ''}`;
}

function getAniLibertyEpisodes(data) {
    if (Array.isArray(data?.episodes)) return data.episodes;
    const arrays = collectPlayerArrays(data, arr => arr.some(item => item && typeof item === 'object' && (
        item.ordinal != null || item.episode != null || item.hls_480 || item.hls_720 || item.hls_1080 || item.mp4
    )));
    return arrays.sort((a, b) => b.length - a.length)[0] || [];
}

function getAniLibertyStreams(episode) {
    const streams = new Map(), visited = new Set();
    function walk(value, path, depth) {
        if (!value || typeof value !== 'object' || visited.has(value) || depth > 7) return;
        visited.add(value);
        for (const [key, child] of Object.entries(value)) {
            const label = path ? `${path}_${key}` : key;
            if (typeof child !== 'string') { walk(child, label, depth + 1); continue; }
            if (!child.trim() || /(^|_)(preview|thumbnail|poster|sprite|trailer|teaser|opening|ending)(_|$)/i.test(label)) continue;
            const mp4 = /\.mp4(?:[?#]|$)/i.test(child) || /(^|_)mp4(_|$)/i.test(label);
            const hls = /\.m3u8(?:[?#]|$)/i.test(child) || /hls|m3u8/i.test(label);
            if (!mp4 && !hls) continue;
            let url;
            try { url = new URL(child, ANILIBERTY_API_BASE + '/'); } catch (_) { continue; }
            if (!/^https?:$/.test(url.protocol)) continue;
            const height = Number(label.match(/(?:^|_)(2160|1440|1080|720|576|540|480|360|288|240|184)(?:p)?(?:_|$)/i)?.[1]) || 0;
            const previous = streams.get(url.href);
            if (!previous || height > previous.height) streams.set(url.href, {url:url.href, height, hls:hls && !mp4, label});
        }
    }
    walk(episode, '', 0);
    return [...streams.values()].sort((x, y) => y.height - x.height);
}

function ensureAniLibertyPlayerStyles() {
    if (document.getElementById('oa-aniliberty-player-style')) return;
    const style = document.createElement('style');
    style.id = 'oa-aniliberty-player-style';
    style.textContent = `
      .oa-al-release{background:#14141f;border:1px solid rgba(255,255,255,.12);padding:16px;border-radius:14px;color:#fff}
      .oa-al-muted{color:#aaa;font-size:13px;margin-top:5px;overflow-wrap:anywhere}
      .oa-al-episode{background:#14141f;border:1px solid rgba(255,255,255,.1);padding:14px;border-radius:12px;color:#fff;display:flex;flex-direction:column;gap:10px}
      .oa-al-streams{display:flex;flex-wrap:wrap;gap:8px}
      .oa-al-streams button{border:0;border-radius:9px;background:#5b5bff;color:#fff;padding:10px 13px;font-weight:700;cursor:pointer}
    `;
    document.head.appendChild(style);
}

function appendAniLibertyDiagnosticDetails(container) {
    const diagnostics = currentAniLibertySearchDiagnostics || { attempts: [] };
    const wrap = document.createElement('section');
    wrap.className = 'oa-al-release';
    const heading = document.createElement('h3');
    heading.className = 'oa-al-release-title';
    heading.textContent = 'Диагностика поиска';
    const note = document.createElement('p');
    note.className = 'oa-al-muted';
    const anime = diagnostics.anime || {};
    const targetSeason = diagnostics.seasonNumber;
    note.textContent = `Карточка Shikimori: ${anime.title_ru || anime.title || 'без названия'}${anime.title_english ? ` · ${anime.title_english}` : ''}${anime.year ? ` · ${anime.year}` : ''}${targetSeason ? ` · ожидаемый сезон ${targetSeason}` : ' · номер сезона не распознан'}. Результаты ниже — кандидаты из API; сезон сверяйте по данным и списку серий.`;
    wrap.append(heading, note);

    const shikimoriDetails = document.createElement('details');
    shikimoriDetails.style.cssText = 'margin-top:10px;padding:10px;border:1px solid rgba(255,255,255,.1);border-radius:10px';
    const shikimoriSummary = document.createElement('summary');
    shikimoriSummary.textContent = 'Поля выбранного аниме Shikimori';
    const shikimoriPre = document.createElement('pre');
    shikimoriPre.style.cssText = 'max-height:360px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;font-size:12px;color:#ddd';
    shikimoriPre.textContent = diagnostics.animeRaw || 'Данные карточки недоступны';
    shikimoriDetails.append(shikimoriSummary, shikimoriPre);
    wrap.appendChild(shikimoriDetails);

    const attemptsTitle = document.createElement('div');
    attemptsTitle.className = 'oa-al-muted';
    attemptsTitle.style.marginTop = '12px';
    attemptsTitle.textContent = 'Запросы к AniLiberty (ответы API):';
    wrap.appendChild(attemptsTitle);
    if (!diagnostics.attempts?.length) {
        const empty = document.createElement('div'); empty.className = 'oa-al-muted'; empty.textContent = 'Запросы ещё не выполнены.'; wrap.appendChild(empty);
    }
    (diagnostics.attempts || []).forEach((attempt, index) => {
        const details = document.createElement('details');
        details.style.cssText = 'margin-top:8px;padding:10px;border:1px solid rgba(255,255,255,.1);border-radius:10px';
        const summary = document.createElement('summary');
        summary.textContent = `${index + 1}. ${attempt.label} — запрос: ${attempt.query}; найдено объектов: ${attempt.count ?? 0}${attempt.error ? `; ошибка: ${attempt.error}` : ''}`;
        const pre = document.createElement('pre');
        pre.style.cssText = 'max-height:420px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;font-size:11px;color:#ddd';
        pre.textContent = attempt.rawText || (attempt.error ? attempt.error : 'Пустой ответ');
        details.append(summary, pre); wrap.appendChild(details);
    });
    container.appendChild(wrap);
}

function oaFlowCard(icon, heading, detail, action, disabled = false) {
    const card = document.createElement('button');
    card.type = 'button'; card.className = 'oa-flow-card'; card.disabled = disabled;
    const glyph = document.createElement('span'); glyph.className = 'oa-flow-icon'; glyph.textContent = icon; glyph.setAttribute('aria-hidden','true');
    const text = document.createElement('span');
    const title = document.createElement('strong'); title.textContent = heading;
    const description = document.createElement('small'); description.textContent = detail;
    const arrow = document.createElement('span'); arrow.className = 'oa-flow-arrow'; arrow.textContent = '›'; arrow.setAttribute('aria-hidden','true');
    text.append(title,description); card.append(glyph,text,arrow);
    card.addEventListener('click', action);
    return card;
}
const OA_VOICE_PROVIDERS = [{label:'AniLibria', releases:() => currentAniLibertyReleases, open:loadAniLibertyRelease}];
function renderVoiceSelection() {
    const container = document.getElementById('voice-list');
    if (!container) return;
    if (isAniLibertySearchLoading) {
        container.innerHTML = '<div class="oa-al-loading">Ищем доступные озвучки…</div>';
        return;
    }
    const season = currentAniLibertySearchDiagnostics?.seasonNumber;
    const cards = OA_VOICE_PROVIDERS.flatMap(provider => {
        const releases = provider.releases();
        return releases.map(release => {
            const seasons = getAniLibertyReleaseSeasonNumbers(release);
            const mismatch = Boolean(season && seasons.length && !seasons.includes(season));
            const count = getAniLibertyReleaseEpisodeCount(release);
            const detail = [releases.length > 1 ? getAniLibertyReleaseTitle(release) : 'Русская озвучка', mismatch ? 'Другой сезон' : count ? `Серий: ${count}` : ''].filter(Boolean).join(' · ');
            return oaFlowCard('♫',provider.label,detail,() => provider.open(release),mismatch);
        });
    });
    if (cards.length) container.replaceChildren(...cards);
    else container.innerHTML = '<div class="oa-al-empty">Доступные озвучки не найдены.</div>';
}

function getAnimeJapaneseTitle(anime) {
    return [anime?.title_japanese, anime?.japanese_title, anime?.titleJapanese,
        anime?.japanese, anime?.titles?.japanese, anime?.titles?.ja]
        .map(x => playerText(x, '').trim()).find(Boolean) || '';
}

// Определяет явно указанную нумерацию сезона в заголовке.
function seasonNumberFromText(value) {
    const text = String(value ?? '').toLowerCase().replace(/[‐‑‒–—]/g, '-');
    const ordinals = { first:1, second:2, third:3, fourth:4, fifth:5, sixth:6, seventh:7, eighth:8, ninth:9, tenth:10,
        первый:1, первая:1, второй:2, вторая:2, третий:3, третья:3, четвертый:4, четвёртый:4, четвертая:4, четвёртая:4, пятый:5, пятая:5 };
    let m = text.match(/\b(?:season|series|сезон)\s*#?\s*(\d{1,2})\b/i)
        || text.match(/\b(\d{1,2})(?:st|nd|rd|th)?[\s._-]*(?:season|series)\b/i)
        || text.match(/(?:^|\s)(\d{1,2})\s*[- ]?(?:й|ый|ой|я)?\s*сезон(?:\s|$)/i)
        || text.match(/\b(?:s|season)[\s._-]?(\d{1,2})\b/i)
        || text.match(/第\s*(\d{1,2})\s*期/);
    if (m) return Number(m[1]);
    m = text.match(/\b(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)\s+season\b/i)
        || text.match(/\bseason\s+(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)\b/i);
    if (m) return ordinals[m[1].toLowerCase()] || null;
    m = text.match(/(?:^|\s)(первый|первая|второй|вторая|третий|третья|четвертый|четвёртый|четвертая|четвёртая|пятый|пятая)\s+сезон(?:\s|$)/i);
    return m ? (ordinals[m[1].toLowerCase()] || null) : null;
}

function getAnimeSeasonInfo(anime) {
    const titles = [anime?.title_english, anime?.english_title, anime?.titleEnglish,
        anime?.titles?.english, anime?.titles?.en, anime?.title_raw, anime?.title,
        anime?.title_ru, getAnimeJapaneseTitle(anime)]
        .map(x => playerText(x, '').trim()).filter(Boolean);
    for (const title of titles) {
        const number = seasonNumberFromText(title);
        if (number) return { number, title };
    }
    return { number: null, title: '' };
}

function getAniLibertyReleaseSeasonNumbers(release) {
    const numbers = new Set(), seen = new Set();
    const titleKeys = /^(name|title|name_english|title_english|english|russian|alias|slug|code|season|series|part|ordinal)$/i;
    function visit(value, key = '', depth = 0) {
        if (value == null || depth > 7) return;
        if (typeof value === 'number' || typeof value === 'string') {
            if (/season|series|season_number|seasonnumber|number_of_season/i.test(key) && /^\s*\d{1,2}\s*$/.test(String(value))) numbers.add(Number(value));
            if (titleKeys.test(key) || /season|series/i.test(key)) {
                const parsed = seasonNumberFromText(value);
                if (parsed) numbers.add(parsed);
            }
            return;
        }
        if (typeof value !== 'object' || seen.has(value)) return;
        seen.add(value);
        if (Array.isArray(value)) { value.forEach((item, i) => visit(item, key || String(i), depth + 1)); return; }
        for (const [childKey, child] of Object.entries(value)) visit(child, childKey, depth + 1);
    }
    visit(release);
    return [...numbers];
}

function filterAniLibertyReleasesForSeason(releases, seasonNumber) {
    if (!seasonNumber) return { matched: releases, unmarked: releases, exact: false };
    const exact = [], unmarked = [];
    for (const release of releases) {
        const seasons = getAniLibertyReleaseSeasonNumbers(release);
        if (seasons.includes(seasonNumber)) exact.push(release);
        else if (!seasons.length) unmarked.push(release);
    }
    return { matched: exact.length ? exact : unmarked, unmarked, exact: exact.length > 0 };
}

function normalizeAniTitle(value) {
    return String(value || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
        .replace(/ё/g, 'е').replace(/[’'`]/g, '')
        .replace(/\b(?:19|20)\d{2}\b/g, ' ')
        .replace(/[^a-zа-яё0-9]+/gi, ' ').replace(/\s+/g, ' ').trim();
}
function releaseTitleCandidates(release) {
    const titles = [], seen = new Set();
    const wanted = /^(name|title|name_ru|title_ru|russian|name_english|title_english|english|japanese|original|alternative|alias|slug)$/i;
    function visit(value, key='', depth=0) {
        if (value == null || depth > 6) return;
        if (typeof value === 'string' || typeof value === 'number') {
            const text=String(value).trim();
            if (wanted.test(key) && text && !seen.has(text)) { seen.add(text); titles.push(text); }
            return;
        }
        if (typeof value !== 'object') return;
        if (Array.isArray(value)) { value.forEach((v,i)=>visit(v,key || String(i),depth+1)); return; }
        for (const [k,v] of Object.entries(value)) visit(v,k,depth+1);
    }
    visit(release);
    return titles;
}
function getAnimeReleaseYear(anime) {
    const sources = [
        anime?.year, anime?.premiereDate, anime?.aired_on, anime?.start_date,
        anime?.release_year, anime?.aired?.from, anime?.published?.from
    ];
    for (const value of sources) {
        const match = String(value ?? '').match(/\b(?:19|20)\d{2}\b/);
        if (match) return Number(match[0]);
    }
    return null;
}

function makeAniLibertySearchTitle(title) {
    // AniLiberty search works well with a title slug; keep all title words, do not fuzzy-match.
    return normalizeAniTitle(title).replace(/\s+/g, '-');
}

function getAnimeShikimoriId(anime) {
    const raw = anime?.shikimoriId ?? anime?.rawId ?? anime?.shikimori_id ?? anime?.id;
    const match = String(raw ?? '').match(/\d+/);
    return match ? String(Number(match[0])) : '';
}

function getAnimeMalId(anime) {
    const raw = anime?.mal_id ?? anime?.idMal ?? anime?.mal?.id;
    const match = String(raw ?? '').match(/\d+/);
    return match ? String(Number(match[0])) : '';
}

function getAniLibertyExternalIds(release) {
    const ids = {};
    const shiki = release?.shikimori?.id ?? release?.shikimori_id ?? release?.shikimoriId;
    const mal = release?.mal?.id ?? release?.mal_id ?? release?.malId;
    if (shiki != null && String(shiki).match(/\d+/)) ids.shikimori = String(Number(String(shiki).match(/\d+/)[0]));
    if (mal != null && String(mal).match(/\d+/)) ids.mal = String(Number(String(mal).match(/\d+/)[0]));
    return ids;
}

function isRelevantAniLibertyRelease(release, anime) {
    const expectedShiki = getAnimeShikimoriId(anime);
    const expectedMal = getAnimeMalId(anime);
    const actual = getAniLibertyExternalIds(release);
    const comparable = [];
    if (expectedShiki && actual.shikimori) comparable.push(actual.shikimori === expectedShiki);
    if (expectedMal && actual.mal) comparable.push(actual.mal === expectedMal);
    // A supplied external ID is authoritative; a different anime ID must not pass by title.
    if (comparable.length) return comparable.every(Boolean);
    const expectedTitles = [anime?.title_english, anime?.title_ru, anime?.title_raw, anime?.title]
        .map(value => normalizeAniTitle(value)).filter(Boolean);
    if (!expectedTitles.length) return false;
    return releaseTitleCandidates(release).some(title => expectedTitles.includes(normalizeAniTitle(title)));
}

function getAniLibertyReleaseEpisodeCount(release) {
    for (const value of [release?.episodes_total, release?.episodes_count, release?.episodes, release?.episode_count]) {
        const n = Number(typeof value === 'object' ? value?.total ?? value?.count : value);
        if (Number.isFinite(n) && n > 0) return n;
    }
    return null;
}

function filterExactTitleReleasesForSeason(releases, seasonNumber) {
    if (!seasonNumber) return releases;
    const exact = [], unmarked = [];
    for (const release of releases) {
        const seasons = getAniLibertyReleaseSeasonNumbers(release);
        if (seasons.includes(seasonNumber)) exact.push(release);
        else if (!seasons.length) unmarked.push(release);
    }
    // Prefer explicit season matches; retain releases with no season metadata only if no exact season was found.
    return exact.length ? exact : unmarked;
}

async function startWatching(anime) {
    if (!anime || !anime.id) { showToast('Ошибка: аниме не найдено'); return; }
    const request = ++oaRecentRequest;
    oaSelectedReleaseKey = null;
    currentAnimeForPlayer = anime; currentAniLibertyRelease = null; currentAniLibertyEpisodes = []; currentAniLibertyReleases = [];
    isAniLibertySearchLoading = true;
    selectedVoice = 'AniLiberty';
    const heading = document.getElementById('player-title');
    const list = document.getElementById('player-list');
    if (heading) heading.textContent = 'Выбор плеера';
    if (list) list.innerHTML = '<div class="oa-al-loading">Собираю результаты AniLiberty и проверяю сезон…</div>';
    renderPlayerSelection();
    switchTab('player');
    try {
        const englishTitle = (await getAnimeEnglishTitle(anime)).trim();
        if (request !== oaRecentRequest) return;
        const russianTitle = playerText(anime.title_ru || anime.russian || '', '').trim();
        const year = getAnimeReleaseYear(anime);
        const seasonInfo = getAnimeSeasonInfo({ ...anime, title_english: englishTitle || anime.title_english });
        const animeSummary = {
            id: anime.id ?? null,
            shikimori_id: getAnimeShikimoriId(anime) || null,
            mal_id: getAnimeMalId(anime) || null,
            title: playerText(anime.title, ''),
            title_ru: russianTitle,
            title_english: englishTitle,
            title_raw: playerText(anime.title_raw, ''),
            year: year,
            inferred_season: seasonInfo.number,
            kind: anime.kind ?? null,
            status: anime.status ?? null
        };
        let animeRaw = '{}';
        try { animeRaw = JSON.stringify(anime, null, 2) || '{}'; } catch (_) { animeRaw = 'Не удалось сериализовать объект карточки.'; }
        currentAniLibertySearchDiagnostics = { anime: animeSummary, animeRaw: animeRaw.slice(0,16000), seasonNumber: seasonInfo.number, attempts: [] };

        const attempts = [];
        const englishSlug = makeAniLibertySearchTitle(englishTitle);
        if (englishTitle && englishSlug) {
            attempts.push({ label: 'английское название из карточки Shikimori (slug)', query: englishSlug });
            if (year) attempts.push({ label: 'английское название + год', query: `${englishSlug}-${year}` });
        }
        if (russianTitle) attempts.push({ label: 'русское название из карточки Shikimori', query: russianTitle });
        if (!attempts.length) throw new Error('В карточке аниме нет английского и русского названия для поиска.');

        const unique = new Map();
        for (const attempt of attempts) {
            const diagnostic = { ...attempt, count: 0, rawText: '', error: '' };
            currentAniLibertySearchDiagnostics.attempts.push(diagnostic);
            try {
                const data = await aniLibertyRequest('/app/search/releases?query=' + encodeURIComponent(attempt.query));
                if (request !== oaRecentRequest) return;
                let rawText = ''; try { rawText = JSON.stringify(data, null, 2) || 'null'; } catch (_) { rawText = String(data); }
                diagnostic.rawText = rawText.slice(0,18000) + (rawText.length>18000 ? '\n… (ответ обрезан в диагностике)' : '');
                const releases = getAniLibertyReleaseList(data).filter(item => item && typeof item === 'object');
                diagnostic.count = releases.length;
                for (const release of releases) {
                    const key = getAniLibertyReleaseKey(release);
                    if (key == null) continue;
                    const mapKey = String(key);
                    if (unique.has(mapKey)) {
                        const existing = unique.get(mapKey);
                        if (!existing.__oaSearchSources.includes(attempt.label)) existing.__oaSearchSources.push(attempt.label);
                    } else {
                        unique.set(mapKey, { ...release, __oaSearchSources: [attempt.label] });
                    }
                }
            } catch (error) {
                if (request !== oaRecentRequest) return;
                diagnostic.error = String(error?.message || error);
                diagnostic.rawText = `Ошибка запроса: ${diagnostic.error}`;
            }
        }
        const allSearchCandidates = [...unique.values()];
        currentAniLibertyReleases = allSearchCandidates.filter(release => isRelevantAniLibertyRelease(release, animeSummary));
        currentAniLibertySearchDiagnostics.totalCandidates = allSearchCandidates.length;
        currentAniLibertySearchDiagnostics.rejectedCandidates = allSearchCandidates.length - currentAniLibertyReleases.length;
        if (!currentAniLibertyReleases.length && currentAniLibertySearchDiagnostics.attempts.some(attempt => attempt.error)) throw new Error('Не удалось завершить поиск');
        selectedPlayerId = 'hls';
        isAniLibertySearchLoading = false;
        renderPlayerSelection();
    } catch (error) {
        if (request !== oaRecentRequest) return;
        isAniLibertySearchLoading = false;
        if (list) list.innerHTML = `<div class="oa-al-error">${escapeHTML(String(error.message || error))}</div>`;
    }
}

function renderPlayerSelection() {
    const container = document.getElementById('player-list');
    if (!container) return;
    container.replaceChildren();
    if (isAniLibertySearchLoading || !currentAnimeForPlayer) {
        const loading = document.createElement('div');
        loading.className = 'oa-al-loading';
        loading.textContent = 'Ищем доступные релизы…';
        container.appendChild(loading);
        return;
    }
    if (!currentAniLibertyReleases.length) {
        const empty = document.createElement('div');
        empty.className = 'oa-al-empty';
        empty.textContent = 'Для этого аниме нет доступных релизов AniLiberty.';
        container.appendChild(empty);
        return;
    }
    container.append(oaFlowCard('▶', 'OnikaPlayer', 'Встроенный плеер', () => switchTab('voice')));
}

let oaEpisodeStatus = '';
let oaSelectedReleaseKey = null;
async function loadAniLibertyRelease(release) {
    const key = getAniLibertyReleaseKey(release);
    if (key == null) { showToast('Не удалось определить релиз'); return; }
    const request = ++oaRecentRequest;
    oaSelectedReleaseKey = key;
    currentAniLibertyRelease = release;
    currentAniLibertyEpisodes = [];
    oaEpisodeStatus = 'loading';
    const context = document.getElementById('oa-release-name');
    if (context) context.textContent = getAniLibertyReleaseTitle(release);
    selectedVoice = 'AniLibria'; selectedPlayer = 'OnikaPlayer';
    switchTab('episodes'); renderEpisodesSelection();
    try {
        const data = await aniLibertyRequest('/anime/releases/' + encodeURIComponent(String(key)));
        if (request !== oaRecentRequest) return;
        currentAniLibertyRelease = data?.data ?? data;
        currentAniLibertyEpisodes = getAniLibertyEpisodes(currentAniLibertyRelease);
        oaEpisodeStatus = '';
    } catch (_) {
        if (request !== oaRecentRequest) return;
        oaEpisodeStatus = 'error';
    }
    renderEpisodesSelection();
}

function renderEpisodesSelection() {
    const vt = document.getElementById('selected-voice-text'); if (vt) vt.textContent = 'AniLibria';
    const pt = document.getElementById('selected-player-text'); if (pt) pt.textContent = 'OnikaPlayer';
    const c = document.getElementById('episodes-list');
    if (!c) return;
    if (oaEpisodeStatus === 'loading') { c.innerHTML = '<div class="oa-al-loading">Загружаем серии…</div>'; return; }
    if (oaEpisodeStatus === 'error') { c.innerHTML = '<div class="oa-al-error">Не удалось загрузить серии. Вернитесь и выберите озвучку ещё раз.</div>'; return; }
    if (!currentAniLibertyEpisodes.length) {
        c.innerHTML = '<div class="oa-al-empty">Серии не загружены. Вернитесь и выберите озвучку.</div>';
        return;
    }
    c.replaceChildren();
    currentAniLibertyEpisodes.forEach((episode, index) => {
        const ordinal = episode.ordinal ?? episode.episode ?? episode.number ?? index + 1;
        const streams = getAniLibertyStreams(episode);
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'oa-al-episode-tile';
        button.dataset.oaProgressOrdinal = String(ordinal);
        const savedEpisode = oaSaved(currentAnimeForPlayer, currentAniLibertyRelease, ordinal);
        const completedEpisode = Boolean(savedEpisode?.done);
        button.textContent = `${completedEpisode ? '✓ ' : ''}${ordinal}`;
        button.classList.toggle('oa-episode-done', completedEpisode);
        button.setAttribute('aria-label', `Серия ${ordinal}${completedEpisode ? ', просмотрена' : ''}`);
        button.disabled = !streams.length;
        if (streams.length) button.addEventListener('click', () => openAniLibertyPlayer(streams, ordinal, episode));
        c.appendChild(button);
    });
}


// Keep only the first Shikimori screenshot (original and thumbnail of the same frame).
const oaContinueFrames = new Map();
function oaFirstContinueFrame(id) {
    if (!id) return Promise.resolve([]);
    const existing = oaContinueFrames.get(id);
    if (existing && existing.until > Date.now()) return existing.promise;
    const entry = {until:Infinity};
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    entry.promise = (async () => {
        try {
            const body = await API_Shikimori.request(`/animes/${encodeURIComponent(id)}/screenshots`, controller.signal);
            const data = body?.data ?? body;
            const frame = (Array.isArray(data) ? data : data?.screenshots)?.[0];
            const urls = (typeof frame === 'string' ? [frame] : [frame?.original, frame?.preview]).map(safeUrl).filter(Boolean);
            entry.until = Date.now() + (urls.length ? 30 * 60000 : 60000);
            return [...new Set(urls)];
        } catch (_) {
            entry.until = Date.now() + 60000;
            return [];
        } finally { clearTimeout(timer); }
    })();
    oaContinueFrames.set(id, entry);
    return entry.promise;
}

let oaHistoryOrigin = 'profile';
function openOaHistory(origin) {
    if (!oaTestAccount) { showAuthScreen(OA_LOGIN_REQUIRED); return; }
    oaHistoryOrigin = origin;
    switchTab('history');
}
function openOaHomeHistory() { openOaHistory('home'); }
function goBackFromOaHistory() { switchTab(oaHistoryOrigin); }
function renderOaPlayerHistory() {
    const section = document.getElementById('oa-player-history');
    const back = document.getElementById('oa-history-back');
    if (back) back.textContent = ({home: '← На главную', my: '← В Моё', profile: '← В профиль'})[oaHistoryOrigin];
    if (!section) return;
    const rows = Object.values(oaProgress()).filter(row => row?.animeId && row.title && row.releaseKey != null)
        .sort((a, b) => (b.updated || 0) - (a.updated || 0));
    const seen = new Set();
    section.replaceChildren();
    section.hidden = !rows.length;
    if (!rows.length) return;
    const heading = document.createElement('h2');
    heading.textContent = 'Просмотры в OnikaPlayer';
    section.append(heading);
    for (const row of rows) {
        if (seen.has(String(row.animeId))) continue;
        seen.add(String(row.animeId));
        const button = document.createElement('button');
        button.type = 'button';
        const title = document.createElement('strong');
        title.textContent = row.title;
        const info = document.createElement('span');
        info.textContent = `Серия ${row.ordinal} · ${row.done ? 'Просмотрена' : oaClock(Number(row.position) || 0)}`;
        button.append(title, info);
        const duration = Number(row.duration);
        const position = Number(row.position);
        const previousPercent = row.progress == null ? NaN : Number(row.progress);
        const percent = row.done ? 100 : (duration > 0 && Number.isFinite(duration) && Number.isFinite(position)
            ? Math.max(0, Math.min(100, position / duration * 100)) : previousPercent);
        if (Number.isFinite(percent) && percent >= 0 && percent <= 100) {
            const progress = document.createElement('progress');
            progress.max = 100;
            progress.value = percent;
            progress.setAttribute('aria-label', `Просмотрено ${Math.round(percent)}%`);
            button.append(progress);
        }
        button.addEventListener('click', () => resumeOaHistory(row, button, 'history'));
        section.append(button);
    }
}

function oaContinueDate(updated) {
    const stamp = Number(updated);
    if (!Number.isFinite(stamp) || stamp <= 0) return '';
    const date = new Date(stamp);
    if (isNaN(date.getTime())) return '';
    const minutes = Math.max(0, Math.floor((Date.now() - stamp) / 60000));
    if (!minutes) return 'Только что';
    const ago = (count, forms) => {
        const mod = count % 100;
        const n = count % 10;
        return count + ' ' + forms[mod > 10 && mod < 20 ? 2 : n === 1 ? 0 : n >= 2 && n <= 4 ? 1 : 2] + ' назад';
    };
    if (minutes < 60) return ago(minutes, ['минуту','минуты','минут']);
    if (minutes < 1440) return ago(Math.floor(minutes / 60), ['час','часа','часов']);
    const days = Math.floor(minutes / 1440);
    return days < 30 ? ago(days, ['день','дня','дней']) :
        [date.getDate(), date.getMonth() + 1, date.getFullYear()].map(n => String(n).padStart(2, '0')).join('.');
}

function oaRenderContinueHome() {
    const section = document.getElementById('section-continue');
    const list = document.getElementById('continue-list');
    if (!section || !list) return;
    if (!oaTestAccount || oaTestProfile?.show_continue === false) { section.hidden = true; list.replaceChildren(); return; }
    try {
        const seen = new Set();
        const rows = Object.values(oaProgress()).filter(row => row && typeof row.title === 'string' && row.title &&
            !row.done && ['number','string'].includes(typeof row.releaseKey) && ['number','string'].includes(typeof row.ordinal))
            .sort((a,b) => (Number(b.updated) || 0) - (Number(a.updated) || 0)).filter(row => {
                const key = String(row.animeId ?? row.releaseKey);
                if (seen.has(key)) return false;
                seen.add(key);
                return true;
            }).slice(0, 8);
        section.hidden = list.hidden = !rows.length;
        list.replaceChildren(...rows.map(row => {
            const card = document.createElement('button');
            card.type = 'button';
            card.className = 'oa-continue-card';
            const time = oaClock(Number(row.position));
            const date = oaContinueDate(row.updated);
            const progress = Number(row.duration) > 0 ? Number(row.position) / Number(row.duration) * 100 : Number(row.progress);
            const percent = Math.max(0, Math.min(100, Number.isFinite(progress) ? progress : 0));
            card.innerHTML = `<span class="oa-continue-image" aria-hidden="true"><img alt="" hidden decoding="async">
                <span class="oa-continue-badge oa-continue-episode">Серия ${escapeHTML(row.ordinal)}</span>
                <span class="oa-continue-badge oa-continue-time">${time}</span>
                <span class="oa-continue-play"><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M8 5 20 12 8 19z"/></svg></span>
                <span class="oa-continue-progress"><i style="width:${percent}%"></i></span>
                </span><span class="oa-continue-info"><strong>${escapeHTML(row.title)}</strong>${date ? `<span class="oa-continue-updated">${date}</span>` : ''}</span>`;
            card.setAttribute('aria-label', `Продолжить: ${row.title}, серия ${row.ordinal}, ${time}`);
            const image = card.querySelector('img');
            const episodeImage = safeUrl(row.episodeImage);
            const poster = safeUrl(row.poster);
            const id = getAnimeShikimoriId({shikimoriId:row.shikimoriId, id:row.animeId});
            image.onload = () => { image.hidden = false; };
            const fallback = () => {
                // Display the saved poster immediately rather than waiting on a screenshot request.
                if (poster && poster !== episodeImage) {
                    image.onerror = loadFrame;
                    image.src = poster;
                } else loadFrame();
            };
            function loadFrame() {
                oaFirstContinueFrame(id).then(urls => {
                    if (!card.isConnected) return;
                    const candidates = urls.filter(url => url !== poster && url !== episodeImage);
                    const next = () => {
                        const src = candidates.shift();
                        if (src) image.src = src;
                        else { image.hidden = true; image.onerror = null; image.removeAttribute('src'); }
                    };
                    image.onerror = next;
                    next();
                }).catch(error => console.warn('Превью недоступно', error));
            }
            if (episodeImage) { image.onerror = fallback; image.src = episodeImage; }
            else fallback();
            card.addEventListener('click', () => resumeOaHistory(row, card, 'home'));
            return card;
        }));
    } catch (error) {
        section.hidden = list.hidden = true;
        list.replaceChildren();
        console.warn('Не удалось показать продолжение просмотра', error);
    }
}

const OA_PLAYER_PREFS = 'onika.player.preferences.v1';
const OA_PLAYER_PROGRESS = 'onika.player.progress.v1';
const OA_PLAYER_DEFAULTS = {volume:1, muted:false, rate:1, quality:'', next:true, opening:false, ending:false, previews:true, pauseInBackground:false, keepScreenOn:true};
const OA_SOURCE_BASE = new URL('./', document.currentScript?.src || location.href);

function oaRead(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch (_) { return fallback; }
}
function oaWrite(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (_) {}
}
function oaAccountStorageKey(key, account = MY_ID) { return `${key}:${account}`; }
function oaReadPersonal(key, fallback) { return MY_ID ? oaRead(oaAccountStorageKey(key), fallback) : fallback; }
function oaWritePersonal(key, value) { if (MY_ID) oaWrite(oaAccountStorageKey(key), value); }
// Separate from the legacy Supabase identity and XP code.
const oaTestPlayerPending = new Map();
function oaTestPlayerStorageKey(key, accountId) { return `onika.relaxdev-test:${key}:${accountId}`; }
function oaReadTestPlayer(key, fallback) {
    const accountId = oaTestAccount?.id;
    if (!accountId) return fallback;
    const storageKey = oaTestPlayerStorageKey(key, accountId);
    const value = oaTestPlayerPending.get(storageKey) ?? oaRead(storageKey, fallback);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : fallback;
}
function oaWriteTestPlayer(key, value, accountId) {
    if (!accountId || accountId !== oaTestAccount?.id) return;
    const storageKey = oaTestPlayerStorageKey(key, accountId);
    try {
        localStorage.setItem(storageKey, JSON.stringify(value));
        oaTestPlayerPending.delete(storageKey);
    } catch (_) {
        const warn = key === OA_PLAYER_PROGRESS && !oaTestPlayerPending.has(storageKey);
        oaTestPlayerPending.set(storageKey, value);
        if (warn) showToast('Браузер не дал сохранить прогресс. Он доступен до обновления страницы.');
    }
}
function oaProgress() { return oaReadTestPlayer(OA_PLAYER_PROGRESS, {}); }
function oaSyncProgressRow(row) {
    if (!row || typeof row !== 'object') return null;
    const scalar = value => ['string', 'number'].includes(typeof value) ? String(value) : '';
    const text = (value, limit) => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f\ud800-\udfff]/gu, '').slice(0, limit).replace(/[\ud800-\udbff]$/u, '') : '';
    const image = value => {
        if (typeof value !== 'string' || !value || value.length > 768) return '';
        try {
            const url = new URL(value, 'https://onika-api-test.relaxdev.ru/');
            return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password && url.href.length <= 768 ? url.href : '';
        } catch { return ''; }
    };
    const animeId = scalar(row.animeId), releaseKey = scalar(row.releaseKey), ordinal = scalar(row.ordinal);
    const updated = Number(row.updated), position = Number(row.position), duration = Number(row.duration ?? 0);
    if (!/^[\w-]{1,80}$/.test(animeId) || !/^[\w.-]{1,160}$/.test(releaseKey) || !/^\d{1,6}(?:\.\d{1,6})?$/.test(ordinal)
        || !Number.isSafeInteger(updated) || updated <= 0 || !Number.isFinite(position) || position < 0 || position > 86400
        || !Number.isFinite(duration) || duration < 0 || duration > 86400 || typeof row.done !== 'boolean' || (!row.done && !position)) return null;
    const shikimoriId = scalar(row.shikimoriId), total = Number(row.total);
    const code = value => /^[a-z_]{1,32}$/i.test(scalar(value)) ? value : undefined;
    return {animeId, releaseKey, ordinal, title:text(row.title, 240), updated, position, duration, done:row.done,
        shikimoriId:/^\d{1,16}$/.test(shikimoriId) ? shikimoriId : '', poster:image(row.poster), episodeImage:image(row.episodeImage),
        kind:code(row.kind), status:code(row.status), total:Number.isInteger(total) && total > 0 && total <= 100000 ? total : undefined};
}
function oaSyncProgressKey(row) { return JSON.stringify([String(row.animeId), String(row.releaseKey), String(row.ordinal)]); }

let oaProgressSync = null;
let oaFirstPlaybackRequest = 0;
function oaResetProgressSync(account) {
    if (oaProgressSync) clearTimeout(oaProgressSync.timer);
    oaProgressSync = account ? {id:account.id, known:new Map(), timer:0, pulling:false, sending:false, lastPull:0, initial:null} : null;
}
function oaProgressSyncActive(state) {
    return state && state === oaProgressSync && state.id === oaTestAccount?.id && location.origin === oaTestOrigin;
}
async function oaProgressRequest(state, items, keepalive = false) {
    if (!oaProgressSyncActive(state) || oaTestAuthBusy && keepalive) throw new Error('Нет тестовой сессии');
    const headers = {'X-Onika-Progress-Account':state.id};
    const options = {headers, credentials:'same-origin', cache:'no-store'};
    if (!keepalive) options.signal = AbortSignal.timeout(9000);
    if (items) {
        options.method = 'POST';
        options.keepalive = keepalive;
        headers['X-Onika-Test'] = '1';
        headers['Content-Type'] = 'application/json';
        options.body = JSON.stringify({items});
    }
    const response = await fetch('/test-auth/progress', options);
    if (!response.ok) throw new Error(`Прогресс: HTTP ${response.status}`);
    const rows = await response.json();
    if (!Array.isArray(rows)) throw new Error('Нет ответа с прогрессом');
    return rows;
}
function oaLocalProgressRows(cache) {
    const rows = new Map();
    for (const raw of Object.values(cache)) {
        const row = oaSyncProgressRow(raw);
        if (!row) continue;
        const key = oaSyncProgressKey(row), prev = rows.get(key);
        rows.set(key, {...(prev && prev.updated > row.updated ? prev : row), done:row.done || Boolean(prev?.done)});
    }
    return rows;
}
function oaMergeProgress(state, rows, sent = new Map()) {
    if (!oaProgressSyncActive(state)) return;
    const cache = oaProgress(), local = oaLocalProgressRows(cache), merged = new Map();
    for (const input of rows) {
        const remote = oaSyncProgressRow(input);
        if (!remote) continue;
        const key = oaSyncProgressKey(remote), before = local.get(key), known = state.known.get(key);
        if (known && (known.updated > remote.updated || (known.updated === remote.updated && known.done && !remote.done))) continue;
        state.known.set(key, remote);
        const snapshot = sent.get(key);
        const stillSent = snapshot && before && JSON.stringify(snapshot) === JSON.stringify(before);
        const best = before && before.updated > remote.updated && !stillSent ? before : remote;
        const next = {...best, done:remote.done || Boolean(before?.done)};
        if (JSON.stringify(next) !== JSON.stringify(before)) merged.set(key, next);
    }
    if (!merged.size) return;
    const legacy = Object.entries(cache).filter(([,row]) => !oaSyncProgressRow(row));
    for (const [key,row] of merged) local.set(key,row);
    const combined = [...legacy, ...local].filter(([,row]) => row && typeof row === 'object')
        .sort((a,b) => Number(b[1].updated || 0) - Number(a[1].updated || 0)).slice(0,600);
    oaWriteTestPlayer(OA_PLAYER_PROGRESS, Object.fromEntries(combined), state.id);
    if (document.getElementById('screen-home')?.classList.contains('active')) oaRenderContinueHome();
    if (document.getElementById('screen-history')?.classList.contains('active')) renderOaPlayerHistory();
    if (document.getElementById('screen-episodes')?.classList.contains('active')) {
        const activeOrdinal = document.activeElement?.dataset.oaProgressOrdinal;
        renderEpisodesSelection();
        if (activeOrdinal != null) [...document.querySelectorAll('[data-oa-progress-ordinal]')]
            .find(button => button.dataset.oaProgressOrdinal === activeOrdinal)?.focus();
    }
}
function oaScheduleProgressSend(state, delay = 1200) {
    if (!oaProgressSyncActive(state) || state.timer) return;
    state.timer = setTimeout(() => { state.timer = 0; void oaSendProgress(state); }, delay);
}
async function oaSendProgress(state) {
    if (!oaProgressSyncActive(state) || state.sending || state.pulling) return;
    state.sending = true;
    let retry = false;
    try {
        const pending = [...oaLocalProgressRows(oaProgress()).entries()].filter(([key,row]) => {
            const remote = state.known.get(key);
            return !remote || row.updated > remote.updated || row.done && !remote.done;
        }).sort((a,b) => b[1].updated - a[1].updated);
        for (let index = 0; index < pending.length && oaProgressSyncActive(state); index += 6) {
            const sent = new Map(pending.slice(index,index+6));
            oaMergeProgress(state, await oaProgressRequest(state, [...sent.values()]), sent);
        }
        if (pending.length) oaScheduleProgressSend(state);
    } catch { retry = true; }
    finally {
        state.sending = false;
        if (retry) oaScheduleProgressSend(state, 30000);
    }
}
function oaPullProgress(force = false) {
    const state = oaProgressSync;
    if (!oaProgressSyncActive(state) || state.pulling || state.sending || (!force && Date.now() - state.lastPull < 15000)) return;
    state.lastPull = Date.now();
    state.pulling = true;
    const request = (async () => {
        try { oaMergeProgress(state, await oaProgressRequest(state)); }
        catch { /* Local playback remains available without the API. */ }
        finally { state.pulling = false; oaScheduleProgressSend(state); }
    })();
    if (!state.initial) state.initial = request.finally(() => { state.initialDone = true; });
}
function oaSyncProgressNow(row, keepalive) {
    const state = oaProgressSync;
    if (!oaProgressSyncActive(state)) return;
    oaScheduleProgressSend(state);
    if (keepalive) {
        const clean = oaSyncProgressRow(row);
        if (!clean) return;
        const sent = new Map([[oaSyncProgressKey(clean),clean]]);
        void oaProgressRequest(state, [clean], true).then(rows => oaMergeProgress(state,rows,sent)).catch(() => {});
    }
}
window.addEventListener('online', () => { oaPullProgress(true); oaScheduleProgressSend(oaProgressSync); });
window.addEventListener('pageshow', event => { if (event.persisted && !oaTestAuthBusy) void initAuth(); });

function oaOrdinal(episode, index) { return episode?.ordinal ?? episode?.episode ?? episode?.number ?? index + 1; }
function oaProgressReleaseKey(release) {
    const key = oaSelectedReleaseKey ?? getAniLibertyReleaseKey(release);
    return (typeof key === 'number' || typeof key === 'string') && String(key).trim() ? key : null;
}
function oaEpisodeKey(anime, release, ordinal) {
    return JSON.stringify([String(anime?.id ?? ''), String(oaProgressReleaseKey(release) ?? ''), String(ordinal)]);
}
function oaSaved(anime, release, ordinal, progress = oaProgress()) {
    const keys = new Set([oaProgressReleaseKey(release), release?.alias, release?.id, release?.release_id, release?.code]
        .filter(value => value != null && String(value).trim()).map(String));
    const animeId = String(anime?.id ?? '');
    const found = Object.values(progress).filter(row => row && String(row.animeId ?? '') === animeId && String(row.ordinal) === String(ordinal));
    const newest = rows => rows.sort((a,b) => Number(b.updated || 0) - Number(a.updated || 0))[0];
    return newest(found.filter(row => keys.has(String(row.releaseKey ?? ''))))
        ?? newest(found.filter(row => row.releaseKey == null || row.releaseKey === ''));
}
function oaClock(seconds) {
    const total = Math.floor(Math.max(0, Number.isFinite(seconds) ? seconds : 0));
    const minutes = Math.floor(total / 60);
    const rest = String(total % 60).padStart(2,'0');
    return minutes < 60 ? `${String(minutes).padStart(2,'0')}:${rest}` : `${Math.floor(minutes/60)}:${String(minutes%60).padStart(2,'0')}:${rest}`;
}
function oaNumber(value) {
    if (value == null || value === '') return NaN;
    if (typeof value === 'string' && /^\d+(?::\d{1,2}){1,2}(?:\.\d+)?$/.test(value)) return value.split(':').reduce((sum, part) => sum * 60 + Number(part), 0);
    return typeof value === 'number' || typeof value === 'string' ? Number(value) : NaN;
}
function oaSegments(episode) {
    return ['opening','ending'].map(kind => {
        const source = episode?.[kind] ?? episode?.skips?.[kind] ?? episode?.timings?.[kind];
        const start = oaNumber(source?.start ?? source?.start_time ?? source?.[0] ?? episode?.[`${kind}_start`]);
        const end = oaNumber(source?.stop ?? source?.end ?? source?.end_time ?? source?.[1] ?? episode?.[`${kind}_end`]);
        return {kind, start, end, title:kind === 'opening' ? 'Пропустить опенинг' : 'Пропустить эндинг'};
    }).filter(({start,end}) => Number.isFinite(start) && Number.isFinite(end) && start >= 0 && end > start);
}
function oaRecentEntries() {
    return Object.values(oaProgress()).filter(row => row?.releaseKey != null).sort((x,y) => y.updated - x.updated).slice(0,25);
}
function oaRenderRecent(list, select) {
    list.replaceChildren();
    const entries = oaRecentEntries();
    if (!entries.length) list.textContent = 'Здесь появятся серии, которые вы начали смотреть.';
    for (const row of entries) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = `${row.done ? '✓ ' : ''}${row.title} · серия ${row.ordinal} · ${oaClock(row.position)}`;
        button.onclick = () => select(row, button);
        list.append(button);
    }
}
function showOaRecentFromEpisodes(anchor) {
    if (!oaTestAccount) { showAuthScreen(OA_LOGIN_REQUIRED); return; }
    const existing = document.getElementById('oa-episodes-history');
    if (existing) { existing.remove(); return; }
    const list = document.createElement('div');
    list.id = 'oa-episodes-history'; list.className = 'oa-drawer oa-drawer-list';
    list.style.gridColumn = '1 / -1';
    anchor.after(list);
    oaRenderRecent(list, resumeOaHistory);
}
async function resumeOaHistory(row, button, backTab = 'episodes') {
    const account = oaTestAccount;
    if (!account) { showAuthScreen(OA_LOGIN_REQUIRED); return; }
    const request = ++oaRecentRequest;
    const visibleScreen = document.querySelector('.screen.active');
    const visit = oaHomeVisit;
    const stillHere = () => account === oaTestAccount && request === oaRecentRequest && visibleScreen?.classList.contains('active') && (backTab !== 'home' || visit === oaHomeVisit);
    const oldPlayer = oaActivePlayer;
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
        const data = await aniLibertyRequest('/anime/releases/' + encodeURIComponent(String(row.releaseKey)), controller.signal);
        if (!stillHere() || oldPlayer !== oaActivePlayer) return;
        const release = data?.data ?? data;
        const episodes = getAniLibertyEpisodes(release);
        const index = episodes.findIndex((episode,i) => String(oaOrdinal(episode,i)) === String(row.ordinal));
        if (index < 0) throw new Error('Серия отсутствует');
        const streams = getAniLibertyStreams(episodes[index]);
        if (!streams.length) throw new Error('Нет источника видео');
        currentAnimeForPlayer = {id:row.animeId, shikimoriId:row.shikimoriId, title_ru:row.title, poster:row.poster, kind:row.kind, status:row.status, episodes:row.total};
        oaSelectedReleaseKey = row.releaseKey;
        currentAniLibertyRelease = release;
        currentAniLibertyEpisodes = episodes;
        oaEpisodeStatus = '';
        const epsTitle = document.getElementById('eps-title');
        if (epsTitle) epsTitle.textContent = `${row.title} — серии`;
        openAniLibertyPlayer(streams, row.ordinal, episodes[index], backTab === 'home', {backTab, saved:row});
    } catch (_) {
        if (stillHere()) showToast('Не удалось открыть сохранённую серию. Попробуйте ещё раз.');
    } finally {
        clearTimeout(timer);
        button.disabled = false;
        button.removeAttribute('aria-busy');
    }
}

function openAniLibertyPlayer(streams, ordinal, episode, autoplay = false, options = {}) {
    streams = (Array.isArray(streams) ? streams : [streams]).filter(stream => stream?.url);
    if (!streams.length) { showToast('Для серии не найдена ссылка на видео'); return; }
    const state = oaProgressSync;
    if (state?.initial && !state.initialDone && !options.syncWaited && !oaActivePlayer) {
        const request = ++oaFirstPlaybackRequest, screen = document.querySelector('.screen.active');
        const anime = currentAnimeForPlayer, release = currentAniLibertyRelease;
        let timeout;
        void Promise.race([state.initial, new Promise(resolve => { timeout = setTimeout(resolve, 1800); })]).then(() => {
            clearTimeout(timeout);
            if (request === oaFirstPlaybackRequest && oaProgressSyncActive(state) && screen?.classList.contains('active') &&
                anime === currentAnimeForPlayer && release === currentAniLibertyRelease) {
                openAniLibertyPlayer(streams, ordinal, episode, autoplay, {...options, syncWaited:true});
            }
        });
        return;
    }
    ++oaFirstPlaybackRequest;
    const stage = document.getElementById('watch-player-container');
    if (!stage) return;
    const alreadyWatching = document.getElementById('screen-watch')?.classList.contains('active');
    oaWatchBackTab = options.backTab ?? (alreadyWatching ? oaWatchBackTab : 'episodes');
    disposeAniLibertyPlayer({keepFullscreen:true});
    ensureAniLibertyPlayerStyles();
    switchTab('watch');
    oaActivePlayer = mountOaPlayer(stage, streams, ordinal, episode, autoplay, options.saved);
}
function disposeAniLibertyPlayer(options) {
    const player = oaActivePlayer;
    oaActivePlayer = null;
    player?.destroy(options);
}
function closeAniLibertyPlayer() {
    switchTab(oaWatchBackTab);
}
function playEpisode(epNum) {
    const index = typeof epNum === 'object' ? currentAniLibertyEpisodes.indexOf(epNum) : Number(epNum) - 1;
    const episode = typeof epNum === 'object' ? epNum : currentAniLibertyEpisodes[index];
    if (!episode) { showToast('Серия не найдена'); return; }
    openAniLibertyPlayer(getAniLibertyStreams(episode), oaOrdinal(episode,index), episode);
}

function mountOaPlayer(stage, streams, ordinal, episode, autoplay, resumeRow) {
    const byId = id => document.getElementById(id);
    const screen = byId('screen-watch');
    const anime = currentAnimeForPlayer;
    const release = currentAniLibertyRelease;
    const title = playerText(anime?.title_ru || anime?.russian || anime?.title || anime?.name) || getAniLibertyReleaseTitle(release || {});
    const key = oaEpisodeKey(anime, release, ordinal);
    const playbackAccount = oaTestAccount?.id;
    const latest = playbackAccount ? oaSaved(anime, release, ordinal) : undefined;
    const saved = playbackAccount ? (latest && Number(latest.updated) >= Number(resumeRow?.updated ?? 0) ? latest : resumeRow ?? latest) : undefined;
    const releaseKey = oaProgressReleaseKey(release) ?? saved?.releaseKey;
    const prefs = {...OA_PLAYER_DEFAULTS, ...oaReadTestPlayer(OA_PLAYER_PREFS, {})};
    const segments = oaSegments(episode);
    const episodeList = currentAniLibertyEpisodes.map((item,index) => ({item, ordinal:oaOrdinal(item,index), streams:getAniLibertyStreams(item)}));
    const currentIndex = episodeList.findIndex(entry => String(entry.ordinal) === String(ordinal));
    const controller = new AbortController();
    const on = (node,event,fn,options = {}) => node.addEventListener(event,fn,{...options,signal:controller.signal});
    stage.replaceChildren(byId('oa-player-template').content.cloneNode(true));
    screen.scrollTop = 0;
    const find = selector => stage.querySelector(selector);
    const control = name => find(`[data-control="${name}"]`);
    const video = find('video');
    const seekBar = find('.oa-seek');
    const skip = find('.oa-skip');
    const menu = find('.oa-settings');
    const qualityPanel = find('.oa-quality-panel');
    const rotated = matchMedia('(orientation:portrait) and (max-width:900px)');
    const axisPoint = (event, node) => {
        const rect = node.getBoundingClientRect();
        return rotated.matches
            ? {x:event.clientY-rect.top, y:rect.right-event.clientX, width:rect.height}
            : {x:event.clientX-rect.left, y:event.clientY-rect.top, width:rect.width};
    };
    const status = byId('watch-status');
    const quality = byId('watch-quality');
    const drawer = byId('watch-drawer');
    const episodeButton = byId('watch-episodes');
    byId('watch-title').textContent = title;
    byId('watch-episode-label').textContent = `${ordinal} серия`;
    find('.oa-episode-badge').textContent = ordinal;
    const poster = episode?.preview?.src ?? (typeof episode?.preview === 'string' ? episode.preview : '') ?? '';
    if (poster) { try { const url = new URL(poster, ANILIBERTY_API_BASE + '/'); if (/^https?:$/.test(url.protocol)) video.poster = url.href; } catch (_) {} }
    let hls, sourceController, sourceIndex = -1, activeQuality = '', streamEpoch = 0;
    let disposed = false, loaded = false, seekingBar = false, wantedPosition = saved?.done ? 0 : Math.max(0, Number(saved?.position) || 0);
    let sessionStarted = false, done = Boolean(saved?.done), lastSaved = 0;
    let resumeTarget = null, resumeAssigned = false;
    const xpAccount = playbackAccount, xpAnime = getAnimeShikimoriId(anime), xpEpisode = Number(ordinal);
    let xpMeta = anime, xpPrev = null, xpIntervals = [], xpSkips = [], xpMs = 0;
    if (xpAccount && (!anime?.kind || !anime?.status) && xpAnime) API_Shikimori.get(xpAnime).then(info => {
        if (info?.kind) { xpMeta = info; flushPlaybackXP(false); }
    }).catch(() => {});
    let idleTimer, feedbackTimer, wake, wakePending = false, gesture, tap, activeSegment, openDrawer = '';
    const skipped = new Set();
    let advertisedMedia = false;
    const setStatus = text => { if (status.textContent !== text) status.textContent = text; };
    const persist = () => oaWriteTestPlayer(OA_PLAYER_PREFS, prefs, playbackAccount);
    const duration = () => Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    const clamp = (value,min,max) => Math.min(max,Math.max(min,value));
    const position = () => resumeTarget ?? (loaded ? video.currentTime : wantedPosition);
    const isHls = stream => stream.hls || /\.m3u8(?:[?#]|$)/i.test(stream.url);
    const canHls = () => Boolean(window.Hls?.isSupported());
    const nativeHls = () => Boolean(video.canPlayType('application/vnd.apple.mpegurl'));
    video.volume = clamp(Number(prefs.volume) || 0,0,1);
    video.muted = Boolean(prefs.muted);
    const initialRate = [0.5,0.75,1,1.25,1.5,1.75,2].includes(Number(prefs.rate)) ? Number(prefs.rate) : 1;
    video.defaultPlaybackRate = video.playbackRate = initialRate;
    const rateGroup = menu.querySelector('.oa-rates');
    if (!rateGroup.querySelector(`[data-rate="${initialRate}"]`)) {
        const legacyRate = document.createElement('button');
        legacyRate.type = 'button';
        legacyRate.dataset.rate = initialRate;
        legacyRate.textContent = `${initialRate}×`;
        const nextRate = [...rateGroup.children].find(button => Number(button.dataset.rate) > initialRate);
        rateGroup.insertBefore(legacyRate,nextRate || null);
    }
    function renderRate() {
        for (const button of rateGroup.children) {
            button.setAttribute('aria-pressed',String(Number(button.dataset.rate) === video.playbackRate));
        }
    }
    renderRate();

    function writeProgress(sendNow = false) {
        if (!sessionStarted) return;
        lastSaved = Date.now();
        flushPlaybackXP(false);
        if (!playbackAccount || oaTestAccount?.id !== playbackAccount || releaseKey == null || !anime?.id) return;
        const progress = oaProgress();
        const previous = oaSaved(anime, release, ordinal, progress);
        const current = Number(position());
        done = done || Boolean(previous?.done);
        if (!done && (!Number.isFinite(current) || current <= 0)) return;
        if (previous && previous !== progress[key] && (previous.releaseKey == null || previous.releaseKey === '')) {
            for (const oldKey of Object.keys(progress)) if (progress[oldKey] === previous) delete progress[oldKey];
        }
        progress[key] = {position:Math.max(0,position() || 0), duration:duration() || Number(saved?.duration) || 0, done, kind:xpMeta?.kind, status:xpMeta?.status, total:xpMeta?.episodes, updated:Date.now(), ordinal, title, animeId:anime?.id, shikimoriId:getAnimeShikimoriId(anime), poster:anime?.poster || anime?.image || anime?.cover || anime?.poster_url || '', episodeImage:video.poster || saved?.episodeImage || '', releaseKey};
        const rows = Object.entries(progress).filter(([,row]) => row && typeof row === 'object').sort((x,y) => y[1].updated - x[1].updated);
        oaWriteTestPlayer(OA_PLAYER_PROGRESS, Object.fromEntries(rows.slice(0,600)), playbackAccount);
        oaSyncProgressNow(progress[key], sendNow === true || document.hidden);
    }
    function recordPlaybackXP() {
        if (!xpAccount || xpAccount !== oaTestAccount?.id) return;
        const time = video.currentTime, now = performance.now();
        const visible = !document.hidden || document.pictureInPictureElement === video || video.webkitPresentationMode === 'picture-in-picture';
        const previous = xpPrev;
        xpPrev = visible && !video.paused && !video.seeking && video.readyState >= 2 ? {time,now} : null;
        if (!previous || !xpPrev || !duration()) return;
        const delta = time - previous.time, wall = now - previous.now;
        if (delta <= 0 || wall <= 0 || wall > 4500 || delta > wall * video.playbackRate / 1000 + .18) return;
        const end = Math.round(duration()*10);
        const a = Math.max(0,Math.min(end,Math.round(previous.time*10))), b = Math.min(end,Math.round(time*10));
        if (b <= a) return;
        const last = xpIntervals.at(-1);
        if (last && last[1] === a && b-last[0] <= 1300) last[1] = b;
        else xpIntervals.push([a,b]);
        xpMs += wall;
        flushPlaybackXP(false);
    }
    function markXPSkip(segment) {
        if (!xpAccount || xpAccount !== oaTestAccount?.id) return;
        xpPrev = null;
        if (segment.end <= duration() && !xpSkips.some(x => x[0] === Math.round(segment.start*10)))
            xpSkips.push([Math.round(segment.start*10),Math.round(segment.end*10)]);
    }
    function flushPlaybackXP(force) {
        if (!xpAccount || oaTestAccount?.id !== xpAccount || !Number.isSafeInteger(Number(xpAnime)) || Number(xpAnime) <= 0
            || !Number.isInteger(xpEpisode) || xpEpisode < 1 || xpEpisode > 10000 || !duration()) return;
        const kind = oaShikiCode(xpMeta?.kind);
        if (!['tv','movie','ona'].includes(kind) || (kind === 'movie' && xpEpisode !== 1)) return;
        if (!xpIntervals.length && !(force && sessionStarted && xpSkips.length)) return;
        if (!force && xpMs < 12000 && xpIntervals.length < 40) return;
        const film = kind === 'movie', dur = Math.round(duration()*10);
        const total = Number(xpMeta?.episodes);
        const eligibleTotal = !film && oaShikiCode(xpMeta?.status) === 'released' && Number.isInteger(total) && total >= xpEpisode && total <= 10000
            && Array.from({length:total},(_,i) => i+1).every(n => episodeList.some(row => Number(row.ordinal)===n));
        if (dur < 100 || dur > 216000) return;
        const common = {p_anime:Number(xpAnime),p_ep:xpEpisode,p_duration:dur,p_film:film,p_total:eligibleTotal ? total : null};
        const clean = list => list.map(([a,b]) => [a,Math.min(b,dur)]).filter(([a,b]) => b>a);
        const spans = clean(xpIntervals), skips = clean(xpSkips);
        let units = spans.reduce((n,[a,b]) => n+b-a,0), ms = Math.round(xpMs);
        xpIntervals = []; xpSkips = []; xpMs = 0;
        // Split buffered telemetry if metadata arrived late. Each batch stays within SQL limits.
        let savedSkips = skips.slice(0,4);
        while (spans.length || savedSkips.length) {
            const part = [];
            let size = 0;
            while (spans.length && part.length < 64 && size+spans[0][1]-spans[0][0] <= 1500) {
                const span = spans.shift(); part.push(span); size += span[1]-span[0];
            }
            if (!part.length && spans.length) { const [a,b] = spans.shift(); part.push([a,a+1500]); size = 1500; spans.unshift([a+1500,b]); }
            const time = units ? Math.min(120000,Math.round(ms*size/units)) : 0;
            units -= size; ms -= time;
            oaTestXPQueue(xpAccount,{...common,p_spans:part,p_skips:savedSkips,p_ms:time});
            savedSkips = [];
        }
    }
    function goEpisode(direction, play = true) {
        if (currentIndex < 0) return;
        for (let i = currentIndex + direction; i >= 0 && i < episodeList.length; i += direction) {
            const next = episodeList[i];
            if (next.streams.length) { openAniLibertyPlayer(next.streams,next.ordinal,next.item,play); return; }
        }
    }
    function renderDrawer() {
        episodeButton.setAttribute('aria-expanded',String(openDrawer === 'episodes'));
        drawer.hidden = !openDrawer;
        drawer.replaceChildren();
        if (!openDrawer) return;
        const heading = document.createElement('h2');
        heading.textContent = 'Серии';
        const list = document.createElement('div');
        list.className = 'oa-drawer-list';
        drawer.append(heading,list);
        const progress = oaProgress();
        for (const item of episodeList) {
            const button = document.createElement('button');
            button.type = 'button';
            button.disabled = !item.streams.length;
            button.textContent = `${oaSaved(anime,release,item.ordinal,progress)?.done ? '✓ ' : ''}Серия ${item.ordinal}`;
            if (String(item.ordinal) === String(ordinal)) button.setAttribute('aria-current','true');
            button.onclick = () => { if (String(item.ordinal) !== String(ordinal)) openAniLibertyPlayer(item.streams,item.ordinal,item.item,!video.paused); };
            list.append(button);
        }
    }
    function setDrawer(view) {
        openDrawer = view;
        renderDrawer();
    }
    function selectDrawer(view) {
        const nextView = openDrawer === view ? '' : view;
        toggleMenu(false);
        toggleQuality(false);
        setDrawer(nextView);
        reveal();
    }
    on(episodeButton,'click',() => selectDrawer('episodes'));
    renderDrawer();

    function play() {
        video.play().catch(error => { if (!disposed && error.name === 'NotAllowedError') setStatus('Нажмите ▶, чтобы начать просмотр.'); });
    }
    function toggle() { if (video.paused) play(); else video.pause(); }
    function seek(time) {
        if (!Number.isFinite(time) || !duration()) return;
        resumeTarget = null;
        xpPrev = null;
        try { video.currentTime = clamp(time,0,duration()); } catch (_) {}
        updateProgress();
    }
    function announce(text) {
        const feedback = find('.oa-feedback');
        feedback.textContent = text;
        clearTimeout(feedbackTimer);
        feedbackTimer = setTimeout(() => { feedback.textContent = ''; },725);
    }
    function reveal() {
        stage.classList.remove('oa-idle');
        clearTimeout(idleTimer);
        if (!video.paused && menu.hidden && qualityPanel.hidden && !openDrawer && !status.textContent) idleTimer = setTimeout(() => {
            if (!seekingBar && !gesture) { closePreview(); stage.classList.add('oa-idle'); }
        },2600);
    }
    function refreshButtons() {
        stage.classList.toggle('oa-playing',!video.paused);
        stage.classList.toggle('oa-muted',video.muted || video.volume === 0);
        for (const name of ['center','play']) control(name).setAttribute('aria-label',video.paused ? 'Воспроизвести' : 'Пауза');
        control('mute').setAttribute('aria-label',video.muted ? 'Включить звук' : 'Выключить звук');
        reveal();
    }
    function updateProgress() {
        const total = duration(), time = video.currentTime;
        seekBar.disabled = !total;
        if (!seekingBar) seekBar.value = total ? Math.round(time * 1000/total) : 0;
        seekBar.style.setProperty('--progress',`${Number(seekBar.value)/10}%`);
        seekBar.setAttribute('aria-valuetext',oaClock(time));
        find('.oa-clock').textContent = `${oaClock(time)} / ${oaClock(total)}`;
        if (advertisedMedia && total) {
            try { navigator.mediaSession.setPositionState({duration:total, position:clamp(time,0,total), playbackRate:video.playbackRate}); } catch (_) {}
        }
        activeSegment = segments.find(segment => time >= segment.start && time < segment.end && segment.end <= total + 1);
        skip.hidden = !activeSegment;
        if (activeSegment) {
            skip.textContent = activeSegment.title;
            if (!video.paused && !video.seeking && prefs[activeSegment.kind] && !skipped.has(activeSegment.kind)) {
                skipped.add(activeSegment.kind);
                markXPSkip(activeSegment);
                seek(activeSegment.end);
            }
        }
    }
    function toggleMenu(force) {
        const open = force ?? menu.hidden;
        if (open) { toggleQuality(false); setDrawer(''); }
        menu.hidden = !open;
        control('menu').setAttribute('aria-expanded',String(open));
        reveal();
    }
    function positionQualityPanel() {
        if (qualityPanel.hidden) return;
        const rect = control('quality').getBoundingClientRect();
        const anchor = axisPoint({clientX:(rect.left+rect.right)/2,clientY:(rect.top+rect.bottom)/2},stage);
        const buttonRight = anchor.x + control('quality').offsetWidth / 2;
        const right = clamp(anchor.width-buttonRight,12,Math.max(12,anchor.width-qualityPanel.offsetWidth-12));
        qualityPanel.style.setProperty('--quality-right',`${right}px`);
    }
    function toggleQuality(force) {
        const open = force ?? qualityPanel.hidden;
        if (open) { toggleMenu(false); setDrawer(''); }
        qualityPanel.hidden = !open;
        control('quality').setAttribute('aria-expanded',String(open));
        positionQualityPanel();
        reveal();
    }
    on(window,'resize',positionQualityPanel);
    async function fullScreen() {
        if (document.fullscreenElement === stage) { await document.exitFullscreen().catch(() => {}); return; }
        if (stage.requestFullscreen) {
            try { await stage.requestFullscreen(); return; } catch (_) {}
        }
        if (video.webkitEnterFullscreen && loaded) {
            try { video.webkitEnterFullscreen(); return; } catch (_) {}
        }
        announce('Плеер уже развёрнут');
    }
    async function pictureInPicture() {
        try {
            if (document.pictureInPictureElement === video) await document.exitPictureInPicture();
            else if (document.pictureInPictureEnabled && video.requestPictureInPicture) await video.requestPictureInPicture();
            else if (video.webkitSupportsPresentationMode?.('picture-in-picture')) video.webkitSetPresentationMode(video.webkitPresentationMode === 'picture-in-picture' ? 'inline' : 'picture-in-picture');
            else return;
            toggleMenu(false);
        } catch (_) { announce('PiP недоступен'); }
    }
    control('pip').hidden = !(document.pictureInPictureEnabled && video.requestPictureInPicture) && !video.webkitSetPresentationMode;
    const mediaHandlers = { play, pause:() => video.pause(), seekbackward:event => seek(video.currentTime-(event.seekOffset || 10)), seekforward:event => seek(video.currentTime+(event.seekOffset || 10)), seekto:event => seek(event.seekTime), previoustrack:() => goEpisode(-1), nexttrack:() => goEpisode(1) };
    function mediaSession(state) {
        if (!navigator.mediaSession) return;
        if (!advertisedMedia && state === 'playing') {
            try { if (window.MediaMetadata) navigator.mediaSession.metadata = new MediaMetadata({title,artist:`Серия ${ordinal}`,album:'OnikaAnime'}); } catch (_) {}
            for (const [action,handler] of Object.entries(mediaHandlers)) try { navigator.mediaSession.setActionHandler(action,handler); } catch (_) {}
            advertisedMedia = true;
        }
        if (advertisedMedia) try { navigator.mediaSession.playbackState = state; } catch (_) {}
    }
    function releaseWake() {
        const lock = wake;
        wake = null;
        lock?.release().catch(() => {});
    }
    async function keepAwake() {
        if (!prefs.keepScreenOn || disposed || video.paused || document.hidden || wakePending || wake || !navigator.wakeLock) return;
        wakePending = true;
        try {
            const lock = await navigator.wakeLock.request('screen');
            if (!prefs.keepScreenOn || disposed || video.paused || document.hidden) { await lock.release(); return; }
            wake = lock;
            lock.addEventListener('release',() => { if (wake === lock) wake = null; },{once:true});
        } catch (_) {} finally { wakePending = false; }
    }

    const preview = find('.oa-preview');
    const canvas = preview.querySelector('canvas');
    const frames = new Map();
    let previewVideo, previewHls, previewWorker, previewTimer, previewInitTimer, previewReady = false, previewBlocked = false, previewBusy = false, previewTarget, previewDecodeTarget, previewFlight, previewWanted, previewGeneration = 0;
    function closePreview() { preview.hidden = true; previewWanted = null; clearTimeout(previewTimer); }
    function resetPreview() {
        closePreview();
        previewGeneration++;
        clearTimeout(previewInitTimer);
        previewWorker?.terminate(); previewWorker = null;
        previewHls?.destroy(); previewHls = null;
        if (previewVideo) { previewVideo.removeAttribute('src'); previewVideo.load(); previewVideo = null; }
        frames.clear(); previewReady = false; previewBlocked = false; previewBusy = false; previewFlight = null;
    }
    function showFrame(time, image) {
        if (time !== previewWanted || preview.hidden) return;
        try { canvas.getContext('2d').drawImage(image,0,0,160,90); canvas.hidden = false; } catch (_) {}
    }
    function finishPreview(time, image) {
        frames.set(time,image);
        if (frames.size > 18) frames.delete(frames.keys().next().value);
        showFrame(time,image);
    }
    async function capturePreview() {
        if (!previewBusy || !previewVideo || previewVideo.seeking || previewVideo.readyState < 2) return;
        const generation = previewGeneration, frameTime = previewDecodeTarget, source = previewVideo;
        previewBusy = false;
        if (previewFlight != null) return;
        if (window.createImageBitmap && window.Worker && window.OffscreenCanvas) {
            previewFlight = frameTime;
            try {
                if (!previewWorker) {
                    previewWorker = new Worker(new URL('player-preview-worker.js',OA_SOURCE_BASE));
                    previewWorker.onmessage = event => {
                        if (generation !== previewGeneration) return;
                        previewFlight = null;
                        if (!event.data.blob) {
                            if (previewWanted !== event.data.time) requestPreviewFrame();
                            return;
                        }
                        createImageBitmap(event.data.blob).then(bitmap => {
                            if (generation !== previewGeneration) { bitmap.close(); return; }
                            const image = document.createElement('canvas'); image.width = 160; image.height = 90;
                            image.getContext('2d').drawImage(bitmap,0,0); bitmap.close();
                            finishPreview(event.data.time,image);
                        }).catch(() => {});
                        if (previewWanted !== event.data.time) requestPreviewFrame();
                    };
                    previewWorker.onerror = () => { previewWorker?.terminate(); previewWorker = null; previewFlight = null; };
                }
                const bitmap = await createImageBitmap(source);
                if (generation !== previewGeneration) { bitmap.close(); return; }
                previewWorker.postMessage({bitmap,time:frameTime},[bitmap]);
                return;
            } catch (_) { previewFlight = null; }
        }
        if (generation !== previewGeneration) return;
        try {
            const image = document.createElement('canvas'); image.width = 160; image.height = 90;
            image.getContext('2d').drawImage(source,0,0,160,90);
            finishPreview(frameTime,image);
        } catch (_) { previewBlocked = true; }
        if (previewWanted !== frameTime) requestPreviewFrame();
    }
    function requestPreviewFrame() {
        if (previewWanted == null || previewBlocked || sourceIndex < 0 || frames.has(previewWanted) || previewFlight != null) return;
        previewTarget = previewWanted;
        if (!previewVideo) {
            const generation = previewGeneration;
            const source = streams[sourceIndex];
            previewVideo = document.createElement('video');
            previewVideo.crossOrigin = 'anonymous'; previewVideo.muted = true; previewVideo.playsInline = true; previewVideo.preload = 'auto';
            previewInitTimer = setTimeout(() => { if (!previewReady && generation === previewGeneration) { resetPreview(); previewBlocked = true; } },9000);
            const failure = () => { if (generation === previewGeneration) { resetPreview(); previewBlocked = true; } };
            previewVideo.addEventListener('loadedmetadata',() => {
                if (generation !== previewGeneration) return;
                clearTimeout(previewInitTimer); previewReady = true; requestPreviewFrame();
            },{once:true});
            const captureCurrent = () => { if (generation === previewGeneration) capturePreview(); };
            previewVideo.addEventListener('loadeddata',captureCurrent);
            previewVideo.addEventListener('seeked',captureCurrent);
            previewVideo.addEventListener('error',failure,{once:true});
            if (isHls(source) && canHls()) {
                const instance = previewHls = new window.Hls({autoStartLoad:false,maxBufferLength:4,backBufferLength:0,startLevel:0,enableWorker:true});
                instance.on(window.Hls.Events.MANIFEST_PARSED,() => {
                    if (generation !== previewGeneration) return;
                    if (instance.levels.length > 1) instance.loadLevel = 0;
                    instance.startLoad(previewTarget);
                });
                instance.on(window.Hls.Events.ERROR,(_event,data) => { if (data.fatal) failure(); });
                instance.attachMedia(previewVideo); instance.loadSource(source.url);
            } else previewVideo.src = source.url;
            return;
        }
        if (!previewReady || previewBusy || !Number.isFinite(previewVideo.duration)) return;
        previewDecodeTarget = previewTarget;
        previewBusy = true;
        try { previewVideo.currentTime = clamp(previewDecodeTarget,0,Math.max(0,previewVideo.duration-.15)); }
        catch (_) { previewBusy = false; return; }
        if (!previewVideo.seeking) capturePreview();
    }
    function previewAt(value, offset) {
        if (!duration() || !prefs.previews) return;
        preview.hidden = false;
        const width = canvas.offsetWidth || Math.min(160,stage.clientWidth*.30);
        preview.style.left = `${clamp(offset, width/2, Math.max(width/2,seekBar.clientWidth-width/2))}px`;
        preview.querySelector('span').textContent = oaClock(value);
        const frame = Math.max(0,Math.floor(value/4)*4);
        if (frame === previewWanted) return;
        canvas.hidden = true;
        previewWanted = frame;
        if (frames.has(frame)) { showFrame(frame,frames.get(frame)); return; }
        clearTimeout(previewTimer);
        previewTimer = setTimeout(requestPreviewFrame,200);
    }

    const streamKey = (stream,index) => stream.height ? `${stream.height}p` : `stream-${index}`;
    const masterIndex = () => streams.findIndex(stream => !stream.height && isHls(stream));
    const canPlayStream = stream => !isHls(stream) || canHls() || nativeHls();
    function streamOptions() {
        const options = [];
        const usedHeights = new Set();
        const master = masterIndex();
        if (master >= 0 && canPlayStream(streams[master])) {
            options.push({value:hls?.levels.length > 1 && sourceIndex === master ? 'auto' : `source:${master}`,label:'Авто',height:0});
        }
        for (const [index,stream] of streams.entries()) {
            if (index === master || !canPlayStream(stream) || usedHeights.has(stream.height)) continue;
            if (stream.height) usedHeights.add(stream.height);
            options.push({value:`source:${index}`,label:stream.height ? `${stream.height}p` : streams.length === 1 ? 'Исходное' : `Поток ${index+1}`,height:stream.height});
        }
        const adaptive = hls?.levels.length > 1;
        if (adaptive) {
            if (!options.some(option => option.label === 'Авто')) options.unshift({value:'auto',label:'Авто',height:0});
            hls.levels.forEach((level,index) => {
                if (!level.height || usedHeights.has(level.height)) return;
                usedHeights.add(level.height);
                options.push({value:`level:${index}`,label:`${level.height}p`,height:level.height});
            });
        }
        return options.sort((left,right) => left.height - right.height);
    }
    function currentQualityOption(options) {
        return options.find(option => option.value === activeQuality)
            || options.find(option => option.height === streams[sourceIndex]?.height && option.height > 0);
    }
    function updateQualityBadge(option, levelIndex = hls?.currentLevel) {
        const height = option?.height || (option?.label === 'Авто' ? hls?.levels[levelIndex]?.height : 0);
        find('.oa-quality-badge').textContent = height || (option?.label === 'Авто' ? 'Авто' : '');
        control('quality').setAttribute('aria-label',option ? `Качество видео, ${option.label}` : 'Качество видео');
    }
    function renderQuality() {
        const options = streamOptions();
        const selected = currentQualityOption(options);
        if (!options.length) {
            const empty = document.createElement('span');
            empty.textContent = 'Нет доступных потоков';
            quality.replaceChildren(empty);
        } else {
            const focused = quality.contains(document.activeElement) ? document.activeElement.dataset.quality : '';
            const buttons = options.map(option => {
                const button = document.createElement('button');
                button.type = 'button';
                button.dataset.quality = option.value;
                button.textContent = option.label;
                button.setAttribute('aria-pressed',String(option === selected));
                return button;
            });
            quality.replaceChildren(...buttons);
            if (focused && !qualityPanel.hidden) {
                const focusTarget = buttons.find(button => button.dataset.quality === focused)
                    || buttons.find(button => button.getAttribute('aria-pressed') === 'true') || buttons[0];
                focusTarget.focus({preventScroll:true});
            }
        }
        updateQualityBadge(selected);
    }
    function loadSource(index, resume, startPlaying, preferred = '') {
        const source = streams[index];
        if (!source) return;
        const epoch = ++streamEpoch;
        sourceController?.abort();
        sourceController = new AbortController();
        const listen = (event,fn,options = {}) => video.addEventListener(event,fn,{...options,signal:sourceController.signal});
        loaded = false;
        wantedPosition = resume;
        resumeTarget = Number.isFinite(resume) && resume > 0 ? resume : null;
        resumeAssigned = false;
        video.pause();
        hls?.destroy(); hls = null;
        resetPreview();
        video.removeAttribute('src'); video.load();
        sourceIndex = index;
        activeQuality = `source:${index}`;
        setStatus('Загружаю видео…');
        renderQuality();
        function restorePosition() {
            if (resumeTarget === null || video.readyState < 1 || !duration()) return;
            const target = Math.min(resumeTarget, Math.max(0, duration() - .25));
            if (Math.abs(video.currentTime - target) < .75) {
                if (!video.seeking) resumeTarget = null;
                return;
            }
            if (resumeAssigned && video.seeking) return;
            try { video.currentTime = target; resumeAssigned = true; } catch (_) { /* retry when media is ready */ }
        }
        listen('loadedmetadata',() => {
            loaded = true;
            restorePosition();
            updateProgress();
            if (startPlaying && video.paused) play();
        },{once:true});
        listen('durationchange',restorePosition);
        listen('canplay',() => { restorePosition(); if (video.paused) setStatus('Видео загружено.'); });
        listen('seeked',restorePosition);
        listen('error',() => setStatus(isHls(source) && !nativeHls() && !canHls() ? 'Этот браузер не поддерживает HLS.' : 'Не удалось загрузить видео. Попробуйте другой вариант качества.'));
        if (isHls(source) && canHls()) {
            const instance = hls = new window.Hls({enableWorker:true});
            instance.on(window.Hls.Events.MANIFEST_PARSED,() => {
                if (epoch !== streamEpoch || disposed) return;
                if (instance.levels.length > 1) {
                    const match = instance.levels.findIndex(level => `${level.height}p` === preferred);
                    const standalone = streams.findIndex((item,i) => streamKey(item,i) === preferred);
                    if (match < 0 && standalone >= 0 && standalone !== index) {
                        loadSource(standalone,wantedPosition,startPlaying,preferred); return;
                    }
                    if (match >= 0 && standalone >= 0 && standalone !== index) {
                        loadSource(standalone,wantedPosition,startPlaying,preferred); return;
                    }
                    instance.currentLevel = match;
                    activeQuality = match < 0 ? 'auto' : `level:${match}`;
                }
                renderQuality();
            });
            instance.on(window.Hls.Events.LEVEL_SWITCHED,(_event,data) => {
                if (hls === instance && epoch === streamEpoch && !disposed) {
                    updateQualityBadge(currentQualityOption(streamOptions()),data.level);
                }
            });
            instance.on(window.Hls.Events.ERROR,(_event,data) => {
                if (!data.fatal || epoch !== streamEpoch || disposed) return;
                if (!loaded && nativeHls()) { hls.destroy(); hls = null; activeQuality = `source:${index}`; renderQuality(); video.src = source.url; return; }
                setStatus('Ошибка HLS. Попробуйте другой вариант качества.');
            });
            instance.attachMedia(video); instance.loadSource(source.url);
        } else video.src = source.url;
    }
    on(quality,'click',event => {
        const button = event.target.closest('button[data-quality]');
        if (!button) return;
        const selected = button.dataset.quality;
        toggleQuality(false);
        control('quality').focus({preventScroll:true});
        if (selected === 'auto' && hls) { hls.currentLevel = -1; activeQuality = selected; prefs.quality = 'auto'; }
        else if (selected.startsWith('level:') && hls) {
            const index = Number(selected.split(':')[1]);
            hls.currentLevel = index; activeQuality = selected; prefs.quality = `${hls.levels[index].height}p`;
        } else {
            const index = Number(selected.split(':')[1]);
            if (!streams[index] || !canPlayStream(streams[index])) return;
            prefs.quality = !streams[index].height && isHls(streams[index]) ? 'auto' : streamKey(streams[index],index);
            if (index !== sourceIndex) loadSource(index,position(),!video.paused,prefs.quality);
            else if (hls?.levels.length > 1) { hls.currentLevel = -1; activeQuality = 'auto'; renderQuality(); }
        }
        persist();
        renderQuality();
    });

    on(control('play'),'click',toggle);
    on(control('center'),'click',toggle);
    on(control('back'),'click',closeAniLibertyPlayer);
    for (const [name,delta] of [['rewind',-10],['forward',10]]) {
        on(control(name),'click',() => {
            if (!duration()) return;
            seek(video.currentTime+delta);
            announce(delta < 0 ? '−10 сек.' : '+10 сек.');
        });
    }
    on(control('quality'),'click',event => {
        toggleQuality();
        if (!qualityPanel.hidden && event.detail === 0) {
            (quality.querySelector('[aria-pressed=true]') || quality.querySelector('button'))?.focus();
        }
    });
    on(document,'fullscreenchange',positionQualityPanel);
    on(video,'loadeddata',() => stage.classList.add('oa-has-frame'));
    on(control('mute'),'click',() => {
        if (video.volume === 0) { changeVolume(.5); return; }
        video.muted = !video.muted;
    });
    on(control('pip'),'click',pictureInPicture);
    on(control('menu'),'click',event => {
        toggleMenu();
        if (!menu.hidden && event.detail === 0) rateGroup.querySelector('[aria-pressed=true]')?.focus();
    });
    on(rateGroup,'click',event => {
        const button = event.target.closest('button[data-rate]');
        if (!button) return;
        const rate = Number(button.dataset.rate);
        video.defaultPlaybackRate = video.playbackRate = rate;
        renderRate();
    });
    on(skip,'click',() => { if (activeSegment) { skipped.add(activeSegment.kind); markXPSkip(activeSegment); seek(activeSegment.end); } });
    for (const input of menu.querySelectorAll('[data-pref]')) {
        const name = input.dataset.pref;
        if (input.type === 'checkbox') input.checked = Boolean(prefs[name]); else input.value = prefs[name];
        on(input,'input',() => {
            if (name === 'volume') { changeVolume(Number(input.value)); return; }
            prefs[name] = input.checked;
            if (name === 'keepScreenOn') {
                if (input.checked) keepAwake();
                else releaseWake();
            }
            if (name === 'previews' && !input.checked) resetPreview();
            persist(); updateProgress();
        });
    }
    function changeVolume(value) {
        const next = clamp(value,0,1);
        video.volume = next;
        if (next > 0 && video.muted) video.muted = false;
        if (Math.abs(video.volume-next) > .02) {
            menu.querySelector('[data-pref="volume"]').value = video.volume;
            announce('Громкость регулируется кнопками телефона');
        } else announce(`${Math.round(next*100)}%`);
    }
    on(video,'volumechange',() => {
        prefs.volume = video.volume; prefs.muted = video.muted;
        menu.querySelector('[data-pref="volume"]').value = video.volume;
        persist(); refreshButtons();
    });
    on(video,'ratechange',() => {
        xpPrev = null;
        prefs.rate = video.playbackRate;
        renderRate();
        persist();
        updateProgress();
    });
    on(video,'playing',() => {
        if (!sessionStarted) { sessionStarted = true; writeProgress(); }
        recordPlaybackXP();
        setStatus(''); mediaSession('playing'); keepAwake(); refreshButtons();
    });
    on(video,'waiting',() => { xpPrev = null; if (!video.paused) setStatus('Буферизация…'); });
    on(video,'pause',() => { xpPrev = null; flushPlaybackXP(true); writeProgress(); releaseWake(); refreshButtons(); });
    on(video,'durationchange',updateProgress);
    on(video,'timeupdate',() => {
        if (!video.paused && !video.seeking && video.currentTime > 0 && video.readyState >= 2) sessionStarted = true;
        recordPlaybackXP(); updateProgress();
        if (sessionStarted && Date.now()-lastSaved>4000) writeProgress();
    });
    on(video,'seeking',() => { xpPrev = null; });
    on(video,'seeked',writeProgress);
    on(video,'ended',() => { sessionStarted = true; resumeTarget = null; done = true; flushPlaybackXP(true); writeProgress(); renderDrawer(); if (prefs.next) goEpisode(1); });
    on(window,'pagehide',() => { flushPlaybackXP(true); writeProgress(true); });
    on(document,'visibilitychange',() => {
        if (document.hidden) {
            if (prefs.pauseInBackground && document.pictureInPictureElement !== video && video.webkitPresentationMode !== 'picture-in-picture') video.pause();
            writeProgress();
            releaseWake();
        } else keepAwake();
    });
    on(stage,'pointermove',() => { stage.classList.add('oa-pointer'); reveal(); });
    on(stage,'pointerdown',event => {
        if (!event.target.closest('.oa-panel,button')) {
            toggleMenu(false);
            toggleQuality(false);
            setDrawer('');
        }
        stage.classList.add('oa-pointer');
        reveal();
    });
    on(stage,'focusin',event => { if (event.target.matches(':focus-visible')) { stage.classList.remove('oa-pointer'); reveal(); } });
    on(video,'click',event => { if (event.pointerType === 'mouse' || (!event.pointerType && event.sourceCapabilities?.firesTouchEvents === false)) toggle(); });
    on(video,'pointerdown',event => {
        if (event.pointerType !== 'touch' || !event.isPrimary) return;
        video.setPointerCapture(event.pointerId);
        const point = axisPoint(event,stage);
        gesture = {id:event.pointerId,x:point.x,y:point.y,volume:video.volume,swiped:false};
    });
    on(video,'pointermove',event => {
        if (!gesture || gesture.id !== event.pointerId) return;
        const point = axisPoint(event,stage);
        const delta = gesture.y-point.y;
        if (!gesture.swiped && Math.abs(delta) > 16 && Math.abs(delta) > 1.2*Math.abs(point.x-gesture.x)) gesture.swiped = true;
        if (gesture.swiped) changeVolume(gesture.volume+delta/Math.max(85,stage.clientHeight*.75));
    });
    on(video,'pointerup',event => {
        if (!gesture || gesture.id !== event.pointerId) return;
        const point = axisPoint(event,stage);
        const wasTap = !gesture.swiped && Math.hypot(point.x-gesture.x,point.y-gesture.y) < 24;
        gesture = null; reveal();
        if (!wasTap) { tap = null; return; }
        const left = point.x < point.width / 2;
        if (tap && performance.now() - tap.time < 330 && tap.left === left) {
            const delta = left ? -10 : 10;
            seek(video.currentTime+delta); announce(left ? '−10 сек.' : '+10 сек.'); tap = null;
        } else { tap = {left,time:performance.now()}; if (!menu.hidden) toggleMenu(false); }
    });
    on(video,'pointercancel',() => { gesture = null; reveal(); });
    const seekFromSlider = () => Number(seekBar.value)*duration()/1000;
    const showSeekPoint = event => {
        const point = axisPoint(event,seekBar);
        const fraction = point.width ? clamp(point.x/point.width,0,1) : 0;
        if (seekingBar) {
            seekBar.value = Math.round(fraction*1000);
            seekBar.style.setProperty('--progress',`${fraction*100}%`);
            seekBar.setAttribute('aria-valuetext',oaClock(seekFromSlider()));
        }
        previewAt(fraction*duration(),point.x);
    };
    on(seekBar,'pointerdown',event => {
        if (!event.isPrimary || event.button !== 0 || seekBar.disabled) return;
        event.preventDefault();
        seekingBar = true;
        seekBar.setPointerCapture(event.pointerId);
        showSeekPoint(event);
    });
    on(seekBar,'pointermove',event => {
        if (event.isPrimary && (seekingBar || event.pointerType !== 'touch')) showSeekPoint(event);
    });
    on(seekBar,'pointerleave',() => { if (!seekingBar) closePreview(); });
    on(seekBar,'input',() => { if (!seekingBar) seek(seekFromSlider()); });
    on(seekBar,'pointerup',event => {
        if (!event.isPrimary || !seekingBar) return;
        showSeekPoint(event);
        seekingBar = false;
        seek(seekFromSlider());
        closePreview();
        reveal();
    });
    on(seekBar,'lostpointercapture',() => {
        if (!seekingBar) return;
        seekingBar = false;
        updateProgress();
        closePreview();
        reveal();
    });
    on(document,'keydown',event => {
        const key = event.key.toLowerCase();
        if (key === 'escape' && (!menu.hidden || !qualityPanel.hidden || openDrawer)) {
            if (!menu.hidden) { toggleMenu(false); control('menu').focus(); }
            else if (!qualityPanel.hidden) { toggleQuality(false); control('quality').focus(); }
            else { setDrawer(''); episodeButton.focus(); }
            reveal();
            return;
        }
        if (event.altKey || event.ctrlKey || event.metaKey || event.target.closest?.('input,select,textarea,[contenteditable],.oa-settings,.oa-quality-panel')) return;
        if (key === ' ' && event.target.closest?.('button')) return;
        const actions = {' ':toggle,k:toggle,arrowleft:() => seek(video.currentTime-10),arrowright:() => seek(video.currentTime+10),arrowup:() => changeVolume(video.volume+.1),arrowdown:() => changeVolume(video.volume-.1),m:() => control('mute').click(),f:fullScreen,p:pictureInPicture,n:() => goEpisode(1)};
        if (actions[key]) { event.preventDefault(); stage.classList.remove('oa-pointer'); reveal(); actions[key](); }
    });

    const preferred = streams.findIndex((stream,index) => streamKey(stream,index) === prefs.quality);
    const master = masterIndex();
    const supported = streams.findIndex(canPlayStream);
    const initial = preferred >= 0 && canPlayStream(streams[preferred]) ? preferred
        : master >= 0 && canPlayStream(streams[master]) ? master : Math.max(0,supported);
    loadSource(initial,wantedPosition,autoplay,prefs.quality);
    refreshButtons();
    return { destroy({keepFullscreen = false} = {}) {
        flushPlaybackXP(true);
        disposed = true;
        writeProgress();
        controller.abort(); sourceController?.abort();
        clearTimeout(idleTimer); clearTimeout(feedbackTimer);
        releaseWake(); resetPreview();
        if (advertisedMedia) {
            for (const action of Object.keys(mediaHandlers)) try { navigator.mediaSession.setActionHandler(action,null); } catch (_) {}
            try { navigator.mediaSession.metadata = null; navigator.mediaSession.setPositionState(); navigator.mediaSession.playbackState = 'none'; } catch (_) {}
        }
        if (document.pictureInPictureElement === video) document.exitPictureInPicture().catch(() => {});
        if (!keepFullscreen && document.fullscreenElement === stage) document.exitFullscreen().catch(() => {});
        stage.classList.remove('oa-idle','oa-pointer','oa-playing','oa-muted','oa-has-frame');
        video.pause(); hls?.destroy(); video.removeAttribute('src'); video.load();
        stage.replaceChildren();
    } };
}

if ('serviceWorker' in navigator && isSecureContext) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register(new URL('player-sw.js',OA_SOURCE_BASE)).catch(error => console.warn('Кэш плеера недоступен',error));
    },{once:true});
}

// ==========================================
// 10. КАТАЛОГ
// ==========================================
function initCatalogFilters() {
    const gc = document.getElementById('genre-filters');
    if (!gc) return;
    let h = `<div class="genre-pill ripple-btn active" onclick="setGenreFilter('', this)"><div class="dot"></div>Все</div>`;
    GENRES.forEach(g => {
        h += `<div class="genre-pill ripple-btn" onclick="setGenreFilter('${escapeHTML(g.name)}', this)">${escapeHTML(g.ru)}</div>`;
    });
    gc.innerHTML = h;
}

function setGenreFilter(genreName, btn) {
    currentFilters.genre = genreName;
    document.querySelectorAll('#genre-filters .genre-pill').forEach(el => el.classList.remove('active'));
    if (btn) btn.classList.add('active');
    if (genreName === '' && btn) btn.innerHTML = '<div class="dot"></div>Все';
    loadCatalog(true);
}

function searchAnime() {
    clearTimeout(searchDebounceTimer);
    searchDebounceTimer = setTimeout(() => {
        const input = document.getElementById('search-input');
        currentFilters.search = input ? input.value.trim() : '';
        loadCatalog(true);
    }, 400);
}

function openFilterModal(type) {
    const modal = document.getElementById('filterModal');
    const title = document.getElementById('filter-modal-title');
    const container = document.getElementById('filter-options-container');
    let options = [], currentVal = currentFilters[type];
    if (type === 'year') { options = YEARS; title.textContent = 'Год выхода'; }
    if (type === 'status') { options = STATUSES; title.textContent = 'Статус'; }
    if (type === 'sort') { options = SORTS; title.textContent = 'Сортировка'; }
    let h = `<button class="filter-option-btn ${currentVal === '' ? 'active' : ''}" onclick="applyFilter('${type}', '')">Любой</button>`;
    options.forEach(o => {
        h += `<button class="filter-option-btn ${currentVal === o.id ? 'active' : ''}" onclick="applyFilter('${type}', '${o.id}')">${escapeHTML(o.name)}</button>`;
    });
    container.innerHTML = h;
    modal.classList.add('active');
}

function applyFilter(type, value) {
    currentFilters[type] = value;
    closeModal('filterModal');
    const btnId = type === 'year' ? 'filter-btn-year' : type === 'status' ? 'filter-btn-status' : 'filter-btn-sort';
    const btn = document.getElementById(btnId);
    let name = 'Любой';
    if (value) {
        const list = type === 'year' ? YEARS : type === 'status' ? STATUSES : SORTS;
        name = list.find(o => o.id === value)?.name || 'Любой';
    } else name = type === 'year' ? 'Год' : type === 'status' ? 'Статус' : 'Сортировка';
    if (btn) btn.innerHTML = `${name} ⌄`;
    loadCatalog(true);
}

async function loadCatalog(reset = false, keepPage = false) {
    if (isCatalogLoading && !reset) return;
    isCatalogLoading = true;
    const myVersion = ++catalogRequestVersion;
    const ctrl = makeAbort('catalog');
    const grid = document.getElementById('catalog-grid');
    const lm = document.getElementById('load-more-btn');
    if (!grid) { isCatalogLoading = false; return; }

    if (reset) {
        grid.innerHTML = Skeletons.cards(6);
        hasMoreCatalog = true;
        if (!keepPage) catalogPage = 1;
        const oldPagination = document.getElementById('catalog-pagination');
        if (oldPagination) oldPagination.style.display = 'none';
    }
    // Навигация по страницам заменяет прежнюю кнопку дозагрузки.
    if (lm) lm.style.display = 'none';

    try {
        const items = await API.getCatalog(catalogPage, 30, currentFilters, ctrl.signal);
        await applyCustomAnimeImagesBatch(items);
        if (myVersion !== catalogRequestVersion) return;
        if (reset) grid.innerHTML = '';
        if (!items || items.length === 0) {
            if (reset) grid.innerHTML = '<div class="loading-text">Ничего не найдено</div>';
            hasMoreCatalog = false;
            renderCatalogPagination();
            return;
        }
        items.forEach(anime => renderCatalogCard(anime, grid));
        hasMoreCatalog = items.length >= 30;
        renderCatalogPagination();
    } catch (e) {
        if (e.name === 'AbortError') return;
        console.error(e);
        if (myVersion === catalogRequestVersion && reset) {
            grid.innerHTML = '<div class="loading-text" style="color:#ff4444;">Ошибка загрузки</div>';
        }
        hasMoreCatalog = false;
        renderCatalogPagination();
    } finally {
        isCatalogLoading = false;
    }
}

function renderCatalogPagination() {
    const grid = document.getElementById('catalog-grid');
    if (!grid) return;
    const oldLoadMore = document.getElementById('load-more-btn');
    if (oldLoadMore) oldLoadMore.style.display = 'none';

    let nav = document.getElementById('catalog-pagination');
    if (!nav) {
        nav = document.createElement('nav');
        nav.id = 'catalog-pagination';
        nav.setAttribute('aria-label', 'Страницы каталога');
        nav.style.cssText = 'display:flex;justify-content:center;align-items:center;flex-wrap:wrap;gap:8px;margin:24px 0 32px;padding:0 12px;';
        grid.insertAdjacentElement('afterend', nav);
    }
    if (catalogPage === 1 && !hasMoreCatalog) {
        nav.replaceChildren();
        nav.style.display = 'none';
        return;
    }

    nav.style.display = 'flex';
    const buttonStyle = 'min-width:42px;height:42px;padding:0 12px;border:1px solid rgba(255,255,255,.12);border-radius:12px;background:#171720;color:#d7d7e0;font:600 15px Arial,sans-serif;cursor:pointer;';
    const currentStyle = 'min-width:42px;height:42px;padding:0 12px;border:1px solid #6b63ff;border-radius:12px;background:#5b5bff;color:#fff;font:700 15px Arial,sans-serif;';
    let html = '';
    if (catalogPage > 1) html += `<button type="button" style="${buttonStyle}" onclick="goToCatalogPage(${catalogPage - 1})" aria-label="Предыдущая страница">‹</button>`;
    const first = Math.max(1, catalogPage - 2);
    const last = catalogPage + (hasMoreCatalog ? 2 : 0);
    for (let page = first; page <= last; page++) {
        const active = page === catalogPage;
        html += `<button type="button" style="${active ? currentStyle : buttonStyle}" ${active ? 'aria-current="page" disabled' : `onclick="goToCatalogPage(${page})"`}>${page}</button>`;
    }
    if (hasMoreCatalog) html += `<button type="button" style="${buttonStyle}" onclick="goToCatalogPage(${catalogPage + 1})" aria-label="Следующая страница">›</button>`;
    nav.innerHTML = html;
}

function goToCatalogPage(page) {
    const target = Math.floor(Number(page));
    if (!Number.isFinite(target) || target < 1 || target === catalogPage || isCatalogLoading) return;
    if (target > catalogPage && !hasMoreCatalog) return;
    catalogPage = target;
    loadCatalog(true, true);
}

function loadMoreCatalog() {
    // Совместимость с оставшейся в HTML старой кнопкой.
    if (hasMoreCatalog && !isCatalogLoading) goToCatalogPage(catalogPage + 1);
}

function renderCatalogCard(anime, grid) {
    const title = escapeHTML(anime.title_ru);
    let img = safeUrl(anime.images?.jpg?.image_url);
    if (!img) img = PLACEHOLDER_POSTER;
    const score = anime.score && Number(anime.score) > 0 ? Number(anime.score).toFixed(1) : '?';
    grid.insertAdjacentHTML('beforeend', `<div class="catalog-card fade-in" onclick="openAnimeDetail('${escapeHTML(anime.id)}', 'catalog')"><img class="catalog-card-img" src="${escapeHTML(img)}" ${oaPosterFallbackAttr(anime, img)} loading="lazy" decoding="async" fetchpriority="low" onerror="oaUseNextPoster(this)"><div style="position:absolute;top:8px;right:8px;background:rgba(0,0,0,0.7);padding:2px 6px;border-radius:6px;font-size:10px;color:#ffd700;font-weight:bold;display:flex;align-items:center;gap:2px;"><svg class="icon-star" style="width:10px;height:10px;"><use href="#oa-star"></use></svg> ${score}</div>${oaAgeBadge(anime, 'top-left')}<div class="catalog-card-title">${title}</div></div>`);
}

function loadMoreCatalog() {
    if (!hasMoreCatalog || isCatalogLoading) return;
    catalogPage++;
    loadCatalog(false);
}

function oaDetailRecommendationAllowed(row) {
    const kind = oaShikiCode(row?.kind);
    return (kind === 'tv' || kind === 'movie') && oaShikiListed(row);
}

function oaDetailRecommendationRows(rows, currentId, nested = false) {
    const seen = new Set([currentId]);
    return (Array.isArray(rows) ? rows : []).flatMap(entry => {
        const row = nested ? entry?.anime : entry?.anime || entry;
        const sid = String(row?.id ?? '');
        if (!/^[1-9]\d*$/.test(sid) || seen.has(sid) || !oaDetailRecommendationAllowed(row)) return [];
        seen.add(sid);
        return [row];
    });
}

function oaRenderDetailRecommendations(section, rows) {
    const lane = section.querySelector('.oa-detail-recommendation-list');
    for (const row of rows) {
        const anime = applyCustomAnimeImages(normalizeAnime(row));
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'oa-detail-recommendation-card';
        card.addEventListener('click', () => openAnimeDetail(anime.id, 'detail'));
        const image = document.createElement('img');
        const posters = [...new Set((anime.posterCandidates || []).map(safeUrl).filter(Boolean))];
        image.alt = '';
        image.loading = 'lazy';
        image.decoding = 'async';
        image.addEventListener('error', () => {
            const next = posters.shift() || PLACEHOLDER_POSTER;
            if (image.getAttribute('src') !== next) image.src = next;
        });
        image.src = posters.shift() || PLACEHOLDER_POSTER;
        const title = document.createElement('span');
        title.className = 'oa-detail-recommendation-title';
        title.textContent = anime.title_ru;
        card.append(image, title);
        const age = OA_SHIKI_AGES.get(anime.contentRating);
        if (age) {
            const badge = document.createElement('span');
            badge.className = 'oa-age oa-age--top-right';
            badge.textContent = age;
            card.append(badge);
        }
        lane.append(card);
    }
    section.hidden = !lane.childElementCount;
}

async function oaLoadDetailRecommendations(anime, container, request, controller) {
    const sid = String(anime.shikimoriId ?? '');
    if (!/^[1-9]\d*$/.test(sid)) return;
    const { signal } = controller;
    const timer = setTimeout(() => controller.abort(), 9000);
    try {
        const [relatedResult, similarResult] = await Promise.allSettled([
            API_Shikimori.request(`/animes/${sid}/related`, signal),
            API_Shikimori.request(`/animes/${sid}/similar`, signal)
        ]);
        if (container.oaDetailRequest !== request) return;
        const related = oaDetailRecommendationRows(relatedResult.value, sid, true);
        const relatedIds = new Set(related.map(row => String(row.id)));
        const similar = oaDetailRecommendationRows(similarResult.value, sid)
            .filter(row => !relatedIds.has(String(row.id)));
        const candidates = [...related, ...similar];
        const ids = candidates.map(row => String(row.id));
        let metadata = new Map();
        if (ids.length && !signal.aborted) {
            try { metadata = await API_Shikimori.listMetadata(ids.slice(0, 50), signal); }
            catch { /* Optional metadata must not hide available cards. */ }
        }
        if (container.oaDetailRequest !== request) return;
        const prepare = rows => rows.map(row => {
            const extra = metadata.get(String(row.id));
            return extra ? { ...row, poster: extra.poster || row.poster, contentRating: oaShikiRating(extra) || oaShikiRating(row),
                genres: extra.genres?.length ? extra.genres : row.genres } : row;
        }).filter(oaDetailRecommendationAllowed).slice(0, 12);
        oaRenderDetailRecommendations(container.querySelector('#oa-detail-related'), prepare(related));
        oaRenderDetailRecommendations(container.querySelector('#oa-detail-similar'), prepare(similar));
    } finally {
        clearTimeout(timer);
    }
}

const DETAIL_STATUS_LABELS = new Map([
    ['released', 'Вышел'], ['завершено', 'Вышел'], ['завершен', 'Вышел'], ['завершён', 'Вышел'], ['вышел', 'Вышел'],
    ['ongoing', 'Выходит'], ['онгоинг', 'Выходит'], ['выходит', 'Выходит'],
    ['anons', 'Анонс'], ['announced', 'Анонс'], ['анонс', 'Анонс']
]);

function selectDetailFrames(anime) {
    const frames = [...new Set((anime.screenshots || []).map(safeUrl).filter(Boolean))];
    // У «Унесённых призраками» второй кадр показывает машину на фоне пейзажа.
    if (getAnimeShikimoriId(anime) === '199' && frames.length > 1) frames.shift();
    return frames;
}

function oaDetailEpisodeNumbers(anime) {
    const count = (value, minimum) => {
        if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+$/.test(value.trim()))) return null;
        const number = Number(value);
        return Number.isSafeInteger(number) && number >= minimum ? number : null;
    };
    const first = (minimum, ...values) => values.map(value => count(value, minimum)).find(value => value !== null) ?? null;
    const total = first(1, anime.episodes, anime.episodes_count, anime.episodesCount, anime.totalEpisodes, anime.total_episodes);
    const status = String(anime.status || '').toLowerCase().replace(/_/g, ' ');
    const completed = ['released', 'finished', 'finished airing', 'completed', 'вышел', 'завершено'].includes(status);
    const upcoming = ['anons', 'announced', 'not yet aired', 'not yet released', 'upcoming', 'анонс'].includes(status);
    const next = first(1, anime.nextAiringEpisode?.episode, anime.next_airing_episode?.episode);
    const aired = completed && total !== null ? total : first(0, anime.episodes_aired, anime.episodesAired, anime.airedEpisodes, anime.aired_episodes, next === null ? null : next - 1, upcoming ? 0 : null);
    return {total, aired};
}

function oaDetailEpisodeText({total, aired}) {
    if (aired !== null && total !== null && aired <= total) return `Серий: ${aired}/${total}`;
    if (aired !== null && total === null) return `Вышло серий: ${aired}`;
    return total !== null ? `Серий: ${total}` : '';
}

async function oaFillDetailEpisodes(anime, node) {
    if (!node) return;
    const numbers = oaDetailEpisodeNumbers(anime);
    if (numbers.total !== null && numbers.aired !== null && numbers.aired <= numbers.total) return;
    try {
        const id = getAnimeShikimoriId(anime);
        if (!id) return;
        const response = await API_Shikimori.request(`/animes/${encodeURIComponent(id)}`);
        if (!node.isConnected) return;
        const detail = response?.data ?? response;
        if (!detail || typeof detail !== 'object') return;
        const fresh = oaDetailEpisodeNumbers(detail);
        const text = oaDetailEpisodeText({total:fresh.total ?? numbers.total, aired:fresh.aired ?? numbers.aired});
        if (text) { node.textContent = text; node.hidden = false; }
    } catch (_) { /* Keep the episode count already available on the card. */ }
}

async function openAnimeDetail(id, fromScreen = 'catalog') {
    if (fromScreen !== 'detail') previousScreen = fromScreen;
    if (fromScreen === 'collection' && oaCollection) {
        oaCollection.returnY = window.scrollY;
        oaCollection.returnCard = Array.from(document.getElementById('oa-collection-grid').children)
            .find(card => card.getAttribute('onclick') === `openAnimeDetail('${id}', 'collection')`);
    }
    switchTab('detail');
    if (fromScreen === 'collection' || fromScreen === 'detail') window.scrollTo(0, 0);
    const container = document.getElementById('detail-content');
    container.oaDescriptionObserver?.disconnect();
    container.oaRecommendationsController?.abort();
    const recommendationsController = new AbortController();
    container.oaRecommendationsController = recommendationsController;
    const request = Symbol('detail');
    container.oaDetailRequest = request;
    container.innerHTML = '<div style="text-align: center; padding: 40px; color: #888;">Загрузка...</div>';
    let userRating = 0, comments = [];
    try {
        const anime = applyCustomAnimeImages(await API.getDetails(id));
        await loadCustomAnimeImages([anime?.shikimoriId || anime?.rawId || id]);
        applyCustomAnimeImages(anime);
        if (!anime) throw new Error('Anime not found');

        const account = MY_ID;
        if (supabaseClient) {
            try {
                const results = await Promise.all([
                    account ? supabaseClient.from('user_lists').select('rating').eq('user_id', account).eq('anime_id', anime.id).maybeSingle() : null,
                    supabaseClient.from('anime_comments').select('*').eq('anime_id', anime.id).order('created_at', {ascending:false})
                ]);
                userRating = results[0]?.data?.rating || 0;
                comments = results[1]?.data || [];
            } catch (error) { console.error(error); }
        }
        if (container.oaDetailRequest !== request) return;
        if (account !== MY_ID) {
            if (document.getElementById('screen-detail').classList.contains('active')) void openAnimeDetail(id, 'detail');
            return;
        }
        const title = escapeHTML(anime.title_ru);
        const titleRaw = anime.title_raw && anime.title_raw !== anime.title_ru ? escapeHTML(anime.title_raw) : '';
        const year = /^\d{4}$/.test(anime.year) ? anime.year : '';
        const episodeText = oaDetailEpisodeText(oaDetailEpisodeNumbers(anime));
        const desc = escapeHTML(cleanAnimeDescription(anime.description));
        const score = anime.score && Number(anime.score) > 0 ? Number(anime.score).toFixed(1) : '?';
        const poster = safeUrl(anime.images?.jpg?.image_url) || PLACEHOLDER_POSTER;
        const customBanner = safeUrl(anime.banner_url || anime.banner);
        const banner = customBanner || poster;

        window._animeCache = window._animeCache || {};
        window._animeCache[anime.id] = anime;

        let nextEpisodeHtml = '';
        if (anime.nextAiringEpisode && anime.nextAiringEpisode.airingAt) {
            const airingAt = anime.nextAiringEpisode.airingAt * 1000;
            const diffMs = airingAt - Date.now();
            let timeText = '';
            if (diffMs > 0) {
                const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
                const diffDays = Math.floor(diffHours / 24);
                const remainingHours = diffHours % 24;
                if (diffDays > 0) timeText = `через ${diffDays} д. ${remainingHours} ч.`;
                else if (diffHours > 0) timeText = `через ${diffHours} ч.`;
                else timeText = `через ${Math.floor(diffMs / (1000 * 60))} мин.`;
            } else timeText = 'уже вышла!';
            const airDate = new Date(airingAt);
            const dateStr = airDate.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
            const timeStr = airDate.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
            nextEpisodeHtml = `<div style="background: linear-gradient(135deg, rgba(91,91,255,0.15), rgba(180,74,255,0.15)); border: 1px solid rgba(91,91,255,0.4); border-radius: 16px; padding: 15px 20px; margin-bottom: 25px; display: flex; align-items: center; justify-content: space-between;"><div><div style="font-size: 12px; color: #a29bfe; text-transform: uppercase; font-weight: 700; letter-spacing: 1px; margin-bottom: 4px;">Следующая серия</div><div style="font-size: 18px; font-weight: 800; color: #fff;">Серия ${anime.nextAiringEpisode.episode}</div><div style="font-size: 13px; color: #ccc; margin-top: 2px;">${dateStr} в ${timeStr}</div></div><div style="background: rgba(91,91,255,0.3); color: #fff; padding: 8px 14px; border-radius: 12px; font-weight: 700; font-size: 14px; display: flex; align-items: center; gap: 6px;"><svg style="width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 2;"><use href="#oa-clock"></use></svg>${timeText}</div></div>`;
        }

        const frames = selectDetailFrames(anime);
        const screenshotsHtml = frames.map((url, index) => `
            <div class="oa-detail-frame">
                <img src="${escapeHTML(url)}" alt="Кадр ${index + 1}" loading="lazy" decoding="async" onerror="this.parentElement.hidden=true">
            </div>`).join('');

        const trailerBtnHtml = anime.trailerId ? `<button onclick="window.open('https://youtube.com/watch?v=${anime.trailerId}', '_blank')" class="ripple-btn" style="background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.1); color: #fff; width: 56px; border-radius: 14px; display: flex; align-items: center; justify-content: center; cursor: pointer;"><svg style="width: 24px; height: 24px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round;"><use href="#oa-tv-retro"></use></svg></button>` : '';

        const statusLabel = DETAIL_STATUS_LABELS.get(String(anime.status).trim().toLowerCase());
        const isUpcoming = statusLabel === 'Анонс';
        const watchBtnHtml = isUpcoming
            ? `<button class="btn-primary" style="background: #2a2a3e; color: #888; box-shadow: none; cursor: not-allowed; width: auto; padding: 16px 24px;" disabled><svg class="icon-inline" style="stroke:#888;fill:#888;width:20px;height:20px;margin-right:8px;"><use href="#oa-clock"></use></svg> Скоро</button>`
            : `<button class="btn-primary ripple-btn" onclick="startWatching(window._animeCache['${escapeHTML(anime.id)}'])" style="width: auto; padding: 16px 24px; font-size: 16px; display:flex;align-items:center;gap:8px; border-radius: 14px;"><svg class="icon-inline" style="stroke:#fff;fill:#fff;width:20px;height:20px;"><use href="#oa-play"></use></svg> Смотреть</button>`;

        const starsHtml = Array.from({length: 5}, (_, index) => {
            const value = index + 1;
            return `<button type="button" class="oa-detail-star${value <= userRating ? ' is-filled' : ''}"
                data-rating="${value}" aria-label="Оценка ${value} из 5"
                aria-pressed="${value === Number(userRating)}"><span aria-hidden="true">★</span></button>`;
        }).join('');

        let commentsHtml = '';
        if (comments && comments.length > 0) {
            commentsHtml = comments.map(c => {
                const aUrl = c.user_avatar ? safeUrl(c.user_avatar) : '';
                const nameChar = c.user_name && c.user_name[0] ? escapeHTML(c.user_name[0].toUpperCase()) : '?';
                const av = aUrl ? `<img src="${aUrl}" style="width: 100%; height: 100%; object-fit: cover;">` : nameChar;
                const date = new Date(c.created_at).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
                const clickAttr = c.user_id ? `onclick="openUserFromComments('${escapeHTML(String(c.user_id))}')"` : '';
                return `<div style="display: flex; gap: 10px; margin-bottom: 15px; ${c.user_id ? 'cursor: pointer;' : ''}" ${clickAttr}><div class="friend-avatar" style="width: 36px; height: 36px; flex-shrink: 0; font-size: 14px;">${av}</div><div style="flex: 1; background: rgba(255,255,255,0.05); padding: 10px; border-radius: 12px;"><div style="display: flex; justify-content: space-between; margin-bottom: 4px;"><span style="font-size: 13px; font-weight: bold; color: #fff;">${escapeHTML(c.user_name)}</span><span style="font-size: 11px; color: #888;">${date}</span></div><p style="font-size: 13px; color: #ccc;">${escapeHTML(c.text)}</p></div></div>`;
            }).join('');
        } else commentsHtml = '<div style="font-size: 13px; color: #888; text-align: center; padding: 10px;">Пока нет комментариев</div>';

        container.innerHTML = `
        <div class="fade-in oa-detail-page">
            <div class="oa-detail-backdrop" aria-hidden="true">
                <img src="${escapeHTML(banner)}" ${customBanner ? '' : oaPosterFallbackAttr(anime, banner)} alt="" fetchpriority="high" onerror="${customBanner ? 'this.hidden=true' : 'oaUseNextPoster(this)'}">
            </div>
            <div class="oa-detail-back"><button type="button" onclick="goBackFromDetail()">← Назад</button></div>
            <div class="oa-detail-body">
                <div class="oa-detail-heading">
                    <img class="detail-poster" src="${escapeHTML(poster)}" ${oaPosterFallbackAttr(anime, poster)} alt="" fetchpriority="high" onerror="oaUseNextPoster(this)">
                    <div class="oa-detail-heading-text">
                        <h1 class="detail-title">${title}</h1>
                        ${titleRaw ? `<p class="oa-detail-original">${titleRaw}</p>` : ''}
                        <div class="oa-detail-meta">
                            <span class="oa-detail-score"><svg aria-hidden="true"><use href="#oa-star"></use></svg>${score}</span>
                            ${year ? `<span>${year}</span>` : ''}
                            ${oaAgeBadge(anime)}
                            <span class="oa-detail-episodes" ${episodeText ? '' : 'hidden'}>${episodeText}</span>
                        </div>
                    </div>
                </div>
                <div class="oa-detail-actions">
                    ${watchBtnHtml}
                    <button type="button" class="oa-detail-save" data-anime-id="${escapeHTML(anime.id)}" onclick="openStatusModal('${escapeHTML(anime.id)}', this)" aria-haspopup="dialog">
                        <svg aria-hidden="true"><use href="#oa-bookmark"></use></svg><span>В список</span>
                    </button>
                    ${trailerBtnHtml}
                </div>
                <div class="oa-detail-tags">
                    ${(anime.genres || []).map(g => `<span class="oa-detail-genre"><span aria-hidden="true">#</span>${escapeHTML(g)}</span>`).join('')}
                    ${statusLabel ? `<span class="oa-detail-status">${statusLabel}</span>` : ''}
                </div>
                <div class="oa-detail-description">
                    <p id="desc-text" class="oa-description-collapsed">${desc}</p>
                    <button type="button" id="desc-btn" onclick="toggleDescription()" aria-controls="desc-text" aria-expanded="false" hidden>Читать дальше</button>
                </div>
                ${nextEpisodeHtml}
                ${frames.length ? `<section class="oa-detail-section"><h3>Кадры</h3><div class="oa-detail-frames">${screenshotsHtml}</div></section>` : ''}
                <section id="oa-detail-related" class="oa-detail-section" aria-labelledby="oa-detail-related-title" hidden>
                    <h3 id="oa-detail-related-title">Связанные аниме</h3>
                    <div class="oa-detail-recommendation-list"></div>
                </section>
                <section id="oa-detail-similar" class="oa-detail-section" aria-labelledby="oa-detail-similar-title" hidden>
                    <h3 id="oa-detail-similar-title">Похожие аниме</h3>
                    <div class="oa-detail-recommendation-list"></div>
                </section>
                <section class="oa-detail-rating">
                    <h3 id="oa-detail-rating-label">Ваша оценка</h3>
                    <div class="oa-detail-stars" role="group" aria-labelledby="oa-detail-rating-label">${starsHtml}</div>
                </section>
                <section class="oa-detail-section">
                    <h3>Комментарии</h3>
                    ${account ? `<form class="oa-comment-form">
                        <input type="text" id="comment-input" aria-label="Написать отзыв" placeholder="Написать отзыв…" maxlength="500" required>
                        <button type="submit" class="ripple-btn" aria-label="Отправить отзыв" disabled>→</button>
                    </form>` : `<button type="button" class="oa-guest-comment" onclick="oaRequireAccount()">Написать комментарий</button>`}
                    <div>${commentsHtml}</div>
                </section>
            </div>
        </div>`;

        void oaLoadListButton(container.querySelector('.oa-detail-save'));
        const description = container.querySelector('#desc-text');
        const expand = container.querySelector('#desc-btn');
        const updateExpand = () => {
            if (description.clientHeight && description.classList.contains('oa-description-collapsed')) {
                expand.hidden = description.scrollHeight <= description.clientHeight;
            }
        };
        requestAnimationFrame(updateExpand);
        if (typeof ResizeObserver !== 'undefined') {
            const descriptionObserver = new ResizeObserver(updateExpand);
            descriptionObserver.observe(description);
            container.oaDescriptionObserver = descriptionObserver;
        }
        void oaFillDetailEpisodes(anime, container.querySelector('.oa-detail-episodes'));
        void oaLoadDetailRecommendations(anime, container, request, recommendationsController)
            .catch(error => console.warn('Detail recommendations unavailable:', error));

        const stars = [...container.querySelectorAll('.oa-detail-star')];
        for (const star of stars) star.addEventListener('click', async () => {
            const value = Number(star.dataset.rating);
            stars.forEach(button => { button.disabled = true; });
            try {
                if (await rateAnime(anime.id, value)) {
                    stars.forEach(button => {
                        const rating = Number(button.dataset.rating);
                        button.classList.toggle('is-filled', rating <= value);
                        button.setAttribute('aria-pressed', String(rating === value));
                    });
                }
            } finally {
                stars.forEach(button => { button.disabled = false; });
            }
        });
        const form = container.querySelector('.oa-comment-form');
        if (!form) return;
        const input = form.querySelector('input');
        const send = form.querySelector('button');
        let sending = false;
        const updateSend = () => { send.disabled = sending || !input.value.trim(); };
        input.addEventListener('input', updateSend);
        form.addEventListener('submit', async event => {
            event.preventDefault();
            if (send.disabled) return;
            sending = true;
            updateSend();
            try { await sendComment(anime.id, input); }
            finally { sending = false; updateSend(); }
        });
        updateSend();
    } catch (e) {
        if (container.oaDetailRequest !== request) return;
        console.error('CRITICAL DETAIL ERROR:', e);
        container.innerHTML = `<div style="text-align: center; padding: 40px; color: #ff4444;"><h3>Ошибка загрузки</h3><p style="font-size: 12px; color: #888; margin-top: 10px;">${e.message || 'Неизвестная ошибка'}</p><button onclick="goBackFromDetail()" style="margin-top: 20px; background: #5b5bff; color: #fff; border: none; padding: 10px 20px; border-radius: 10px; cursor: pointer;">← Вернуться назад</button></div>`;
    }
}

async function rateAnime(animeId, rating) {
    if (!oaRequireAccount() || !supabaseClient) return false;
    const account = MY_ID;
    try {
        const list = supabaseClient.from('user_lists');
        const { data: entry, error: readError } = await list.select('id').eq('user_id', account).eq('anime_id', animeId).maybeSingle();
        if (MY_ID !== account) return false;
        if (readError) throw readError;
        const { error } = entry
            ? await list.update({ rating }).eq('id', entry.id)
            : await list.insert({ user_id: account, anime_id: animeId, status: 'planned', rating });
        if (MY_ID !== account) return false;
        if (error) throw error;
        showToast(`Оценка ${rating}`);
        return true;
    } catch (error) {
        console.error(error);
        showToast('Не удалось сохранить оценку');
        return false;
    }
}

async function sendComment(animeId, input) {
    if (!oaRequireAccount() || !supabaseClient) return;
    const text = input.value.trim();
    if (!text) return;
    if (text.length > 500) { showToast('Слишком длинный текст (макс. 500)'); return; }
    try {
        const { error } = await supabaseClient.from('anime_comments').insert({
            anime_id: animeId, user_id: MY_ID, user_name: MY_NAME,
            user_avatar: getStats().avatar_url || MY_PHOTO_URL, text
        });
        if (error) throw error;
        if (input.value.trim() === text) input.value = '';
        showToast('Отправлено!');
        if (input.isConnected && document.getElementById('screen-detail').classList.contains('active')) {
            openAnimeDetail(animeId, previousScreen);
        }
    } catch (error) {
        console.error(error);
        showToast('Не удалось отправить отзыв');
    }
}

const OA_TEST_LIST_LABELS = new Map([
    ['watching', 'Смотрю'], ['planned', 'В планах'], ['completed', 'Просмотрено'],
    ['favorite', 'В избранном'], ['dropped', 'Заброшено']
]);

function oaListAnimeId(id) {
    const sid = String(id ?? '').replace(/^shikimori_/, '');
    return /^[1-9]\d{0,15}$/.test(sid) && Number.isSafeInteger(Number(sid)) ? sid : '';
}

async function oaListRequest(account, path, body) {
    if (location.origin !== oaTestOrigin || !account || account !== oaTestAccount) {
        throw new Error('Тестовая сессия недоступна');
    }
    const headers = {'X-Onika-List-Account': account.id};
    const options = {credentials: 'same-origin', cache: 'no-store', headers, signal: AbortSignal.timeout(12000)};
    if (body !== undefined) {
        options.method = 'POST';
        headers['Content-Type'] = 'application/json';
        headers['X-Onika-Test'] = '1';
        options.body = JSON.stringify(body);
    }
    const response = await fetch('/test-auth/list' + path, options);
    if (response.status === 401) {
        if (account === oaTestAccount && !oaTestAuthBusy) {
            ++oaTestCheckId;
            oaSetTestAccount(null);
            showToast('Тестовая сессия изменилась или истекла. Войдите снова.');
        }
        throw new Error('Тестовая сессия недоступна');
    }
    if (!response.ok) throw new Error(`Запрос списка не удался (${response.status})`);
    return response.json();
}

function oaPaintListButton(button, status) {
    button.oaListRequest = null;
    button.classList.toggle('is-favorite', status === 'favorite');
    button.querySelector('span').textContent = OA_TEST_LIST_LABELS.get(status) || 'В список';
}

async function oaLoadListButton(button) {
    const account = oaTestAccount;
    const id = oaListAnimeId(button?.dataset.animeId);
    if (!account || !id) return;
    const request = Symbol('list-button');
    button.oaListRequest = request;
    try {
        const entry = await oaListRequest(account, '/' + id);
        if (account === oaTestAccount && button.isConnected && button.oaListRequest === request) {
            oaPaintListButton(button, entry?.status);
        }
    } catch { /* The card stays usable; the sheet can retry independently. */ }
}

const statusModal = document.getElementById('statusModal');
const statusSheet = statusModal.querySelector('.oa-status-sheet');
const statusClose = statusModal.querySelector('.modal-close');
const statusOptions = [...statusModal.querySelectorAll('[data-status]')];
const statusRemove = statusModal.querySelector('.oa-status-remove');
const statusMessage = statusModal.querySelector('.oa-status-message');
const statusRetry = statusModal.querySelector('.oa-status-retry');
const statusHandle = statusModal.querySelector('.oa-status-handle');
let statusSession = null;
let statusSaving = false;
let statusDrag = null;

function renderStatusSheet(session, message = '', retry = false) {
    const enabled = session.ready && !statusSaving;
    for (const button of statusOptions) {
        button.disabled = !enabled;
        button.setAttribute('aria-pressed', String(button.dataset.status === session.entry?.status));
    }
    statusRemove.hidden = !session.entry?.status;
    statusRemove.disabled = !enabled || statusRemove.hidden;
    statusMessage.textContent = message;
    statusRetry.hidden = !retry;
}

async function loadStatusSheet(session) {
    if (session.account !== oaTestAccount) return;
    session.ready = false;
    renderStatusSheet(session, 'Загружаем статус…');
    try {
        const entry = await oaListRequest(session.account, '/' + session.id);
        if (statusSession !== session || session.account !== oaTestAccount) return;
        session.entry = entry;
        session.ready = true;
        renderStatusSheet(session);
    } catch (error) {
        console.error(error);
        if (statusSession === session) renderStatusSheet(session, 'Не удалось загрузить статус.', true);
    }
}

function openStatusModal(id, trigger = document.activeElement) {
    const account = oaTestAccount;
    if (!account) { showAuthScreen(OA_LOGIN_REQUIRED); return; }
    if (statusSaving || statusSession) return;
    const sid = oaListAnimeId(id);
    if (!sid) return;
    const anime = window._animeCache?.[id];
    const cardTitle = trigger?.querySelector('.catalog-card-title')?.textContent?.trim();
    document.getElementById('status-anime-title').textContent = anime?.title_ru || anime?.title || cardTitle || 'Аниме';
    const session = { id: sid, account, trigger, entry: null, ready: false };
    statusSession = session;
    statusModal.classList.add('active');
    statusClose.focus({ preventScroll: true });
    loadStatusSheet(session);
}

function resetStatusDrag() {
    statusDrag = null;
    statusSheet.classList.remove('is-dragging');
    statusSheet.style.removeProperty('transform');
}

function closeStatusSheet() {
    if (!statusSession) return;
    const { trigger } = statusSession;
    statusSession = null;
    statusModal.classList.remove('active');
    resetStatusDrag();
    if (trigger?.isConnected) trigger.focus({ preventScroll: true });
}

async function setAnimeStatus(status) {
    const session = statusSession;
    if (!session?.ready || statusSaving || session.account !== oaTestAccount) return;
    const { id, account, entry } = session;
    if (status === entry?.status) { closeStatusSheet(); return; }
    if (!status && !entry?.status) return;
    statusSaving = true;
    renderStatusSheet(session, 'Сохраняем…');
    statusClose.focus({ preventScroll: true });
    let saved;
    try {
        saved = await oaListRequest(account, '/' + id, {status: status || null});
    } catch (error) {
        if (statusSession === session) renderStatusSheet(session, 'Не удалось сохранить. Попробуйте ещё раз.');
        else if (account === oaTestAccount) showToast('Не удалось сохранить статус');
        return;
    } finally {
        statusSaving = false;
        if (statusSession === session && session.ready) {
            for (const button of statusOptions) button.disabled = false;
            statusRemove.disabled = statusRemove.hidden;
        }
    }
    if (oaTestAccount !== account) return;
    if (statusSession === session) closeStatusSheet();
    showToast(saved ? 'Статус обновлён' : 'Удалено из списка');
    const button = document.querySelector('.oa-detail-save');
    if (oaListAnimeId(button?.dataset.animeId) === id) oaPaintListButton(button, saved?.status);
    if (document.getElementById('screen-my').classList.contains('active')) void renderMyList();
    if (document.getElementById('screen-history').classList.contains('active')) void renderWatchHistory();
}

for (const button of statusOptions) button.addEventListener('click', () => setAnimeStatus(button.dataset.status));
statusRemove.addEventListener('click', () => setAnimeStatus(''));
statusRetry.addEventListener('click', () => {
    statusClose.focus({ preventScroll: true });
    if (statusSession) loadStatusSheet(statusSession);
});
statusClose.addEventListener('click', closeStatusSheet);
statusModal.addEventListener('click', event => {
    if (event.target === statusModal) closeStatusSheet();
});
document.addEventListener('keydown', event => {
    if (!statusSession) return;
    if (event.key === 'Escape') {
        event.preventDefault();
        closeStatusSheet();
    } else if (event.key === 'Tab') {
        const buttons = [...statusSheet.querySelectorAll('button:not([hidden]):not(:disabled)')];
        const index = buttons.indexOf(document.activeElement);
        if (index < 0 || (event.shiftKey ? index === 0 : index === buttons.length - 1)) {
            event.preventDefault();
            buttons[event.shiftKey ? buttons.length - 1 : 0].focus();
        }
    }
}, true);

statusHandle.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0) return;
    statusHandle.setPointerCapture(event.pointerId);
    statusDrag = { pointerId: event.pointerId, y: event.clientY };
    statusSheet.classList.add('is-dragging');
});
statusHandle.addEventListener('pointermove', event => {
    if (statusDrag?.pointerId !== event.pointerId) return;
    statusSheet.style.transform = `translateY(${Math.max(0, event.clientY - statusDrag.y)}px)`;
});
statusHandle.addEventListener('pointerup', event => {
    if (statusDrag?.pointerId !== event.pointerId) return;
    if (event.clientY - statusDrag.y >= 64) closeStatusSheet();
    else resetStatusDrag();
});
statusHandle.addEventListener('lostpointercapture', event => {
    if (statusDrag?.pointerId === event.pointerId) resetStatusDrag();
});

function toggleDescription() {
    const d = document.getElementById('desc-text');
    const b = document.getElementById('desc-btn');
    const expanded = !d.classList.toggle('oa-description-collapsed');
    b.setAttribute('aria-expanded', String(expanded));
    b.textContent = expanded ? 'Свернуть' : 'Читать дальше';
}

async function openRandomAnime() {
    showToast('Ищем...');
    try {
        API._cache.delete('r_1');
        const items = await API.getRandom(1);
        if (items && items.length > 0) openAnimeDetail(items[0].id, 'catalog');
    } catch (e) { console.error(e); }
}

// ==========================================
// 11. МОЁ
// ==========================================
function filterMyList(type, btn) {
    currentMyListFilter = type;
    document.querySelectorAll('.my-list-tab').forEach(el => el.classList.remove('active'));
    if (btn) btn.classList.add('active');
    renderMyList();
}

async function renderMyList() {
    const grid = document.getElementById('my-grid');
    if (!grid) return;
    const account = oaTestAccount;
    const filter = currentMyListFilter;
    const request = Symbol('my-list');
    grid.oaMyListRequest = request;
    grid.removeAttribute('aria-busy');
    if (!account) {
        grid.innerHTML = '<div class="loading-text">Войдите, чтобы увидеть список</div>';
        return;
    }
    const isCurrent = () => account === oaTestAccount && request === grid.oaMyListRequest;
    grid.setAttribute('aria-busy', 'true');
    grid.innerHTML = Skeletons.cards(4);
    try {
        const list = await oaListRequest(account, filter === 'all' ? '' : '?status=' + encodeURIComponent(filter));
        if (!isCurrent()) return;
        if (!list.length) {
            grid.innerHTML = '<div class="loading-text">Тут пока пусто</div>';
            return;
        }
        const ids = list.map(row => oaListAnimeId(row.anime_id)).filter(Boolean);
        const groups = Array.from({length: Math.ceil(ids.length / 100)}, (_, i) => ids.slice(i * 100, (i + 1) * 100));
        const batches = await processWithLimit(groups, 2, group => isCurrent() ? getCachedAnimeBatch(group) : null);
        if (!isCurrent()) return;
        const cache = new Map();
        for (const batch of batches) if (batch) for (const [id, value] of batch) cache.set(id, value);
        const items = await processWithLimit(ids, 4, async sid => {
            if (!isCurrent()) return null;
            const id = 'shikimori_' + sid;
            const c = cache.get(sid);
            if (c && (oaShikiHasHentai(c) || (c.kind && !oaShikiListed(c)))) return {hidden: true};
            if (c?.title_ru && c.kind) {
                return { id, title_ru: c.title_ru, images: {jpg: {image_url: c.image_url}},
                    posterCandidates: c.posterCandidates, score: c.score, contentRating: c.contentRating };
            }
            try {
                const anime = await API.getDetails(id);
                if (anime) return oaShikiListed(anime) ? anime : {hidden: true};
            } catch { /* A missing catalog card must not hide the saved entry. */ }
            return { id, unavailable: true };
        });
        if (!isCurrent()) return;
        grid.replaceChildren();
        for (const item of items) {
            if (!item || item.hidden) continue;
            if (!item.unavailable) { renderMyListCard(item, grid); continue; }
            const card = document.createElement('div');
            card.className = 'catalog-card';
            const title = document.createElement('div');
            title.className = 'catalog-card-title';
            title.textContent = 'Карточка аниме недоступна · #' + oaListAnimeId(item.id);
            const edit = document.createElement('button');
            edit.type = 'button';
            edit.textContent = 'Изменить статус';
            edit.addEventListener('click', () => openStatusModal(item.id, edit));
            card.append(title, edit);
            grid.append(card);
        }
        if (!grid.children.length) grid.innerHTML = '<div class="loading-text">Нет доступных карточек</div>';
    } catch (error) {
        if (!isCurrent()) return;
        console.warn('Test list unavailable:', error);
        grid.innerHTML = '<div class="loading-text">Не удалось загрузить список. <button type="button" class="oa-history-retry">Повторить</button></div>';
        grid.querySelector('button').addEventListener('click', renderMyList);
    } finally {
        if (isCurrent()) grid.removeAttribute('aria-busy');
    }
}

function renderMyListCard(anime, grid, fromScreen = 'my') {
    const title = escapeHTML(anime.title_ru);
    let img = safeUrl(anime.images?.jpg?.image_url);
    if (!img) img = PLACEHOLDER_POSTER;

    const score = anime.score && Number(anime.score) > 0 ? Number(anime.score).toFixed(1) : '?';

    let nextEpHtml = '';
    if (anime.nextAiringEpisode && anime.nextAiringEpisode.airingAt) {
        const airingAt = anime.nextAiringEpisode.airingAt * 1000;
        const diffMs = airingAt - Date.now();
        if (diffMs > 0) {
            const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
            const diffHours = Math.floor((diffMs / (1000 * 60 * 60)) % 24);
            const timeText = diffDays > 0 ? `через ${diffDays} д.` : `через ${diffHours} ч.`;
            nextEpHtml = `<div style="position:absolute; top: 8px; left: 8px; background: rgba(91,91,255,0.9); padding: 3px 6px; border-radius: 6px; font-size: 9px; color: #fff; font-weight: bold;">${timeText}</div>`;
        }
    }

    grid.insertAdjacentHTML('beforeend', `<div class="catalog-card fade-in" onclick="openAnimeDetail('${escapeHTML(anime.id)}', '${fromScreen}')" oncontextmenu="event.preventDefault(); openStatusModal('${escapeHTML(anime.id)}', this); return false;"><img class="catalog-card-img" src="${escapeHTML(img)}" ${oaPosterFallbackAttr(anime, img)} loading="lazy" decoding="async" onerror="oaUseNextPoster(this)">${nextEpHtml}<div style="position: absolute; top: 8px; right: 8px; background: rgba(0,0,0,0.7); padding: 2px 6px; border-radius: 6px; font-size: 10px; color: #ffd700; font-weight: bold; display:flex; align-items:center; gap:2px;"><svg class="icon-star" style="width:10px;height:10px;"><use href="#oa-star"></use></svg> ${score}</div>${nextEpHtml ? oaAgeBadge(anime, 'under-score') : oaAgeBadge(anime, 'top-left')}<div class="catalog-card-title">${title}</div></div>`);
}

function renderHistoryMessage(grid, title, description = '', retry = false) {
    grid.insertAdjacentHTML('beforeend', `<div class="oa-history-message" role="status">
        ${retry ? '<span class="oa-history-message-icon" aria-hidden="true">↻</span>' : ''}
        <strong>${escapeHTML(title)}</strong>
        ${description ? `<p>${escapeHTML(description)}</p>` : ''}
        ${retry ? '<button type="button" class="oa-history-retry">Повторить</button>' : ''}
    </div>`);
    grid.querySelector('.oa-history-retry')?.addEventListener('click', () => renderWatchHistory(true));
}

async function renderWatchHistory(fromRetry = false) {
    const grid = document.getElementById('history-grid');
    if (!grid) return;
    const account = oaTestAccount;
    const request = Symbol('history');
    grid.oaHistoryRequest = request;
    const isCurrent = () => account === oaTestAccount && grid.oaHistoryRequest === request;
    grid.removeAttribute('aria-busy');
    grid.replaceChildren();
    if (!account) {
        renderHistoryMessage(grid, 'Войдите, чтобы увидеть список просмотренного');
        return;
    }
    grid.setAttribute('aria-busy', 'true');
    renderHistoryMessage(grid, 'Загружаем список просмотренного…');
    if (fromRetry) grid.focus({preventScroll: true});
    try {
        const list = await oaListRequest(account, '?status=completed');
        if (!isCurrent()) return;
        if (!Array.isArray(list)) throw new Error('Invalid completed list');
        grid.replaceChildren();
        if (!list.length) {
            renderHistoryMessage(grid, 'В списке пока пусто', 'Здесь появятся тайтлы со статусом «Просмотрено».');
            return;
        }
        // Keep the order returned by the API, newest status updates first.
        const ids = [...new Set(list.map(row => oaListAnimeId(row?.anime_id)).filter(Boolean))];
        const groups = Array.from({length: Math.ceil(ids.length / 100)}, (_, i) => ids.slice(i * 100, (i + 1) * 100));
        const batches = await processWithLimit(groups, 2, group => isCurrent() ? getCachedAnimeBatch(group) : null);
        if (!isCurrent()) return;
        const cache = new Map();
        for (const batch of batches) if (batch) for (const [id, row] of batch) cache.set(id, row);
        const items = await processWithLimit(ids, 4, async sid => {
            if (!isCurrent()) return null;
            const id = 'shikimori_' + sid;
            const cached = cache.get(sid);
            if (cached && (oaShikiHasHentai(cached) || (cached.kind && !oaShikiListed(cached)))) return {hidden: true};
            if (cached?.title_ru && cached.kind) {
                return {id, title_ru: cached.title_ru, images: {jpg: {image_url: cached.image_url}},
                    posterCandidates: cached.posterCandidates, score: cached.score, contentRating: cached.contentRating};
            }
            const anime = await API.getDetails(id);
            return anime ? (oaShikiListed(anime) ? anime : {hidden: true}) : null;
        });
        if (!isCurrent()) return;
        const loaded = items.filter(item => item && !item.hidden);
        grid.replaceChildren();
        loaded.forEach(anime => renderMyListCard(anime, grid, 'history'));
        if (!ids.length || items.some(item => !item)) {
            renderHistoryMessage(grid, loaded.length ? 'Загрузилась только часть списка' : 'Не удалось загрузить карточки',
                'Попробуйте загрузить список ещё раз.', true);
        } else if (!loaded.length) {
            renderHistoryMessage(grid, 'Нет доступных карточек');
        }
    } catch (error) {
        if (!isCurrent()) return;
        console.warn('Test history unavailable:', error);
        grid.replaceChildren();
        renderHistoryMessage(grid, 'Не удалось загрузить список просмотренного', 'Попробуйте ещё раз.', true);
    } finally {
        if (isCurrent()) grid.removeAttribute('aria-busy');
    }
}

// ==========================================
// 12. ГЛАВНАЯ
// ==========================================
async function loadUpcomingAnime(limit = 6) {
    const list = document.getElementById('upcoming-list');
    if (!list) return;
    list.innerHTML = Skeletons.cards(4);
    try {
        const items = await API.getUpcoming(limit);
        if (items && items.length > 0) renderSectionCards(list, items, 'home');
        else list.innerHTML = '<div class="loading-text">Пока нет анонсов</div>';
    } catch { list.innerHTML = '<div class="loading-text" style="color:#ff4444;">Ошибка</div>'; }
}

async function loadTopUsers() {
    const container = document.getElementById('top-users-list');
    const section = document.getElementById('section-top-users');
    const selfContainer = document.getElementById('top-users-self');
    if (!container || !section || !supabaseClient) return;
    try {
        // Загружаем пользователей страницами, чтобы позиция текущего игрока
        // считалась по всему доступному публичному рейтингу, а не только по топ-20.
        const fields = 'id,name,avatar_url,xp,unlocked_achievements,minutes_watched,days_streak,active_title,active_badge';
        const allUsers = [];
        const pageSize = 1000;
        for (let from = 0; ; from += pageSize) {
            const { data, error } = await supabaseClient.from('users').select(fields)
                .order('xp', { ascending: false }).range(from, from + pageSize - 1);
            if (error) throw error;
            const page = data || [];
            allUsers.push(...page);
            if (page.length < pageSize) break;
        }
        if (!allUsers.length) return;

        const scoreOf = user => (Number(user.xp) || 0)
            + ((Array.isArray(user.unlocked_achievements) ? user.unlocked_achievements.length : 0) * 1000)
            + ((Number(user.minutes_watched) || 0) / 60);
        const rankedUsers = allUsers.sort((a, b) => scoreOf(b) - scoreOf(a));
        const visibleUsers = rankedUsers.slice(0, 5);
        const meIndex = MY_ID ? rankedUsers.findIndex(user => String(user.id) === String(MY_ID)) : -1;
        const me = meIndex >= 0 ? rankedUsers[meIndex] : null;
        const detailUsers = [...visibleUsers];
        if (me && !detailUsers.some(user => String(user.id) === String(me.id))) detailUsers.push(me);

        const titleIds = [...new Set(detailUsers.map(user => user.active_title).filter(Boolean).map(String))];
        const badgeIds = [...new Set(detailUsers.map(user => user.active_badge).filter(Boolean).map(String))];
        const [titlesRes, badgesRes] = await Promise.all([
            titleIds.length ? supabaseClient.from('titles').select('*').in('id', titleIds) : Promise.resolve({ data: [] }),
            badgeIds.length ? supabaseClient.from('badges').select('*').in('id', badgeIds) : Promise.resolve({ data: [] })
        ]);
        const titlesMap = new Map((titlesRes.data || []).map(item => [String(item.id), item]));
        const badgesMap = new Map((badgesRes.data || []).map(item => [String(item.id), item]));

        const renderUserDetails = user => {
            const xp = Math.max(0, Number(user.xp) || 0);
            const {level, progress:currentXp} = oaLevel(xp);
            const progress = Math.min(currentXp, 100);
            const achievements = Array.isArray(user.unlocked_achievements) ? user.unlocked_achievements.length : 0;
            const title = user.active_title ? titlesMap.get(String(user.active_title)) : null;
            const badge = user.active_badge ? badgesMap.get(String(user.active_badge)) : null;
            const badgeUrl = badge ? safeUrl(badge.image_url) : '';
            const badgeHtml = badgeUrl
                ? `<img src="${escapeHTML(badgeUrl)}" alt="Значок ${escapeHTML(badge.name || '')}" title="${escapeHTML(badge.name || 'Значок')}" style="width:18px;height:18px;object-fit:contain;flex-shrink:0;display:inline-block;vertical-align:middle;background:transparent;padding:0;border:0;border-radius:0;">`
                : '';
            const titleColor = title && /^#[0-9a-f]{3,8}$/i.test(String(title.color || '')) ? title.color : '#c4b5fd';
            const titleChip = title
                ? `<span style="display:inline-flex;align-items:center;margin-top:4px;padding:2px 6px;border-radius:999px;border:1px solid ${escapeHTML(titleColor)}55;background:${escapeHTML(titleColor)}14;color:${escapeHTML(titleColor)};font-size:10px;line-height:1.2;max-width:100%;">${escapeHTML(title.name || 'Титул')}</span>`
                : '';
            const titleHtml = badgeHtml || titleChip ? `<span style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;margin-top:4px;">${badgeHtml}${titleChip}</span>` : '';
            const streak = Math.max(0, Number(user.days_streak) || 0);
            return `<div style="margin-top:4px;">
                <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;font-size:10px;color:#c7c7d1;">
                    <span style="padding:2px 5px;border-radius:6px;background:rgba(139,92,246,.16);color:#c4b5fd;font-weight:700;">Ур. ${level}</span>
                    <span>${level === 999 ? 'Макс. уровень' : `${currentXp} / 100 XP`}</span>
                    <span style="color:#888;">🏆 ${achievements} ${achievements === 1 ? 'достижение' : 'достижений'}</span>
                    <span style="color:#ffb86b;">🔥 ${streak} дн.</span>
                </div>
                <div aria-label="Прогресс до следующего уровня" style="height:3px;margin-top:4px;border-radius:6px;background:rgba(255,255,255,.09);overflow:hidden;">
                    <div style="height:100%;width:${progress}%;background:linear-gradient(90deg,#8b5cf6,#c084fc);border-radius:6px;"></div>
                </div>
                ${titleHtml}
            </div>`;
        };

        container.innerHTML = visibleUsers.map((user, index) => {
            const avatarUrl = user.avatar_url ? safeUrl(user.avatar_url) : '';
            const nameChar = user.name && user.name[0] ? escapeHTML(user.name[0].toUpperCase()) : '?';
            const avatarHtml = avatarUrl ? `<img src="${escapeHTML(avatarUrl)}" alt="" style="width:100%;height:100%;object-fit:cover;">` : nameChar;
            const rankHtml = `<span aria-label="Место ${index + 1}" style="width:27px;text-align:center;flex-shrink:0;color:${index === 0 ? '#c4b5fd' : '#aaa'};font-size:12px;font-weight:800;">#${index + 1}</span>`;
            return `<div onclick="openUserFromTop('${escapeHTML(String(user.id))}')" style="display:flex;align-items:center;gap:8px;background:#14141f;border-radius:11px;padding:8px 9px;border:1px solid rgba(255,255,255,.06);cursor:pointer;">
                ${rankHtml}<div class="friend-avatar" style="width:36px;height:36px;font-size:14px;flex-shrink:0;">${avatarHtml}</div>
                <div style="flex:1;min-width:0;"><div style="display:flex;align-items:center;gap:5px;min-width:0;"><h3 style="color:${index === 0 ? '#c4b5fd' : 'var(--text)'};font-size:13px;margin:0;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHTML(user.name || 'Игрок')}</h3>${user.active_badge && !user.active_title ? '' : ''}</div>${renderUserDetails(user)}</div>
            </div>`;
        }).join('');

        if (selfContainer) {
            if (MY_ID && me) {
                const place = meIndex + 1;
                const nextUser = place > 1 ? rankedUsers[place - 2] : null;
                const gap = nextUser ? Math.max(0, Math.ceil(scoreOf(nextUser) - scoreOf(me))) : 0;
                selfContainer.innerHTML = `<div style="background:linear-gradient(135deg,rgba(139,92,246,.18),rgba(20,20,31,.95));border:1px solid rgba(139,92,246,.35);border-radius:11px;padding:9px 11px;margin:0 20px 8px;">
                    <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;">
                        <div><div style="font-size:10px;color:#b9a3f8;text-transform:uppercase;letter-spacing:.08em;font-weight:700;">Ваше место</div><div style="font-size:18px;font-weight:900;color:#fff;margin-top:1px;">#${place}</div></div>
                        <div style="text-align:right;font-size:11px;color:#d7d2e5;">${place === 1 ? 'Вы на первом месте!' : `До следующего места: <b style="color:#c4b5fd;">${gap} очк.</b>`}<br><span style="color:#9b96a8;">Ур. ${oaLevel(me.xp).level} · ${oaLevel(me.xp).level === 999 ? 'Макс.' : `${oaLevel(me.xp).progress}/100 XP`}</span></div>
                    </div>${renderUserDetails(me)}
                </div>`;
                selfContainer.style.display = 'block';
            } else {
                selfContainer.innerHTML = MY_ID ? '<div style="padding:12px 14px;margin:0 20px 12px;border-radius:12px;background:#14141f;color:#aaa;font-size:12px;">Ваш профиль пока не отображается в рейтинге.</div>' : '<div style="padding:12px 14px;margin:0 20px 12px;border-radius:12px;background:#14141f;color:#aaa;font-size:12px;">Войдите, чтобы увидеть своё место в топе.</div>';
                selfContainer.style.display = 'block';
            }
        }
        section.style.display = 'block';
    } catch (e) {
        console.error(e);
        section.style.display = 'none';
    }
}

function getAnimePremiereDate(anime) {
    const raw = anime?.premiereDate || anime?.premiere_date || anime?.aired_on || anime?.airedOn || anime?.releaseDate || anime?.release_date || anime?.aired?.from || anime?.aired?.string || '';
    if (!raw) return null;
    const d = new Date(raw);
    return Number.isNaN(d.getTime()) ? null : d;
}
function compareAnimePremiereDates(a, b) {
    const da = getAnimePremiereDate(a), db = getAnimePremiereDate(b);
    if (da && db) return da - db;
    if (da) return -1;
    if (db) return 1;
    return 0;
}
function formatPremiereDate(anime) {
    const d = getAnimePremiereDate(anime);
    if (!d) return 'Срок уточняется';
    const now = new Date();
    const days = Math.ceil((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);
    if (days <= 0) return 'Сегодня';
    if (days === 1) return 'Завтра';
    return `Через ${days} дн.`;
}
function getUpcomingReminderIds() {
    const value = oaReadPersonal('oa_upcoming_reminders', []);
    return Array.isArray(value) ? value.map(String) : [];
}
function getUpcomingReminderData() {
    const value = oaReadPersonal('oa_upcoming_reminder_data', {});
    return value && typeof value === 'object' ? value : {};
}
function saveUpcomingReminderData(data) { oaWritePersonal('oa_upcoming_reminder_data', data); }
function getSiteNotifications() {
    const value = oaReadPersonal('oa_notifications', []);
    return Array.isArray(value) ? value : [];
}
function saveSiteNotifications(list) { oaWritePersonal('oa_notifications', list.slice(-100)); }
function oaRefreshReminderUI() {
    const ids = new Set(getUpcomingReminderIds());
    const login = document.getElementById('oa-guest-login');
    if (login) login.hidden = Boolean(MY_ID);
    document.querySelectorAll('.upcoming-reminder[data-reminder-id]').forEach(button => {
        const saved = ids.has(button.dataset.reminderId) || ids.has(button.dataset.reminderAlias);
        button.classList.toggle('is-saved', saved);
        button.textContent = saved ? '✓ Напомнить' : '＋ Напомнить';
        button.setAttribute('aria-pressed', String(saved));
    });
    renderNotificationPanel();
    updateHeroNotificationCount();
    checkUpcomingReminderDates();
}
function addSiteNotification(title, text, reminderId, kind = 'info') {
    const list = getSiteNotifications();
    list.unshift({ id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`, title: String(title || 'Уведомление'), text: String(text || ''), reminderId: String(reminderId || ''), kind, createdAt: Date.now(), read: false });
    saveSiteNotifications(list); updateHeroNotificationCount();
}
function updateHeroNotificationCount() {
    const button = document.getElementById('heroNotificationButton');
    const badge = document.getElementById('heroNotificationCount');
    if (!badge) return;
    const unread = getSiteNotifications().filter(n => !n.read).length;
    badge.textContent = unread > 99 ? '99+' : String(unread);
    badge.classList.toggle('visible', unread > 0);
    if (button) button.setAttribute('aria-label', unread ? `Уведомления: ${unread} непрочитанных` : 'Уведомления');
}
function toggleUpcomingReminder(event, animeId) {
    if (event) { event.preventDefault(); event.stopPropagation(); }
    if (!oaRequireAccount()) return;
    const btn = event?.currentTarget, id = String(animeId || '');
    if (!id) return;
    const ids = getUpcomingReminderIds(), data = getUpcomingReminderData(), index = ids.indexOf(id);
    if (index >= 0) {
        ids.splice(index, 1); delete data[id]; saveUpcomingReminderData(data);
        saveSiteNotifications(getSiteNotifications().filter(n => !(n.kind === 'reminder' && n.reminderId === id)));
        if (btn) { btn.classList.remove('is-saved'); btn.textContent = '＋ Напомнить'; btn.setAttribute('aria-pressed', 'false'); }
        showToast('Напоминание удалено');
    } else {
        ids.push(id);
        const title = btn?.dataset?.title || 'Аниме', premiere = btn?.dataset?.premiere || '';
        data[id] = { id, title, premiere, savedAt: Date.now() }; saveUpcomingReminderData(data);
        addSiteNotification('Напоминание включено', `Добавлено напоминание о премьере «${title}».`, id, 'reminder');
        if (btn) { btn.classList.add('is-saved'); btn.textContent = '✓ Напомнить'; btn.setAttribute('aria-pressed', 'true'); }
        showToast('Напоминание добавлено');
    }
    oaWritePersonal('oa_upcoming_reminders', ids);
    updateHeroNotificationCount(); renderNotificationPanel();
}
function removeUpcomingReminder(event, reminderId) {
    if (event) { event.preventDefault(); event.stopPropagation(); }
    if (!oaRequireAccount()) return;
    const id = String(reminderId || ''), ids = getUpcomingReminderIds().filter(x => x !== id);
    oaWritePersonal('oa_upcoming_reminders', ids);
    const data = getUpcomingReminderData(); delete data[id]; saveUpcomingReminderData(data);
    saveSiteNotifications(getSiteNotifications().filter(n => !(n.kind === 'reminder' && n.reminderId === id)));
    updateHeroNotificationCount(); renderNotificationPanel(); showToast('Напоминание удалено');
}
function checkUpcomingReminderDates() {
    if (!MY_ID) return;
    const ids = getUpcomingReminderIds(), data = getUpcomingReminderData(), now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime(); let changed = false;
    ids.forEach(id => {
        const item = data[id]; if (!item || !item.premiere || item.notified) return;
        const date = new Date(item.premiere); if (Number.isNaN(date.getTime())) return;
        const day = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
        if (day <= today) {
            item.notified = true; changed = true;
            addSiteNotification('Премьера уже началась', `Проверьте выход аниме «${item.title || 'Аниме'}».`, id, 'premiere');
            if ('Notification' in window && Notification.permission === 'granted') { try { new Notification('OnikaAnime — премьера', { body: `Проверьте выход аниме «${item.title || 'Аниме'}».`, tag: `oa-premiere-${id}` }); } catch {} }
        }
    });
    if (changed) saveUpcomingReminderData(data); updateHeroNotificationCount();
}
function enableBrowserNotifications() {
    if (!oaRequireAccount()) return;
    const account = MY_ID;
    if (!('Notification' in window)) { showToast('Браузер не поддерживает системные уведомления'); return; }
    Notification.requestPermission().then(permission => {
        if (MY_ID !== account) return;
        if (permission === 'granted') { showToast('Системные уведомления включены'); checkUpcomingReminderDates(); }
        else showToast('Разрешение на уведомления не выдано');
        renderNotificationPanel();
    }).catch(() => showToast('Не удалось запросить разрешение'));
}
function openHeroNotifications(event) {
    if (event) { event.preventDefault(); event.stopPropagation(); }
    if (!oaRequireAccount()) return;
    const modal = document.getElementById('oaNotificationModal'); if (!modal) return;
    saveSiteNotifications(getSiteNotifications().map(n => ({ ...n, read: true })));
    updateHeroNotificationCount(); renderNotificationPanel(); modal.classList.add('open'); document.body.style.overflow = 'hidden';
}
function closeHeroNotifications(event) {
    if (event && event.target !== event.currentTarget) return;
    document.getElementById('oaNotificationModal')?.classList.remove('open'); document.body.style.overflow = '';
}
document.addEventListener('keydown', event => { if (event.key === 'Escape') closeHeroNotifications(); });
function renderNotificationPanel() {
    let modal = document.getElementById('oaNotificationModal');
    if (!modal) {
        modal = document.createElement('div'); modal.id = 'oaNotificationModal'; modal.className = 'oa-notification-modal'; modal.setAttribute('role', 'presentation'); modal.onclick = closeHeroNotifications;
        modal.innerHTML = '<section class="oa-notification-panel" role="dialog" aria-modal="true" aria-labelledby="oaNotificationTitle"><header class="oa-notification-head"><h3 id="oaNotificationTitle">Уведомления</h3><div class="oa-notification-actions"><button type="button" onclick="enableBrowserNotifications()" aria-label="Включить системные уведомления">Включить</button><button type="button" onclick="closeHeroNotifications()" aria-label="Закрыть">✕</button></div></header><div id="oaNotificationList" class="oa-notification-list"></div><div class="oa-notification-footer">Напоминания хранятся на этом устройстве. Дату премьеры сайт проверяет, когда он открыт; уведомления при закрытом сайте требуют настройки push-сервера.</div></section>';
        document.body.appendChild(modal);
    }
    const listEl = document.getElementById('oaNotificationList'); if (!listEl) return;
    const notes = getSiteNotifications(), data = getUpcomingReminderData();
    const reminders = getUpcomingReminderIds().map(id => ({ id, ...(data[id] || {}) }));
    const noteHtml = notes.map(n => `<div class="oa-notification-item"><div><strong>${escapeHTML(n.title || 'Уведомление')}</strong><small>${escapeHTML(n.text || '')} · ${escapeHTML(new Date(n.createdAt || Date.now()).toLocaleDateString('ru-RU'))}</small></div></div>`).join('');
    const reminderHtml = reminders.map(r => {
        const d = r.premiere ? new Date(r.premiere) : null, label = d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString('ru-RU') : 'дата уточняется';
        return `<div class="oa-notification-item"><div><strong>Напомнить о премьере</strong><small>${escapeHTML(r.title || 'Аниме')} · ${escapeHTML(label)}</small></div><button type="button" aria-label="Удалить напоминание" onclick="removeUpcomingReminder(event, '${escapeHTML(r.id)}')">Удалить</button></div>`;
    }).join('');
    listEl.innerHTML = noteHtml || reminderHtml ? `${noteHtml}${reminderHtml}` : '<div class="oa-notification-empty">Пока уведомлений нет. Нажмите «Напомнить» на карточке аниме, чтобы добавить напоминание.</div>';
}

function getUpcomingTrailerUrl(anime) {
    const value = anime?.trailerUrl || anime?.trailer_url || anime?.trailer?.url || '';
    return /^https?:\/\//i.test(String(value)) ? String(value) : '';
}

function renderSectionCards(container, items, fromScreen = 'home', { kind, offset = 0 } = {}) {
    if (!container) return;
    if (!items || items.length === 0) {
        container.innerHTML = '<div class="loading-text">Не удалось загрузить</div>';
        return;
    }
    const isSeasonal = kind === 'seasonal' || container.id === 'seasonal-list';
    const isUpcoming = kind === 'upcoming' || container.id === 'upcoming-list';
    const renderItems = isUpcoming ? [...items].sort(compareAnimePremiereDates) : items;
    const isPopular = kind === 'popular' || container.id === 'popular-list';
    const cardAccess = kind ? ' role="button" tabindex="0"' : '';
    const statusLabels = { ongoing: 'Выходит', released: 'Завершено', anons: 'Скоро' };
    const cards = renderItems.map((anime, i) => {
        const title = escapeHTML(anime.title_ru || anime.title || 'Аниме');
        let img = safeUrl(anime.images?.jpg?.image_url);
        if (!img) img = PLACEHOLDER_POSTER;
        const eager = offset + i < 4;
        const image = `<img class="card-img" src="${escapeHTML(img)}" ${oaPosterFallbackAttr(anime, img)}
                 loading="${eager ? 'eager' : 'lazy'}" decoding="async" fetchpriority="${eager ? 'high' : 'low'}"
                 onerror="oaUseNextPoster(this)">`;
        if (isUpcoming) {
            const genres = (Array.isArray(anime.genres) ? anime.genres : []).slice(0, 2).map(g => escapeHTML(typeof g === 'string' ? g : (g?.russian || g?.name || ''))).filter(Boolean);
            const kindNames = { tv: 'ТВ', movie: 'Фильм', ova: 'OVA', ona: 'ONA', special: 'Спецвыпуск', tv_special: 'ТВ-спецвыпуск' };
            const rawKind = String(anime.kind || '').toLowerCase();
            const kind = escapeHTML(kindNames[rawKind] || anime.kind || 'Формат уточняется');
            const premiere = escapeHTML(formatPremiereDate(anime));
            const reminders = getUpcomingReminderIds();
            const saved = reminders.includes(String(anime.id)) || reminders.includes(String(anime.rawId || anime.shikimoriId || ''));
            const reminderId = escapeHTML(String(anime.id || anime.rawId || anime.shikimoriId || ''));
            const trailerUrl = getUpcomingTrailerUrl(anime);
            const trailer = trailerUrl ? `<a class="upcoming-trailer" href="${escapeHTML(trailerUrl)}" target="_blank" rel="noopener noreferrer" aria-label="Открыть трейлер" onclick="event.stopPropagation()">▶ Трейлер</a>` : '';
            return `<div class="card upcoming-card"${cardAccess} onclick="openAnimeDetail('${escapeHTML(anime.id)}', '${fromScreen}')">
                ${image}
                <div class="upcoming-card-top"><span class="upcoming-soon-badge">Скоро выйдет</span>${trailer}</div>
                <div class="upcoming-card-info"><div class="upcoming-premiere">${premiere}</div>${genres.length ? `<div class="upcoming-genres">${genres.map(g => `<span>${g}</span>`).join('')}</div>` : ''}<div class="upcoming-title">${title}</div><div class="upcoming-meta">${kind} ${oaAgeBadge(anime)}</div><button type="button" class="upcoming-reminder${saved ? ' is-saved' : ''}" aria-pressed="${saved}" data-reminder-id="${reminderId}" data-reminder-alias="${escapeHTML(anime.rawId || anime.shikimoriId || '')}" data-title="${title}" data-premiere="${escapeHTML(String(anime.premiereDate || anime.premiere_date || anime.aired_on || anime.airedOn || anime.releaseDate || anime.release_date || anime.aired?.from || ''))}" onclick="toggleUpcomingReminder(event, '${reminderId}')">${saved ? '✓ Напомнить' : '＋ Напомнить'}</button></div>
            </div>`;
        }
        if (isSeasonal) {
            const status = statusLabels[String(anime.status || '').toLowerCase()] || '';
            const scoreValue = Number(anime.score);
            const rating = Number.isFinite(scoreValue) && scoreValue > 0 ? scoreValue.toFixed(1) : '';
            const voteCount = Number(anime.ratingVotes) || 0;
            const ratingLabel = rating ? `★ ${escapeHTML(rating)}${voteCount > 0 ? ` · ${escapeHTML(voteCount.toLocaleString('ru-RU'))}` : ''}` : '';
            const format = escapeHTML(anime.kind || 'TV');
            const episodeCount = Number(anime.episodes);
            const episodes = Number.isFinite(episodeCount) && episodeCount > 0 ? `${episodeCount} серий` : '';
            const meta = [format, episodes].filter(Boolean).join(' · ');
            const genres = (Array.isArray(anime.genres) ? anime.genres : []).slice(0, 2).map(g => escapeHTML(g)).filter(Boolean);
            const airingDate = anime.nextEpisodeAt || anime.next_episode_at || anime.nextAiringEpisode?.at || anime.nextAiringEpisode?.airingAt || '';
            let airingLabel = '';
            if (airingDate) {
                const airing = new Date(airingDate);
                if (!Number.isNaN(airing.getTime())) {
                    const now = new Date();
                    const sameDay = airing.toDateString() === now.toDateString();
                    const tomorrow = new Date(now); tomorrow.setDate(now.getDate() + 1);
                    const isTomorrow = airing.toDateString() === tomorrow.toDateString();
                    const dayLabel = sameDay ? 'сегодня' : isTomorrow ? 'завтра' : airing.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
                    const timeLabel = airing.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
                    const epNumber = anime.nextEpisodeNumber || anime.next_episode || anime.nextAiringEpisode?.episode;
                    airingLabel = `${epNumber ? `Серия ${escapeHTML(String(epNumber))} · ` : ''}${dayLabel}, ${timeLabel}`;
                }
            }
            return `<div class="card seasonal-card"${cardAccess} onclick="openAnimeDetail('${escapeHTML(anime.id)}', '${fromScreen}')">
                ${image}
                <div class="seasonal-card-top">${status ? `<span class="seasonal-status">${escapeHTML(status)}</span>` : '<span></span>'}${ratingLabel ? `<span class="seasonal-rating" title="Оценка${voteCount ? ' · число оценок' : ''}">${ratingLabel}</span>` : ''}</div>
                <div class="seasonal-card-info">${airingLabel ? `<div class="seasonal-airing">🕒 ${airingLabel}</div>` : ''}${genres.length ? `<div class="seasonal-genres">${genres.map(g => `<span>${g}</span>`).join('')}</div>` : ''}<div class="seasonal-title">${title}</div><div class="seasonal-meta">${meta} ${oaAgeBadge(anime)}</div></div>
            </div>`;
        }
        if (isPopular) {
            const statusText = statusLabels[String(anime.status || '').toLowerCase()] || '';
            const kindText = String(anime.kind || '').trim();
            const episodeCountPopular = Number(anime.episodes);
            const episodeText = Number.isFinite(episodeCountPopular) && episodeCountPopular > 0 ? `${episodeCountPopular} серий` : '';
            const popularMeta = [statusText, kindText, episodeText].filter(Boolean).map(x => escapeHTML(x)).join(' · ');
            const popularGenres = (Array.isArray(anime.genres) ? anime.genres : []).slice(0, 2).map(g => escapeHTML(g)).filter(Boolean);
            return `<div class="card popular-card"${cardAccess} onclick="openAnimeDetail('${escapeHTML(anime.id)}', '${fromScreen}')">${image}<div class="popular-rank">#${offset + i + 1}</div>${oaAgeBadge(anime, 'top-right')}<div class="popular-card-info">${popularGenres.length ? `<div class="popular-genres">${popularGenres.map(g => `<span>${g}</span>`).join('')}</div>` : ''}<div class="popular-title">${title}</div>${popularMeta ? `<div class="popular-meta">${popularMeta}</div>` : ''}</div></div>`;
        }
        return `<div class="card" onclick="openAnimeDetail('${escapeHTML(anime.id)}', '${fromScreen}')">${image}<div class="card-title">${title}</div></div>`;
    }).join('');
    if (offset) container.insertAdjacentHTML('beforeend', cards);
    else container.innerHTML = cards;
}

let oaCollection = null;
const OA_COLLECTION_SIZE = 24;

function openOaCollection(kind) {
    const titles = { seasonal: 'Новинки сезона', popular: 'Популярное сейчас', upcoming: 'Скоро выйдет' };
    if (!Object.hasOwn(titles, kind)) return;
    oaCollection?.controller?.abort();
    oaCollection = { kind, page: 1, seen: new Set(), homeY: window.scrollY };
    const heading = document.getElementById('oa-collection-title');
    const grid = document.getElementById('oa-collection-grid');
    heading.textContent = titles[kind];
    grid.replaceChildren();
    grid.onkeydown = event => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        const card = event.target.closest('.card');
        if (!card || card !== event.target) return;
        event.preventDefault();
        card.click();
    };
    switchTab('collection');
    window.scrollTo(0, 0);
    heading.focus({ preventScroll: true });
    loadOaCollection();
}

function goBackFromOaCollection() {
    const collection = oaCollection;
    oaCollection = null;
    collection?.controller?.abort();
    switchTab('home');
    document.getElementById(`oa-open-${collection?.kind}`)?.focus({ preventScroll: true });
    window.scrollTo(0, collection?.homeY || 0);
}

async function loadOaCollection() {
    const state = oaCollection;
    if (!state || state.controller || state.done) return;
    const grid = document.getElementById('oa-collection-grid');
    const status = document.getElementById('oa-collection-status');
    const more = document.getElementById('oa-collection-more');
    const controller = state.controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    const nextViaButton = document.activeElement === more;
    grid.setAttribute('aria-busy', 'true');
    more.disabled = true;
    status.textContent = 'Загрузка…';
    try {
        const items = state.kind === 'seasonal'
            ? await API.getSeasonal(OA_COLLECTION_SIZE, controller.signal, state.page)
            : state.kind === 'upcoming'
                ? await API.getUpcoming(OA_COLLECTION_SIZE, controller.signal, state.page)
                : await API.getTopRated(OA_COLLECTION_SIZE, controller.signal, state.page);
        const ids = new Set();
        const fresh = items.filter(item => {
            const id = String(item.id || '');
            if (!id || state.seen.has(id) || ids.has(id)) return false;
            ids.add(id);
            return true;
        });
        if (oaCollection !== state) return;
        if (fresh.length) {
            await Promise.race([applyCustomAnimeImagesBatch(fresh).catch(() => {}), new Promise(resolve => setTimeout(resolve, 1800))]);
            if (oaCollection !== state) return;
            const offset = state.seen.size;
            renderSectionCards(grid, fresh, 'collection', { kind: state.kind, offset });
            ids.forEach(id => state.seen.add(id));
            if (nextViaButton && document.getElementById('screen-collection').classList.contains('active')) grid.children[offset]?.focus({ preventScroll: true });
        }
        state.done = items.length < OA_COLLECTION_SIZE || fresh.length === 0;
        state.page++;
        status.textContent = state.seen.size ? '' : 'В этой подборке пока нет аниме.';
        more.textContent = 'Показать ещё';
        more.hidden = state.done;
    } catch {
        if (oaCollection !== state) return;
        status.textContent = 'Не удалось загрузить подборку.';
        more.textContent = 'Повторить';
        more.hidden = false;
    } finally {
        clearTimeout(timer);
        if (oaCollection === state) {
            state.controller = null;
            more.disabled = false;
            grid.removeAttribute('aria-busy');
        }
    }
}

// ==========================================
// 13. ГЛАВНАЯ — СЛАЙДЕР
// ==========================================
let heroData = [], currentSlide = 0, slideInterval, sectionObserverInstance = null;

function getSectionObserver() {
    if (!sectionObserverInstance) {
        sectionObserverInstance = new IntersectionObserver((entries) => {
            entries.forEach(entry => {
                if (entry.isIntersecting) {
                    entry.target.classList.add('fade-in-section');
                    sectionObserverInstance.unobserve(entry.target);
                }
            });
        }, { threshold: 0.1 });
    }
    return sectionObserverInstance;
}

let heroParallaxAttached = false;

async function loadHomePage() {
    const seasonalList = document.getElementById('seasonal-list');
    const popularList = document.getElementById('popular-list');
    const upcomingList = document.getElementById('upcoming-list');
    const heroSlider = document.getElementById('heroSlider');
    const heroProgressBar = document.getElementById('heroProgressBar');

    if (seasonalList) seasonalList.innerHTML = Skeletons.cards(4);
    if (popularList) popularList.innerHTML = Skeletons.cards(4);
    if (upcomingList) upcomingList.innerHTML = Skeletons.cards(4);
    if (heroSlider) heroSlider.innerHTML = `<div class="hero-slide active"><div style="position:absolute;inset:0;background:linear-gradient(135deg,#1a1a24,#12121a);"></div></div>`;
    if (heroProgressBar) heroProgressBar.innerHTML = '';

    const [heroItems, seasonalItems, popularItems, upcomingItems] = await Promise.allSettled([
        API.getRandom(5),
        API.getSeasonal(6),
        API.getTopRated(6),
        API.getUpcoming(6)
    ]);

    await Promise.all([heroItems, seasonalItems, popularItems, upcomingItems].map(async result => { if (result.status === 'fulfilled' && Array.isArray(result.value)) await applyCustomAnimeImagesBatch(result.value); }));

    if (heroItems.status === 'fulfilled' && heroItems.value?.length) {
        heroData = heroItems.value.map(a => ({
            id: a.id,
            title: a.title_ru || a.russian || a.name || 'Аниме',
            // Hero background uses the custom banner if available, otherwise the regular image.
            banner: a.banner_url || a.banner || '',
            poster: a.banner_url || a.banner || a.images?.jpg?.image_url,
            posterCandidates: a.posterCandidates || a.images?.jpg?.alternatives || [],
            score: a.score ? Number(a.score).toFixed(1) : '?',
            type: a.kind || 'TV',
            contentRating: a.contentRating,
            year: a.year || '',
            episodes: a.episodes || a.episodes_count || null,
            synopsis: a.description || a.synopsis || ''
        }));
    } else heroData = [];
    initHeroSlider();

    const fill = (list, settled, emptyMsg) => {
        if (!list) return;
        if (settled.status === 'fulfilled' && settled.value?.length) {
            renderSectionCards(list, settled.value, 'home');
        } else {
            list.innerHTML = `<div class="loading-text">${emptyMsg}</div>`;
        }
    };
    fill(seasonalList, seasonalItems, 'Не удалось загрузить');
    fill(popularList, popularItems, 'Не удалось загрузить');
    fill(upcomingList, upcomingItems, 'Пока нет анонсов');

    loadTopUsers();

    const obs = getSectionObserver();
    document.querySelectorAll('.content-section').forEach(sec => {
        sec.classList.remove('fade-in-section');
        obs.observe(sec);
    });
}

function initHeroSlider() {
    const slider = document.getElementById('heroSlider');
    const progressBar = document.getElementById('heroProgressBar');
    if (!slider || !heroData || heroData.length === 0) return;
    let sliderHTML = '';
    heroData.forEach((anime, index) => {
        const episodeLabel = anime.episodes ? `${escapeHTML(anime.episodes)} серий` : '';
        const metaParts = [anime.score && anime.score !== '?' ? `★ ${escapeHTML(anime.score)}` : '', anime.year ? escapeHTML(anime.year) : '', anime.type ? escapeHTML(anime.type) : '', episodeLabel].filter(Boolean);
        const synopsisText = String(anime.synopsis || '').replace(/<[^>]*>/g, ' ').replace(/\[\[[^\]]*\]\]/g, '').replace(/\s+/g, ' ').trim().slice(0, 180);
        const synopsisHTML = synopsisText ? `<p class="hero-synopsis">${escapeHTML(synopsisText)}${synopsisText.length >= 180 ? '…' : ''}</p>` : '';
        sliderHTML += `<div class="hero-slide ${index === 0 ? 'active' : ''}" data-index="${index}"><div class="hero-bg-poster" id="hero-bg-poster-${index}" style="background-image: url('${safeUrl(anime.poster) || PLACEHOLDER_POSTER}'); background-position: center top;"></div><div class="hero-gradient"></div><div class="hero-content"><span class="hero-kicker">В ФОКУСЕ</span><h1 class="hero-title">${escapeHTML(anime.title)}</h1><div class="hero-meta">${metaParts.map((item, metaIndex) => `<span class="hero-meta-item ${metaIndex === 0 && anime.score !== '?' ? 'hero-meta-rating' : ''}">${item}</span>`).join('<span class="hero-meta-separator">·</span>')}${oaAgeBadge(anime)}</div>${synopsisHTML}<div class="hero-actions"><button class="btn-primary" onclick="openAnimeDetail('${escapeHTML(anime.id)}', 'home')">▶ Смотреть</button><button class="btn-icon-heart" aria-label="Добавить в список" onclick="openStatusModal('${escapeHTML(anime.id)}', this)"><svg><use href="#oa-bookmark"></use></svg></button></div></div></div>`;
    });
    slider.innerHTML = sliderHTML;
    if (progressBar) progressBar.innerHTML = `<button type="button" id="heroNotificationButton" class="hero-notification-button" aria-label="Уведомления" onclick="openHeroNotifications(event)"><svg aria-hidden="true"><use href="#oa-bell"></use></svg><span id="heroNotificationCount" class="hero-notification-count"></span></button>`;
    renderNotificationPanel(); updateHeroNotificationCount(); checkUpcomingReminderDates();
    startSlideShow();
    addSwipeSupport(slider);
    if (!heroParallaxAttached) { addHeroParallax(); heroParallaxAttached = true; }
}

function addHeroParallax() {
    const hero = document.getElementById('heroSection');
    if (!hero) return;
    if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
    hero.addEventListener('mousemove', (e) => {
        const rect = hero.getBoundingClientRect();
        const x = (e.clientX - rect.left) / rect.width - 0.5;
        const y = (e.clientY - rect.top) / rect.height - 0.5;
        const activeBg = document.querySelector('.hero-slide.active .hero-bg-poster');
        if (activeBg) activeBg.style.transform = `translate(${x * 15}px, ${y * 15}px)`;
    });
    hero.addEventListener('mouseleave', () => {
        const activeBg = document.querySelector('.hero-slide.active .hero-bg-poster');
        if (activeBg) activeBg.style.transform = '';
    });
}

function goToSlide(index) {
    const slides = document.querySelectorAll('.hero-slide');
    slides.forEach(s => s.classList.remove('active'));
    if (slides[index]) slides[index].classList.add('active');
    currentSlide = index;
}
function nextSlide() {
    if (heroData.length === 0) return;
    currentSlide = (currentSlide + 1) % heroData.length;
    goToSlide(currentSlide);
}
function startSlideShow() {
    if (slideInterval) clearInterval(slideInterval);
    slideInterval = setInterval(nextSlide, 5000);
}
function stopSlideShow() {
    if (slideInterval) { clearInterval(slideInterval); slideInterval = null; }
}
function addSwipeSupport(element) {
    let touchStartX = 0;
    element.addEventListener('touchstart', e => { touchStartX = e.changedTouches[0].screenX; stopSlideShow(); }, { passive: true });
    element.addEventListener('touchend', e => {
        const diff = touchStartX - e.changedTouches[0].screenX;
        if (diff > 50) nextSlide();
        else if (diff < -50) {
            currentSlide = (currentSlide - 1 + heroData.length) % heroData.length;
            goToSlide(currentSlide);
        }
        startSlideShow();
    }, { passive: true });
}

// ==========================================
// 14. ДОСТИЖЕНИЯ И XP
// ==========================================
const OA_ACH_RARITY = {
    common: ['Обычное','#cdd2e5'], rare: ['Редкое','#7de0ff'],
    epic: ['Эпическое','#d7a9ff'], legendary: ['Легендарное','#ffe184']
};
const OA_ACH_GROUPS = {"watch": ["Просмотры", "Серии и фильмы засчитываются по правилам XP; каждый эпизод или фильм — один раз.", "просмотров", "oa-play"], "time": ["Время просмотра", "Учитывается время воспроизведения, а не время открытой страницы.", "мин", "oa-clock"], "streak": ["Дни подряд", "Нужен новый зачтённый просмотр каждый день. Граница дня — 00:00 UTC.", "дн.", "oa-achievement"], "season": ["Завершённые сезоны", "Нужны все серии вышедшего сезона и известное число эпизодов.", "сезонов", "oa-achievement"], "level": ["Уровни", "Здесь только значки. Монеты за уровень начисляются отдельно.", "ур.", "oa-achievement"]};
const OA_ACH_ARCHIVE = {"r4": "Перфекционист", "e3": "Модник", "e4": "Фанат"};
const ACHIEVEMENTS = [
    {"id": "c1", "group": "watch", "max": 1, "rarity": "common", "name": "Первый сеанс", "desc": "Засчитать первый просмотр серии или фильма", "xp": 15, "coins": 100},
    {"id": "r1", "group": "watch", "max": 10, "rarity": "rare", "name": "Десятый сеанс", "desc": "Засчитать 10 разных серий или фильмов", "xp": 25, "coins": 300},
    {"id": "e1", "group": "watch", "max": 20, "rarity": "rare", "name": "В ритме сезона", "desc": "Засчитать 20 разных серий или фильмов", "xp": 40, "coins": 600},
    {"id": "watch50", "group": "watch", "max": 50, "rarity": "epic", "name": "Смотрю дальше", "desc": "Засчитать 50 разных серий или фильмов", "xp": 40, "coins": 700},
    {"id": "watch100", "group": "watch", "max": 100, "rarity": "legendary", "name": "Сто историй", "desc": "Засчитать 100 разных серий или фильмов", "xp": 50, "coins": 1200},
    {"id": "c2", "group": "time", "max": 180, "rarity": "common", "name": "Марафонец", "desc": "Набрать 3 часа воспроизведения", "xp": 20, "coins": 100},
    {"id": "time10", "group": "time", "max": 600, "rarity": "rare", "name": "Время на аниме", "desc": "Набрать 10 часов воспроизведения", "xp": 25, "coins": 250},
    {"id": "time30", "group": "time", "max": 1800, "rarity": "epic", "name": "Большой марафон", "desc": "Набрать 30 часов воспроизведения", "xp": 40, "coins": 600},
    {"id": "time100", "group": "time", "max": 6000, "rarity": "legendary", "name": "Сто часов в кадре", "desc": "Набрать 100 часов воспроизведения", "xp": 50, "coins": 1200},
    {"id": "streak3", "group": "streak", "max": 3, "rarity": "common", "name": "Три вечера", "desc": "Засчитать новый просмотр 3 дня подряд", "xp": 15, "coins": 100},
    {"id": "c3", "group": "streak", "max": 7, "rarity": "rare", "name": "Постоянный гость", "desc": "Засчитать новый просмотр 7 дней подряд", "xp": 30, "coins": 200},
    {"id": "streak14", "group": "streak", "max": 14, "rarity": "epic", "name": "Две недели в эфире", "desc": "Засчитать новый просмотр 14 дней подряд", "xp": 40, "coins": 500},
    {"id": "e2", "group": "streak", "max": 30, "rarity": "legendary", "name": "Верный фанат", "desc": "Засчитать новый просмотр 30 дней подряд", "xp": 50, "coins": 1000},
    {"id": "season1", "group": "season", "max": 1, "rarity": "common", "name": "До финальных титров", "desc": "Завершить 1 вышедший сезон", "xp": 20, "coins": 150},
    {"id": "season3", "group": "season", "max": 3, "rarity": "rare", "name": "Один за другим", "desc": "Завершить 3 вышедших сезона", "xp": 30, "coins": 350},
    {"id": "season10", "group": "season", "max": 10, "rarity": "epic", "name": "Хроникёр сезонов", "desc": "Завершить 10 вышедших сезонов", "xp": 50, "coins": 900},
    {"id": "c4", "group": "level", "max": 10, "rarity": "common", "name": "Новичок", "desc": "Достичь 10-го уровня", "xp": 0, "coins": 0},
    {"id": "r2", "group": "level", "max": 20, "rarity": "rare", "name": "Опытный зритель", "desc": "Достичь 20-го уровня", "xp": 0, "coins": 0},
    {"id": "r3", "group": "level", "max": 40, "rarity": "epic", "name": "Знаток", "desc": "Достичь 40-го уровня", "xp": 0, "coins": 0}
];

const LEVEL_TITLES = ["Первый эпизод", "Любопытный зритель", "Случайный странник", "Ученик манги", "Читатель субтитров", "Собиратель тайтлов", "Ночной марафонец", "Ценитель опенингов", "Знаток сейю", "Ловец спойлеров", "Страж таймлайна", "Искатель шедевров", "Коллекционер жанров", "Следопыт сезона", "Архивариус эпизодов", "Пилот меха", "Ученик додзё", "Начинающий маг", "Дух сакуры", "Странник измерений", "Хранитель клинка", "Проводник сюжета", "Алхимик эмоций", "Писец рецензий", "Охотник за онгоингами", "Мастер бинджвотча", "Сэнпай сайта", "Хранитель лора", "Ткач теорий", "Лунный самурай", "Небесный курьер", "Хранитель опенингов", "Повелитель плейлистов", "Критик с катаной", "Мудрец субтитров", "Дубляжный маг", "Страж спойлеров", "Картограф арок", "Коллекционер аватарок", "Ловец редких тайтлов", "Хроникёр сезонов", "Мастер клиффхэнгеров", "Дуэлянт мнений", "Хранитель уютного уголка", "Рыцарь романтики", "Тень сёнэна", "Адепт исэкая", "Архимаг тайтлов", "Небесный отаку", "Странник по мирам", "Хранитель легенд", "Мастер сюжетных поворотов", "Голос фандома", "Судья сезона", "Хранитель аниме-реликвий", "Пилот звёздного поезда", "Лунный библиотекарь", "Самурай субботы", "Повелитель финальных титров", "Искатель скрытых жемчужин", "Маг рекомендаций", "Страж уютных вечеров", "Рыцарь онгоинга", "Дух обсуждений", "Хранитель мемов", "Мастер аниме-детектива", "Небесный критик", "Повелитель сезонных марафонов", "Хранитель канона", "Ткач фанфиков", "Оракул спойлеров", "Лунный сэнпай", "Самурай рейтингов", "Архивариус легенд", "Маг жанров", "Страж ночных просмотров", "Повелитель опенингов", "Хранитель тропов", "Рыцарь вечернего просмотра", "Дух фестиваля", "Мастер эмоциональных качелей", "Следопыт забытых тайтлов", "Хранитель аниме-хроник", "Небесный администратор", "Самурай финального эпизода", "Оракул сезонов", "Повелитель легендарных арок", "Хранитель аниме-вселенной", "Маг идеального топа", "Дух великого марафона", "Рыцарь вечного онгоинга", "Архимаг фандома", "Страж золотой коллекции", "Легенда аниме-сайта", "Небесный хранитель тайтлов", "Великий отаку-владыка", "Хранитель последнего эпизода", "Мастер пересмотров", "Дух аниме-сообщества", "Верховный хранитель сезонов"];

const CACHED_ANIME_LIMIT = 80;

function trimCachedAnime(s) {
    if (!s.cachedAnime) return;
    const keys = Object.keys(s.cachedAnime);
    if (keys.length > CACHED_ANIME_LIMIT) {
        const toRemove = keys.length - CACHED_ANIME_LIMIT;
        for (let i = 0; i < toRemove; i++) delete s.cachedAnime[keys[i]];
    }
}

function getStats() {
    let s;
    try {
        s = MY_ID ? JSON.parse(localStorage.getItem(oaStatsKey())) : null;
    } catch { s = null; }

    if (!s || typeof s !== 'object') {
        s = {
            episodesWatched: 0, minutesWatched: 0, daysStreak: 0, xp: 0, coins: 0,
            active_banner: null, active_banner_url: '', custom_banner_url: '',
            active_title: null, active_effect: null, active_badge: null, active_frame: null,
            lastVisit: new Date().toDateString(), unlockedAchievements: [], favedAnime: [],
            watchedToday: [], cachedAnime: {}, totalMinutesOnSite: 0,
            hasPurchasedBanner: false, _lastAwardedHours: 0, avatar_url: '',
            countedCompletions: []
        };
        if (MY_ID) oaWrite(oaStatsKey(), s);
    }

    if (!Array.isArray(s.unlockedAchievements)) s.unlockedAchievements = [];
    if (!Array.isArray(s.favedAnime)) s.favedAnime = [];
    if (!Array.isArray(s.watchedToday)) s.watchedToday = [];
    if (!Array.isArray(s.countedCompletions)) s.countedCompletions = [];
    if (s.coins === undefined) s.coins = 0;
    if (!s.cachedAnime) s.cachedAnime = {};
    if (s.totalMinutesOnSite === undefined) s.totalMinutesOnSite = 0;
    if (s.hasPurchasedBanner === undefined) s.hasPurchasedBanner = false;
    if (s._lastAwardedHours === undefined) s._lastAwardedHours = 0;
    if (s.custom_banner_url === undefined) s.custom_banner_url = '';
    if (s.active_frame === undefined) s.active_frame = null;

    return s;
}

function saveStats(s) { if (!MY_ID) return; trimCachedAnime(s); oaWrite(oaStatsKey(), s); }

const OA_XP_MILESTONES = [[5,200,'Любитель аниме'],[10,400,'Опытный зритель'],[20,700,'Знаток сезона'],[40,1200,'Мастер марафонов'],[60,1500,'Ветеран OnikaAnime'],[100,2500,'Легенда OnikaAnime']];
const OA_XP_FIELDS = ['xp','coins','episodesWatched','minutesWatched','daysStreak','unlockedAchievements','xpVerified','xpMs','xpFavorites','xpSeasons','xpAchVersion','xpSnapshot'];
function oaStatsKey() { return `onika_stats:${MY_ID}`; }
function oaLevel(xp) {
    const value = Math.floor(Math.max(0, Number(xp) || 0));
    const level = Math.min(999,Math.floor(value/100)+1);
    return {level,progress:level === 999 ? 100 : value%100};
}
function oaLevelReward(level) {
    return level >= 2 && level <= 999 ? 100+(OA_XP_MILESTONES.find(([n]) => n === level)?.[1] || 0) : 0;
}
function oaRank(level, milestoneOnly = false) {
    const rank = OA_XP_MILESTONES.findLast(([n]) => n<=level)?.[2];
    return rank || (milestoneOnly ? '' : LEVEL_TITLES[level-1] || 'Зритель');
}
function oaRenderXP(stats) {
    const {level,progress} = oaLevel(stats.xp);
    setElText('user-level',level);
    setElText('user-xp-current',level===999 ? 'Макс. уровень' : `${progress} / 100 XP`);
    setElWidth('user-xp-bar',`${progress}%`);
    setElText('stat-episodes',stats.episodesWatched || 0);
    setElText('stat-streak',stats.daysStreak || 0);
    const count = new Set(stats.unlockedAchievements).size;
    setElText('stat-achievements',count);
    setElText('shop-coins',stats.coins);
    oaRenderLevelModal(stats);
    if (document.getElementById('screen-achievements')?.classList.contains('active')) renderAchievementsPage();
}
async function oaXPCall(name, params) {
    const account = MY_ID;
    if (!account || !supabaseClient) return null;
    const {data,error} = await supabaseClient.rpc(name,params);
    if (error) throw error;
    if (MY_ID !== account || !data) return null;
    const row = data.state || data;
    const stats = getStats();
    if (!stats.xpSnapshot || Number(row.rev) >= Number(stats.xpSnapshot.rev)) {
        Object.assign(stats,{xp:row.xp,coins:row.coins,episodesWatched:row.episodes,minutesWatched:row.minutes,
            daysStreak:row.streak,unlockedAchievements:Array.isArray(row.achievements) ? row.achievements : [],
            xpVerified:row.verified,xpMs:row.ms,xpFavorites:row.favorites,xpSeasons:row.seasons,
            xpAchVersion:row.ach_version,xpSnapshot:{rev:row.rev}});
        saveStats(stats);
        oaRenderXP(stats);
    }
    if (data.to_level > data.from_level) showLevelUpPopup(data.to_level,oaRank(data.to_level),data.level_coins);
    const notices = [];
    if (data.episode_xp) notices.push(`Просмотр засчитан: +${data.episode_xp} XP`);
    if (data.day_xp) notices.push(`Первый просмотр дня: +${data.day_xp} XP`);
    if (data.season_xp) notices.push(`Сезон завершён: +${data.season_xp} XP`);
    for (const id of data.new_achievements || []) {
        const a = ACHIEVEMENTS.find(item => item.id===id);
        if (a) {
            const reward = [a.xp && `+${a.xp} XP`,a.coins && `+${a.coins} монет`].filter(Boolean).join(' · ');
            notices.push(`Достижение «${a.name}»${reward ? `: ${reward}` : ''}`);
        }
    }
    if (notices.length) {
        setElText('modal-xp-last',notices.join(' · '));
        if (notices.length <= 2) showToast(notices.join(' · '));
        else if (data.new_achievements?.length) showToast(`Новые достижения: ${data.new_achievements.length} · подробнее в профиле`);
        else showToast(notices.join(' · '));
    }
    return data;
}
const OA_XP_QUEUE_PREFIX = 'onika.xp.batch:';
const oaXPMemory = new Map();
let oaXPFlushing = false;
function oaQueueXP(account,payload) {
    if (!account || MY_ID !== account) return;
    const batch = crypto.randomUUID();
    const key = `${OA_XP_QUEUE_PREFIX}${account}:${batch}`;
    const args = {...payload,p_batch:batch};
    try { localStorage.setItem(key,JSON.stringify(args)); } catch (_) { oaXPMemory.set(key,args); }
    void oaFlushXP();
}
async function oaFlushXP() {
    const account = MY_ID;
    if (!account || !supabaseClient || oaXPFlushing || navigator.onLine === false) return;
    const prefix = `${OA_XP_QUEUE_PREFIX}${account}:`;
    oaXPFlushing = true;
    try {
        const queue = new Set([...Object.keys(localStorage),...oaXPMemory.keys()].filter(key => key.startsWith(prefix)));
        for (const key of queue) {
            if (MY_ID !== account) break;
            const item = oaXPMemory.get(key) || oaRead(key,null);
            if (!item) continue;
            try { if (!await oaXPCall('oa_xp_submit',item)) break; }
            catch (error) {
                if (error.code !== '22023') { setElText('modal-xp-sync','XP ждёт синхронизации'); break; }
                setElText('modal-xp-last','Не удалось учесть часть просмотра');
            }
            localStorage.removeItem(key); oaXPMemory.delete(key);
        }
        if (![...Object.keys(localStorage),...oaXPMemory.keys()].some(key => key.startsWith(prefix))) setElText('modal-xp-sync','');
    } catch (error) { console.warn('XP sync:',error); }
    finally { oaXPFlushing = false; }
}
window.addEventListener('online',() => void oaFlushXP());
setInterval(() => void oaFlushXP(),15000);

let oaLevelPopupTimer;
function showLevelUpPopup(l, r, c) {
    const p = document.getElementById('levelUpPopup');
    if (!p) return;
    document.getElementById('popup-level').textContent = l;
    document.getElementById('popup-rank').textContent = r;
    document.getElementById('popup-coins').textContent = c;
    p.classList.add('show');
    clearTimeout(oaLevelPopupTimer);
    oaLevelPopupTimer = setTimeout(() => p.classList.remove('show'), 4500);
}

function setElText(id, t) { const el = document.getElementById(id); if (el) el.textContent = t; }
function setElWidth(id, w) { const el = document.getElementById(id); if (el) el.style.width = w; }

function oaRenderLevelModal(stats) {
    const {level,progress} = oaLevel(stats.xp);
    setElText('modal-level-num',level);
    setElText('modal-rank',oaRank(level));
    setElWidth('modal-xp-bar',`${progress}%`);
    setElText('modal-xp-cur',level===999 ? 'Достигнут максимальный уровень' : `${progress} / 100 XP`);
    setElText('modal-icon-level',level);
    setElText('modal-next-reward',level===999 ? 'Все уровни открыты' : `Уровень ${level+1} · +${oaLevelReward(level+1)} монет`);
    const milestone = OA_XP_MILESTONES.find(([n]) => n>level);
    setElText('modal-next-milestone',milestone ? `Уровень ${milestone[0]} · ${milestone[2]} · ${100+milestone[1]} монет всего` : 'Все особые звания открыты');
}
function openLevelModal() {
    if (!oaRequireAccount()) return;
    oaRenderLevelModal(getStats());
    document.getElementById('levelModal').classList.add('active');
    void oaXPCall('oa_xp_me').catch(() => {});
}

function closeModal(id) { const el = document.getElementById(id); if (el) el.classList.remove('active'); }
function openAchievementsPage() { switchTab('achievements'); }

let oaAchFilter = 'all';
let oaAchSync = null;
function oaAchSetFilter(filter) {
    if (!['all','locked','earned','archive'].includes(filter)) return;
    oaAchFilter = filter;
    renderAchievementsPage();
}
async function oaRefreshAchievements() {
    if (oaTestAccount) return oaRefreshTestXP();
    const account = MY_ID;
    if (!account || !supabaseClient || (oaAchSync?.account === account && oaAchSync.pending)) return;
    const sync = {account,pending:true,message:'Синхронизация…'};
    oaAchSync = sync;
    renderAchievementsPage();
    try {
        const result = await oaXPCall('oa_xp_refresh');
        sync.message = result?.state?.ach_version === 3 ? '' : 'Новые правила пока недоступны. Обновите страницу позже.';
    } catch {
        sync.message = 'Не удалось обновить данные. Показан последний сохранённый прогресс.';
    } finally {
        sync.pending = false;
        if (oaAchSync === sync && MY_ID === account) renderAchievementsPage();
    }
}
function oaAchValue(s,a) {
    const metrics = {
        watch:s.xpVerified, time:Math.floor((s.xpMs || 0)/60000),
        streak:s.daysStreak, season:s.xpSeasons, level:oaLevel(s.xp).level
    };
    return Math.min(a.max,Math.max(0,Math.floor(Number(metrics[a.group]) || 0)));
}
function oaAchIcon(id) {
    return `<svg class="icon-inline" aria-hidden="true"><use href="#${id}"></use></svg>`;
}
function renderAchievementsPage() {
    const test = Boolean(oaTestAccount);
    const s = test ? oaTestXPStats() : getStats();
    const summary = document.getElementById('oa-test-xp-summary');
    if (summary) summary.hidden = !test;
    if (test) {
        const {level,progress} = oaLevel(s.xp);
        setElText('oa-test-xp-level', oaTestXPState ? `Уровень ${level}` : 'Уровень —');
        setElText('oa-test-xp-total', oaTestXPState ? `${s.xp} XP всего · ${level === 999 ? 'Макс. уровень' : `${progress}/100 до следующего уровня`}` : 'XP —');
        setElText('oa-test-xp-coins', oaTestXPState ? `${s.coins} монет` : 'Монеты —');
    }
    const c = document.getElementById('achievements-list-container');
    if (!c) return;
    const ids = new Set(s.unlockedAchievements);
    const count = ACHIEVEMENTS.filter(a => ids.has(a.id)).length;
    const pct = Math.round(100*count/ACHIEVEMENTS.length);
    const archived = Object.entries(OA_ACH_ARCHIVE).filter(([id]) => ids.has(id));
    setElText('page-ach-earned',count);
    setElText('page-ach-total',ACHIEVEMENTS.length);
    setElText('oa-ach-percent',`${pct}%`);
    setElText('oa-ach-archive-count',archived.length);
    const overall = document.getElementById('oa-ach-overall');
    if (overall) { overall.max = ACHIEVEMENTS.length; overall.value = count; }
    const sync = oaAchSync?.account === MY_ID ? oaAchSync : null;
    setElText('oa-ach-sync',test ? oaTestXPPending?.message || (s.xpAchVersion !== 3 ? 'Данные XP ещё не загружены.' : '') : !MY_ID ? 'Войдите, чтобы сохранять прогресс.' : sync?.message || (s.xpAchVersion !== 3 ? 'Новые правила ещё не синхронизированы.' : ''));
    const refresh = document.getElementById('oa-ach-refresh');
    if (refresh) { refresh.hidden = !test && !MY_ID; refresh.disabled = test ? !!oaTestXPPending?.pending : !!sync?.pending; }
    document.querySelectorAll('#oa-ach-filters button').forEach(b => b.setAttribute('aria-pressed',String(b.dataset.filter === oaAchFilter)));
    if (oaAchFilter === 'archive') {
        c.innerHTML = '<p class="oa-ach-note">Эти значки больше не выдаются. Ранее открытые значки и награды сохраняются.</p>'
          + (archived.length ? archived.map(([,name]) => `<article class="oa-ach-tile is-earned"><span class="oa-ach-icon">${oaAchIcon('oa-achievement')}</span><div class="oa-ach-body"><h3>${escapeHTML(name)}</h3><p>Открыто в прежней системе</p></div></article>`).join('') : '<p class="oa-ach-empty">Архивных значков пока нет.</p>');
        return;
    }
    const sections = [];
    for (const [group,[name,hint,unit,icon]] of Object.entries(OA_ACH_GROUPS)) {
        const list = ACHIEVEMENTS.filter(a => a.group === group);
        const done = list.filter(a => ids.has(a.id)).length;
        const visible = list.filter(a => oaAchFilter === 'all' || (oaAchFilter === 'earned' ? ids.has(a.id) : !ids.has(a.id)));
        if (!visible.length) continue;
        const items = visible.map(a => {
            const unlocked = ids.has(a.id);
            const value = oaAchValue(s,a);
            const known = s.xpAchVersion === 3 || (!test && a.group === 'level');
            const [rarity,color] = OA_ACH_RARITY[a.rarity];
            const reward = [a.xp && `+${a.xp} XP`,a.coins && `+${a.coins} монет`].filter(Boolean).join(' · ') || 'Значок';
            const n = x => x.toLocaleString('ru-RU');
            return `<article class="oa-ach-tile${unlocked ? ' is-earned' : ''}" style="--ach-accent:${color}">
                <span class="oa-ach-icon">${oaAchIcon(icon)}</span>
                <div class="oa-ach-body"><h3>${escapeHTML(a.name)}</h3><p>${escapeHTML(a.desc)}</p>
                <div class="oa-ach-meta"><span>${rarity}</span><span>${reward}</span></div>
                ${unlocked ? '<div class="oa-ach-complete">✓ Открыто</div>' : known ? `<div class="oa-ach-track"><progress max="${a.max}" value="${value}" aria-label="Прогресс: ${escapeHTML(a.name)}"></progress><span>${n(value)} / ${n(a.max)} ${unit}</span></div>` : '<p>Данные ещё не загружены</p>'}</div>
            </article>`;
        }).join('');
        sections.push(`<section class="oa-ach-group"><div class="oa-ach-group-head"><h2>${name}</h2><span>${done} / ${list.length}</span></div><p class="oa-ach-note">${hint}</p>${items}</section>`);
    }
    c.innerHTML = sections.join('') || `<p class="oa-ach-empty">${oaAchFilter === 'earned' ? 'Активные достижения пока не открыты.' : 'Все активные достижения открыты!'}</p>`;
}

// ==========================================
// 15. ИНИЦИАЛИЗАЦИЯ
// ==========================================

document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopSlideShow();
    else {
        if (!oaTestAuthBusy) void initAuth();
        checkUpcomingReminderDates();
        if (document.getElementById('screen-home')?.classList.contains('active')) startSlideShow();
    }
});
setInterval(checkUpcomingReminderDates, 60000);

document.addEventListener('DOMContentLoaded', () => {
    const launch = (label, task) => Promise.resolve().then(task).catch(error => {
        console.error(label, error);
    });
    const home = launch('Не удалось загрузить главную', loadHomePage);
    const timer = setTimeout(hidePreloader, 2500);
    home.finally(() => { clearTimeout(timer); hidePreloader(); });
    launch('Не удалось загрузить продолжение просмотра', oaRenderContinueHome);
    launch('Не удалось загрузить уведомления', () => {
        renderNotificationPanel();
        updateHeroNotificationCount();
        checkUpcomingReminderDates();
    });
    launch('Не удалось проверить авторизацию', initAuth);
});

// RelaxDev test XP is separate from both Supabase and the player's resume history.
const OA_TEST_XP_PREFIX = 'onika.test.xp.batch:';
const oaTestXPMemory = new Map();
let oaTestXPState = null, oaTestXPFlushing = false, oaTestXPPending = null;
function oaTestXPReset() {
    oaTestXPState = null;
    oaTestXPPending = null;
    setElText('oa-test-xp-last','');
    if (oaTestAccount) void oaTestXPFlush();
}
function oaOpenTestXP() {
    if (!oaTestAccount) { showAuthScreen('Войди, чтобы сохранять XP и достижения.'); return; }
    hideAuthScreen();
    switchTab('achievements');
}
function oaAchievementBack() { switchTab('profile'); }
async function oaTestXPRequest(account,item) {
    if (location.origin !== oaTestOrigin || oaTestAccount?.id !== account) return null;
    const options = {credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(10000)};
    if (item) Object.assign(options,{method:'POST',headers:{'Content-Type':'application/json','X-Onika-Test':'1','X-Onika-XP-Account':account},body:JSON.stringify(item)});
    const response = await fetch('/test-auth/xp' + (item ? '/playback' : ''),options);
    const data = await response.json().catch(() => null);
    if (!response.ok) throw Object.assign(new Error('Тестовые XP недоступны'),{code:data?.code});
    if (oaTestAccount?.id !== account || data?.account !== account || !data.state) return null;
    if (!oaTestXPState || Number(data.state.rev) >= Number(oaTestXPState.rev)) oaTestXPState = data.state;
    const notes = [];
    if (data.episode_xp) notes.push(`Просмотр засчитан: +${data.episode_xp} XP`);
    if (data.day_xp) notes.push(`Первый просмотр дня: +${data.day_xp} XP`);
    if (data.season_xp) notes.push(`Сезон завершён: +${data.season_xp} XP`);
    if (data.new_achievements?.length) notes.push(`Новых достижений: ${data.new_achievements.length}`);
    if (notes.length) { const text = notes.join(' · '); setElText('oa-test-xp-last',text); showToast(text); }
    if (data.to_level > data.from_level) showLevelUpPopup(data.to_level,oaRank(data.to_level),data.level_coins);
    if (document.getElementById('screen-achievements')?.classList.contains('active')) renderAchievementsPage();
    return data;
}
function oaTestXPQueue(account,payload) {
    if (!account || oaTestAccount?.id !== account || location.origin !== oaTestOrigin) return;
    const item = {...payload,p_batch:crypto.randomUUID()};
    const key = `${OA_TEST_XP_PREFIX}${account}:${item.p_batch}`;
    try { localStorage.setItem(key,JSON.stringify(item)); } catch { oaTestXPMemory.set(key,item); }
    void oaTestXPFlush();
}
async function oaTestXPFlush() {
    const account = oaTestAccount?.id;
    if (!account || oaTestXPFlushing || navigator.onLine === false) return;
    oaTestXPFlushing = true;
    const prefix = `${OA_TEST_XP_PREFIX}${account}:`;
    try {
        let stored = [];
        try { stored = Object.keys(localStorage); } catch {}
        const keys = new Set([...stored,...oaTestXPMemory.keys()].filter(k => k.startsWith(prefix)));
        for (const key of keys) {
            if (oaTestAccount?.id !== account) break;
            const item = oaTestXPMemory.get(key) || oaRead(key,null);
            if (item) {
                try { if (!await oaTestXPRequest(account,item)) break; }
                catch (error) {
                    if (error.code !== '22023') break;
                    setElText('oa-test-xp-last','Часть просмотра не удалось учесть.');
                }
            }
            try { localStorage.removeItem(key); } catch {}
            oaTestXPMemory.delete(key);
        }
    } finally { oaTestXPFlushing = false; }
}
window.addEventListener('online',() => void oaTestXPFlush());
setInterval(() => void oaTestXPFlush(),15000);
async function oaRefreshTestXP() {
    const account = oaTestAccount?.id;
    if (!account || oaTestXPPending?.pending) return;
    const refresh = {pending:true,message:'Синхронизация…'};
    oaTestXPPending = refresh;
    renderAchievementsPage();
    try { refresh.message = await oaTestXPRequest(account) ? '' : 'Сессия изменилась. Войди снова.'; }
    catch { refresh.message = 'Не удалось загрузить XP. Попробуй обновить страницу или войти снова.'; }
    finally {
        refresh.pending = false;
        if (oaTestXPPending === refresh && oaTestAccount?.id === account && document.getElementById('screen-achievements')?.classList.contains('active')) renderAchievementsPage();
    }
    void oaTestXPFlush();
}
function oaTestXPStats() {
    const r = oaTestXPState;
    return {xp:r?.xp || 0, coins:r?.coins || 0, xpVerified:r?.verified || 0, xpMs:r?.ms || 0,
        daysStreak:r?.streak || 0, xpSeasons:r?.seasons || 0, xpAchVersion:r?.ach_version,
        unlockedAchievements:Array.isArray(r?.achievements) ? r.achievements : []};
}
