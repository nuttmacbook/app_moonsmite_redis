// Vercel Function: POST /api/dev — developer mode, read-only, for the wallets in VITE_DEV_WALLETS.
//
// The menu in the page only shows for those wallets; this endpoint is what really keeps others
// out: it needs the wallet's sign-in session (the same signed message the game uses), and the
// signed-in wallet must be on the list. Every call, allowed or not, is written to an audit log.
//
// Body { owner, action, ... }   (owner = the developer's own wallet)
//   weapon { tokenId, wallet? } → one weapon's chain record, server record, hire log, wages, bills
//                                 (wallet: the old owner, to see wages owed on a weapon they sold)
//   audit                       → the latest calls to this endpoint: who, when, what, allowed or not
//
// Off (404) until VITE_DEV_WALLETS (or DEV_WALLETS) lists at least one wallet.

import { isAddress } from "ethers";
import { handle, readBody, refuse, send, clientIp } from "./_lib/http.js";
import { requireOwner } from "./_lib/auth.js";
import { cmd } from "./_lib/redis.js";
import { keys } from "./_lib/keys.js";
import { inspectWeapon } from "./_lib/inspect.js";

const AUDIT_KEEP = 500;
const AUDIT_SHOW = 100;

const lower = (a) => String(a ?? "").toLowerCase();

/** Wallets allowed in developer mode, from the server env (comma or space separated) */
const devWallets = () => String(process.env.DEV_WALLETS || process.env.VITE_DEV_WALLETS || "")
    .split(/[\s,]+/).map(lower).filter((a) => isAddress(a));

/** Never lets a failed log write block the answer */
async function audit(entry) {
    try {
        await cmd("LPUSH", keys.devAudit(), JSON.stringify(entry));
        await cmd("LTRIM", keys.devAudit(), 0, AUDIT_KEEP - 1);
    } catch (error) {
        console.error("dev audit", error);
    }
}

async function readAudit() {
    const raws = (await cmd("LRANGE", keys.devAudit(), 0, AUDIT_SHOW - 1)) ?? [];
    return raws.map((raw) => {
        try {
            return JSON.parse(raw);
        } catch {
            return null;
        }
    }).filter(Boolean);
}

const ACTIONS = {
    weapon: (body) => inspectWeapon(body?.tokenId, lower(body?.wallet)),
    audit: () => readAudit(),
};

export default handle(async (req, res) => {
    if (!devWallets().length) refuse("Not found", 404);
    if (req.method !== "POST") return send(res, 405, { error: "Use POST" });

    const body = await readBody(req);
    const action = String(body?.action ?? "");
    const entry = { at: Math.floor(Date.now() / 1000), wallet: lower(body?.owner), ip: clientIp(req), action, tokenId: String(body?.tokenId ?? ""), ok: false };

    let who = "";
    try {
        who = await requireOwner(req, lower(body?.owner));
    } catch (error) {
        await audit({ ...entry, note: "not signed in" });
        throw error;
    }
    if (!devWallets().includes(who)) {
        await audit({ ...entry, wallet: who, note: "not on the list" });
        refuse("Not allowed", 403);
    }
    const run = ACTIONS[action];
    if (!run) refuse("Unknown action");

    try {
        const result = await run(body);
        await audit({ ...entry, wallet: who, ok: true });
        return send(res, 200, { result });
    } catch (error) {
        await audit({ ...entry, wallet: who, note: String(error?.message ?? "error").slice(0, 120) });
        throw error;
    }
});
