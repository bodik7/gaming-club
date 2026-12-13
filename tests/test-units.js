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

test('кидок заблоковано, поки не сплачено оренду', () => {
    const st = monoState(2);
    st.pendingAction = 'payRent'; st.pendingData = { pos: 1, rent: 10, ownerId: 1 };
    const pos = st.players[0].position;
    withDice(1, 1, () => monopoly.processAction(st, 'rollDice', {}));
    assertEqual(st.players[0].position, pos);
    assertEqual(st.pendingAction, 'payRent');
});

test('аукціон: після пасу хід переходить до наступного в колі, навіть коли лічильник перейшов коло', () => {
    const st = monoState(4);
    st.auctionState = { cell: { pos: 1, price: 60, name: 'X' }, currentBid: 30, currentBidder: null, active: [1, 2, 3], turnIdx: 0, declinerId: 0 };
    monopoly.processAction(st, 'auctionBid', { bid: 31 }); // 1
    monopoly.processAction(st, 'auctionBid', { bid: 32 }); // 2
    monopoly.processAction(st, 'auctionBid', { bid: 33 }); // 3
    monopoly.processAction(st, 'auctionBid', { bid: 34 }); // 1, тепер черга гравця 2
    const a = st.auctionState;
    assertEqual(a.active[a.turnIdx % a.active.length], 2);
    monopoly.processAction(st, 'auctionPass', {});          // 2 пасує
    assertEqual(a.active[a.turnIdx % a.active.length], 3);
});

test('таймер ходу: гравець кинув і не заплатив оренду — оренду сплачено, хід передано', () => {
    const st = monoState(2);
    st.hasRolled = true;
    st.pendingAction = 'payRent'; st.pendingData = { pos: 1, rent: 10, ownerId: 1 };
    monopoly.autoPlayTurn(st, {});
    assertEqual(st.players[0].money, 1490);
    assertEqual(st.players[1].money, 1510);
    assertEqual(st.currentPlayerIndex, 1);
});

test('таймер ходу: гравець кинув і не вирішив з купівлею — запускається аукціон', () => {
    const st = monoState(3);
    st.hasRolled = true;
    st.pendingAction = 'offerPurchase'; st.pendingData = { pos: 1 };
    monopoly.autoPlayTurn(st, {});
    assert(st.auctionState, 'аукціон мав початись');
    assertEqual(st.pendingAction, null);
});

test('угода з від\'ємною сумою відхиляється', () => {
    const st = monoState(2);
    monopoly.processAction(st, 'offerTrade', { toIdx: 1, offerMoney: -500 });
    assertEqual(st.pendingTrade, null);
});

console.log('\n── Дурак: роздача ──');
test('6 гравців: кожен отримує 6 карт, відкритого козиря не лишається', () => {
    for (let k = 0; k < 20; k++) {
        const st = createDurakState(Array.from({ length: 6 }, (_, i) => ({ name: 'p' + i })));
        assert(st.players.every(p => p.hand.length === 6), st.players.map(p => p.hand.length).join(','));
        assertEqual(st.deck.length, 0);
        assertEqual(st.trumpCard, null);
        assert(st.players[5].hand.some(c => c.endsWith(st.trump)), 'останній гравець має отримати нижню карту-козир');
    }
});

test('5 гравців: козир — нижня карта колоди, її добирають останньою', () => {
    const st = createDurakState(Array.from({ length: 5 }, (_, i) => ({ name: 'p' + i })));
    assertEqual(st.deck.length, 6);
    assertEqual(st.deck[0], st.trumpCard);
    assert(st.trumpCard.endsWith(st.trump));
});

