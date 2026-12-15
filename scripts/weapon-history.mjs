#!/usr/bin/env node
// Admin tool, read-only: prints one weapon's history from the live site, to check a support case.
// Runs on the admin's computer and talks to /api/admin (Node 18+, no packages).
//
//   ADMIN_KEY=... node scripts/weapon-history.mjs https://your-site.app <tokenId> [owner] [--json]
//
// owner: the wallet whose game data to read. Leave it out for the weapon's owner on the chain;
// pass the old owner to see wages still owed on a weapon they sold or sent.
// --json also saves the full answer to backups/weapon-<tokenId>-<time>.json.

import { mkdir, writeFile } from "node:fs/promises";

const args = process.argv.slice(2);
const isJson = args.includes("--json");
const [ site, tokenId, owner ] = args.filter((a) => a !== "--json");
const KEY = process.env.ADMIN_KEY;

if (!site || !tokenId || !KEY) {
    console.error("Usage: ADMIN_KEY=... node scripts/weapon-history.mjs https://your-site.app <tokenId> [owner] [--json]");
    process.exit(1);
}

const E = 10n ** 18n;
const coins = (wei) => {
    const v = BigInt(wei ?? 0);
    const sign = v < 0n ? "-" : "";
    const a = v < 0n ? -v : v;
    return `${sign}${a / E}.${(a % E).toString().padStart(18, "0").slice(0, 6)}`;
};
const when = (sec) => (Number(sec) ? `${new Date(Number(sec) * 1000).toISOString().replace("T", " ").slice(0, 19)} UTC` : "-");
const line = (label, value) => console.log(`  ${label.padEnd(22)} ${value}`);

const res = await fetch(new URL("/api/admin", site), {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${KEY}` },
    body: JSON.stringify({ action: "weapon", tokenId, owner }),
});
const r = await res.json().catch(() => ({}));
if (!res.ok) {
    console.error(`weapon: ${res.status} ${r?.error ?? ""}`);
    process.exit(1);
}

console.log(`\nNFT #${r.tokenId}   wallet ${r.owner}   (chain owner ${r.chainOwner || "-"})   read at ${when(r.now)}`);

console.log("\nOn the chain (last save)");
line("value", `${coins(r.chain?.value)} MWLD`);
line("strikes / points", `${r.chain?.strikes} / ${r.chain?.points}`);
line("saved at", when(r.chain?.syncedAt));
line("listed for", BigInt(r.chain?.listPrice ?? 0) > 0n ? `${coins(r.chain.listPrice)} MWLD` : "not listed");

console.log("\nOn the game server");
if (!r.server) console.log("  no record for this wallet");
else {
    line("state", r.server.state);
    line("value", `${coins(r.server.value)} MWLD   (${coins(BigInt(r.server.value) - BigInt(r.chain?.value ?? 0))} not saved yet)`);
    line("strikes / points", `${r.server.strikes} / ${r.server.points}`);
    line("built on save at", when(r.server.base?.syncedAt));
    line("unsaved", `${r.server.unsaved?.strikes} strikes, ${r.server.unsaved?.minutes} furnace minutes`);
}

const h = r.hire ?? {};
console.log("\nHire");
line("on the board", h.rent ? `share ${h.rent.share}%, license ${h.rent.minScore}+, opened ${when(h.rent.openedAt)}${h.rent.closing ? ", closing" : ""}` : "no");
line("smith on it", h.rent?.isBusy ? h.rent.lock.smith : "-");
line("wages owed now", `${coins(h.owedTotal)} MWLD`);
Object.entries(h.owed ?? {}).forEach(([ smith, x ]) => line(`  ${smith.slice(0, 10)}…`, `${coins(x.wei)} MWLD, ${x.strikes} strikes since ${when(x.since)}`));
line("live bill", h.bill ? `${coins(h.bill.total)} MWLD, ${h.bill.isPaid ? "PAID on chain" : "unpaid"}, ends ${when(h.bill.deadline)}, id ${h.bill.billId}` : "-");
line("bills paid (wallet)", `${h.paid?.count ?? 0}, total ${coins(h.paid?.total)} MWLD`);

console.log(`\nHire log (newest first, last ${h.log?.length ?? 0})`);
console.log("  time                     smith        score   value added      wage        wage/added");
(h.log ?? []).forEach((x) => {
    const pct = BigInt(x.added ?? 0) > 0n ? `${(Number(BigInt(x.wage) * 10000n / BigInt(x.added)) / 100).toFixed(2)}%` : "-";
    console.log(`  ${when(x.at).padEnd(24)} ${String(x.smith).slice(0, 10)}…  ${String(x.score).padStart(5)}   ${coins(x.added).padStart(12)}   ${coins(x.wage).padStart(10)}   ${pct.padStart(8)}`);
});
const t = h.logTotals ?? {};
line("log totals", `${t.strikes} strikes, added ${coins(t.added)} MWLD, wages ${coins(t.wage)} MWLD`);

console.log("\nSmiths' side");
Object.entries(r.smiths ?? {}).forEach(([ smith, s ]) => line(smith, `waiting ${coins(s.pending?.wei)} MWLD, license ${s.license?.best ?? "-"}, job ${s.job ? `#${s.job.tokenId}` : "-"}`));

console.log("\nChecks");
if (!r.flags?.length) console.log("  nothing unusual");
r.flags?.forEach((f) => console.log(`  ! ${f}`));

if (isJson) {
    await mkdir("backups", { recursive: true });
    const file = `backups/weapon-${r.tokenId}-${Date.now()}.json`;
    await writeFile(file, JSON.stringify(r, null, 2));
    console.log(`\nSaved ${file}`);
}
console.log("");
