import "./main.css";
import { box, getRpc, disconnectWallet } from "./web3/connect";
import { Forge } from "./web3/contracts/contract_forge";
import { Coin } from "./web3/contracts/contract_coin";
import { Wages } from "./web3/contracts/contract_wages";
import { payWages } from "./web3/intereacts/payWages";
import { claimWages } from "./web3/intereacts/claimWages";
import * as hire from "./game/hire";
import { HIRE } from "./game/rules";
import { mintSword } from "./web3/intereacts/mintSword";
import { buyListed } from "./web3/intereacts/buyListed";
import { listSword } from "./web3/intereacts/listSword";
import { cancelListing } from "./web3/intereacts/cancelListing";
import { multicall } from "./web3/multicall";
import { queryMarket, marketUpdatedAt, dropListing } from "./game/market";
import { signUpload, signUploads } from "./game/signer";
import * as forge from "./game/forge";
import { ensureSession } from "./game/session";
import { sendSword } from "./web3/intereacts/sendSword";
import { saveAll } from "./web3/intereacts/saveAll";
import { claimReferral } from "./web3/intereacts/claimReferral";
import { header, bottomNav } from "./componants/header";
import { mint } from "./componants/mint";
import { marketplace, marketResults } from "./componants/marketplace";
import { armory, selectedForSave } from "./componants/armory";
import { profile } from "./componants/profile";
import { smith, jobsResults } from "./componants/smith";
import { itemName } from "./componants/itemArt";
import { footer } from "./componants/footer";
import { notify } from "./componants/txModal";
import { askReferrer } from "./componants/referralSheet";
import { showGame, showScoring, showResult, showPracticeResult, showHireResult, showExamResult, hideStrike } from "./componants/strikeModal";
import { formatDuration } from "./componants/ui";
import { sound } from "./componants/sound";
import { devPanel } from "./componants/devPanel";
import { isDevWallet, loadWeapon, loadAudit } from "./game/dev";

const REF_KEY = "forge-ref";
const PAGE_SIZE = 20;

let tab = "mint";
let data = {};
let marketQuery = { sort: "newest" };
let marketState = { items: [], total: 0, page: 1, pages: 1, isLoading: true, lookup: null };
let isRefreshingShelf = false;
let marketFresh = false;
let refreshing = null;
let isRefreshQueued = false;
let isMoving = false;
let isOfflineShown = false;
// Smith jobs are on once the Wages contract address is set (VITE_WAGES_ADDRESS)
const isHireOn = Boolean(Wages.address);
let jobsView = { items: [], filter: "mine", isLoading: true, now: 0 };
let cancelExamRound = null;
// Developer mode (wallets in VITE_DEV_WALLETS only; the server checks the same list)
let devView = { tokenId: "", wallet: "", isLoading: false, error: "", result: null, audit: null };

/* -------------------------------------------------------------- data */

