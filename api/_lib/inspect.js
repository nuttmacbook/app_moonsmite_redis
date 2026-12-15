// Developer mode, read-only: everything the server and the chain know about one weapon, so a
// support question ("I paid 5 MWLD but my weapon only went 377 → 380") can be checked against the
// data. Writes nothing. Called from /api/dev and /api/admin { action: "weapon" }.
//
// What it puts together:
//   chain      the weapon on the chain now (getSword), its item, what its owner paid for it
//   server     the game server's record: value, strikes and furnace not saved yet, pending signature
//   strikes    the latest strikes one by one (owner's and smiths'), rebuilt into value before/after,
//              each checked against the growth formula; a break in that chain is where value went
//              missing or strikes are not in the logs
//   sinceSave  every strike since the last save, against the formula and the chain's cap
//   points     earned, used and left; furnace now
//   hire       the job, wages owed per smith, the live bill, bills paid, the smiths' side
//   history    the chain's event logs (explorer API): mint, saves, listings, sales, transfers, wages
//   flags      plain checks for support: each line is worth a look, not proof of a bug

import { isAddress } from "ethers";
import { getChain } from "./chain.js";
import { keys } from "./keys.js";
import { cmd } from "./redis.js";
import { refuse } from "./http.js";
import { decodeDoc, decodeRev, readMany } from "./docs.js";
import { hireView, isLockActive, owedTotal, salt } from "./hire.js";
import { chainHistory, formulaValue } from "./history.js";
import { isCurrent, isSignedSave, pointsOf, earnedOf, maxValue, unsavedOf, rollFor, strikeIncrease, FURNACE_CAP, HIRE } from "../../src/game/rules.js";
import { itemOf } from "../../src/items/catalog.js";

const lower = (a) => String(a ?? "").toLowerCase();
const big = (v) => {
    try {
        return BigInt(v ?? 0);
    } catch {
        return 0n;
    }
};
const str = (v) => String(v ?? "0");
/** MWLD with 4 decimals, for the plain-language checks */
const mwld = (wei) => {
    const v = big(wei);
    const a = v < 0n ? -v : v;
    return `${v < 0n ? "-" : ""}${a / 10n ** 18n}.${(a % 10n ** 18n).toString().padStart(18, "0").slice(0, 4)} MWLD`;
};
const when = (sec) => `${new Date(Number(sec) * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC`;

/** What the server would do with this record on the owner's next action (see resolveSword) */
function recordState(record, owner, chain) {
    if (!record) return "none";
    if (isCurrent(record, owner, chain)) return "current";
    if (isSignedSave(record, owner, chain)) return "signed-save";
    // Neither: the next read starts over from the chain and drops the record's unsaved progress
    return "stale";
}

/** Sums of the hire log, so the wages billed can be set against the value the strikes added */
function logTotals(list) {
    const rows = Array.isArray(list) ? list : [];
    const added = rows.reduce((s, x) => s + big(x?.added), 0n);
    const wage = rows.reduce((s, x) => s + big(x?.wage), 0n);
    return { strikes: rows.length, added: added.toString(), wage: wage.toString(), isFull: rows.length >= HIRE.logSize };
}

/**
 * The latest strikes on this weapon, owner's (the wallet's recent list) and smiths' (the hire
 * log), newest first, walked back from the record's value: value after, value before, strike
 * number, the roll it had, and whether the formula gives exactly the logged increase from that
 * value. The first strike where it does not is where the chain of values breaks.
 */
function strikesOf(owner, id, record, doc, rate) {
    if (!record) return { rows: [], breakAt: null };
    const own = (doc?.stats?.recent ?? []).filter((x) => String(x?.tokenId) === id)
        .map((x) => ({ by: "owner", who: owner, at: Number(x.at) || 0, score: Number(x.score) || 0, added: big(x.increase), wage: 0n, game: x.game ?? "", difficulty: x.difficulty ?? "" }));
    const hired = (doc?.hireLog?.[id] ?? [])
        .map((x) => ({ by: "smith", who: lower(x.smith), at: Number(x.at) || 0, score: Number(x.score) || 0, added: big(x.added), wage: big(x.wage), game: "", difficulty: "" }));
    const list = [ ...own, ...hired ].sort((a, b) => b.at - a.at);

    let after = big(record.value);
    let n = Number(record.strikes) || 0;
    let breakAt = null;
    const rows = list.map((x) => {
        const before = after - x.added;
        const roll = n > 0 ? rollFor(owner, { tokenId: id, strikes: n - 1 }, salt()) : null;
        const expected = strikeIncrease(before, x.score, rate);
        const isFormulaOk = expected === x.added;
        const isLinked = breakAt === null;
        if (!isFormulaOk && breakAt === null) breakAt = n;
        const row = {
            n, by: x.by, who: x.who, at: x.at, score: x.score,
            game: x.game || roll?.game || "", difficulty: x.difficulty || roll?.difficulty || "",
            before: before.toString(), after: after.toString(), added: x.added.toString(), expected: expected.toString(),
            isFormulaOk, isLinked, wage: x.wage.toString(),
        };
        after = before;
        n -= 1;
        return row;
    });
    return { rows, breakAt };
}

