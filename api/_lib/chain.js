// Chain reads for the game server. Every request is one eth_call through Multicall3
// (already deployed on BSC and BSC testnet), so a whole wallet costs a single RPC request.
// Env: FORGE_ADDRESS (or VITE_FORGE_ADDRESS), RPC_URL (server only, may list several separated by
// commas; falls back to VITE_RPC_URL), WAGES_ADDRESS (or VITE_WAGES_ADDRESS) for smith wages.
// The public RPCs of VITE_CHAIN are always tried after your own, one after another when busy.

import { JsonRpcProvider, FetchRequest, Network, Contract, Interface, isAddress } from "ethers";
import { rateFrom } from "../../src/game/rules.js";

const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11";
const PUBLIC_RPC = {
    bsc: [ "https://bsc-dataseed.bnbchain.org", "https://bsc-dataseed1.binance.org", "https://bsc-dataseed2.binance.org", "https://bsc-dataseed1.defibit.io", "https://bsc-rpc.publicnode.com" ],
    bscTestnet: [ "https://data-seed-prebsc-1-s1.bnbchain.org:8545", "https://data-seed-prebsc-2-s1.bnbchain.org:8545", "https://bsc-testnet-rpc.publicnode.com" ],
};
const CHAIN_IDS = { bsc: 56, bscTestnet: 97 };

// ethers on its own retries a busy (429) endpoint many times and waits up to 5 minutes per call;
// one quick try per endpoint, then the next one, keeps a request inside the function's time limit
const RPC_TIMEOUT_MS = 8000;
const requestOf = (url) => {
    const req = new FetchRequest(url);
    req.timeout = RPC_TIMEOUT_MS;
    req.setThrottleParams({ maxAttempts: 1 });
    return req;
};

/** A revert is an answer; anything else (429, 5xx, timeout, no connection) is worth the next endpoint */
const isRetryable = (error) => ![ "CALL_EXCEPTION", "INVALID_ARGUMENT", "BAD_DATA" ].includes(error?.code);
const LISTING_PAGE = 300;

const SWORD = "(uint256 value,uint256 points,uint256 furnaceMinutes,uint256 strikes,uint256 totalScore,uint256 syncedAt,uint256 listPrice,uint256 mintPrice,uint256 seed)";
const ACCOUNT = "(address referrer,uint256 joinedAt,uint256 referrals,uint256 spent,uint256 earned,uint256 taxPaid,uint256 minted,uint256 bought,uint256 sold,uint256 furnaces,uint256 guildProfit,uint256 referralEarned,uint256 referralClaimed,uint256 id)";

const FORGE = new Interface([
    `function getSword(uint256 tokenId) view returns (${SWORD}, address, uint256)`,
    `function getUserInfo(address account_) view returns (uint256[], ${SWORD}[])`,
    `function getAccount(address account_) view returns (${ACCOUNT}, bool)`,
    "function furnaceRate() view returns (uint256 pointsPerHour, uint256 strikesPerMonth, uint256 maxPoints)",
    "function getDappInfo() view returns (uint256, uint256, uint256, uint256, uint256, uint256, uint256)",
    `function getListings(uint256 offset, uint256 limit) view returns (uint256[], ${SWORD}[], address[])`,
    "function costBasisOf(uint256 tokenId) view returns (uint256)",
]);

const WAGES = new Interface([
    "function isBillPaid(bytes32 billId_) view returns (bool)",
]);

const MULTI = new Interface([
    "function aggregate3((address target, bool allowFailure, bytes callData)[] calls) view returns ((bool success, bytes returnData)[])",
    "function getCurrentBlockTimestamp() view returns (uint256 timestamp)",
]);

/** Plain object from an ethers Result for a Sword struct */
const swordOf = (r) => ({
    value: r.value, points: r.points, furnaceMinutes: r.furnaceMinutes, strikes: r.strikes, totalScore: r.totalScore,
    syncedAt: r.syncedAt, listPrice: r.listPrice, mintPrice: r.mintPrice, seed: r.seed,
});

