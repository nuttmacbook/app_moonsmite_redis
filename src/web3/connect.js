import { kitbox, chain, utils } from "kitbox";

// kitbox drives the wallet and every contract call.
// VITE_RPC_URL swaps the public RPC for your own (a paid RPC handles the marketplace load far better).
const baseNetwork = chain[import.meta.env.VITE_CHAIN ?? "bsc"];
const network = import.meta.env.VITE_RPC_URL
    ? { ...baseNetwork, rpcUrls: { ...baseNetwork.rpcUrls, default: { http: [ import.meta.env.VITE_RPC_URL ] } } }
    : baseNetwork;
const box = new kitbox();
const modal = box.createModal(import.meta.env.VITE_PROJECT_ID, [ network ], "dark");
const CHAIN_ID = BigInt(network.id);
// Block explorer of the chosen network (developer mode links transactions to it)
const EXPLORER_URL = String(network?.blockExplorers?.default?.url ?? "").replace(/\/$/, "");

/**
 * web3.js returns functions with several outputs as { 0, 1, __length__ } instead of an array.
 * The app reads them as arrays, so turn them into one.
 */
const asTuple = (result) => (result && typeof result === "object" && !Array.isArray(result) && "__length__" in result
    ? Array.from({ length: Number(result.__length__) }, (_, i) => result[i])
    : result);

const readAsArrays = (kit) => {
    const create = kit.createWeb3Contract.bind(kit);
    kit.createWeb3Contract = (smartcontract, rpc) => {
        const contract = create(smartcontract, rpc);
        const methods = new Proxy({}, {
            get: (_, name) => (...args) => ({
                call: async () => asTuple(await contract.methods[name](...args).call()),
            }),
        });
        return { methods };
    };
};

readAsArrays(box);

const { shortAddress, formNumber, timestampToUTC, delay } = utils;

// Public endpoints tried in turn when one is busy (they rate-limit each visitor separately)
const PUBLIC_RPCS = {
    bsc: [
        "https://bsc-dataseed.bnbchain.org",
        "https://bsc-dataseed1.binance.org",
        "https://bsc-dataseed2.binance.org",
        "https://bsc-dataseed1.defibit.io",
        "https://bsc-rpc.publicnode.com",
        "https://1rpc.io/bnb",
    ],
    bscTestnet: [
        "https://data-seed-prebsc-1-s1.bnbchain.org:8545",
        "https://data-seed-prebsc-2-s1.bnbchain.org:8545",
        "https://bsc-testnet-rpc.publicnode.com",
    ],
};

/** RPC for reads: your own VITE_RPC_URL if set, else the chain's RPC from kitbox */
const getRpc = () => {
    if (import.meta.env.VITE_RPC_URL) return import.meta.env.VITE_RPC_URL;
    try {
        return box.getCurrentRpc();
    } catch {
        return box.rpc;
    }
};

const disconnectWallet = async () => modal?.disconnect?.();

/** Every endpoint reads may use, best first: your own VITE_RPC_URL, then kitbox's, then the public list */
const getRpcs = () => [ ...new Set([ getRpc(), ...(PUBLIC_RPCS[import.meta.env.VITE_CHAIN ?? "bsc"] ?? []) ].filter(Boolean)) ];

export { box, modal, CHAIN_ID, EXPLORER_URL, getRpc, getRpcs, disconnectWallet, shortAddress, formNumber, timestampToUTC, delay };
