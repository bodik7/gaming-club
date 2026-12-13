// ============================================
// Прив'язка місця в кімнаті до браузера
// ============================================
// Кожен браузер отримує httpOnly-cookie з випадковим ідентифікатором.
// Socket.io надсилає її в handshake, тож сервер знає, з якого браузера
// гравець зайшов у кімнату, і пускає назад на це місце лише той самий браузер.
// httpOnly: скрипт на сторінці (зокрема чужий) не може її прочитати.
const crypto = require('crypto');

const COOKIE_NAME = 'gc_seat';
const MAX_AGE_S   = 365 * 24 * 60 * 60;

function parseCookies(header) {
    const out = {};
    if (typeof header !== 'string') return out;
    header.split(';').forEach(part => {
        const i = part.indexOf('=');
        if (i < 0) return;
        const k = part.slice(0, i).trim();
        const v = part.slice(i + 1).trim();
        if (k) out[k] = decodeURIComponent(v);
    });
    return out;
}

function isValidId(v) { return typeof v === 'string' && /^[a-f0-9]{48}$/.test(v); }

function seatCookieMiddleware(req, res, next) {
    const current = parseCookies(req.headers.cookie)[COOKIE_NAME];
    if (!isValidId(current)) {
        const id     = crypto.randomBytes(24).toString('hex');
        const secure = req.secure || req.headers['x-forwarded-proto'] === 'https';
        res.append('Set-Cookie',
            `${COOKIE_NAME}=${id}; Path=/; Max-Age=${MAX_AGE_S}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`);
    }
    next();
}

// Ідентифікатор браузера для сокета або null (клієнт без cookie, напр. тестовий скрипт)
function getSeatId(socket) {
    const v = parseCookies(socket?.handshake?.headers?.cookie)[COOKIE_NAME];
    return isValidId(v) ? v : null;
}

// Ім'я гравця: без символів, з яких можна зібрати HTML.
// Звичайний апостроф (Дар'я, В'ячеслав) замінюємо на український ʼ, щоб не відмовляти таким іменам.
const FORBIDDEN_NAME_CHARS = /[<>"`&\\]/;
function normalizePlayerName(name) {
    return typeof name === 'string' ? name.replace(/'/g, 'ʼ') : name;
}
function isSafePlayerName(name) {
    return typeof name === 'string' && name.trim().length > 0 && name.length <= 30
        && !FORBIDDEN_NAME_CHARS.test(name) && !name.includes("'");
}

module.exports = { seatCookieMiddleware, getSeatId, isSafePlayerName, normalizePlayerName, COOKIE_NAME };