/** Every strike since the last save, against the formula (at their average score) and the chain's cap */
function sinceSaveOf(record, rate) {
    if (!record?.base) return null;
    const strikes = Math.max(0, Number(record.strikes) - Number(record.base.strikes ?? 0));
    const scoreSum = Math.max(0, Number(record.totalScore) - Number(record.base.totalScore ?? 0));
    const avg = strikes ? scoreSum / strikes : 0;
    const from = big(record.base.value);
    const gained = big(record.value) - from;
    const formula = strikes ? formulaValue(from, strikes, avg, rate) - from : 0n;
    const cap = maxValue(from, strikes, rate) - from;
    return { strikes, scoreSum, avg: Math.round(avg * 10) / 10, from: from.toString(), gained: gained.toString(), formula: formula.toString(), cap: cap.toString() };
}

/** Points earned, used and left; the furnace now */
function pointsView(record, chain, rate, now) {
    if (!record) return null;
    const f = record.furnace;
    const startedAt = Number(f?.startedAt ?? 0);
    const heated = f ? Math.max(0, Math.min(now - startedAt, FURNACE_CAP)) : 0;
    return {
        earned: earnedOf(record), used: Number(record.strikes) || 0, left: pointsOf(record, rate), max: rate.maxPoints,
        chainPoints: Number(chain?.points ?? 0),
        furnaceMinutes: Math.floor(Number(record.furnaceSeconds ?? 0) / 60), chainFurnaceMinutes: Number(chain?.furnaceMinutes ?? 0),
        furnace: f ? { slot: Number(f.slot), startedAt, endsAt: startedAt + FURNACE_CAP, pointsSoFar: Math.floor(heated * rate.pointsPerHour / 3600) } : null,
        rate,
    };
}

/**
 * @param {string} tokenId
 * @param {string} [ownerArg]  the wallet whose document to read; empty = the weapon's owner on the chain
 *                              (pass the old owner to see wages owed on a weapon they no longer hold)
 */
