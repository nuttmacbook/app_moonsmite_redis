import { CARD, BUTTON, FOCUS, badge, coins, pageTitle } from "./ui";
import { shortAddress, EXPLORER_URL } from "../web3/connect";

// Developer mode: one weapon's whole story from the game server and the chain, to answer support
// questions ("I paid 5 MWLD but my weapon only went 377 → 380"). Read-only. Shown only for the
// wallets in VITE_DEV_WALLETS; the server checks the same list (api/dev.js).

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const big = (v) => {
    try {
        return BigInt(v ?? 0);
    } catch {
        return 0n;
    }
};
const mw = (wei, fixed = 4) => coins(String(wei ?? 0), fixed);
const signed = (wei, fixed = 4) => `${big(wei) >= 0n ? "+" : "−"}${mw(big(wei) >= 0n ? wei : -big(wei), fixed)}`;
const utc = (sec) => (Number(sec) ? `${new Date(Number(sec) * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC` : "—");
const addr = (a) => (a ? `<span class="font-mono" title="${esc(a)}">${esc(shortAddress(a))}</span>` : "—");
const pct = (part, whole) => (big(whole) > 0n ? `${(Number(big(part) * 10000n / big(whole)) / 100).toFixed(2)}%` : "—");
const txLink = (hash) => (hash ? (EXPLORER_URL ? `<a href="${EXPLORER_URL}/tx/${esc(hash)}" target="_blank" rel="noopener" class="font-mono text-amber-300 underline decoration-dotted">${esc(hash.slice(0, 10))}…</a>` : `<span class="font-mono">${esc(hash.slice(0, 10))}…</span>`) : "—");
const cap = (s) => String(s ?? "").replace(/^./, (c) => c.toUpperCase());

const SECTION = `${CARD} p-4 sm:p-5`;
const H2 = "font-display text-[13px] font-semibold uppercase tracking-wider text-amber-50";
const LABEL = "text-[10px] uppercase tracking-wider text-slate-400";
const NOTE = "text-[11px] text-slate-400";
const TH = "px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-wider text-indigo-200 whitespace-nowrap";
const TD = "border-t border-white/10 px-3 py-2 align-top";
const NUM = `${TD} text-right font-mono tabular-nums whitespace-nowrap`;
const STATE_TONE = { current: "good", "signed-save": "good", stale: "bad", none: "idle" };

const sectionHead = (title, note = "") => `<div class="flex flex-wrap items-baseline justify-between gap-2"><p class="${H2}">${title}</p>${note ? `<p class="${NOTE}">${note}</p>` : ""}</div>`;
const table = (minW, head, body, foot = "") => `<div class="mt-3 overflow-x-auto"><table class="w-full ${minW} text-[12px]"><thead><tr>${head}</tr></thead><tbody>${body}</tbody>${foot ? `<tfoot>${foot}</tfoot>` : ""}</table></div>`;
const th = (label, isNum = false) => `<th class="${TH} ${isNum ? "text-right" : ""}">${label}</th>`;
const line = (label, value) => `<div class="flex justify-between gap-3 border-t border-white/10 py-1.5 first:border-t-0"><span class="text-slate-400">${label}</span><span class="text-right font-mono tabular-nums text-slate-100">${value}</span></div>`;

/* ------------------------------------------------------------ checks */

const flagsBox = (flags) => {
    const list = Array.isArray(flags) ? flags : [];
    const isClean = !list.length;
    return /*html*/`
    <section class="${SECTION} ${isClean ? "ring-1 ring-emerald-300/40" : "ring-1 ring-rose-400/50"}">
        <p class="${H2} ${isClean ? "!text-emerald-300" : "!text-rose-300"}">${isClean ? "Checks · nothing unusual" : `Checks · ${list.length} to look at`}</p>
        ${isClean ? "" : /*html*/`<ul class="mt-3 space-y-2 text-[13px] leading-relaxed text-rose-100">
            ${list.map((f) => `<li class="flex gap-2"><span class="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-rose-400 text-[11px] font-bold text-rose-950">!</span><span>${esc(f)}</span></li>`).join("")}
        </ul>`}
    </section>`;
};

