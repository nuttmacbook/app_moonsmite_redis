import { postAs } from "./session";

// Developer mode, the phone's side. The menu shows only for the wallets in VITE_DEV_WALLETS;
// the server (api/dev.js) checks the signed-in wallet against the same list, so hiding the menu
// is for tidiness, not the lock.

const lower = (a) => String(a ?? "").toLowerCase();

const DEV_WALLETS = String(import.meta.env.VITE_DEV_WALLETS ?? "")
    .split(/[\s,]+/).map(lower).filter((a) => /^0x[0-9a-f]{40}$/.test(a));

const isDevWallet = (address) => Boolean(address) && DEV_WALLETS.includes(lower(address));

const devAct = async (account, action, body = {}) => (await postAs(lower(account), "/api/dev", { action, ...body })).result;

/** Everything the server and the chain know about one weapon (api/_lib/inspect.js) */
const loadWeapon = (account, tokenId, wallet = "") => devAct(account, "weapon", { tokenId: String(tokenId), wallet: lower(wallet) });

/** The latest calls to developer mode: who, when, what, allowed or not */
const loadAudit = (account) => devAct(account, "audit");

export { isDevWallet, loadWeapon, loadAudit };
