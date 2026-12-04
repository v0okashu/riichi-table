'use strict';

const M = require('../engine');
const {leagueRule} = require('../league');

const SUITS = 'mpsz';
const TILE_NAMES = Array.from({length: 34}, (_, i) =>
    SUITS[Math.floor(i / 9)] + (i % 9 + 1)).concat(['m0', 'p0', 's0']);
const TILE_ID = new Map(TILE_NAMES.map((tile, index) => [tile, index]));
const BASE = TILE_NAMES.map((_, i) => i < 34 ? i : 4 + (i - 34) * 9);
const POW5 = Array.from({length: 9}, (_, i) => 5 ** i);
const ORPHANS = [0,8,9,17,18,26,27,28,29,30,31,32,33];
const COUNTS = [0, 9, 18, 27];
const DIRECTIONS = '_+=-';
const MAX_CANDIDATES = 32;
const STATE = 416;
const CANDIDATE = 20;
const ROW = 6 + STATE + MAX_CANDIDATES * CANDIDATE;
const TYPES = Object.freeze({discard: 1, riichi: 2, pass: 3, chi: 4, pon: 5, openKan: 6, kan: 7});
const tile = raw => raw[1] + raw[0];
const id = p => TILE_ID.get(p.slice(0, 2));
const base = p => BASE[id(p)];
const enc = x => Math.round(Math.max(-127, Math.min(127, x)));
const meldTiles = m => [...m.slice(1)].filter(c => '0123456789'.includes(c)).map(n => m[0] + n);
const counts = hand => TILE_NAMES.slice(0, 34).map(p => hand._bingpai[p[0]][p[1]]);

const suitCache = new Array(5 ** 9);
const workSuit = new Uint8Array(9);

function suitShapes(key) {
    if (suitCache[key] !== undefined) return suitCache[key];
    // Match the engine's two suit decompositions. Encode meld, pair, and loose
    // counts in separate base-16 digits so the suits can be added directly.
    let code = key;
    for (let n = 0; n < 9; n++) {
        workSuit[n] = code % 5;
        code = Math.floor(code / 5);
    }
    return suitCache[key] = decompose(0);
}

function decompose(pos) {
    if (pos === 9) {
        let tiles = 0, pairs = 0, loose = 0;
        for (let i = 0; i < 9; i++) {
            tiles += workSuit[i];
            if (i === 8 || (!workSuit[i + 1] && !workSuit[i + 2])) {
                pairs += tiles >> 1;
                loose += tiles & 1;
                tiles = 0;
            }
        }
        const score = pairs * 16 + loose;
        return score | score << 12;
    }
    let best = decompose(pos + 1);
    let loose = best & 4095, meld = best >> 12;
    if (pos < 7 && workSuit[pos] && workSuit[pos + 1] && workSuit[pos + 2]) {
        workSuit[pos]--; workSuit[pos + 1]--; workSuit[pos + 2]--;
        const next = decompose(pos);
        workSuit[pos]++; workSuit[pos + 1]++; workSuit[pos + 2]++;
        const a = (next & 4095) + 256, b = (next >> 12) + 256;
        if ((a & 255) % 16 < (loose & 15) ||
            (a & 15) === (loose & 15) && (a & 240) < (loose & 240)) loose = a;
        if ((b >> 4) > (meld >> 4)) meld = b;
    }
    if (workSuit[pos] >= 3) {
        workSuit[pos] -= 3;
        const next = decompose(pos + 1);
        workSuit[pos] += 3;
        const a = (next & 4095) + 256, b = (next >> 12) + 256;
        if ((a & 15) < (loose & 15) ||
            (a & 15) === (loose & 15) && (a & 240) < (loose & 240)) loose = a;
        if ((b >> 4) > (meld >> 4)) meld = b;
    }
    return loose | meld << 12;
}

