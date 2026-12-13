// ============================================
// socket/gameOver.js
// Один спосіб завершити гру для всіх ігор: статистика, історія, зупинка таймерів.
// Кімната після цього лишається в пам'яті (room.finished = true), щоб працював реванш.
// ============================================
const db = require('../db');

const TIMER_KEYS = ['turnTimer', 'tradeTimer', 'tysyachaTimer', 'durakTimer', 'bunkerTimer', 'spyTimer',
    'nightTimer', 'dayTimer', 'voteTimer', 'morningTimer'];

// Зупиняє всі таймери кімнати (усіх ігор), щоб після закриття не лишалось «живих» колбеків
function clearAllRoomTimers(room) {
    if (!room) return;
    TIMER_KEYS.forEach(k => {
        if (room[k]) { clearTimeout(room[k]); room[k] = null; }
    });
    if (room.afkTimers) {
        Object.values(room.afkTimers).forEach(t => clearTimeout(t));
        room.afkTimers = {};
    }
}

// Люди, які зараз справді сидять у цій кімнаті (не боти, не ті, хто вийшов чи перейшов в іншу кімнату)
function connectedHumans(io, room) {
    if (!room?.players) return [];
    return room.players.filter(p => {
        if (p.isBot || p.left || !p.socketId) return false;
        const s = io.sockets.sockets.get(p.socketId);
        return !!s && s.roomCode === room.code;
    });
}

// Записує результат один раз. Повертає false, якщо гру вже завершено раніше.
function recordGameOver(room, { gameType, winner = null, isWinner, extra = null }) {
    if (!room || room.finished) return false;
    room.finished       = true;
    room.lastActivityAt = Date.now();
    clearAllRoomTimers(room);
    if (room.restartVotes) room.restartVotes.clear();
    const won = rp => !!isWinner(rp);
    db.saveGameStats(room, won);
    db.saveGameHistory(gameType, winner, room.state?.round || 0,
        room.players.filter(p => p.username).map(rp => ({
            username: rp.username, name: rp.name, won: won(rp), ...(extra ? extra(rp) : {}),
        }))
    );
    db.deleteRoom(room.code);
    return true;
}

// Завершення конкретних ігор: запис + повідомлення гравцям. Викликається і з дій гравців, і з таймерів.
function makeGameFinishers(io, ctx) {
    function finishMonopoly(room) {
        const state = room.state;
        const alive = state.players.filter(p => !p.bankrupt);
        const champ = alive.length === 1 ? alive[0] : null;
        if (!champ) return false;
        if (!recordGameOver(room, {
            gameType: 'monopoly', winner: champ.name,
            isWinner: rp => rp.index === champ.id,
        })) return false;
        ctx.addLog(state, `🏆 ${champ.name} — переможець!`, 'success');
        io.to(room.code).emit('gameOver', { winner: champ, state: ctx.sanitize(state) });
        return true;
    }

    function finishDurak(room) {
        const state = room.state;
        if (!recordGameOver(room, {
            gameType: 'durak', winner: null,
            isWinner: rp => state.loser !== rp.index,
        })) return false;
        room.players.forEach(rp => {
            if (!rp.socketId) return;
            io.to(rp.socketId).emit('gameOver', { state: ctx.sanitizeDurak(state, rp.index), gameType: 'durak' });
        });
        return true;
    }

    function finishTysyacha(room) {
        const state = room.state;
        if (!recordGameOver(room, {
            gameType: 'tysyacha', winner: state.players[state.winner]?.name || null,
            isWinner: rp => state.winner === rp.index,
        })) return false;
        room.players.forEach(rp => {
            if (!rp.socketId) return;
            io.to(rp.socketId).emit('gameOver', {
                winner: state.players[state.winner], state: ctx.sanitizeTysyacha(state, rp.index), gameType: 'tysyacha',
            });
        });
        return true;
    }

    // Мафія сама розсилає gameOver (emitMafiaGameOver), тут лише запис
    function recordMafia(room) {
        const state = room.state;
        const factionOf = rp => {
            const p = state?.players[rp.index];
            return p ? ctx.MAFIA_ROLE_LABELS[p.role]?.faction : null;
        };
        return recordGameOver(room, {
            gameType: 'mafia', winner: state?.winner || null,
            isWinner: rp => factionOf(rp) === state?.winner,
            extra:    rp => ({ role: state?.players[rp.index]?.role || null }),
        });
    }

    return { finishMonopoly, finishDurak, finishTysyacha, recordMafia };
}

module.exports = { clearAllRoomTimers, connectedHumans, recordGameOver, makeGameFinishers };
