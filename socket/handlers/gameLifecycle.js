// socket/handlers/gameLifecycle.js — startGame + restartGame
const { clearAllRoomTimers } = require('../gameOver');

module.exports = function makeGameLifecycleHandlers(io, roomStore, gameCtx) {
    const {
        createGameState, sanitize, addLog, startTurnTimer,
        createDurakState, sanitizeDurak, dStartTurnTimer,
        createTysyachaState, sanitizeTysyacha, clearTysyachaTimer, startTysyachaTimer,
        createMafiaState, sanitizeMafia, getMafiaBotDecisions, startNightPhase, MAFIA_BALANCE,
        createBunkerState, sanitizeBunker, clearBunkerTimer, startBunkerPhase,
        createSpyState, sanitizeSpy, startSpyPhase, clearSpyTimer, scheduleBotActionsspy,
    } = gameCtx;

    function launchGame(io, room, gameType) {
        const t = gameType;
        if (t === 'mafia') {
            const mafiaIds = room.state.mafiaIds;
            room.players.forEach(rp => {
                if (!rp.socketId) return;
                const s = io.sockets.sockets.get(rp.socketId);
                if (s && mafiaIds.includes(rp.index)) s.join(`${room.code}_mafia`);
                io.to(rp.socketId).emit('gameStarted', { state: sanitizeMafia(room.state, rp.index), myPlayerIndex: rp.index, gameType: 'mafia' });
            });
        } else if (t === 'durak') {
            room.players.forEach(rp => { io.to(rp.socketId).emit('gameStarted', { state: sanitizeDurak(room.state, rp.index), myPlayerIndex: rp.index, gameType: 'durak' }); });
        } else if (t === 'tysyacha') {
            room.players.forEach(rp => { io.to(rp.socketId).emit('gameStarted', { state: sanitizeTysyacha(room.state, rp.index), myPlayerIndex: rp.index, gameType: 'tysyacha' }); });
        } else if (t === 'bunker') {
            room.players.forEach(rp => { io.to(rp.socketId).emit('gameStarted', { state: sanitizeBunker(room.state, rp.index), myPlayerIndex: rp.index, gameType: 'bunker' }); });
        } else if (t === 'spy') {
            room.players.forEach(rp => { io.to(rp.socketId).emit('gameStarted', { state: sanitizeSpy(room.state, rp.index), myPlayerIndex: rp.index, gameType: 'spy' }); });
        } else {
            const st = sanitize(room.state);
            room.players.forEach(rp => {
                if (rp.socketId) io.to(rp.socketId).emit('gameStarted', { state: st, myPlayerIndex: rp.index, gameType: 'monopoly' });
            });
        }
    }

    function handleStartGame(socket, settings) {
        const room = roomStore.get(socket.roomCode);
        if (!room || socket.playerIndex !== 0) return;
        if (settings) room.settings = { ...(room.settings || {}), ...settings };
        room.started = true;

        if (room.gameType === 'mafia') {
            const n = room.players.length;
            if (!MAFIA_BALANCE[n]) {
                io.to(socket.id).emit('error', `Мафія: потрібно 5–15 гравців (зараз ${n})`);
                room.started = false; return;
            }
            room.state = createMafiaState(room.players, room.settings || {});
            launchGame(io, room, 'mafia');
            getMafiaBotDecisions(room);
            setTimeout(() => { if (room.state?.phase === 'role_reveal') startNightPhase(room); }, 25000);
        } else if (room.gameType === 'durak') {
            const n = room.players.length;
            if (n < 2 || n > 6) { io.to(socket.id).emit('error', 'Дурак: потрібно 2–6 гравців'); room.started = false; return; }
            room.state = createDurakState(room.players, room.settings || {});
            dStartTurnTimer(room);
            launchGame(io, room, 'durak');
        } else if (room.gameType === 'tysyacha') {
            if (room.players.length < 2 || room.players.length > 3) { io.to(socket.id).emit('error', 'Тисяча: потрібно 2 або 3 гравці'); room.started = false; return; }
            room.state = createTysyachaState(room.players);
            launchGame(io, room, 'tysyacha');
            startTysyachaTimer(room);
        } else if (room.gameType === 'bunker') {
            const n = room.players.length;
            if (n < 4 || n > 15) { io.to(socket.id).emit('error', 'Бункер: потрібно 4–15 гравців'); room.started = false; return; }
            room.state = createBunkerState(room.players, room.settings || {});
            launchGame(io, room, 'bunker');
            startBunkerPhase(room, 'game_start');
        } else if (room.gameType === 'spy') {
            const n = room.players.length;
            if (n < 3 || n > 10) { io.to(socket.id).emit('error', 'Шпигун: потрібно 3–10 гравців'); room.started = false; return; }
            room.state = createSpyState(room.players, room.settings || {});
            launchGame(io, room, 'spy');
            startSpyPhase(room, 'role_reveal');
            if (scheduleBotActionsspy) scheduleBotActionsspy(room, 'role_reveal');
        } else {
            if (room.players.length < 2) { io.to(socket.id).emit('error', 'Потрібно мінімум 2 гравці'); room.started = false; return; }
            room.state = createGameState(room.players);
            addLog(room.state, `🎮 Гра почалась! Перший хід: ${room.state.players[0].name}`, 'success');
            startTurnTimer(room);
            launchGame(io, room, 'monopoly');
        }
    }

    // Хто реально лишився в кімнаті: боти та люди, чий сокет досі тут (не вийшли й не пішли в іншу кімнату)
    function stillHere(room, rp) {
        if (rp.isBot) return true;
        if (rp.left || !rp.socketId) return false;
        const s = io.sockets.sockets.get(rp.socketId);
        return !!s && s.roomCode === room.code;
    }

    const MIN_PLAYERS = { durak: 2, tysyacha: 2, mafia: 5, bunker: 4, spy: 3, monopoly: 2 };
    const MAX_PLAYERS = { durak: 6, tysyacha: 3, mafia: 15, bunker: 15, spy: 10, monopoly: 6 };

    function handleRestartGame(socket) {
        const room = roomStore.get(socket.roomCode);
        if (!room || !room.started || socket.isSpectator || socket.playerIndex == null) return;
        const me = room.players.find(p => p.index === socket.playerIndex);
        if (!me || me.socketId !== socket.id) return;

        const present = room.players.filter(rp => stillHere(room, rp));
        const humans  = present.filter(rp => !rp.isBot);

        if (socket.playerIndex !== 0) {
            if (!room.restartVotes) room.restartVotes = new Set();
            room.restartVotes.add(socket.playerIndex);
            // Голоси рахуємо лише від тих, хто ще в кімнаті
            const humanIdx = new Set(humans.map(rp => rp.index));
            const votes  = [...room.restartVotes].filter(i => humanIdx.has(i)).length;
            const needed = Math.ceil(humans.length / 2);
            io.to(socket.roomCode).emit('restartVoteUpdate', { votes, total: humans.length, needed });
            if (votes < needed) return;
        }
        if (room.restartVotes) room.restartVotes.clear();

        const gameType0 = room.state?.gameType || room.gameType;
        const gt = MIN_PLAYERS[gameType0] ? gameType0 : 'monopoly';
        if (present.length < MIN_PLAYERS[gt] || present.length > MAX_PLAYERS[gt]) {
            io.to(socket.id).emit('error', `Для реваншу потрібно ${MIN_PLAYERS[gt]}–${MAX_PLAYERS[gt]} гравців (зараз у кімнаті ${present.length})`);
            return;
        }

        // Зупиняємо все від попередньої гри і прибираємо тих, хто пішов
        clearAllRoomTimers(room);
        room.players.forEach(rp => {
            if (!rp.socketId) return;
            const s = io.sockets.sockets.get(rp.socketId);
            if (s) s.leave(`${room.code}_mafia`);
        });
        room.players = present.map((rp, i) => ({ ...rp, index: i }));
        room.players.forEach(rp => {
            if (!rp.socketId) return;
            const s = io.sockets.sockets.get(rp.socketId);
            if (s) s.playerIndex = rp.index;
        });
        room.finished = false;
        room.lastActivityAt = Date.now();

        const gameType = room.state?.gameType || room.gameType;
        room.started = true;

        if (gameType === 'durak') {
            room.state = createDurakState(room.players, room.settings || {});
            dStartTurnTimer(room);
            launchGame(io, room, 'durak');
        } else if (gameType === 'tysyacha') {
            clearTysyachaTimer(room);
            room.state = createTysyachaState(room.players);
            launchGame(io, room, 'tysyacha');
            startTysyachaTimer(room);
        } else if (gameType === 'mafia') {
            clearTimeout(room.nightTimer); clearTimeout(room.dayTimer);
            clearTimeout(room.voteTimer);  clearTimeout(room.morningTimer);
            room.state = createMafiaState(room.players, room.settings || {});
            launchGame(io, room, 'mafia');
            getMafiaBotDecisions(room);
            const mafiaState = room.state;
            setTimeout(() => { if (room.state === mafiaState && room.state?.phase === 'role_reveal') startNightPhase(room); }, 25000);
        } else if (gameType === 'bunker') {
            clearBunkerTimer(room);
            room.state = createBunkerState(room.players, room.settings || {});
            launchGame(io, room, 'bunker');
            startBunkerPhase(room, 'game_start');
        } else if (gameType === 'spy') {
            clearSpyTimer(room);
            room.state = createSpyState(room.players, room.settings || {});
            launchGame(io, room, 'spy');
            startSpyPhase(room, 'role_reveal');
            if (scheduleBotActionsspy) scheduleBotActionsspy(room, 'role_reveal');
        } else {
            room.state = createGameState(room.players);
            addLog(room.state, `🎮 Реванш! Перший хід: ${room.state.players[0].name}`, 'success');
            startTurnTimer(room);
            launchGame(io, room, 'monopoly');
        }
    }

    return { handleStartGame, handleRestartGame };
};
