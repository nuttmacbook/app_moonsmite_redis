// Developer mode, read-only: one weapon's whole history from the chain's event logs — mint, every
// save, listings, sales, transfers, and every wages bill paid on it — through an Etherscan-style
// explorer API (public RPCs refuse log searches over months of BSC blocks).
//
// Env (server only): EXPLORER_API_URL  e.g. the BSCTrace (MegaNode) or Etherscan V2 endpoint
//                    EXPLORER_API_KEY  its key
// Off until both are set; developer mode then says so instead of showing the timeline.

import { Interface, zeroPadValue, toBeHex } from "ethers";
import { getChain } from "./chain.js";
import { wagesAddress } from "./hire.js";
import { HIRE, maxValue, strikeIncrease } from "../../src/game/rules.js";

const PAGE = 1000;
const MAX_PAGES = 10;
const TIMEOUT_MS = 8000;

const envOf = (...names) => names.map((n) => String(process.env[n] ?? "").trim()).find((v) => v && !v.includes("...")) ?? "";
const explorer = () => ({ url: envOf("EXPLORER_API_URL"), key: envOf("EXPLORER_API_KEY") });
const isExplorerOn = () => Boolean(explorer().url && explorer().key);

const FORGE_EVENTS = new Interface([
    "event SwordMinted(uint256 indexed tokenId, address indexed buyer, uint256 price, uint256 seed, uint256 round, uint256 slot)",
    "event StatsSynced(uint256 indexed tokenId, uint256 value, uint256 strikes, uint256 totalScore)",
    "event Listed(uint256 indexed tokenId, address indexed seller, uint256 price, uint256 value)",
    "event Unlisted(uint256 indexed tokenId)",
    "event Sold(uint256 indexed tokenId, address indexed seller, address indexed buyer, uint256 price, uint256 fee)",
    "event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)",
    "event FurnaceChanged(uint256 pointsPerHour)",
    "event MaxPointsChanged(uint256 maxPoints)",
]);
const WAGES_EVENTS = new Interface([
    "event WagesPaid(bytes32 indexed billId, uint256 indexed tokenId, address indexed payer, uint256 total, uint256 smiths)",
]);

const topicOf = (iface, name) => iface.getEvent(name).topicHash;
const idTopic = (tokenId) => zeroPadValue(toBeHex(BigInt(tokenId)), 32);
const num = (hex) => Number(BigInt(hex ?? 0));

