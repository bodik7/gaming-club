// ============================================
// Unit-тести ігрової логіки (без сервера)
// Запуск: node tests/test-units.js
// ============================================
let passed = 0, failed = 0;

function test(name, fn) {
    try {
        fn();
        console.log(`  ✅ ${name}`);
        passed++;
    } catch (e) {
        console.error(`  ❌ ${name}: ${e.message}`);
        failed++;
    }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }
function assertEqual(a, b) { assert(a === b, `expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); }

// ── Мок io (щоб init() не падав) ────────────
const mockIo = { to: () => ({ emit: () => {} }), sockets: { sockets: new Map() } };

// ════════════════════════════════════════════
// ДУРАК
// ════════════════════════════════════════════
console.log('\n── Дурак ──');
const { createDurakState, processDurakAction, sanitizeDurak } = require('../games/durak');
require('../games/durak').init(mockIo);

test('createDurakState: 36 карт у колоді, козир визначений', () => {
    const state = createDurakState(['Аліса', 'Боб'], 'podkidnoy');
    assertEqual(state.gameType, 'durak');
    assert(state.trump, 'trump відсутній');
    const totalCards = state.deck.length
        + state.players.reduce((s, p) => s + p.hand.length, 0)
        + (state.table || []).length;
    assertEqual(totalCards, 36);
});

test('createDurakState: кожен гравець отримує 6 карт', () => {
    const state = createDurakState(['Аліса', 'Боб', 'Вася'], 'podkidnoy');
    state.players.forEach(p => assertEqual(p.hand.length, 6));
});

test('sanitizeDurak: чужа рука прихована (null)', () => {
    const state = createDurakState(['Аліса', 'Боб'], 'podkidnoy');
    const view = sanitizeDurak(state, 0);
    // Власна рука — видима
    assertEqual(view.players[0].hand.length, 6);
    // Чужа рука — null (сервер не передає карти)
    assertEqual(view.players[1].hand, null);
});

test('createDurakState: атакер і захисник різні гравці', () => {
    const state = createDurakState(['Аліса', 'Боб'], 'podkidnoy');
    assert(state.attacker !== state.defender, 'attacker === defender');
});

// ════════════════════════════════════════════
// ТИСЯЧА
// ════════════════════════════════════════════
console.log('\n── Тисяча ──');
const { createTysyachaState, sanitizeTysyacha } = require('../games/tysyacha');
require('../games/tysyacha').init(mockIo);

test('createTysyachaState: 24 карти розподілено', () => {
    const state = createTysyachaState(['А', 'Б', 'В']);
    const handCards = state.players.reduce((s, p) => s + p.hand.length, 0);
    const totalCards = handCards + (state.talon?.length || 0);
    assertEqual(totalCards, 24);
});

test('createTysyachaState: кожен гравець отримує 7 карт', () => {
    const state = createTysyachaState(['А', 'Б', 'В']);
    state.players.forEach(p => assertEqual(p.hand.length, 7));
});

test('createTysyachaState: talon = 3 карти', () => {
    const state = createTysyachaState(['А', 'Б', 'В']);
    assertEqual(state.talon.length, 3);
});

test('sanitizeTysyacha: рука противника прихована (null)', () => {
    const state = createTysyachaState(['А', 'Б', 'В']);
    const view = sanitizeTysyacha(state, 0);
    assertEqual(view.players[1].hand, null);
});

// ════════════════════════════════════════════
// МАФІЯ
// ════════════════════════════════════════════
console.log('\n── Мафія ──');
const { createMafiaState, sanitizeMafia, MAFIA_ROLE_LABELS, MAFIA_BALANCE } = require('../games/mafia');
require('../games/mafia').init(mockIo, { saveGameStats: () => {}, saveGameHistory: () => {}, deleteRoom: () => {} }, {}, () => {});

test('createMafiaState: ролі розподілено правильно (5 гравців)', () => {
    const names = ['А', 'Б', 'В', 'Г', 'Д'];
    const state = createMafiaState(names, {});
    assertEqual(state.players.length, 5);
    state.players.forEach(p => assert(p.role, 'гравець без ролі'));
});

test('MAFIA_BALANCE: визначений для 5-10 гравців', () => {
    for (let n = 5; n <= 10; n++) {
        assert(MAFIA_BALANCE[n], `MAFIA_BALANCE[${n}] відсутній`);
    }
});

test('sanitizeMafia: мирний не бачить ролей інших живих', () => {
    const names = ['А', 'Б', 'В', 'Г', 'Д'];
    const state = createMafiaState(names, {});
    const civIdx = state.players.findIndex(p => MAFIA_ROLE_LABELS[p.role]?.faction === 'city');
    if (civIdx === -1) return; // немає мирних — пропускаємо
    const view = sanitizeMafia(state, civIdx);
    const mafiaVisible = view.players.some((p, i) => {
        if (i === civIdx || state.players[i].dead) return false;
        return MAFIA_ROLE_LABELS[p.role]?.faction === 'mafia';
    });
    assert(!mafiaVisible, 'мирний бачить мафію');
});

// ════════════════════════════════════════════
// МОНОПОЛІЯ
// ════════════════════════════════════════════
console.log('\n── Монополія ──');
const monopoly = require('../games/monopoly');
monopoly.init(mockIo);

function monoState(n) {
    return monopoly.createGameState(Array.from({ length: n }, (_, i) => ({ name: `Гравець${i + 1}`, socketId: `s${i}` })));
}
// Підміняє Math.random, щоб кубики випали d1 і d2
function withDice(d1, d2, fn) {
    const orig = Math.random; const seq = [(d1 - 1) / 6 + 0.01, (d2 - 1) / 6 + 0.01]; let i = 0;
    Math.random = () => (i < seq.length ? seq[i++] : orig());
    try { fn(); } finally { Math.random = orig; }
}

test('аукціон: якщо всі пасують без ставок, останній не отримує ділянку автоматично', () => {
    const st = monoState(3);
    st.pendingAction = 'offerPurchase'; st.pendingData = { pos: 1 };
    monopoly.processAction(st, 'startAuction', {});
    monopoly.processAction(st, 'auctionPass', {});
    assert(st.auctionState, 'аукціон мав тривати для останнього учасника');
    assertEqual(st.cellState[1].owner, null);
    assert(st.players.every(p => p.money === 1500), 'гроші не мали змінитися');
});

test('аукціон: останній учасник може пасувати, і ділянка лишається вільною', () => {
    const st = monoState(3);
    st.pendingAction = 'offerPurchase'; st.pendingData = { pos: 1 };
    monopoly.processAction(st, 'startAuction', {});
    monopoly.processAction(st, 'auctionPass', {});
    monopoly.processAction(st, 'auctionPass', {});
    assertEqual(st.auctionState, null);
    assertEqual(st.cellState[1].owner, null);
});

test('аукціон: останній учасник може зробити ставку і купити', () => {
    const st = monoState(3);
    st.pendingAction = 'offerPurchase'; st.pendingData = { pos: 1 };
    monopoly.processAction(st, 'startAuction', {});
    monopoly.processAction(st, 'auctionPass', {});
    const lastId = st.auctionState.active[0];
    monopoly.processAction(st, 'auctionBid', { bid: 31 });
    assertEqual(st.cellState[1].owner, lastId);
    assertEqual(st.players[lastId].money, 1500 - 31);
});

test('аукціон: виграє найвища ставка, коли решта пасує', () => {
    const st = monoState(3);
    st.pendingAction = 'offerPurchase'; st.pendingData = { pos: 1 };
    monopoly.processAction(st, 'startAuction', {});
    const firstId = st.auctionState.active[0];
    monopoly.processAction(st, 'auctionBid', { bid: 40 });
    monopoly.processAction(st, 'auctionPass', {});
    assertEqual(st.cellState[1].owner, firstId);
    assertEqual(st.players[firstId].money, 1500 - 40);
});

test('банкрутство на податку одразу передає хід наступному гравцю', () => {
    const st = monoState(3);
    st.players[0].money = 10;
    withDice(1, 3, () => monopoly.processAction(st, 'rollDice', {}));
    assert(st.players[0].bankrupt, 'гравець мав збанкрутувати');
    assertEqual(st.currentPlayerIndex, 1);
    assertEqual(st.hasRolled, false);
});

test('банкрутство після дубля не дає банкруту кидати ще раз', () => {
    const st = monoState(3);
    st.players[0].money = 10;
    st.players[0].position = 2;
    withDice(1, 1, () => monopoly.processAction(st, 'rollDice', {}));
    assert(st.players[0].bankrupt, 'гравець мав збанкрутувати');
    assertEqual(st.currentPlayerIndex, 1);
});

test('звичайний хід без банкрутства хід не передає', () => {
    const st = monoState(3);
    withDice(1, 3, () => monopoly.processAction(st, 'rollDice', {}));
    assertEqual(st.players[0].money, 1300);
    assertEqual(st.currentPlayerIndex, 0);
});

// ════════════════════════════════════════════
// Підсумок
// ════════════════════════════════════════════
console.log(`\n${'─'.repeat(40)}`);
console.log(`Результат: ${passed} пройшло, ${failed} провалено`);
if (failed > 0) process.exit(1);
