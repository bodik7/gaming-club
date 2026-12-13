// ============================================
// ІГРОВИЙ КЛУБ — server.js (entry point)
// Node.js + Express + Socket.io + SQLite
// ============================================

// Глобальні обробники помилок — не дають серверу впасти
process.on('uncaughtException', (err) => {
    console.error('💥 uncaughtException:', err.stack || err);
});
process.on('unhandledRejection', (reason) => {
    console.error('💥 unhandledRejection:', reason?.stack || reason);
});

const express = require('express');
const http    = require('http');
const { Server } = require('socket.io');
const path    = require('path');
const fs      = require('fs');
const { PORT } = require('./config'); // першим: читає .env
const db      = require('./db');
const { seatCookieMiddleware } = require('./middleware/seat');

const SW_VERSION = Date.now().toString(36);
const app    = express();
const server = http.createServer(app);
const io     = new Server(server);

app.use(express.json());
app.use(seatCookieMiddleware);

// Service Worker з динамічною версією кешу
app.get('/sw.js', (req, res) => {
    const content = fs.readFileSync(path.join(__dirname, 'public/sw.js'), 'utf8')
        .replace("'__SW_VERSION__'", `'igclub-${SW_VERSION}'`);
    res.setHeader('Content-Type', 'application/javascript');
    res.setHeader('Cache-Control', 'no-store');
    res.send(content);
});

// Статичні файли
app.use(express.static(path.join(__dirname, 'public'), {
    setHeaders(res, filePath) {
        if (filePath.endsWith('.html')) res.setHeader('Cache-Control', 'no-store');
        else res.setHeader('Cache-Control', 'public, max-age=86400');
    },
}));

// Бункер React SPA
const bunkerBuild = path.join(__dirname, 'public/bunker');
if (fs.existsSync(bunkerBuild)) {
    app.use('/bunker', express.static(bunkerBuild, {
        setHeaders(res, filePath) {
            res.setHeader('Cache-Control', filePath.endsWith('.html') ? 'no-store' : 'public, max-age=86400');
        },
    }));
    app.get('/bunker/*', (req, res) => res.sendFile(path.join(bunkerBuild, 'index.html')));
} else {
    app.get('/bunker*', (req, res) => res.redirect('http://localhost:5173' + req.path.replace('/bunker', '') + (req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '')));
}

// Шпигун React SPA
const spyBuild = path.join(__dirname, 'public/spy');
if (fs.existsSync(spyBuild)) {
    app.use('/spy', express.static(spyBuild, {
        setHeaders(res, filePath) {
            res.setHeader('Cache-Control', filePath.endsWith('.html') ? 'no-store' : 'public, max-age=86400');
        },
    }));
    app.get('/spy/*', (req, res) => res.sendFile(path.join(spyBuild, 'index.html')));
} else {
    app.get('/spy*', (req, res) => res.redirect('http://localhost:5174' + req.path.replace('/spy', '') + (req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '')));
}

// ── Кімнати (in-memory) ──────────────────────
const rooms = {};
const roomStore = {
    get:    code => rooms[code],
    set:    (code, room) => { rooms[code] = room; },
    delete: code => { delete rooms[code]; },
    all:    () => Object.values(rooms),
    has:    code => code in rooms,
    keys:   () => Object.keys(rooms),
    // Єдина реалізація cleanup — використовується і тут, і в socket/index.js
    cleanup(code) {
        const r = rooms[code];
        if (!r) return;
        r.players.forEach(rp => {
            if (!rp.socketId) return;
            const s = io.sockets.sockets.get(rp.socketId);
            if (s) { s.leave(code); s.roomCode = null; s.playerIndex = null; }
        });
        delete rooms[code];
    },
};

// ── Спільні дані (єдине джерело правди) ────
const { BOARD, TOKEN_COLORS, TOKEN_ICONS } = require('./public/shared/monopoly-board.js');
const { CHANCE_CARDS, EXCURSION_CARDS }    = require('./public/games/monopoly/messages.js');
const {
    BUNKER_PROFESSIONS, BUNKER_HEALTH, BUNKER_HOBBIES,
    BUNKER_TRAITS, BUNKER_BAGGAGE, BUNKER_FACTS, BUNKER_ACTION_CARDS, ACTION_CARD_PHASES,
} = require('./public/games/bunker/attributes.js');
const { BUNKER_SCENARIOS } = require('./public/games/bunker/scenarios.js');

// ── Ігрові модулі ─────────────────────────────
const monopolyMod = require('./games/monopoly.js');
const tysyachaMod = require('./games/tysyacha.js');
const durakMod    = require('./games/durak.js');
const bunkerMod   = require('./games/bunker.js');
const mafiaMod    = require('./games/mafia.js');
const spyMod      = require('./games/spy.js');