async function getContractData(wallet) {
    const isConnected = Boolean(wallet?.address);
    const account = wallet?.address ?? box.ZERO;

    // Every read in one RPC request (Multicall3), plus the block time to settle the furnaces with
    const calls = [
        { contract: Forge, method: "getDappInfo" },
        { contract: Forge, method: "getShelf" },
        { contract: Forge, method: "furnaceRate" },
        ...(isConnected ? [
            { contract: Forge, method: "getUserInfo", args: [ account ] },
            { contract: Forge, method: "getAccount", args: [ account ] },
            { contract: Coin, method: "balanceOf", args: [ account ] },
            { contract: Forge, method: "referralPool" },
            { contract: Forge, method: "getGuild", args: [ account ] },
            // Smith wages paid in and claimed (Wages contract); last, so the reads above keep their places
            ...(isHireOn ? [ { contract: Wages, method: "getSmithInfo", args: [ account ] } ] : []),
        ] : []),
    ];
    const { results, now } = await multicall(calls);
    const [ getDappInfo, getShelf, furnaceRate, getUserInfo = [ [], [] ], getAccount = null, balance = "0", referralPool = "0", getGuild = null, wagesInfo = null ] = results;

    // Swords, furnaces and progress come from the game server, settled on this chain snapshot
    const ids = Array.from(getUserInfo?.[0] ?? [], String);
    const chainSwords = Array.from(getUserInfo?.[1] ?? []);
    // Furnace speed is set on-chain by the owner; the rules follow it
    const rate = { pointsPerHour: Number(furnaceRate?.[0] ?? 3), maxPoints: Number(furnaceRate?.[2] ?? 1000) };
    const [ game, smithPage ] = await Promise.all([
        forge.loadState(isConnected ? account : "", ids, chainSwords, Number(getAccount?.[0]?.furnaces ?? 3), rate, now),
        isHireOn && isConnected ? hire.loadSmith(account) : null,
    ]);
    // Game server down: the page still works from the chain; say why progress is missing, once
    if (game.offline && !isOfflineShown) {
        isOfflineShown = true;
        notify.error(new Error(`${game.offline} Your weapons show their last saved progress until it is back.`));
    }
    if (!game.offline) isOfflineShown = false;
    const playerId = String(getAccount?.[0]?.id ?? "0");

    return {
        wallet,
        account: isConnected ? account : "",
        dappInfo: getDappInfo,
        shelf: getShelf,
        userInfo: getUserInfo,
        accountInfo: getAccount,
        balance,
        referralPool,
        // Marketplace tax in basis points, set by the owner with setFeeBps
        feeBps: Number(getDappInfo?.[6] ?? 50),
        guild: getGuild,
        game,
        isHireOn,
        smith: smithPage,
        wagesInfo,
        profile: isConnected ? { stats: forge.getStats() } : null,
        playerId,
        // Short invite link by player id
        refLink: isConnected && playerId !== "0" ? `${location.origin}${location.pathname}?ref=${playerId}` : "",
        storedRef: readStoredRef(),
        fetchedAt: Date.now() / 1000,
    };
}

/* ------------------------------------------------------------- paint */

function paint(next) {
    const app = document.querySelector("#app");
    if (!app) return;

    // Developer mode is only drawn for a developer wallet; anyone else lands back on Mint
    const isDev = isDevWallet(next?.account);
    if (tab === "dev" && !isDev) tab = "mint";

    const panel = (id, html) => /*html*/`
        <div data-tab-panel="${id}" class="${id === tab ? "" : "hidden"}" role="tabpanel">${html}</div>
    `;

    app.innerHTML = /*html*/`
        ${header({ ...next, tab })}
        <main class="mx-auto w-full max-w-6xl px-4 pt-5 sm:px-6 sm:pt-8">
            ${panel("mint", mint(next) + footer(next))}
            ${panel("market", marketplace(next, marketQuery, marketState))}
            ${panel("armory", armory(next))}
            ${isHireOn ? panel("smith", smith(next, jobsView)) : ""}
            ${panel("profile", profile(next))}
            ${isDev ? panel("dev", devPanel(devView)) : ""}
        </main>
        <div class="h-28 sm:h-12" aria-hidden="true"></div>
        ${bottomNav({ tab, isHireOn })}
    `;
    tick();
}

/**
 * Reads the chain and the game server and repaints. Calls that land while one is running share
 * it, plus one more read after it (so nothing that changed meanwhile is missed).
 */
async function refresh() {
    if (refreshing) {
        isRefreshQueued = true;
        return refreshing;
    }
    refreshing = (async () => {
        do {
            isRefreshQueued = false;
            try {
                data = await getContractData(await box.getCurrentState());
                paint(data);
            } catch (err) {
                console.error(err);
                notify.error(err);
            }
        } while (isRefreshQueued);
    })().finally(() => (refreshing = null));
    await refreshing;
    moveLocalProgress();
}

/** A game-server change answers with the new armory state: redraw it without reading the chain */
function applyGame(out) {
    if (!out?.game) return;
    data = { ...data, game: { ...out.game, hire: out.hire ?? data?.game?.hire ?? null }, profile: data?.account ? { stats: out.stats ?? forge.getStats() } : null, fetchedAt: Date.now() / 1000 };
    paint(data);
}

/**
 * Progress this phone kept before the game server existed moves there once. It needs a wallet
 * signature (the daily sign-in), so it only runs when there is something to move.
 */