/* ------------------------------------------------------------ weapon */

const identityCard = (r) => {
    const chain = r?.chain ?? {};
    return /*html*/`
    <section class="${SECTION} flex gap-4">
        ${r?.item?.image ? `<img src="/items/${esc(r.item.image)}" alt="" class="h-24 w-24 shrink-0 rounded bg-indigo-500/15 object-contain">` : ""}
        <div class="min-w-0 flex-1">
            <p class="${LABEL}">NFT #${esc(r?.tokenId)}</p>
            <p class="font-display text-lg font-semibold text-white">${esc(r?.item?.name ?? "Unknown item")}</p>
            <div class="mt-2 text-[12px]">
                ${line("Owner on chain", addr(r?.chainOwner))}
                ${r?.owner !== r?.chainOwner ? line("Wallet read", addr(r?.owner)) : ""}
                ${line("Mint price", mw(chain.mintPrice, 4))}
                ${line("Owner paid (cost basis)", r?.costBasis === null ? "—" : mw(r?.costBasis, 4))}
                ${line("Seed", esc(chain.seed))}
            </div>
        </div>
    </section>`;
};

const valueCards = (r) => {
    const chain = r?.chain ?? {};
    const server = r?.server;
    const hire = r?.hire ?? {};
    const unsaved = server ? big(server.value) - big(chain.value) : 0n;
    const smithCount = Object.keys(hire.owed ?? {}).length;
    return /*html*/`
    <div class="grid gap-3 sm:grid-cols-3">
        <section class="${SECTION}">
            <p class="${LABEL}">On the chain · last save</p>
            <p class="mt-1 font-mono text-2xl font-semibold tabular-nums text-white">${mw(chain.value)}</p>
            <div class="mt-2 text-[12px]">${line("Strikes", esc(chain.strikes))}${line("Score sum", esc(chain.totalScore))}${line("Points", esc(chain.points))}${line("Furnace min", esc(chain.furnaceMinutes))}${line("Saved", utc(chain.syncedAt))}${line("Listed", big(chain.listPrice) > 0n ? mw(chain.listPrice, 2) : "no")}</div>
        </section>
        <section class="${SECTION}">
            <div class="flex items-center justify-between gap-2"><p class="${LABEL}">On the game server</p>${badge(esc(server?.state ?? "none"), STATE_TONE[server?.state] ?? "idle")}</div>
            <p class="mt-1 font-mono text-2xl font-semibold tabular-nums text-emerald-300">${server ? mw(server.value) : "—"}</p>
            ${server ? `<div class="mt-2 text-[12px]">${line("Not saved yet", signed(unsaved))}${line("Strikes", esc(server.strikes))}${line("Score sum", esc(server.totalScore))}${line("Built on save", utc(server.base?.syncedAt))}${line("Unsaved", `${esc(server.unsaved?.strikes)} strikes · ${esc(server.unsaved?.minutes)} min`)}${line("Signed, not on chain", server.signed ? mw(server.signed.value) : "no")}</div>` : `<p class="mt-2 text-[12px] text-slate-400">No record for this wallet</p>`}
        </section>
        <section class="${SECTION}">
            <p class="${LABEL}">Wages owed now</p>
            <p class="mt-1 font-mono text-2xl font-semibold tabular-nums text-amber-300">${mw(hire.owedTotal)}</p>
            <div class="mt-2 text-[12px]">${line("Smiths owed", smithCount)}${line("Live bill", hire.bill ? `${mw(hire.bill.total)} · ${hire.bill.isPaid ? "paid, not counted" : "unpaid"}` : "none")}${hire.bill ? line("Bill ends", utc(hire.bill.deadline)) : ""}${line("Bills paid (wallet)", esc(hire.paid?.count ?? 0))}${line("Paid total (wallet)", mw(hire.paid?.total))}${line("Paid on chain (this NFT)", r?.history?.totals ? mw(r.history.totals.wagesPaid) : "—")}</div>
        </section>
    </div>`;
};

