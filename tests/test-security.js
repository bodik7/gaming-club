// ============================================
// Тести безпеки: імена гравців, повернення на місце, завершення гри, секрет входу
// Запускає справжній server.js на порту 3098
// Запуск: node tests/test-security.js
// ============================================
const { spawn, execFileSync } = require('child_process');
const http = require('http');
const path = require('path');
const jwt  = require('jsonwebtoken');
const { io: ioClient } = require('socket.io-client');

const PORT   = 3098;
const BASE   = `http://localhost:${PORT}`;
const SECRET = 'test-secret-for-security-tests';
let passed = 0, failed = 0;

async function test(name, fn) {
    try { await fn(); console.log(`  ✅ ${name}`); passed++; }
    catch (e) { console.error(`  ❌ ${name}: ${e.message}`); failed++; }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Отримати cookie браузера так, як її отримує справжня сторінка
function getBrowserCookie() {
    return new Promise((resolve, reject) => {
        http.get(BASE + '/', res => {
            res.resume();
            const set = res.headers['set-cookie'] || [];
            const c = set.find(x => x.startsWith('gc_seat='));
            if (!c) return reject(new Error('сервер не видав cookie gc_seat'));
            if (!/HttpOnly/i.test(c)) return reject(new Error('cookie gc_seat без HttpOnly'));
            resolve(c.split(';')[0]);
        }).on('error', reject);
    });
}

function connect(name, cookie) {
    return new Promise((resolve, reject) => {
        const s = ioClient(BASE, {
            transports: ['websocket'], forceNew: true,
            extraHeaders: cookie ? { cookie } : {},
        });
        s._name = name;
        s.once('connect', () => resolve(s));
        s.once('connect_error', e => reject(new Error(`${name}: ${e.message}`)));
        setTimeout(() => reject(new Error(`${name}: connect timeout`)), 5000);
    });
}
function emit(s, ev, data) {
    return new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error(`ack timeout '${ev}'`)), 3000);
        s.emit(ev, data, r => { clearTimeout(t); resolve(r); });
    });
}

async function waitForServer() {
    for (let i = 0; i < 40; i++) {
        try { await getBrowserCookie(); return; } catch { await sleep(250); }
    }
    throw new Error('сервер не стартував');
}

async function startDurak(hostCookie, guestCookie) {
    const host  = await connect('host', hostCookie);
    const guest = await connect('guest', guestCookie);
    const { code } = await emit(host, 'createRoom', { playerName: 'Хост', gameType: 'durak' });
    await emit(guest, 'joinRoom', { code, playerName: 'Гість' });
    guest.emit('setReady', { ready: true });
    await sleep(150);
    host.emit('startGame', {});
    await sleep(500);
    return { host, guest, code };
}