async function moveLocalProgress() {
    const ids = Array.from(data?.userInfo?.[0] ?? [], String);
    if (isMoving || !data?.account || data?.game?.offline || !forge.hasLocalProgress(data.account, ids)) return;
    isMoving = true;
    try {
        await ensureSession(data.account.toLowerCase());
        notify.pending({ stage: "moving" });
        const out = await forge.importLocal(data.account, ids);
        notify.success({
            title: "Progress moved",
            desc: out?.imported?.length
                ? `${out.imported.length} weapon${out.imported.length === 1 ? "" : "s"} now play the same on every device.`
                : "Nothing new to move: the game already had it.",
        });
        await refresh();
    } catch (err) {
        console.error(err);
        notify.error(err);
    } finally {
        isMoving = false;
    }
}

/** Live clocks without repainting: furnaces and the shelf countdown run between server reads */
function tick() {
    const serverNow = Number(data?.game?.now ?? 0) + (Date.now() / 1000 - Number(data?.fetchedAt ?? Date.now() / 1000));

    const clock = document.querySelector("[data-clock]");
    if (clock && serverNow) clock.textContent = new Date(serverNow * 1000).toISOString().slice(0, 16).replace("T", " ") + " UTC";

    document.querySelectorAll("[data-market-age]").forEach((el) => {
        const at = Number(el.dataset.at ?? 0);
        const mins = Math.floor((Date.now() - at) / 60000);
        el.textContent = at ? (mins < 1 ? "Updated just now" : `Updated ${mins}m ago`) : "";
    });

    document.querySelectorAll("[data-countdown]").forEach((el) => {
        const left = Math.max(0, Number(el.dataset.target ?? 0) - serverNow);
        const h = Math.floor(left / 3600);
        const m = Math.floor((left % 3600) / 60);
        const s = Math.floor(left % 60);
        el.textContent = `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;

        // New day: fetch the new shelf once
        if (left <= 0 && Number(el.dataset.target) > 0 && !isRefreshingShelf) {
            isRefreshingShelf = true;
            refresh().finally(() => (isRefreshingShelf = false));
        }
    });

    document.querySelectorAll("[data-furnace-elapsed], [data-furnace-points], [data-furnace-bar]").forEach((el) => {
        const cap = Number(el.dataset.cap ?? 86400);
        const heated = Math.max(0, Math.min(serverNow - Number(el.dataset.started ?? serverNow), cap));

        if (el.hasAttribute("data-furnace-elapsed")) el.textContent = formatDuration(heated);
        if (el.hasAttribute("data-furnace-points")) {
            const pph = Number(el.dataset.pph ?? 3);
            const total = Math.min(Number(el.dataset.max ?? 1000), Number(el.dataset.earned ?? 0) + Math.floor(heated * pph / 3600) - Number(el.dataset.strikes ?? 0));
            el.textContent = String(Math.max(0, total));
        }
        if (el.hasAttribute("data-furnace-bar")) {
            el.style.width = `${(heated / cap) * 100}%`;
            const slot = el.closest("[data-furnace-slot]");
            const isFull = heated >= cap;
            slot?.querySelector("[data-furnace-full]")?.classList.toggle("hidden", !isFull);
            slot?.querySelector("[data-furnace-note]")?.classList.toggle("hidden", isFull);
        }
    });
}

setInterval(tick, 1000);

/* ------------------------------------------------------------- smith */

const renderJobs = () => {
    const el = document.querySelector("[data-jobs-results]");
    if (el) el.innerHTML = jobsResults(jobsView, data);
    tick();
};

/** The hire board is one shared copy on the server; the page asks for it when the tab opens */
async function loadJobs() {
    if (!isHireOn) return;
    jobsView = { ...jobsView, isLoading: !jobsView.items.length };
    renderJobs();
    try {
        const out = await hire.loadJobs();
        jobsView = { ...jobsView, items: out?.items ?? [], now: Number(out?.now ?? 0), isLoading: false };
    } catch (err) {
        console.error(err);
        jobsView = { ...jobsView, isLoading: false };
        notify.error(err);
    }
    repaintSmith();
}

/** Redraws the Smith tab only (license, job, wages and board) */
function repaintSmith() {
    const el = document.querySelector('[data-tab-panel="smith"]');
    if (el) el.innerHTML = smith(data, jobsView);
    tick();
}

/** A smith action answers with the smith's new page */
function applySmith(page) {
    if (!page) return;
    data = { ...data, smith: page };
    repaintSmith();
}

/* ------------------------------------------------------------ market */

const renderMarket = () => {
    const el = document.querySelector("[data-market-results]");
    if (el) el.innerHTML = marketResults(marketState, data?.account);
};

/** Server does the filtering and paging; the page only ever holds what was loaded */
async function loadMarket({ isAppend = false } = {}) {
    const page = isAppend ? marketState.page + 1 : 1;
    marketState = isAppend
        ? { ...marketState, isLoading: true }
        : { items: [], total: 0, page: 1, pages: 1, isLoading: true, lookup: null };
    renderMarket();

    try {
        const res = await queryMarket({ ...marketQuery, page, pageSize: PAGE_SIZE, isFresh: marketFresh });
        marketFresh = false;
        marketState = {
            items: isAppend ? [ ...marketState.items, ...(res?.items ?? []) ] : res?.items ?? [],
            total: Number(res?.total ?? 0),
            page: Number(res?.page ?? page),
            pages: Number(res?.pages ?? 1),
            isLoading: false,
            lookup: null,
            updatedAt: marketUpdatedAt(),
        };
        // Id search with no listing: say who owns it, for deals agreed outside the app
        if (!marketState.total && marketQuery.q) {
            try {
                marketState.lookup = await lookupSword(marketQuery.q);
            } catch (err) {
                marketState.lookup = { error: err?.message };
            }
        }
    } catch (err) {
        console.error(err);
        marketState = { ...marketState, isLoading: false };
        notify.error(err);
    }
    renderMarket();
}

/** Any sword by NFT id, straight from the contract, for deals agreed outside the app */
async function lookupSword(text) {
    const id = String(text ?? "").replace(/[^0-9]/g, "");
    if (!id) throw new Error("Enter an NFT id.");
    const engine = box.createWeb3Contract(Forge, getRpc());
    const [ sword, owner ] = (await engine.methods.getSword(id).call()) ?? [];
    if (!owner || BigInt(owner) === 0n) throw new Error(`NFT #${id} does not exist.`);
    return { tokenId: id, owner: String(owner).toLowerCase(), isListed: BigInt(sword?.listPrice ?? 0) > 0n, sword, isInFurnace: false };
}

/* ---------------------------------------------------------- helpers */

/** Accepts "12.5" style input; anything that is not a plain number becomes 0 */
const toWei = (text) => {
    const [ whole = "0", frac = "" ] = String(text ?? "").trim().split(".");
    if (!/^\d*$/.test(whole) || !/^\d*$/.test(frac)) return 0n;
    return BigInt(whole || "0") * 10n ** 18n + BigInt((frac + "0".repeat(18)).slice(0, 18) || "0");
};

const readStoredRef = () => {
    try {
        return localStorage.getItem(REF_KEY) ?? "";
    } catch {
        return "";
    }
};

/**
 * Remembers ?ref= from an invite link across refreshes and visits; a different invite link
 * replaces it. Used to fill in the referrer on the first mint.
 */
const captureRef = () => {
    const ref = new URLSearchParams(location.search).get("ref") ?? "";
    // Player id links (?ref=42); older address links still work
    if (!/^\d+$/.test(ref) && !/^0x[a-fA-F0-9]{40}$/.test(ref)) return;
    try {
        localStorage.setItem(REF_KEY, ref.toLowerCase());
    } catch {}
    history.replaceState(null, "", location.pathname);
};

/** The on-chain snapshot of one of the player's swords */
const chainSword = (tokenId) => {
    const ids = Array.from(data?.userInfo?.[0] ?? [], String);
    return data?.userInfo?.[1]?.[ids.indexOf(String(tokenId))] ?? {};
};

const swordFor = (tokenId) => ({ tokenId: String(tokenId), ...chainSword(tokenId), ...(data?.game?.swords?.[String(tokenId)] ?? {}) });

/** Connects first when needed; returns the wallet or null if the player backed out */
async function requireWallet() {
    const wallet = await box.getCurrentState();
    if (wallet?.address) return wallet;
    try {
        return await box.connectAndGetWallet();
    } catch {
        return null;
    }
}

/**
 * Registered wallets pass ZERO; a first purchase asks for the referrer.
 * @returns {Promise<string|null>} null when the player cancelled
 */
async function referrerFor(wallet) {
    if (data?.accountInfo?.[1]) return box.ZERO;

    const engine = box.createWeb3Contract(Forge, getRpc());
    const self = String(wallet?.address ?? "").toLowerCase();
    return askReferrer({
        initial: readStoredRef(),
        resolve: async (ref) => {
            const address = /^\d+$/.test(ref)
                ? String((await engine.methods.accountOfId(ref).call()) ?? "").toLowerCase()
                : ref;
            if (!address || BigInt(address) === 0n) return { error: `There is no player #${ref}.` };
            if (address === self) return { error: "You cannot invite yourself." };
            const [ , isRegistered ] = (await engine.methods.getAccount(address).call()) ?? [];
            return isRegistered ? { address } : { error: "That player has not minted yet. Ask your friend for their invite link." };
        },
    });
}

/** The market cache refreshes by itself; this asks for a fresh read so the player's own change shows */
async function afterListingChange(tokenId, isGone = false) {
    if (isGone) dropListing(tokenId);
    marketFresh = true;
    if (tab === "market") loadMarket();
}

/** Progress from the game server's records, checked and signed by the server, ready for the chain */
async function signedProgress(tokenId) {
    await ensureSession(String(data?.account).toLowerCase());
    notify.pending({ stage: "signing" });
    return signUpload(data?.account, tokenId);
}

/** Runs one transaction flow with the shared modal and a refresh at the end */
async function runTx(wallet, action, success) {
    try {
        notify.pending({ stage: "checking" });
        const receipt = await action(wallet);
        notify.success({ ...success, hash: receipt?.transactionHash ?? receipt?.hash });
        await refresh();
        return true;
    } catch (err) {
        console.error(err);
        notify.error(err);
        return false;
    }
}

const guard = (fn) => async (...args) => {
    try {
        await fn(...args);
    } catch (err) {
        console.error(err);
        notify.error(err);
    }
};

/* ---------------------------------------------------------- handlers */

window.switchTab = (id) => {
    tab = id;
    document.querySelectorAll("[data-tab-panel]").forEach((el) => {
        el.classList.toggle("hidden", el.dataset.tabPanel !== id);
    });
    // Active styling hangs off aria-selected, so this one attribute is all that changes
    document.querySelectorAll("[data-tab-button]").forEach((el) => {
        el.setAttribute("aria-selected", String(el.dataset.tabButton === id));
    });
    window.scrollTo({ top: 0 });
    if (id === "market") loadMarket();
    if (id === "smith") loadJobs();
};

window.connectWallet = guard(async () => {
    try {
        await box.connectAndGetWallet();
    } catch {
        // Closed the modal: nothing to do
    }
});

window.disconnect = guard(async () => {
    await disconnectWallet();
});

window.copyText = guard(async (text, label = "Copied") => {
    await navigator.clipboard.writeText(String(text ?? ""));
    notify.success({ title: label });
});

window.mintShelf = guard(async (round, slot, price) => {
    const wallet = await requireWallet();
    if (!wallet) return;
    const referrer = await referrerFor(wallet);
    if (!referrer) return;

    const isDone = await runTx(
        wallet,
        (w) => mintSword(w, { round, slot, price }, referrer, { onStep: notify.pending }),
        { title: "Weapon minted", desc: "It is in your armory. Heat it to earn strike points." },
    );
    if (isDone) window.switchTab("armory");
});

window.buyListing = guard(async (tokenId, price) => {
    const wallet = await requireWallet();
    if (!wallet) return;
    // Minting creates the game ID; the contract refuses market buys before that
    if (!data?.accountInfo?.[1]) {
        notify.error(new Error("Mint your first weapon to create your game ID, then you can trade."));
        return;
    }

    const isDone = await runTx(
        wallet,
        (w) => buyListed(w, tokenId, BigInt(price ?? 0), { onStep: notify.pending }),
        { title: `NFT #${tokenId} is yours`, desc: "Its history and strike points came with it." },
    );
    if (isDone) await afterListingChange(tokenId, true);
});

window.listForSale = guard(async (tokenId) => {
    const input = document.querySelector(`[data-list-price="${tokenId}"]`);
    const isDone = await runTx(
        await box.getCurrentState(),
        async (w) => listSword(w, tokenId, toWei(input?.value), await signedProgress(tokenId), { onStep: notify.pending }),
        { title: `NFT #${tokenId} listed`, desc: "It is in the marketplace now. Anyone can find it by its NFT id." },
    );
    if (isDone) await afterListingChange(tokenId);
});

window.cancelSale = guard(async (tokenId) => {
    const isDone = await runTx(
        await box.getCurrentState(),
        (w) => cancelListing(w, tokenId, { onStep: notify.pending }),
        { title: "Listing cancelled", desc: "The weapon is back in your armory." },
    );
    if (isDone) await afterListingChange(tokenId, true);
});

window.repaintArmory = () => {
    const el = document.querySelector('[data-tab-panel="armory"]');
    if (el) el.innerHTML = armory(data);
    tick();
};

// Save mode confirm: one transaction, one gas fee, for the weapons the player ticked
window.confirmSave = guard(async () => {
    const ids = selectedForSave();
    if (!ids.length) return;

    const isDone = await runTx(
        await box.getCurrentState(),
        async (w) => {
            await ensureSession(String(data?.account).toLowerCase());
            notify.pending({ stage: "signing" });
            // One request signs every weapon in the batch, from the game server's records
            const items = await signUploads(data?.account, ids);
            return saveAll(w, items, { onStep: notify.pending });
        },
        { title: `Saved ${ids.length} weapon${ids.length === 1 ? "" : "s"}`, desc: "Progress is on-chain now. Safe to list on any marketplace." },
    );
    if (isDone) window.exitSaveMode();
});

window.sendTo = guard(async (tokenId) => {
    const to = document.querySelector(`[data-send-to="${tokenId}"]`)?.value?.trim() ?? "";
    await runTx(
        await box.getCurrentState(),
        async (w) => sendSword(w, to, tokenId, await signedProgress(tokenId), { onStep: notify.pending }),
        { title: `NFT #${tokenId} sent`, desc: "It arrived with all its progress." },
    );
});

window.heatSword = guard(async (tokenId) => {
    applyGame(await forge.startFurnace(data?.account, tokenId));
    sound.sfx.ignite();
    window.scrollTo({ top: 0, behavior: "smooth" });
});

window.takeOut = guard(async (tokenId) => {
    const out = await forge.stopFurnace(data?.account, tokenId);
    sound.sfx.quench(90);
    notify.success({
        title: `+${Number(out?.result?.earned ?? 0)} strike points`,
        desc: `Heated for ${formatDuration(out?.result?.heated)}. NFT #${tokenId} now has ${Number(out?.result?.points ?? 0)} points to strike.`,
    });
    applyGame(out);
});

window.openStrike = guard(async (tokenId) => {
    const sword = swordFor(tokenId);
    // The game server rolls the strike; the minigame records what the player does
    const session = await forge.startStrike(data?.account, tokenId);

    showGame(session, sword, async (score, log) => {
        showScoring();
        try {
            // The server replays the log to score it; the strike counts with that score
            const out = await forge.finishStrike(data?.account, session, log);
            if (out?.game) data = { ...data, game: out.game, profile: { stats: out.stats }, fetchedAt: Date.now() / 1000 };
            showResult(out?.result, sword);
        } catch (err) {
            console.error(err);
            hideStrike();
            notify.error(err);
            await refresh();
        }
    });
});

// Practice: the real minigame on a random weapon; no wallet, points or storage involved
window.openPractice = () => {
    const roll = forge.practiceRoll();
    const sword = { seed: roll.weaponSeed };
    showGame(roll, sword, (score) => showPracticeResult(score, sword));
};

// An unfinished strike is just dropped: the point is only spent when a finished strike is sent.
// Closing during the exam ends it; the same rounds come back until it is handed in.
window.closeStrike = async () => {
    cancelExamRound?.();
    cancelExamRound = null;
    hideStrike();
    paint(data);
};

/* -------------------------------------------------------------- dev */

/** Loads one weapon's history for developer mode (read-only) */
window.loadDevWeapon = async (event) => {
    event?.preventDefault?.();
    const form = event?.target;
    const tokenId = String(form?.tokenId?.value ?? "").trim();
    const wallet = String(form?.wallet?.value ?? "").trim();
    if (!/^\d+$/.test(tokenId)) {
        notify.error(new Error("Enter a token ID (numbers only)."));
        return;
    }
    devView = { ...devView, tokenId, wallet, isLoading: true, error: "" };
    paint(data);
    try {
        devView = { ...devView, isLoading: false, result: await loadWeapon(data?.account, tokenId, wallet) };
    } catch (err) {
        devView = { ...devView, isLoading: false, result: null, error: err?.message ?? "Could not load this weapon." };
    }
    paint(data);
};

/** Who opened developer mode, newest first */
window.loadDevAudit = guard(async () => {
    devView = { ...devView, audit: await loadAudit(data?.account) };
    paint(data);
});

/* ------------------------------------------------------------- hire */

// Licensing exam: every minigame at every level, one after another, handed in together
window.startExam = guard(async () => {
    const account = data?.account;
    if (!account) return;
    const exam = await hire.startExam(account);
    const logs = [];
    for (let i = 0; i < exam.rounds.length; i++) {
        const round = exam.rounds[i];
        const label = { seed: i + 1, label: `Round ${i + 1} of ${exam.rounds.length}`, sublabel: "Licensing exam" };
        const log = await new Promise((resolve) => {
            cancelExamRound = () => resolve(null);
            showGame(round, label, (score, roundLog) => resolve(roundLog));
        });
        if (!log) return;
        logs.push(log);
    }
    cancelExamRound = null;
    showScoring();
    try {
        const out = await hire.finishExam(account, exam.ticket, logs);
        applySmith(out?.smith);
        showExamResult(out?.result);
        loadJobs();
    } catch (err) {
        hideStrike();
        throw err;
    }
});

window.filterJobs = (filter) => {
    jobsView = { ...jobsView, filter };
    repaintSmith();
};

window.refreshJobs = () => loadJobs();

window.takeSmithJob = guard(async (from, tokenId) => {
    const out = await hire.takeJob(data?.account, from, tokenId);
    applySmith(out?.smith);
    notify.success({ title: `Job taken: NFT #${tokenId}`, desc: `It stays yours while you keep striking (${Math.round(HIRE.lockIdleSec / 60)} minutes idle frees it). Strike it from the Smith tab.` });
    loadJobs();
});

window.releaseSmithJob = guard(async () => {
    const out = await hire.releaseJob(data?.account);
    applySmith(out?.smith);
    loadJobs();
});

window.openHireStrike = guard(async () => {
    const account = data?.account;
    const job = data?.smith?.job;
    const session = await hire.startHireStrike(account);
    const sword = {
        tokenId: session.tokenId, seed: job?.seed, value: job?.value,
        label: `Smith job · your share ${session.share}%`, sublabel: `NFT #${session.tokenId}, ${itemName(job?.seed)}`,
    };
    showGame(session, sword, async (score, log) => {
        showScoring();
        try {
            const out = await hire.finishHireStrike(account, session, log);
            applySmith(out?.smith);
            showHireResult(out?.result, sword);
        } catch (err) {
            console.error(err);
            hideStrike();
            notify.error(err);
            await refresh();
        }
    });
});

window.claimSmithWages = () => runTx(
    null,
    async () => claimWages(await box.getCurrentState(), { onStep: notify.pending }),
    { title: "Wages claimed", desc: "The MWLD is in your wallet." },
);

// Owner side: put a weapon on the hire board, take it off, block a smith, pay what it owes
window.openHireOut = guard(async (tokenId) => {
    const minScore = document.querySelector(`[data-hire-score="${tokenId}"]`)?.value;
    const share = document.querySelector(`[data-hire-share="${tokenId}"]`)?.value;
    const out = await hire.openHire(data?.account, tokenId, minScore, share);
    notify.success({ title: `NFT #${tokenId} is on the hire board`, desc: `Smiths with license ${out?.result?.minScore}+ can strike it for ${out?.result?.share}% of the value they add.` });
    applyGame(out);
});

window.closeHireOut = guard(async (tokenId) => {
    const out = await hire.closeHire(data?.account, tokenId);
    notify.success({
        title: out?.result?.isClosing ? "Closing after this smith" : `NFT #${tokenId} is off the hire board`,
        desc: out?.result?.isClosing ? "A smith is on it now. It comes off the board when they stop." : "Pay any wages it owes, then heat, save or sell it as usual.",
    });
    applyGame(out);
});

window.blockHireSmith = guard(async (who) => {
    const out = await hire.blockSmith(data?.account, who);
    notify.success({ title: "Smith blocked for 72 hours", desc: "They can't take your jobs until then." });
    applyGame(out);
});

window.unblockHireSmith = guard(async (who) => {
    const out = await hire.blockSmith(data?.account, who, false);
    notify.success({ title: "Smith unblocked", desc: "They can take your jobs again." });
    applyGame(out);
});

window.payHireWages = guard(async (tokenId) => {
    const wallet = await requireWallet();
    if (!wallet) return;
    const account = String(data?.account).toLowerCase();
    await ensureSession(account);
    notify.pending({ stage: "signing" });
    const bill = await hire.billWages(account, tokenId);
    // A payment that reached the chain earlier but was never counted: counted now, nothing to pay
    if (bill?.isPaid) {
        notify.success({ title: "Wages already paid", desc: "That payment is counted now." });
        await refresh();
        return;
    }
    await runTx(
        wallet,
        async (w) => {
            const receipt = await payWages(w, bill, { onStep: notify.pending });
            await hire.confirmWages(account, bill.token);
            return receipt;
        },
        { title: "Wages paid", desc: "The smiths can claim them now. This weapon can heat, save and sell again." },
    );
});

/* ----------------------------------------------------- market search */

window.searchMarket = (event) => {
    event?.preventDefault?.();
    marketQuery = { ...marketQuery, q: document.querySelector("[data-market-q]")?.value?.trim() ?? "" };
    loadMarket();
};

window.sortMarket = (sort) => {
    marketQuery = { ...marketQuery, sort };
    loadMarket();
};

window.applyFilters = () => {
    marketQuery = {
        ...marketQuery,
        minPrice: document.querySelector("[data-filter-min]")?.value || "",
        maxPrice: document.querySelector("[data-filter-max]")?.value || "",
        grade: document.querySelector("[data-filter-grade]:checked")?.value ?? "",
        isUnderValue: Boolean(document.querySelector("[data-filter-under]")?.checked),
    };
    paint(data);
    loadMarket();
};

window.clearFilters = () => {
    marketQuery = { sort: marketQuery.sort ?? "newest", q: marketQuery.q ?? "" };
    paint(data);
    loadMarket();
};

window.loadMoreMarket = () => loadMarket({ isAppend: true });

window.claimReferralIncome = () => runTx(
    null,
    async () => claimReferral(await box.getCurrentState(), { onStep: notify.pending }),
    { title: "Referral income claimed", desc: "The coins are in your wallet." },
);

// The market asks for the shared listings again every 5 minutes while it is open
setInterval(() => {
    if (tab === "market") loadMarket();
}, 5 * 60 * 1000);

window.refreshMarket = () => {
    marketFresh = true;
    loadMarket();
};

/* -------------------------------------------------------------- boot */

captureRef();

// kitbox calls this on load and whenever the wallet or network changes
box.safeRenderApp(async () => {
    await refresh();
    loadMarket();
});