// ── HTTP маршрути ────────────────────────────
app.use('/api', require('./routes/auth'));
app.use('/api/admin', require('./routes/admin')(io, roomStore));
app.use('/api',       require('./routes/api')(roomStore));

const { clearTurnTimer, clearTradeTimer } = monopolyMod;
const { clearBunkerTimer } = bunkerMod;
const { clearAllRoomTimers, connectedHumans, makeGameFinishers } = require('./socket/gameOver');
const finishers = makeGameFinishers(io, {
    addLog: monopolyMod.addLog, sanitize: monopolyMod.sanitize,
    sanitizeDurak: durakMod.sanitizeDurak, sanitizeTysyacha: tysyachaMod.sanitizeTysyacha,
    MAFIA_ROLE_LABELS: mafiaMod.MAFIA_ROLE_LABELS,
});

// Неактивні кімнати прибираємо, але не ті, де люди ще грають (таймери ігор не оновлюють lastActivityAt).
// Завершена гра чекає на реванш 10 хв, далі кімната зникає.
setInterval(() => {
    const now = Date.now();
    const IDLE_MS = 10 * 60 * 1000;
    roomStore.keys().forEach(code => {
        const room = roomStore.get(code);
        if (now - (room.lastActivityAt || room.createdAt) <= IDLE_MS) return;
        if (!room.finished && connectedHumans(io, room).length > 0) return;
        clearAllRoomTimers(room);
        if (room.started) db.deleteRoom(code);
        roomStore.cleanup(code);
        console.log(`🗑️ Кімнату ${code} видалено (неактивна 10+ хв)`);
    });
}, 2 * 60 * 1000);

// ── Ініціалізація модулів ────────────────────
monopolyMod.init(io, room => finishers.finishMonopoly(room));
tysyachaMod.init(io, room => finishers.finishTysyacha(room));
durakMod.init(io, room => finishers.finishDurak(room));
bunkerMod.init(io, db);
spyMod.init(io, db);
mafiaMod.init(io, db, roomStore, room => finishers.recordMafia(room));

// ── Socket.io ────────────────────────────────
const {
    createGameState, processAction, sanitize, addLog, nextPlayer,
    awardAuction, startTurnTimer, startTradeTimer,
} = monopolyMod;
const { createTysyachaState, processTysyachaAction, sanitizeTysyacha, clearTysyachaTimer, startTysyachaTimer, emitTysyachaUpdate } = tysyachaMod;
const { createDurakState, processDurakAction, sanitizeDurak, emitDurakUpdate, dStartTurnTimer } = durakMod;
const { createBunkerState, sanitizeBunker, emitBunkerUpdate, processBunkerAction, startBunkerPhase, startBunkerRound, resolveBunkerVoting, addBunkerLog, BUNKER_ATTR_LABELS, BOT_NAMES } = bunkerMod;
const { createMafiaState, sanitizeMafia, emitMafiaUpdate, processMafiaAction, startNightPhase, startDayPhase, startVotingPhase, resolveVoting, MAFIA_ROLE_LABELS, MAFIA_BALANCE, getMafiaBotDecisions } = mafiaMod;
const { createSpyState, sanitizeSpy, processSpyAction, startSpyPhase, clearSpyTimer, scheduleBotActions: scheduleBotActionsspy } = spyMod;

require('./socket/index')(io, roomStore, {
    createGameState, processAction, sanitize, addLog, nextPlayer,
    awardAuction, clearTurnTimer, clearTradeTimer, startTurnTimer, startTradeTimer,
    createTysyachaState, processTysyachaAction, sanitizeTysyacha, clearTysyachaTimer, startTysyachaTimer, emitTysyachaUpdate,
    createDurakState, processDurakAction, sanitizeDurak, emitDurakUpdate, dStartTurnTimer,
    createBunkerState, sanitizeBunker, emitBunkerUpdate, processBunkerAction, startBunkerPhase, startBunkerRound, clearBunkerTimer, resolveBunkerVoting, addBunkerLog, BUNKER_ATTR_LABELS, BOT_NAMES,
    createMafiaState, sanitizeMafia, emitMafiaUpdate, processMafiaAction, startNightPhase, resolveVoting, MAFIA_ROLE_LABELS, MAFIA_BALANCE, getMafiaBotDecisions,
    createSpyState, sanitizeSpy, processSpyAction, startSpyPhase, clearSpyTimer, scheduleBotActionsspy,
    startVotingPhase, finishers,
});