function combine(a, b, c, honors, open, pair, best) {
    for (let i = 0; i <= 12; i += 12) {
        for (let j = 0; j <= 12; j += 12) {
            for (let k = 0; k <= 12; k += 12) {
                const n = ((a >> i) & 4095) + ((b >> j) & 4095) + ((c >> k) & 4095) + honors;
                const meld = Math.min(4, (n >> 8) + open);
                const groups = Math.min(4 - meld, ((n >> 4) & 15) + Math.max(0, (n >> 8) + open - 4));
                const loose = Math.min(5 - pair - meld - groups,
                    (n & 15) + ((n >> 4) & 15) + Math.max(0, (n >> 8) + open - 4) - groups);
                best = Math.min(best, 13 - meld * 3 - (groups + pair) * 2 - loose);
            }
        }
    }
    return best;
}

function shanten(values, open) {
    let a = 0, b = 0, c = 0, honors = 0, pairs = 0, singles = 0;
    for (let i = 0; i < 9; i++) {
        a += values[i] * POW5[i];
        b += values[i + 9] * POW5[i];
        c += values[i + 18] * POW5[i];
    }
    for (let i = 27; i < 34; i++) honors += values[i] >= 3 ? 256 : values[i] === 2 ? 16 : values[i];
    const sa = suitShapes(a), sb = suitShapes(b), sc = suitShapes(c);
    let best = combine(sa, sb, sc, honors, open, 0, 13);
    if (best === -1) return best;
    for (let i = 0; i < 34; i++) {
        const n = values[i];
        if (n === 1) singles++;
        if (n < 2) continue;
        pairs++;
        const delta = POW5[i % 9] * 2;
        if (i < 9) best = combine(suitShapes(a - delta), sb, sc, honors, open, 1, best);
        else if (i < 18) best = combine(sa, suitShapes(b - delta), sc, honors, open, 1, best);
        else if (i < 27) best = combine(sa, sb, suitShapes(c - delta), honors, open, 1, best);
        else best = combine(sa, sb, sc, honors - (n >= 3 ? 256 : 16) + n - 2, open, 1, best);
    }
    if (open) return best;
    let unique = 0, pair = 0;
    for (const i of ORPHANS) {
        if (values[i]) unique++;
        if (values[i] >= 2) pair = 1;
    }
    return Math.min(best, 13 - unique - pair, 13 - 2 * pairs - Math.min(singles, 7 - pairs));
}

function ukeire(values, open, current, unseen) {
    let total = 0, kinds = 0, structural = 0;
    for (let i = 0; i < 34; i++) {
        if (values[i] === 4) continue;
        values[i]++;
        if (shanten(values, open) < current) {
            structural++;
            if (unseen[i] > 0) {
                total += unseen[i];
                kinds++;
            }
        }
        values[i]--;
    }
    return [total, kinds, structural];
}

function dora(p) {
    const i = base(p);
    if (i < 27) return i % 9 === 8 ? i - 8 : i + 1;
    if (i <= 30) return i === 30 ? 27 : i + 1;
    return i === 33 ? 31 : i + 1;
}

function holdingValue(hand, values, doras, seat, round) {
    let bonus = SUITS.slice(0, 3).split('').reduce((n, suit) => n + hand._bingpai[suit][0], 0);
    let triplets = 0, usefulPairs = 0, terminals = 0;
    const countsBySuit = [0, 0, 0], honorCounts = [0,0,0,0,0,0,0];
    for (let i = 0; i < 34; i++) {
        const n = values[i];
        bonus += doras[i] * n;
        if (i < 27) countsBySuit[Math.floor(i / 9)] += n;
        else honorCounts[i - 27] = n;
        if (i >= 27 || i % 9 === 0 || i % 9 === 8) terminals += n;
    }
    for (const m of hand._fulou) {
        for (const p of meldTiles(m)) {
            const i = base(p);
            bonus += doras[i] + (p[1] === '0');
            if (i < 27) countsBySuit[Math.floor(i / 9)]++;
            else honorCounts[i - 27]++;
            if (i >= 27 || i % 9 === 0 || i % 9 === 8) terminals++;
        }
    }
    for (const h of [seat, round, 4, 5, 6]) {
        triplets += honorCounts[h] >= 3;
        usefulPairs += honorCounts[h] === 2;
    }
    const concentration = Math.max(...countsBySuit) + honorCounts.reduce((a, b) => a + b, 0);
    return [bonus, triplets, usefulPairs, terminals, concentration];
}