const sinceAndPoints = (r) => {
    const s = r?.sinceSave;
    const p = r?.points;
    const diff = s && big(s.formula) > 0n ? Number((big(s.gained) - big(s.formula)) * 10000n / big(s.formula)) / 100 : null;
    return /*html*/`
    <div class="grid gap-3 sm:grid-cols-2">
        <section class="${SECTION}">
            ${sectionHead("Since the last save")}
            ${s ? `<div class="mt-2 text-[12px]">${line("Value at the save", mw(s.from))}${line("Strikes since", s.strikes)}${line("Average score", s.avg)}${line("Value gained", signed(s.gained))}${line("Formula says (at avg score)", signed(s.formula))}${line("Difference", diff === null ? "—" : `${diff >= 0 ? "+" : ""}${diff.toFixed(2)}%`)}${line("Chain cap for these strikes", signed(s.cap))}</div><p class="${NOTE} mt-2">The formula is run at the average score, so ±0.5% is normal.</p>` : `<p class="mt-2 text-[12px] text-slate-400">No record</p>`}
        </section>
        <section class="${SECTION}">
            ${sectionHead("Points and furnace")}
            ${p ? `<div class="mt-2 text-[12px]">${line("Points earned (all time)", p.earned)}${line("Used by strikes", p.used)}${line("Left now", `${p.left} / ${p.max}`)}${line("Points on chain", p.chainPoints)}${line("Furnace minutes server / chain", `${p.furnaceMinutes} / ${p.chainFurnaceMinutes}`)}${line("Furnace", p.furnace ? `slot ${p.furnace.slot + 1} · since ${utc(p.furnace.startedAt)}` : "cold")}${p.furnace ? line("Points so far · full at", `${p.furnace.pointsSoFar} · ${utc(p.furnace.endsAt)}`) : ""}${line("Rate", `${p.rate?.pointsPerHour} pts/h · ${p.rate?.strikesPerMonth} strikes/month`)}</div>` : `<p class="mt-2 text-[12px] text-slate-400">No record</p>`}
        </section>
    </div>`;
};

/* ----------------------------------------------------------- strikes */

const strikesTable = (r) => {
    const rows = r?.strikes?.rows ?? [];
    const share = r?.hire?.rent?.share;
    const body = rows.map((x) => {
        const isBreak = !x.isFormulaOk && x.isLinked;
        return `<tr class="${isBreak ? "bg-rose-500/15" : !x.isLinked ? "opacity-60" : ""}">
            <td class="${NUM}">#${esc(x.n)}</td><td class="${TD} font-mono whitespace-nowrap">${utc(x.at)}</td>
            <td class="${TD}">${x.by === "owner" ? badge("owner", "listed") : addr(x.who)}</td>
            <td class="${TD} whitespace-nowrap">${esc(cap(x.game))} · ${esc(x.difficulty)}</td>
            <td class="${NUM}">${esc(x.score)}</td>
            <td class="${NUM}">${mw(x.before)}</td><td class="${NUM}">${mw(x.after)}</td>
            <td class="${NUM} text-emerald-300">+${mw(x.added, 6)}</td>
            <td class="${TD}">${x.isFormulaOk ? badge("exact", "good") : badge(`expected +${mw(x.expected, 6)}`, "bad")}</td>
            <td class="${NUM} text-amber-300">${x.by === "smith" ? mw(x.wage, 6) : "—"}</td>
            <td class="${NUM}">${x.by === "smith" ? pct(x.wage, x.added) : "—"}</td>
        </tr>`;
    }).join("");
    const hired = rows.filter((x) => x.by === "smith");
    const sum = (list, k) => list.reduce((s, x) => s + big(x[k]), 0n);
    return /*html*/`
    <section class="${SECTION}">
        ${sectionHead("Strikes one by one", `newest first · ${rows.length} kept by the server${share ? ` · job share ${esc(share)}%` : ""}`)}
        ${rows.length ? table("min-w-[1060px]",
            th("#", true) + th("Time") + th("By") + th("Game · level") + th("Score", true) + th("Before", true) + th("After", true) + th("Added", true) + th("Formula") + th("Wage", true) + th("Wage %", true),
            body,
            `<tr><td class="${TD} font-semibold text-amber-100" colspan="7">Total · ${rows.length} strikes (${hired.length} by smiths)</td><td class="${NUM} font-semibold text-amber-100">+${mw(sum(rows, "added"), 6)}</td><td class="${TD}"></td><td class="${NUM} font-semibold text-amber-100">${mw(sum(hired, "wage"), 6)}</td><td class="${NUM} font-semibold text-amber-100">${pct(sum(hired, "wage"), sum(hired, "added"))}</td></tr>`)
        : `<p class="mt-2 text-[13px] text-slate-400">No strikes kept for this weapon.</p>`}
        <p class="${NOTE} mt-2">Before and After are rebuilt back from the server's value. "Exact" means the growth formula gives exactly that increase from the value before; the first row that is not marks where strikes are missing from the logs or the record was reset (rows under it are greyed). Owner strikes come from the wallet's last 20 strikes on any weapon, smith strikes from this weapon's last 20 hired strikes.</p>
    </section>`;
};

