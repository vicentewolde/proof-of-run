// Anchors a 32-byte hash on Stellar testnet: a transaction from the judge account with memo = MEMO_HASH(hash) and
// one no-op operation (bumpSequence to 0, which never changes anything). Anyone can look the transaction up on
// Stellar Expert and see the hash, the time (the ledger's close time) and the account that wrote it.
//
//   anchorHash("ab12…64 hex") → { tx, ledger }
import { BASE_FEE, Memo, Operation, TransactionBuilder, rpc } from "@stellar/stellar-sdk";
import { judgeKey } from "../escrow/judge.mjs";
import { NETWORK, RPC_URL } from "../web/src/registry.js";

const server = new rpc.Server(RPC_URL);

export async function anchorHash(hex) {
  if (!/^[0-9a-f]{64}$/.test(hex)) throw new Error("anchor: need a 32-byte hex hash");
  const kp = judgeKey();
  const account = await server.getAccount(kp.publicKey());
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: NETWORK })
    .addOperation(Operation.bumpSequence({ bumpTo: "0" }))
    .addMemo(Memo.hash(hex))
    .setTimeout(120)
    .build();
  tx.sign(kp);
  const sent = await server.sendTransaction(tx);
  if (sent.status === "ERROR") throw new Error(`anchor rejected (${sent.errorResult?.result?.()?.switch?.()?.name ?? sent.status})`);
  for (let i = 0; i < 60; i++) {
    const r = await server.getTransaction(sent.hash);
    if (r.status === "SUCCESS") return { tx: sent.hash, ledger: r.ledger ?? null };
    if (r.status === "FAILED") throw new Error(`anchor ${sent.hash} failed`);
    await new Promise((ok) => setTimeout(ok, 1000));
  }
  throw new Error(`anchor ${sent.hash} not confirmed`);
}