function publicFeatures(board, seat, hand) {
    const shown = new Uint8Array(37), doras = new Uint8Array(34);
    const rivers = Array.from({length: 4}, () => new Uint8Array(34));
    const afterReach = Array.from({length: 4}, () => new Uint8Array(34));
    const threats = new Float32Array(4);
    for (const p of board.shan.baopai) {
        shown[id(p)]++;
        doras[dora(p)]++;
    }
    for (let q = 0; q < 4; q++) {
        for (const p of board.he[q]._pai) {
            rivers[q][base(p)]++;
            if (!/[+=-]$/.test(p)) shown[id(p)]++;
        }
        for (const m of board.shoupai[q]._fulou) {
            for (const p of meldTiles(m)) shown[id(p)]++;
        }
        const open = board.shoupai[q]._fulou.filter(m => /[+=-]/.test(m)).length;
        const turn = 1 - board.shan.paishu / 70;
        threats[q] = q === seat ? 0 : board.shoupai[q].lizhi ? 1 :
            Math.min(0.85, 0.035 + 0.25 * turn ** 2 + 0.12 * open + (open >= 2 ? 0.15 : 0));
        if (q !== seat && board.shoupai[q].lizhi && board.safeAfterReach) {
            const safe = board.safeAfterReach[q];
            if (safe) for (let i = 0; i < 34; i++) afterReach[q][i] = safe[i];
        }
    }
    const values = counts(hand);
    const unseen = values.map((n, i) => {
        const red = i < 27 && i % 9 === 4 ? shown[34 + Math.floor(i / 9)] : 0;
        return Math.max(0, 4 - n - shown[i] - red);
    });
    return {shown, doras, rivers, afterReach, threats, values, unseen};
}

function tileRisk(info, i, only = null) {
    let product = 1, live = 0;
    for (let q = 0; q < 4; q++) {
        if (only !== null && q !== only || !info.threats[q] || info.rivers[q][i] || info.afterReach[q][i]) continue;
        let exposure = 0.58;
        if (i >= 27) exposure = [0, 0.12, 0.32, 0.56, 0.70][info.unseen[i]];
        else {
            const n = i % 9;
            let wait = 0, possible = 0;
            if (n >= 2 && info.unseen[i-1] && info.unseen[i-2]) {
                possible++;
                wait += n >= 3 && info.rivers[q][i-3] ? 0.30 : 1;
            }
            if (n <= 6 && info.unseen[i+1] && info.unseen[i+2]) {
                possible++;
                wait += n <= 5 && info.rivers[q][i+3] ? 0.30 : 1;
            }
            if (n > 0 && n < 8 && info.unseen[i-1] && info.unseen[i+1]) {
                possible++;
                wait += 0.55;
            }
            exposure = 0.12 + 0.16 * possible + 0.15 * wait;
        }
        const r = 0.64 * info.threats[q] * exposure * (1 + 0.15 * Boolean(info.doras[i]));
        product *= 1 - r;
        live++;
    }
    return [1 - product, live];
}