/* --------------------------------------------------------------- hire */

const jobCard = (r) => {
    const rent = r?.hire?.rent;
    return /*html*/`
    <section class="${SECTION}">
        ${sectionHead("Hire job now")}
        <div class="mt-2 text-[12px]">${rent
            ? `${line("On the board since", utc(rent.openedAt))}${line("Smith share", `${esc(rent.share)}%`)}${line("License needed", `${esc(rent.minScore)}+`)}${line("Smith on it", rent.isBusy ? addr(rent.lock?.smith) : "none")}${rent.isBusy ? line("On it since · last strike", `${utc(rent.lock?.since)} · ${utc(rent.lock?.lastAt)}`) : ""}${line("Closing", rent.closing ? "yes, after this smith" : "no")}`
            : line("On the hire board", "no")}</div>
    </section>`;
};

const smithTable = (r) => {
    const owed = r?.hire?.owed ?? {};
    const rows = Object.entries(r?.smiths ?? {});
    return /*html*/`
    <section class="${SECTION}">
        ${sectionHead("Smiths · does each wage match?")}
        ${rows.length ? table("min-w-[760px]",
            th("Smith") + th("Strikes owed", true) + th("Owed since") + th("Owed by owner", true) + th("Waiting on smith page", true) + th("Match") + th("License", true) + th("Smith's job now"),
            rows.map(([ smith, s ]) => {
                const a = big(owed[smith]?.wei);
                const b = big(s?.pending?.wei);
                return `<tr><td class="${TD}">${addr(smith)}</td><td class="${NUM}">${esc(owed[smith]?.strikes ?? 0)}</td><td class="${TD} font-mono whitespace-nowrap">${utc(owed[smith]?.since)}</td><td class="${NUM}">${mw(a)}</td><td class="${NUM}">${mw(b)}</td><td class="${TD}">${a === b ? badge("match", "good") : badge("differs", "bad")}</td><td class="${NUM}">${esc(s?.license?.best ?? "—")}</td><td class="${TD}">${s?.job ? `#${esc(s.job.tokenId)}` : "—"}</td></tr>`;
            }).join(""))
        : `<p class="mt-2 text-[13px] text-slate-400">No smiths owed on this weapon.</p>`}
    </section>`;
};

/* ------------------------------------------------------------ history */

const EVENT_TEXT = {
    SwordMinted: (e) => [ "Minted", `round ${e.round}, slot ${e.slot} · paid ${mw(e.price)} · by ${addr(e.buyer)}` ],
    StatsSynced: (e) => [ "Saved", `${e.strikes} strikes · score sum ${e.totalScore}` ],
    Listed: (e) => [ "Listed", `price ${mw(e.price)} · by ${addr(e.seller)}` ],
    Unlisted: () => [ "Listing cancelled", "" ],
    Sold: (e) => [ "Sold", `${mw(e.price)} · fee ${mw(e.fee)} · ${addr(e.seller)} → ${addr(e.buyer)}` ],
    Transfer: (e) => [ /^0x0+$/.test(e.from) ? "Created" : "Transferred", `${addr(e.from)} → ${addr(e.to)}` ],
    WagesPaid: (e) => [ "Wages paid", `${mw(e.total)} to ${e.smiths} smith${e.smiths === 1 ? "" : "s"} · by ${addr(e.payer)} · bill ${esc(String(e.billId).slice(0, 10))}…` ],
};