async function inspectWeapon(tokenId, ownerArg) {
    const id = String(tokenId ?? "");
    if (!/^\d+$/.test(id)) refuse("tokenId is not valid");
    if (ownerArg && !isAddress(ownerArg)) refuse("owner is not valid");

    const { swords: [ found ], rate, now } = await getChain().readSwords([ id ]);
    const chain = found?.sword ?? null;
    const chainOwner = lower(found?.owner);
    const owner = lower(ownerArg || chainOwner);
    if (!isAddress(owner)) refuse("This weapon has no owner on the chain. Pass owner.");

    const [ rawOwner, costBasis, history ] = await Promise.all([
        cmd("GET", keys.owner(owner)),
        getChain().costBasisOf?.(id).catch(() => null) ?? null,
        chainHistory(id, rate),
    ]);
    const { rev, doc } = decodeDoc(rawOwner);
    const record = doc?.swords?.[id] ?? null;
    const state = recordState(record, owner, chain);
    const item = chain ? itemOf(chain.seed) : null;

    // Smiths with wages owed on this weapon or strikes in its log: their side of the same money
    const owedBySmith = doc?.owed?.[id] ?? {};
    const log = doc?.hireLog?.[id] ?? [];
    const smiths = [ ...new Set([ ...Object.keys(owedBySmith), ...log.map((x) => lower(x?.smith)) ]) ].filter(isAddress);
    const raws = smiths.length ? await readMany(smiths.map(keys.smith)) : [];
    const pendingKey = `${owner}:${id}`;
    const smithSide = Object.fromEntries(smiths.map((s, i) => {
        const { value } = decodeRev(raws[i]);
        return [ s, {
            pending: value?.pending?.[pendingKey] ?? null,
            job: value?.job ?? null,
            license: value?.license ? { best: value.license.best, last: value.license.last } : null,
            stats: value?.stats ?? null,
        } ];
    }));

    const rent = doc?.rent?.[id] ?? null;
    const bill = doc?.bills?.[id] ?? null;
    const isBillPaid = bill?.billId ? await getChain().isBillPaid(bill.billId) : false;
    const totals = logTotals(log);
    const owedNow = owedTotal(owedBySmith);
    const strikes = strikesOf(owner, id, record, doc, rate);
    const sinceSave = sinceSaveOf(record, rate);
    const points = pointsView(record, chain, rate, now);

    // Plain checks for support: each line is something worth a look, not proof of a bug
    const flags = [];
    if (chainOwner && chainOwner !== owner) flags.push(`The chain owner is ${chainOwner}, not this wallet: the weapon left after the hire.`);
    if (state === "stale") flags.push("The server record no longer fits the chain: its next read restarts from the chain value and drops unsaved progress, but wages owed stay.");
    if (record && chain && big(record.value) < big(chain.value)) flags.push("The server value is below the chain value.");
    if (record && chain && state === "current" && big(record.value) > big(chain.value) + big(sinceSave?.cap)) {
        flags.push(`A save would trim the value to the chain cap ${mwld(big(chain.value) + big(sinceSave?.cap))} (it is ${mwld(record.value)}).`);
    }
    if (strikes.breakAt !== null) flags.push(`The chain of values breaks at strike #${strikes.breakAt}: the formula does not give the logged increase from the value before it. Strikes are missing from the logs there, or the record was reset.`);
    if (sinceSave && sinceSave.strikes > 0) {
        const f = big(sinceSave.formula);
        const g = big(sinceSave.gained);
        if (f > 0n && (g * 100n < f * 99n || g * 100n > f * 101n)) flags.push(`Since the last save the value gained ${mwld(sinceSave.gained)} is more than 1% off what the formula gives for ${sinceSave.strikes} strikes at average score ${sinceSave.avg} (${mwld(sinceSave.formula)}).`);
    }
    if (big(totals.added) > 0n && big(totals.wage) * 100n > big(totals.added) * BigInt(HIRE.maxShare)) flags.push("Logged wages are above the highest share of the logged value added.");
    if (totals.isFull) flags.push(`The hire log keeps only the last ${HIRE.logSize} strikes: older strikes are not in these totals.`);
    if (bill && isBillPaid) flags.push("The live bill is paid on the chain but not counted yet (the owner's next bill request counts it).");
    if (record?.signed) flags.push("A save was signed but is not on the chain yet: the chain still shows the older values.");
    smiths.forEach((s) => {
        const owed = big(owedBySmith[s]?.wei);
        const waiting = big(smithSide[s]?.pending?.wei);
        if (owed !== waiting) flags.push(`Owed to ${s} (${mwld(owed)}) differs from what waits on the smith's page (${mwld(waiting)}).`);
    });
    (history?.intervals ?? []).filter((x) => x.isWagesOver).forEach((x) => {
        flags.push(`Between the saves of ${when(x.from)} and ${when(x.to)}, wages paid ${mwld(x.wagesPaid)} are over ${HIRE.maxShare}% of the value gained ${mwld(x.gained)}: value went missing (a reset), or the bill paid for strikes saved in another period.`);
    });
    (history?.intervals ?? []).filter((x) => x.isOverCap).forEach((x) => flags.push(`The save of ${when(x.to)} gained ${mwld(x.gained)}, more than the chain cap allows for ${x.strikes} strikes (${mwld(x.cap)}).`));
    (history?.intervals ?? []).filter((x) => x.isUnderFormula).forEach((x) => flags.push(`The save of ${when(x.to)} gained ${mwld(x.gained)}, more than 1% under what the formula gives for ${x.strikes} strikes at average score ${x.avg} (${mwld(x.formula)}).`));
    if (history?.error) flags.push(`Chain history could not be read: ${history.error}`);

    return {
        tokenId: id,
        owner,
        chainOwner,
        now,
        rate,
        item: item ? { id: item.id, name: item.name, image: item.image } : null,
        costBasis: costBasis === null ? null : str(costBasis),
        chain,
        server: record ? {
            rev,
            state,
            value: record.value,
            strikes: record.strikes,
            points: pointsOf(record, rate),
            totalScore: record.totalScore,
            base: record.base,
            unsaved: unsavedOf(record),
            furnace: record.furnace,
            signed: record.signed,
            lastStrike: record.lastStrike,
        } : null,
        points,
        sinceSave,
        strikes,
        hire: {
            rent: rent ? { ...rent, isBusy: isLockActive(rent.lock, now) } : null,
            owed: owedBySmith,
            owedTotal: owedNow.toString(),
            bill: bill ? { billId: bill.billId, total: bill.total, deadline: bill.deadline, smiths: bill.smiths, amounts: bill.amounts, isPaid: isBillPaid } : null,
            paid: doc?.paid ?? null,
            log,
            logTotals: totals,
            view: hireView(doc, now).jobs?.[id] ?? null,
        },
        smiths: smithSide,
        history,
        flags,
    };
}

export { inspectWeapon };