function stateFeatures(board, seat, hand, source, info) {
    const data = new Int8Array(STATE);
    const selfPoints = board.defen[board.player_id[seat]];
    let at = 0;
    for (let i = 0; i < 37; i++) {
        const p = TILE_NAMES[i];
        const n = hand._bingpai[p[0]][p[1]] - (i < 27 && i % 9 === 4 ? hand._bingpai[p[0]][0] : 0);
        data[at++] = n * 25;
    }
    for (const n of info.shown) data[at++] = n * 25;
    for (const n of info.doras) data[at++] = n * 25;
    for (let r = 0; r < 4; r++) {
        const q = (seat + r) % 4;
        for (const n of info.rivers[q]) data[at++] = Math.min(3, n) * 32;
        const recent = new Int8Array(34);
        const last = board.he[q]._pai.slice(-7).reverse();
        for (let i = 0; i < last.length; i++) {
            const t = base(last[i]);
            if (!recent[t]) recent[t] = 70 - i * 8;
        }
        for (const n of recent) data[at++] = n;
        const rival = board.shoupai[q];
        data[at++] = enc((board.defen[board.player_id[q]] - 25000) / 400);
        data[at++] = enc((board.defen[board.player_id[q]] - selfPoints) / 500);
        data[at++] = rival._fulou.length * 28;
        data[at++] = rival.lizhi ? 100 : 0;
        data[at++] = enc(info.threats[q] * 100);
    }
    data[at++] = board.shan.paishu;
    data[at++] = seat * 25;
    data[at++] = board.zhuangfeng * 70;
    data[at++] = board.jushu * 25;
    data[at++] = enc(board.changbang * 13);
    data[at++] = enc(board.lizhibang * 13);
    data[at++] = hand.menqian ? 70 : 0;
    data[at++] = source ? ((4 + source.l - seat) % 4) * 26 : 0;
    data[at++] = source ? id(source.p) * 3 : 0;
    data[at++] = source ? 100 : 0;
    data[at++] = !source && hand._zimo?.length === 2 ? id(hand._zimo) * 3 : 0;
    return data;
}

function candidateActions(board, seat, source, rule = leagueRule, gangCount = 0) {
    const hand = board.shoupai[seat], wall = board.shan.paishu;
    if (source) {
        const p = source.p.slice(0, 2) + DIRECTIONS[(4 + source.l - seat) % 4];
        const all = [{kind: 'pass', value: ''}];
        for (const [kind, fn] of [['chi','get_chi_mianzi'], ['pon','get_peng_mianzi'], ['openKan','get_gang_mianzi']]) {
            for (const m of M.Game[fn](rule, hand, p, wall, gangCount) || []) {
                all.push({kind, value: m});
            }
        }
        return all;
    }
    // Tsumogiri versus tedashi of the same tile doesn't change hand structure;
    // choose the existing engine's tsumogiri spelling for equivalent actions.
    const discards = new Map();
    for (const p of M.Game.get_dapai(rule, hand) || []) discards.set(p.slice(0, 2), p);
    const out = [];
    const values = counts(hand);
    const open = hand._fulou.length;
    const eligible = hand.menqian && !hand.lizhi && hand._zimo?.length === 2 &&
        (rule['ツモ番なしリーチあり'] || wall >= 4) &&
        (!rule['トビ終了あり'] || board.defen[board.player_id[seat]] >= 1000);
    for (const p of discards.values()) {
        const t = base(p);
        values[t]--;
        const distance = shanten(values, open);
        values[t]++;
        out.push({kind: 'discard', value: p, distance});
        if (eligible && distance === 0 && M.Game.allow_lizhi(rule, hand, p, wall,
            board.defen[board.player_id[seat]])) out.push({kind: 'riichi', value: p, distance});
    }
    if (hand._zimo?.length === 2 && wall > 0) {
        for (const m of M.Game.get_gang_mianzi(rule, hand, null, wall, gangCount) || []) {
            out.push({kind: 'kan', value: m});
        }
    }
    return out;
}