const historySection = (r) => {
    const h = r?.history;
    if (!h?.isOn) return `<section class="${SECTION}">${sectionHead("Chain history")}<p class="mt-2 text-[13px] text-slate-300">Set <span class="font-mono">EXPLORER_API_URL</span> and <span class="font-mono">EXPLORER_API_KEY</span> on the server to load the mint, every save, listings, sales, transfers and wages paid from the chain.</p></section>`;
    if (h.error) return `<section class="${SECTION}">${sectionHead("Chain history")}<p class="mt-2 text-[13px] text-rose-300">${esc(h.error)}</p></section>`;
    const t = h.totals ?? {};
    let lastValue = null;
    const events = (h.events ?? []).map((e) => {
        const [ title, detail ] = (EVENT_TEXT[e.kind] ?? (() => [ e.kind, "" ]))(e);
        const value = e.value ?? null;
        const change = value !== null && lastValue !== null ? signed(big(value) - big(lastValue)) : "—";
        if (e.kind === "StatsSynced") lastValue = value;
        return `<tr class="${e.kind === "WagesPaid" ? "bg-amber-300/5" : ""}"><td class="${TD} font-mono whitespace-nowrap">${utc(e.at)}</td><td class="${TD} whitespace-nowrap">${title}</td><td class="${TD}">${detail}</td><td class="${NUM}">${value !== null ? mw(value) : "—"}</td><td class="${NUM}">${e.kind === "StatsSynced" ? change : "—"}</td><td class="${TD}">${txLink(e.tx)}</td></tr>`;
    }).join("");
    const intervals = (h.intervals ?? []).map((x) => `<tr class="${x.isWagesOver || x.isOverCap || x.isUnderFormula ? "bg-rose-500/15" : ""}">
        <td class="${TD} font-mono whitespace-nowrap">${utc(x.from)} →<br>${utc(x.to)}</td><td class="${NUM}">${mw(x.fromValue)} → ${mw(x.toValue)}</td>
        <td class="${NUM}">${x.strikes}</td><td class="${NUM}">${x.avg}</td><td class="${NUM} text-emerald-300">${signed(x.gained)}</td>
        <td class="${NUM}">${signed(x.formula)}</td><td class="${NUM}">${signed(x.cap)}</td>
        <td class="${NUM} text-amber-300">${mw(x.wagesPaid)}</td><td class="${NUM}">${pct(x.wagesPaid, x.gained)}</td>
        <td class="${TD}">${x.isWagesOver ? badge("wages > 80%", "bad") : x.isOverCap ? badge("over cap", "bad") : x.isUnderFormula ? badge("under formula", "bad") : badge("ok", "good")}</td></tr>`).join("");
    const settings = (h.settings ?? []).map((s) => `<li>${utc(s.at)} · ${s.kind === "FurnaceChanged" ? `furnace set to ${s.pointsPerHour} points/hour` : `max points set to ${s.maxPoints}`} · ${txLink(s.tx)}</li>`).join("");
    return /*html*/`
    <section class="${SECTION}">
        ${sectionHead("Chain history", `${t.saves ?? 0} saves · ${t.bills ?? 0} wages bills (${mw(t.wagesPaid)}) · ${t.sales ?? 0} sales · ${t.transfers ?? 0} transfers`)}
        ${table("min-w-[900px]", th("Time") + th("Event") + th("Detail") + th("Value", true) + th("Change", true) + th("Tx"), events || `<tr><td class="${TD}" colspan="6">No events found.</td></tr>`)}
    </section>
    <section class="${SECTION}">
        ${sectionHead("Between saves · value gained vs wages paid", "a wage is at most 80% of the value its strike added")}
        ${intervals ? table("min-w-[1060px]", th("Period") + th("Value", true) + th("Strikes", true) + th("Avg score", true) + th("Gained", true) + th("Formula", true) + th("Chain cap", true) + th("Wages paid", true) + th("Wages / gained", true) + th("Check"), intervals) : `<p class="mt-2 text-[13px] text-slate-400">Fewer than two saves on the chain.</p>`}
        <p class="${NOTE} mt-2">Wages are counted in the period their payment landed. A bill paid after the save that holds its strikes shows up one period later.</p>
    </section>
    <section class="${SECTION}">
        ${sectionHead("Game settings changed since the mint")}
        ${settings ? `<ul class="mt-2 space-y-1 text-[12px] text-slate-300">${settings}</ul>` : `<p class="mt-2 text-[13px] text-slate-400">None: the growth rate has not changed since this weapon was minted.</p>`}
    </section>`;
};