// ── Відновлення кімнат після перезапуску ────
// Гравці зберігаються разом зі станом гри, тож після перезапуску сервера кожен може
// повернутись на своє місце (rejoin перевіряє номер, ім'я та місце браузера).
const SAVED_PLAYER_FIELDS = ['index', 'name', 'isBot', 'seatId', 'username', 'avatarId', 'avatarColor', 'left'];
function savedPlayers(room) {
    return room.players.map(p => Object.fromEntries(SAVED_PLAYER_FIELDS.filter(k => p[k] !== undefined).map(k => [k, p[k]])));
}

function resumeGameTimers(room) {
    const s  = room.state;
    const gt = s.gameType || room.gameType;
    try {
        if (gt === 'durak')         durakMod.dStartTurnTimer(room);
        else if (gt === 'tysyacha') tysyachaMod.startTysyachaTimer(room);
        else if (gt === 'bunker') {
            if (['game_start', 'round_reveal', 'discussion', 'voting'].includes(s.phase)) bunkerMod.startBunkerPhase(room, s.phase);
        } else if (gt === 'spy') {
            // Обговорення продовжується з часу, що лишався, а не з 5:00
            if (s.phase === 'discussion' && s.timer) s.discussionLeftMs = Math.max(0, s.timer - Date.now());
            if (['role_reveal', 'discussion', 'voting', 'spy_guess'].includes(s.phase)) spyMod.startSpyPhase(room, s.phase);
        } else if (gt === 'mafia') {
            if (s.phase === 'night' || s.phase === 'role_reveal') mafiaMod.startNightPhase(room);
            else if (s.phase === 'day_voting')                   mafiaMod.startVotingPhase(room);
            else if (s.phase !== 'gameover')                     mafiaMod.startDayPhase(room);
        } else if (s.players && s.cellState) {
            if (s.pendingTrade) monopolyMod.startTradeTimer(room);
            else                monopolyMod.startTurnTimer(room);
        }
    } catch (e) { console.error(`[restore] ${room.code}:`, e.message); }
}

async function restoreRoomsFromDB() {
    await db.cleanOldRooms();
    const saved = await db.getAllRooms();
    let restored = 0;
    for (const { code, gameType, state } of saved) {
        if (roomStore.has(code)) continue;
        if (state.__waiting) {
            // Зала очікування — відновлюємо з гравцями (socketId будуть оновлені при rejoin)
            roomStore.set(code, {
                code, gameType,
                players: (state.players || []).map(p => ({ ...p, socketId: null })),
                ready:   new Set(state.ready || []),
                started: false, state: null, spectators: new Set(),
                createdAt: Date.now(), lastActivityAt: Date.now(),
            });
        } else if (state.__game) {
            const room = {
                code, gameType,
                players: (state.players || []).map(p => ({ ...p, socketId: null })),
                settings: state.settings || undefined,
                started: true, state: state.state, ready: new Set(), spectators: new Set(),
                createdAt: Date.now(), lastActivityAt: Date.now(),
            };
            roomStore.set(code, room);
            resumeGameTimers(room);
        } else {
            // Старий формат збереження (без гравців) — повернутись у таку гру не вийде
            await db.deleteRoom(code);
            continue;
        }
        restored++;
    }
    if (restored > 0) console.log(`♻️  Відновлено ${restored} кімнат з БД`);
}

let _autoSaving = false;
async function autoSaveRooms() {
    if (_autoSaving) return;
    _autoSaving = true;
    try {
        for (const room of roomStore.all()) {
            if (room.finished) continue;
            if (room.started && room.state) {
                await db.saveRoom(room.code, room.gameType || room.state.gameType || 'monopoly', {
                    __game: true, state: room.state, players: savedPlayers(room), settings: room.settings || null,
                });
            } else if (!room.started && room.players.length >= 2) {
                await db.saveRoom(room.code, room.gameType || 'monopoly', {
                    __waiting: true,
                    players: savedPlayers(room),
                    ready:   room.ready ? [...room.ready] : [],
                });
            }
        }
    } finally {
        _autoSaving = false;
    }
}

// ── Запуск ───────────────────────────────────
server.listen(PORT, async () => {
    console.log(`🇺🇦 Ігровий Клуб запущено: http://localhost:${PORT}`);
    await db.init();
    await restoreRoomsFromDB();
    setInterval(autoSaveRooms, 30_000);
    const dailyClean = async () => { await db.cleanOldStats(); await db.cleanGhostUsers(); };
    dailyClean();
    setInterval(dailyClean, 24 * 60 * 60_000);
    if (process.env.RENDER_EXTERNAL_URL) {
        setInterval(() => { http.get(process.env.RENDER_EXTERNAL_URL).on('error', () => {}); }, 14 * 60 * 1000);
    }
});