/** Every log of one query, page by page; "No records found" is an empty answer, not an error */
async function getLogs(params) {
    const { url, key } = explorer();
    const chainId = Number(await getChain().chainId());
    const out = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
        const q = new URLSearchParams({ chainid: String(chainId), module: "logs", action: "getLogs", fromBlock: "0", toBlock: "latest", page: String(page), offset: String(PAGE), apikey: key, ...params });
        const res = await fetch(`${url}?${q}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
        const body = await res.json().catch(() => null);
        const list = Array.isArray(body?.result) ? body.result : [];
        if (!res.ok || (body?.status === "0" && !/no records/i.test(String(body?.message)) && !list.length)) {
            throw new Error(`Explorer: ${String(body?.result ?? body?.message ?? res.status).slice(0, 120)}`);
        }
        out.push(...list);
        if (list.length < PAGE) break;
    }
    return out;
}

const decode = (iface, log) => {
    try {
        const parsed = iface.parseLog({ topics: log.topics, data: log.data });
        return parsed ? { name: parsed.name, args: parsed.args } : null;
    } catch {
        return null;
    }
};

/** One timeline row from a decoded log */
function rowOf(log, ev) {
    const base = { kind: ev.name, block: num(log.blockNumber), at: num(log.timeStamp), tx: log.transactionHash, index: num(log.logIndex) };
    const a = ev.args;
    switch (ev.name) {
        case "SwordMinted": return { ...base, buyer: a.buyer.toLowerCase(), price: a.price.toString(), seed: a.seed.toString(), round: Number(a.round), slot: Number(a.slot) };
        case "StatsSynced": return { ...base, value: a.value.toString(), strikes: Number(a.strikes), totalScore: Number(a.totalScore) };
        case "Listed": return { ...base, seller: a.seller.toLowerCase(), price: a.price.toString(), value: a.value.toString() };
        case "Unlisted": return base;
        case "Sold": return { ...base, seller: a.seller.toLowerCase(), buyer: a.buyer.toLowerCase(), price: a.price.toString(), fee: a.fee.toString() };
        case "Transfer": return { ...base, from: a.from.toLowerCase(), to: a.to.toLowerCase() };
        case "WagesPaid": return { ...base, billId: a.billId, payer: a.payer.toLowerCase(), total: a.total.toString(), smiths: Number(a.smiths) };
        case "FurnaceChanged": return { ...base, pointsPerHour: Number(a.pointsPerHour) };
        case "MaxPointsChanged": return { ...base, maxPoints: Number(a.maxPoints) };
        default: return base;
    }
}

/** Value the formula gives for `strikes` strikes at one average score, from `value` (wei) */
function formulaValue(value, strikes, avgScore, rate) {
    let v = BigInt(value);
    const score = Math.round(Math.max(0, Math.min(100, avgScore)));
    for (let i = 0; i < strikes; i++) v += strikeIncrease(v, score, rate);
    return v;
}

/**
 * Between each two saves: how many strikes, their average score, the value gained, what the
 * formula says, the chain's cap, and the wages paid on this weapon in that time.
 */
function intervalsOf(saves, wages, rate) {
    return saves.slice(1).map((save, i) => {
        const prev = saves[i];
        const strikes = save.strikes - prev.strikes;
        const avg = strikes > 0 ? (save.totalScore - prev.totalScore) / strikes : 0;
        const gained = BigInt(save.value) - BigInt(prev.value);
        const formula = strikes > 0 ? formulaValue(prev.value, strikes, avg, rate) - BigInt(prev.value) : 0n;
        const cap = maxValue(prev.value, strikes, rate) - BigInt(prev.value);
        const paid = wages.filter((w) => w.at > prev.at && w.at <= save.at).reduce((s, w) => s + BigInt(w.total), 0n);
        return {
            from: prev.at, to: save.at, fromValue: prev.value, toValue: save.value, strikes, avg: Math.round(avg * 10) / 10,
            gained: gained.toString(), formula: formula.toString(), cap: cap.toString(), wagesPaid: paid.toString(),
            // A wage is at most maxShare % of the value its strike added, so more than that means
            // value went missing (a reset) or the bill paid for strikes saved in another period
            isWagesOver: paid > 0n && paid * 100n > (gained > 0n ? gained : 0n) * BigInt(HIRE.maxShare),
            // The chain never saves more than its cap; well under the formula means strikes were
            // played but their value never reached the chain
            isOverCap: gained > cap,
            isUnderFormula: strikes > 0 && formula > 0n && gained * 100n < formula * 99n,
        };
    });
}

/**
 * @returns {Promise<object>} { isOn, events, intervals, wages, settings, totals } or { isOn, error }
 */
async function chainHistory(tokenId, rate) {
    if (!isExplorerOn()) return { isOn: false };
    const chain = getChain();
    const forge = chain.forgeAddress;
    const wages = wagesAddress();
    const id = idTopic(tokenId);
    const byToken = [ "SwordMinted", "StatsSynced", "Listed", "Unlisted", "Sold" ];

    try {
        const queries = [
            ...byToken.map((name) => ({ iface: FORGE_EVENTS, params: { address: forge, topic0: topicOf(FORGE_EVENTS, name), topic1: id, topic0_1_opr: "and" } })),
            { iface: FORGE_EVENTS, params: { address: forge, topic0: topicOf(FORGE_EVENTS, "Transfer"), topic3: id, topic0_3_opr: "and" } },
            { iface: FORGE_EVENTS, params: { address: forge, topic0: topicOf(FORGE_EVENTS, "FurnaceChanged") } },
            { iface: FORGE_EVENTS, params: { address: forge, topic0: topicOf(FORGE_EVENTS, "MaxPointsChanged") } },
            ...(wages ? [ { iface: WAGES_EVENTS, params: { address: wages, topic0: topicOf(WAGES_EVENTS, "WagesPaid"), topic2: id, topic0_2_opr: "and" } } ] : []),
        ];
        const rows = [];
        // One after another: explorer free tiers allow only a few calls a second
        for (const q of queries) {
            const logs = await getLogs(q.params);
            logs.forEach((log) => {
                const ev = decode(q.iface, log);
                if (ev) rows.push(rowOf(log, ev));
            });
        }
        rows.sort((a, b) => a.block - b.block || a.index - b.index);

        const settings = rows.filter((r) => r.kind === "FurnaceChanged" || r.kind === "MaxPointsChanged");
        const events = rows.filter((r) => !settings.includes(r));
        const saves = events.filter((r) => r.kind === "StatsSynced");
        const paid = events.filter((r) => r.kind === "WagesPaid");
        const minted = events.find((r) => r.kind === "SwordMinted") ?? null;
        // Settings that changed after the mint shaped this weapon's growth
        const since = minted?.at ?? 0;
        return {
            isOn: true,
            events,
            intervals: intervalsOf(saves, paid, rate),
            wages: paid,
            settings: settings.filter((r) => r.at >= since),
            totals: {
                saves: saves.length,
                wagesPaid: paid.reduce((s, w) => s + BigInt(w.total), 0n).toString(),
                bills: paid.length,
                sales: events.filter((r) => r.kind === "Sold").length,
                transfers: events.filter((r) => r.kind === "Transfer" && !/^0x0+$/.test(r.from)).length,
            },
        };
    } catch (error) {
        return { isOn: true, error: String(error?.message ?? error).slice(0, 200) };
    }
}

export { chainHistory, isExplorerOn, formulaValue };
