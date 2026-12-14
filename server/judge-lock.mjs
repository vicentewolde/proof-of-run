// One transaction at a time from the judge account. Run proofs (POST /api/runs) and stamp mints both sign with the
// judge key; sent at the same moment they take the same sequence number and one of them is dropped ("not confirmed").
// That happened when one run was proven into several challenges in a row and an event check-in minted a stamp in
// between. withJudgeKey(fn) runs fn after the previous one settles. Never nest it (fn must not call withJudgeKey).
let chain = Promise.resolve();
export function withJudgeKey(fn) {
  const p = chain.then(fn, fn);
  chain = p.catch(() => {});
  return p;
}
