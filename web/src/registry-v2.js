// Registry v2 by its ids on chain (scripts such as server/e2e-v2.mjs). The app itself uses registry.js with app ids
// (web/src/contracts.js: a v2 challenge's app id is 1000000 + its id on chain); these helpers convert.
import { appId, explain, NETWORK, openTx, readChallenge, readSpans, REGISTRY_ERRORS, send, server, submitTx } from "./registry.js";
import { currentRegistry, registryByKey } from "./contracts.js";

export { NETWORK, send, server };
/** The registry v2 instance new challenges open in (the CURRENT one in contracts.js). */
const V2 = currentRegistry().circuit === 2 ? currentRegistry() : registryByKey("v2");
export const REGISTRY_V2 = V2.contract;
const app = (id) => appId(V2, id);

/** Opens a v2 challenge; `send` returns its app id (use chainIdV2 for the id on chain). */
export const openTxV2 = (runner, terms, escrow) => openTx(runner, terms, escrow, V2);
export const submitTxV2 = (source, id, pub, proof) => submitTx(source, app(id), pub, proof);
export const readChallengeV2 = (id, source) => readChallenge(app(id), source);
export const readSpansV2 = (id, source) => readSpans(app(id), source);
export const chainIdV2 = (appIdValue) => Number(appIdValue) - V2.base;
export const REGISTRY_V2_ERRORS = REGISTRY_ERRORS;
export const explainV2 = explain;