async function runTests() {
    const cookieA = await getBrowserCookie();
    const cookieB = await getBrowserCookie();
    const cookieC = await getBrowserCookie();

    console.log('── Імена гравців ──');
    await test('createRoom з HTML в імені відхиляється', async () => {
        const s = await connect('x', cookieA);
        const r = await emit(s, 'createRoom', { playerName: '<img src=x onerror=alert(1)>', gameType: 'durak' });
        assert(r && r.error && !r.code, 'кімнату не мало бути створено');
        s.disconnect();
    });
    await test('joinRoom з лапками в імені відхиляється', async () => {
        const h = await connect('h', cookieA), g = await connect('g', cookieB);
        const { code } = await emit(h, 'createRoom', { playerName: 'Хост', gameType: 'durak' });
        const r = await emit(g, 'joinRoom', { code, playerName: 'a" onmouseover="x' });
        assert(r && r.error, 'вхід мав бути відхилений');
        h.disconnect(); g.disconnect();
    });
    await test('ім\'я з апострофом (Дар\'я) проходить, і з ним можна повернутись', async () => {
        const h = await connect('h', cookieA), g = await connect('g', cookieB);
        const { code } = await emit(h, 'createRoom', { playerName: 'Хост', gameType: 'durak' });
        const r = await emit(g, 'joinRoom', { code, playerName: "Дар'я" });
        assert(r && r.playerIndex === 1, r && r.error);
        g.disconnect();
        await sleep(100);
        const back = await connect('g2', cookieB);
        const rj = await emit(back, 'rejoin', { code, playerIndex: 1, playerName: "Дар'я" });
        assert(rj.success, rj.error);
        h.disconnect(); back.disconnect();
    });

    console.log('── Повернення на місце ──');
    await test('сторонній браузер не займає чуже місце', async () => {
        const { host, guest, code } = await startDurak(cookieA, cookieB);
        const evil = await connect('evil', cookieC);
        const r = await emit(evil, 'rejoin', { code, playerIndex: 1, playerName: 'Гість' });
        assert(!r.success, 'сторонній не мав повернутись на місце');
        const bare = await connect('bare', null);
        const r2 = await emit(bare, 'rejoin', { code, playerIndex: 1, playerName: 'Гість' });
        assert(!r2.success, 'клієнт без cookie не мав повернутись на місце');
        host.disconnect(); guest.disconnect(); evil.disconnect(); bare.disconnect();
    });
    await test('той самий браузер повертається на своє місце', async () => {
        const { host, guest, code } = await startDurak(cookieA, cookieB);
        guest.disconnect();
        await sleep(100);
        const back = await connect('back', cookieB);
        const r = await emit(back, 'rejoin', { code, playerIndex: 1, playerName: 'Гість' });
        assert(r.success && r.started, r.error);
        host.disconnect(); back.disconnect();
    });

    console.log('── Завершення гри ──');
    await test('глядач не може завершити гру', async () => {
        const { host, guest, code } = await startDurak(cookieA, cookieB);
        let ended = false;
        host.on('gameAbandoned', () => { ended = true; });
        const viewer = await connect('viewer', cookieC);
        const sp = await emit(viewer, 'spectatorJoin', { code });
        assert(sp.success, 'глядач мав приєднатись');
        viewer.emit('abandonGame');
        await sleep(400);
        assert(!ended, 'гра не мала завершитись');
        host.disconnect(); guest.disconnect(); viewer.disconnect();
    });
    await test('гравець може завершити гру', async () => {
        const { host, guest } = await startDurak(cookieA, cookieB);
        let ended = false;
        host.on('gameAbandoned', () => { ended = true; });
        guest.emit('abandonGame');
        await sleep(400);
        assert(ended, 'гра мала завершитись');
        host.disconnect(); guest.disconnect();
    });

    console.log('── Секрет входу ──');
    await test('isAdmin у токені не робить адміном', async () => {
        const s = await connect('fake', cookieA);
        const token = jwt.sign({ username: 'nobody_' + Date.now(), isAdmin: true }, SECRET);
        const r = await emit(s, 'authenticate', { token });
        assert(r.ok && r.isAdmin === false, 'не мав отримати права адміна');
        s.disconnect();
    });
    await test('без JWT_SECRET немає відомого запасного секрету', async () => {
        const out = execFileSync(process.execPath, ['-e',
            `process.stdout.write(require(${JSON.stringify(path.join(__dirname, '..', 'config.js'))}).JWT_SECRET)`],
            { env: { ...process.env, JWT_SECRET: '', NODE_ENV: 'test' }, stdio: ['ignore', 'pipe', 'ignore'] }).toString();
        assert(out.length >= 64, 'секрет має бути випадковим і довгим');
        assert(out !== 'igclub-dev-secret-change-in-prod', 'старий відомий секрет');
    });
}

(async () => {
    const server = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
        env: { ...process.env, PORT: String(PORT), JWT_SECRET: SECRET, NODE_ENV: 'test',
               TURSO_DATABASE_URL: '', TURSO_AUTH_TOKEN: '' },
        stdio: ['ignore', 'ignore', 'inherit'],
    });
    try {
        await waitForServer();
        await runTests();
    } catch (e) {
        console.error('❌', e.message); failed++;
    } finally {
        server.kill();
        console.log(`\n${'─'.repeat(40)}\nРезультат: ${passed} пройшло, ${failed} провалено`);
        setTimeout(() => process.exit(failed > 0 ? 1 : 0), 300);
    }
})();