/* ------------------------------------------------------------ audit */

const auditTable = (list) => /*html*/`
    <section class="${SECTION}">
        ${sectionHead("Who used developer mode", "newest first")}
        ${table("min-w-[640px]", th("Time") + th("Wallet") + th("IP") + th("Action") + th("NFT") + th("Result"),
            (list ?? []).map((x) => `<tr><td class="${TD} font-mono whitespace-nowrap">${utc(x.at)}</td><td class="${TD}">${addr(x.wallet)}</td><td class="${TD} font-mono">${esc(x.ip)}</td><td class="${TD}">${esc(x.action)}</td><td class="${TD} font-mono">${x.tokenId ? `#${esc(x.tokenId)}` : "—"}</td><td class="${TD}">${x.ok ? badge("allowed", "good") : badge(esc(x.note || "refused"), "bad")}</td></tr>`).join("") || `<tr><td class="${TD}" colspan="6">No calls yet.</td></tr>`)}
    </section>`;

/**
 * @param {object} view  { tokenId, wallet, isLoading, error, result, audit }
 */
const devPanel = (view = {}) => {
    const r = view.result;
    const input = `w-full bg-indigo-950/80 px-3 py-2.5 font-mono text-[16px] text-white ring-1 ring-inset ring-white/15 ${FOCUS}`;
    return /*html*/`
    <div class="space-y-4">
        <div class="flex flex-wrap items-end justify-between gap-3">
            ${pageTitle("Developer mode · read-only", "Weapon history", "Everything the chain and the game server know about one weapon: every strike kept, every save, wages owed and paid. Nothing here changes game data.")}
            <button type="button" onclick="loadDevAudit()" class="${BUTTON.ghost}">Who used this</button>
        </div>
        <form onsubmit="loadDevWeapon(event)" class="${SECTION} flex flex-wrap items-end gap-3">
            <label class="flex min-w-[8rem] flex-1 flex-col gap-1 text-[11px] text-indigo-200 sm:max-w-[10rem]">Token ID
                <input name="tokenId" inputmode="numeric" required value="${esc(view.tokenId ?? "")}" class="${input}"></label>
            <label class="flex min-w-[14rem] flex-[3] flex-col gap-1 text-[11px] text-indigo-200">Owner wallet (optional: the old owner, for a weapon sold or sent)
                <input name="wallet" value="${esc(view.wallet ?? "")}" placeholder="0x…" class="${input}"></label>
            <button type="submit" class="${BUTTON.primary}" ${view.isLoading ? "disabled" : ""}>${view.isLoading ? "Loading…" : "Load"}</button>
        </form>
        ${view.error ? `<p class="${SECTION} text-[13px] text-rose-300">${esc(view.error)}</p>` : ""}
        ${view.audit ? auditTable(view.audit) : ""}
        ${r ? /*html*/`
            <p class="text-[12px] text-slate-400">Read ${utc(r.now)} (chain time)</p>
            ${flagsBox(r.flags)}
            <div class="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">${identityCard(r)}${jobCard(r)}</div>
            ${valueCards(r)}
            ${sinceAndPoints(r)}
            ${strikesTable(r)}
            ${smithTable(r)}
            ${historySection(r)}
        ` : ""}
    </div>`;
};

export { devPanel };