console.log('\n── Дурак: підкидання, коли захисник бере ──');
function durakTakeSetup() {
    const st = createDurakState([{ name: 'A' }, { name: 'B' }, { name: 'C' }]);
    st.trump = '♥'; st.deck = ['K♣', 'K♦', 'K♠', 'Q♣', 'Q♦', 'Q♠'];
    st.attacker = 0; st.defender = 1; st.phase = 'defend'; st.finished = []; st.passedThrow = [];
    st.players[0].hand = ['6♠', '9♣'];
    st.players[1].hand = ['7♦', '8♦', '10♦', 'J♦'];
    st.players[2].hand = ['6♣', '6♦', 'A♣'];
    st.table = [{ attack: '6♥', defense: null }];
    return st;
}
test('після «Забрати» інші підкидають карти того ж рангу, і захисник забирає все', () => {
    const st = durakTakeSetup();
    processDurakAction(st, 'dTake', {}, 1);
    assertEqual(st.phase, 'taking');
    assertEqual(st.players[1].hand.length, 4);
    processDurakAction(st, 'dPlay', { cards: ['6♣', '6♦'] }, 2);
    assertEqual(st.table.length, 3);
    assertEqual(st.phase, 'taking');
    processDurakAction(st, 'dPlay', { cards: ['6♠'] }, 0);
    // На столі 4 непобиті, у захисника 4 карти: місця більше немає, він одразу забирає
    assertEqual(st.phase, 'attack');
    assertEqual(st.players[1].hand.length, 8);
    assertEqual(st.attacker, 2);
});
test('після «Забрати» не можна підкинути чужий ранг або більше, ніж карт у захисника', () => {
    const st = durakTakeSetup();
    processDurakAction(st, 'dTake', {}, 1);
    processDurakAction(st, 'dPlay', { cards: ['A♣'] }, 2);
    assertEqual(st.table.length, 1);
    st.players[2].hand = ['6♣', '6♦', '6♠', 'A♣'];
    st.players[0].hand = ['9♣'];
    processDurakAction(st, 'dPlay', { cards: ['6♣', '6♦', '6♠', 'A♣'] }, 2);
    assertEqual(st.table.length, 1);
});
test('після «Забрати» всі пасують: захисник забирає, хід переходить далі', () => {
    const st = durakTakeSetup();
    processDurakAction(st, 'dTake', {}, 1);
    processDurakAction(st, 'dPass', {}, 0);
    assertEqual(st.phase, 'taking');
    processDurakAction(st, 'dPass', {}, 1); // захисник пасувати не може
    assertEqual(st.phase, 'taking');
    processDurakAction(st, 'dPass', {}, 2);
    assertEqual(st.phase, 'attack');
    assertEqual(st.players[1].hand.length, 5);
    assertEqual(st.table.length, 0);
});

console.log('\n── Тисяча: шлюби і бочка ──');
const tys = require('../games/tysyacha');
tys.init(mockIo);

function tysPlaying() {
    const st = tys.createTysyachaState([{ name: 'A' }, { name: 'B' }]);
    st.phase = 'playing'; st.currentPlayer = 0; st.trick = { cards: [], leader: 0 };
    st.auction.winner = 0; st.declaredBid = 100; st.talon = [];
    st.tricksDone = 1; // уже не перший хід розіграшу
    return st;
}

test('другий шлюб іншої масті рахується і змінює козир', () => {
    const st = tysPlaying();
    st.players[0].hand = ['K♥', 'Q♥', 'K♠', 'Q♠', '9♦'];
    st.players[1].hand = ['A♥', 'A♠', '9♣', '10♣', 'J♦'];
    tys.processTysyachaAction(st, 'tPlayCard', { card: 'K♥' }, 0);
    assertEqual(st.trump, '♥');
    tys.processTysyachaAction(st, 'tPlayCard', { card: 'A♥' }, 1); // B бере
    tys.processTysyachaAction(st, 'tPlayCard', { card: '9♣' }, 1);
    tys.processTysyachaAction(st, 'tPlayCard', { card: 'Q♥' }, 0); // треф немає — козир, A бере
    tys.processTysyachaAction(st, 'tPlayCard', { card: 'K♠' }, 0);
    assertEqual(st.trump, '♠');
    assertEqual(st.marriages[0].join(''), '♥♠');
});

test('на першому ході розіграшу шлюб не оголошується', () => {
    const st = tysPlaying();
    st.tricksDone = 0;
    st.players[0].hand = ['K♥', 'Q♥', '9♦'];
    st.players[1].hand = ['A♥', '9♣', 'J♦'];
    tys.processTysyachaAction(st, 'tPlayCard', { card: 'K♥' }, 0);
    assertEqual(st.trump, null);
    assertEqual(st.marriages[0], undefined);
});