function decision(board, seat, source, actions) {
    const hand = board.shoupai[seat];
    const info = publicFeatures(board, seat, hand);
    const before = shanten(info.values, hand._fulou.length);
    const highestThreat = Math.max(...info.threats);
    const cache = new Map();
    const baseUkeire = before === 0 && source ? ukeire(info.values, hand._fulou.length, before, info.unseen) : [0,0,0];
    const result = [];
    for (const {kind, value, distance} of actions) {
        const discard = kind === 'discard' || kind === 'riichi';
        const isCall = kind === 'chi' || kind === 'pon' || kind === 'openKan';
        const tileId = discard ? id(value) : source ? id(source.p) : id(value[0] + value.slice(-1));
        const t = BASE[tileId] ?? 34;
        let after = hand, risk = 0, live = 0, optimalDiscard = null, ownUkeire = baseUkeire, sh = before;
        if (discard) {
            after = hand.clone().dapai(value);
            sh = distance;
            [risk, live] = tileRisk(info, t);
            if (cache.has(t)) ownUkeire = cache.get(t);
            else if (sh === 0) {
                ownUkeire = ukeire(counts(after), after._fulou.length, sh, info.unseen);
                cache.set(t, ownUkeire);
            }
        }
        else if (isCall || kind === 'kan') {
            after = isCall ? hand.clone().fulou(value) : hand.clone().gang(value);
            const nextCounts = counts(after);
            sh = shanten(nextCounts, after._fulou.length);
            if (after._zimo) {
                sh = 12;
                let bestRisk = Infinity;
                for (const proposed of M.Game.get_dapai(leagueRule, after)) {
                    const t2 = base(proposed);
                    nextCounts[t2]--;
                    const nextSh = shanten(nextCounts, after._fulou.length);
                    nextCounts[t2]++;
                    const [nextRisk, nextLive] = tileRisk(info, t2);
                    if (nextSh < sh || nextSh === sh && nextRisk < bestRisk) {
                        sh = nextSh; bestRisk = nextRisk; risk = nextRisk; live = nextLive;
                        optimalDiscard = proposed;
                    }
                }
                if (optimalDiscard) after.dapai(optimalDiscard);
            }
            if (sh === 0) ownUkeire = ukeire(counts(after), after._fulou.length, sh, info.unseen);
        }
        const [bonus, yakuhai, pairs, terminals, flush] =
            holdingValue(after, counts(after), info.doras, seat, board.zhuangfeng);
        const callOpenBias = Number(isCall);
        const progress = Math.max(-2, before - sh);
        const efficiency = Math.max(-2.5, -sh + 0.065 * ownUkeire[0]);
        const valueEstimate = 0.27 * bonus + 0.20 * yakuhai + 0.10 * pairs +
            0.047 * flush + (after.menqian ? 0.24 : 0) + (kind === 'riichi' ? 0.35 : 0);
        const attack = risk * 1.35 + highestThreat * (0.28 * (sh <= 0) +
            0.22 * (kind === 'riichi') + 0.16 * isCall + 0.11 * progress);
        const valueVsSpeed = 0.85 * valueEstimate - 0.24 * efficiency;
        const row = new Int8Array(CANDIDATE);
        row.set([TYPES[kind], (tileId ?? 37) + 1, enc(sh * 19),
            enc(ownUkeire[0] * 3), enc(ownUkeire[1] * 12),
            enc(risk * 127), enc(live * 28), enc(bonus * 19), enc(yakuhai * 34),
            enc(pairs * 26), enc(terminals * 8), enc(flush * 8),
            enc(progress * 23), enc(highestThreat * 100),
            discard && value.endsWith('_') ? 85 : 0,
            value.includes('0') ? 85 : 0, after.menqian ? 85 : 0,
            enc(90 * callOpenBias), enc(110 * attack), enc(57 * valueVsSpeed)]);
        result.push(row);
    }
    return {x: stateFeatures(board, seat, hand, source, info), a: result};
}

function trackPublicSafety(board, source, riichiBefore) {
    if (!board.safeAfterReach) board.safeAfterReach = Array.from({length:4}, () => new Uint8Array(34));
    for (let q = 0; q < 4; q++) {
        if (q !== source.l && riichiBefore[q]) board.safeAfterReach[q][base(source.p)] = 1;
    }
}

function efficiencyScore(row) {
    if (row[0] === TYPES.pass) return -1000 - row[2];
    return -row[2] * 10 + row[3] * 0.55 + row[4] * 0.10 + row[7] * 0.025 - row[5] * 0.12;
}

module.exports = {M, leagueRule, TYPES, DIR: DIRECTIONS, MAX_CANDIDATES, STATE,
    CANDIDATE, ROW, tile, id, base, counts, shanten, candidateActions, decision,
    trackPublicSafety, efficiencyScore, publicFeatures, tileRisk};