function ethersChain({ rpc, rpcs, chainIdHint, forgeAddress, wagesAddress = "", runner } = {}) {
    // A known network means ethers never stalls asking a dead endpoint which chain it is
    const network = chainIdHint ? Network.from(chainIdHint) : undefined;
    const providers = runner ? [ runner ] : (rpcs ?? [ rpc ]).filter(Boolean)
        .map((url) => new JsonRpcProvider(requestOf(url), network, { batchMaxCount: 1, staticNetwork: Boolean(network) }));
    let good = 0;
    let chainId = null;

    /** Runs fn on the endpoint that worked last, then the others in turn */
    const withProvider = async (fn) => {
        let lastError;
        for (let i = 0; i < providers.length; i++) {
            const at = (good + i) % providers.length;
            try {
                const out = await fn(providers[at]);
                good = at;
                return out;
            } catch (error) {
                lastError = error;
                if (!isRetryable(error)) throw error;
            }
        }
        throw lastError;
    };

    /**
     * Runs calls on the Forge contract plus the block time in one eth_call.
     * @param {[string, any[]][]} calls  [ functionName, args ]
     */
    const read = async (calls) => {
        const encoded = [
            ...calls.map(([ fn, args ]) => ({ target: forgeAddress, allowFailure: false, callData: FORGE.encodeFunctionData(fn, args) })),
            { target: MULTICALL3, allowFailure: false, callData: MULTI.encodeFunctionData("getCurrentBlockTimestamp", []) },
        ];
        const results = await withProvider((provider) => new Contract(MULTICALL3, MULTI, provider).aggregate3.staticCall(encoded));
        const out = calls.map(([ fn ], i) => FORGE.decodeFunctionResult(fn, results[i].returnData));
        const [ now ] = MULTI.decodeFunctionResult("getCurrentBlockTimestamp", results[calls.length].returnData);
        return { out, now: Number(now) };
    };

    return {
        forgeAddress,
        wagesAddress,

        /** Whether a wages bill the server signed has been paid into the Wages contract */
        async isBillPaid(billId) {
            if (!wagesAddress) return false;
            const data = await withProvider((provider) => provider.call({ to: wagesAddress, data: WAGES.encodeFunctionData("isBillPaid", [ billId ]) }));
            return Boolean(WAGES.decodeFunctionResult("isBillPaid", data)[0]);
        },

        async chainId() {
            if (chainId === null) chainId = network ? network.chainId : (await withProvider((provider) => provider.getNetwork?.()))?.chainId ?? 0n;
            return chainId;
        },

        /** Everything the server needs about one wallet: its swords, furnace slots, furnace speed, block time */
        async readOwner(owner) {
            const { out: [ user, account, rate ], now } = await read([
                [ "getUserInfo", [ owner ] ],
                [ "getAccount", [ owner ] ],
                [ "furnaceRate", [] ],
            ]);
            return {
                ids: Array.from(user[0], (id) => String(id)),
                swords: Array.from(user[1], swordOf),
                furnaces: Number(account[0].furnaces) || 3,
                isRegistered: Boolean(account[1]),
                rate: rateFrom(rate[0], rate[2]),
                now,
            };
        },

        /** What the owner paid for a weapon (mint or last purchase); developer mode only */
        async costBasisOf(id) {
            const { out: [ basis ] } = await read([ [ "costBasisOf", [ id ] ] ]);
            return BigInt(basis?.[0] ?? 0);
        },

        /** Swords with their owner and the nonce the next stats signature must use */
        async readSwords(ids) {
            const { out, now } = await read([ ...ids.map((id) => [ "getSword", [ id ] ]), [ "furnaceRate", [] ] ]);
            const rate = out.pop();
            return {
                swords: out.map(([ s, owner, nonce ]) => ({ sword: swordOf(s), owner: String(owner).toLowerCase(), nonce: BigInt(nonce) })),
                rate: rateFrom(rate[0], rate[2]),
                now,
            };
        },

        /** Every listing, read in pages of 300, a few pages per eth_call */
        async readListings() {
            const { out: [ info ], now } = await read([ [ "getDappInfo", [] ] ]);
            const total = Number(info[1]);
            const offsets = Array.from({ length: Math.ceil(total / LISTING_PAGE) }, (_, i) => i * LISTING_PAGE);
            const items = [];
            for (let i = 0; i < offsets.length; i += 4) {
                const { out: pages } = await read(offsets.slice(i, i + 4).map((offset) => [ "getListings", [ offset, LISTING_PAGE ] ]));
                pages.forEach(([ ids, swords, sellers ]) => {
                    Array.from(ids).forEach((id, j) => items.push({ tokenId: String(id), sword: swordOf(swords[j]), seller: String(sellers[j]).toLowerCase() }));
                });
            }
            return { items, info: Array.from(info, (x) => x.toString()), now };
        },
    };
}

let current = null;

/** Tests swap in a mock chain */
const setChain = (adapter) => {
    current = adapter;
};

const getChain = () => {
    if (current) return current;
    // Skips empty values and leftover placeholders like "https://..."
    const envOf = (...names) => names.map((n) => String(process.env[n] ?? "").trim()).find((v) => v && !v.includes("...")) ?? "";
    const forgeAddress = envOf("FORGE_ADDRESS", "VITE_FORGE_ADDRESS");
    const chainName = envOf("VITE_CHAIN") || "bsc";
    const own = envOf("RPC_URL", "VITE_RPC_URL").split(",").map((x) => x.trim()).filter((x) => /^https?:\/\//.test(x));
    const rpcs = [ ...new Set([ ...own, ...(PUBLIC_RPC[chainName] ?? []) ]) ];
    if (!isAddress(forgeAddress || "") || !rpcs.length) throw new Error("Chain is not configured (FORGE_ADDRESS, RPC_URL)");
    const wagesAddress = envOf("WAGES_ADDRESS", "VITE_WAGES_ADDRESS");
    current = ethersChain({ rpcs, chainIdHint: CHAIN_IDS[chainName], forgeAddress, wagesAddress: isAddress(wagesAddress || "") ? wagesAddress : "" });
    return current;
};

export { ethersChain, getChain, setChain, MULTICALL3, FORGE, MULTI, WAGES };
