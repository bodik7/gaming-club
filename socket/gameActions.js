// ============================================
// socket/gameActions.js
// Обробка події 'action' для кожного типу гри
// ============================================

module.exports = function makeGameActionHandler(io, roomStore, gameCtx) {
    const {
        processDurakAction, sanitizeDurak, emitDurakUpdate,
        processTysyachaAction, sanitizeTysyacha, clearTysyachaTimer, startTysyachaTimer, emitTysyachaUpdate,
        processMafiaAction, sanitizeMafia, emitMafiaUpdate, startNightPhase, resolveVoting, MAFIA_ROLE_LABELS,
        processBunkerAction,
        processSpyAction,
        processAction, sanitize, addLog, nextPlayer,
        clearTurnTimer, clearTradeTimer, startTurnTimer, startTradeTimer,
        finishers,
    } = gameCtx;

    return function handleGameAction(room, type, data, playerIndex, socketId) {
        const state = room.state;
        // Гра вже завершена — чекаємо реваншу, ходи не приймаємо
        if (room.finished) return;

        if (state.gameType === 'spy') {
            room.lastActivityAt = Date.now();
            processSpyAction(room, type, data, playerIndex);
            return;
        }

        if (state.gameType === 'bunker') {
            room.lastActivityAt = Date.now();
            processBunkerAction(room, type, data, playerIndex);
            return;
        }

        if (state.gameType === 'durak') {
            room.lastActivityAt = Date.now();
            const result = processDurakAction(state, type, data, playerIndex);
            if (result?.event === 'dGameOver') {
                finishers.finishDurak(room);
            } else {
                emitDurakUpdate(room, result);
            }
            return;
        }

        if (state.gameType === 'mafia') {
            room.lastActivityAt = Date.now();
            processMafiaAction(state, type, data, playerIndex);
            if (state._shouldStartNight) { delete state._shouldStartNight; startNightPhase(room); return; }
            if (state._resolveVoting)    { delete state._resolveVoting;    resolveVoting(room);    return; }
            if (state.phase === 'gameover') {
                finishers.recordMafia(room);
                room.players.forEach(rp => {
                    if (!rp.socketId) return;
                    io.to(rp.socketId).emit('gameOver', { state: sanitizeMafia(state, rp.index), gameType: 'mafia' });
                });
                if (room.spectators?.size) {
                    const specState = sanitizeMafia(state, -1);
                    room.spectators.forEach(sid => io.to(sid).emit('gameOver', { state: specState, gameType: 'mafia' }));
                }
            } else {
                emitMafiaUpdate(room, null);
            }
            return;
        }

        if (state.gameType === 'tysyacha') {
            room.lastActivityAt = Date.now();
            clearTysyachaTimer(room);
            const result = processTysyachaAction(state, type, data, playerIndex);
            if (result?.event === 'tGameOver') {
                finishers.finishTysyacha(room);
            } else {
                emitTysyachaUpdate(room, result, null);
                startTysyachaTimer(room);
            }
            return;
        }

        // Монополія
        const isAuctionAction = ['auctionBid', 'auctionPass'].includes(type);
        const isTradeResponse = ['acceptTrade', 'rejectTrade'].includes(type);
        if (!isAuctionAction && !isTradeResponse && state.currentPlayerIndex !== playerIndex) return;
        if (isAuctionAction && state.auctionState) {
            const a = state.auctionState;
            const bidderId = a.active[a.turnIdx % a.active.length];
            if (bidderId !== playerIndex) return;
        }
        if (isTradeResponse) { (data = data || {}).callerIdx = playerIndex; }
        room.lastActivityAt = Date.now();
        const prevIdx    = state.currentPlayerIndex;
        const sideEffect = processAction(state, type, data, room);
        const toast      = state._toast || null;
        delete state._toast;
        if (type === 'offerTrade' && state.pendingTrade) {
            startTradeTimer(room);
        } else if (isTradeResponse && !state.pendingTrade) {
            clearTradeTimer(room);
            startTurnTimer(room);
        } else if (state.currentPlayerIndex !== prevIdx) {
            startTurnTimer(room);
        }
        if (state.players.filter(p => !p.bankrupt).length === 1) {
            finishers.finishMonopoly(room);
            return;
        }
        io.to(room.code).emit('stateUpdate', { state: sanitize(state), sideEffect, toast });
    };
};