test('немає масті ходу, але є козир — треба козиряти', () => {
    const st = tysPlaying();
    st.trump = '♥'; st.currentPlayer = 1; st.trick = { cards: [{ playerId: 0, card: 'A♣' }], leader: 0 };
    st.players[0].hand = ['9♦'];
    st.players[1].hand = ['9♥', '10♦'];
    tys.processTysyachaAction(st, 'tPlayCard', { card: '10♦' }, 1);
    assertEqual(st.players[1].hand.length, 2);
    tys.processTysyachaAction(st, 'tPlayCard', { card: '9♥' }, 1);
    assertEqual(st.players[1].hand.length, 1);
});

test('торги: ніхто не підняв — на 100 грає перший після роздавача', () => {
    const st = tys.createTysyachaState([{ name: 'A' }, { name: 'B' }, { name: 'C' }]);
    for (let k = 0; k < 2; k++) tys.processTysyachaAction(st, 'tBid', { pass: true }, st.currentPlayer);
    assertEqual(st.auction.winner, (st.dealer + 1) % 3);
});

test('гравець на бочці, який не грав ставку, не отримує очок за взятки', () => {
    const st = tysPlaying();
    st.players[1].onBarrel = true; st.players[1].score = 950; st.players[1].trickPts = 120;
    st.players[0].hand = ['9♠'];
    st.players[1].hand = ['A♠'];
    tys.processTysyachaAction(st, 'tPlayCard', { card: '9♠' }, 0);
    tys.processTysyachaAction(st, 'tPlayCard', { card: 'A♠' }, 1);
    assertEqual(st.players[1].score, 950);
    assert(st.phase !== 'gameover', 'гра не мала закінчитись перемогою B');
});

console.log('\n── Шпигун: два шпигуни ──');
const spy = require('../games/spy');
const { SPY_LOCATIONS } = require('../public/games/spy/locations.js');
spy.init(mockIo, { saveGameStats() {}, saveGameHistory() {}, deleteRoom() {} });

function spyRoom() {
    const players = Array.from({ length: 10 }, (_, i) => ({ name: 'S' + i, index: i, socketId: null }));
    const room = { code: 'T', players, state: spy.createSpyState(players, { locationId: 0 }) };
    room.state.phase = 'discussion';
    return room;
}
const wrongLoc = SPY_LOCATIONS.length > 1 ? 1 : 0;

test('спійманий шпигун помилився з локацією, але другий шпигун у грі — гра триває', () => {
    const room = spyRoom();
    const [s1] = room.state.players.filter(p => p.isSpy);
    s1.isAlive = false; room.state.accusedId = s1.id; room.state.phase = 'spy_guess';
    spy.processSpyAction(room, 'spy_location_guess', { locationId: wrongLoc }, s1.id);
    assertEqual(room.state.phase, 'discussion');
    assert(!room.state.winner, 'переможця ще не має бути');
    spy.clearSpyTimer(room);
});

test('у фазі вгадування локацію називає лише спійманий шпигун', () => {
    const room = spyRoom();
    const [s1, s2] = room.state.players.filter(p => p.isSpy);
    s1.isAlive = false; room.state.accusedId = s1.id; room.state.phase = 'spy_guess';
    spy.processSpyAction(room, 'spy_location_guess', { locationId: 0 }, s2.id);
    assertEqual(room.state.phase, 'spy_guess');
});

test('останній шпигун помилився — перемагають мирні', () => {
    const room = spyRoom();
    const [s1, s2] = room.state.players.filter(p => p.isSpy);
    s1.isAlive = false;
    spy.processSpyAction(room, 'spy_location_guess', { locationId: wrongLoc }, s2.id);
    assertEqual(room.state.phase, 'result');
    assertEqual(room.state.winner, 'town');
    assert(room.finished, 'кімната має бути позначена завершеною');
});

// ════════════════════════════════════════════
// Підсумок
// ════════════════════════════════════════════
console.log(`\n${'─'.repeat(40)}`);
console.log(`Результат: ${passed} пройшло, ${failed} провалено`);
if (failed > 0) process.exit(1);
