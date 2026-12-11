pragma circom 2.1.6;

include "node_modules/circomlib/circuits/comparators.circom";
include "node_modules/circomlib/circuits/bitify.circom";
include "node_modules/circomlib/circuits/poseidon.circom";

// Proof of a run, without revealing it.
//
// The private input is the run itself: up to N GPS points, projected to meters (x, y) around the start and offset to be
// positive, with their unix time (t). The prover also supplies, per segment, a whole number of meters d[i] it claims,
// and the circuit only accepts it if d[i]^2 <= dx^2 + dy^2 (never more than the straight line between two points) and
// 10*d[i] <= vmax10 * dt (never faster than the challenge's pace limit, which rules out cars and bikes).
//
// Public: the goal in meters, the time window, the pace limit, the challenge it counts for, and a Poseidon commitment
// to the points, so the same run cannot be counted twice. The route itself never leaves the device.
template RunProof(N) {
    // public inputs
    signal input goal;        // meters
    signal input tStart;      // unix seconds
    signal input tEnd;        // unix seconds
    signal input vmax10;      // max speed, tenths of m/s (50 = 5 m/s = 3:20 min/km)
    signal input challenge;   // the challenge this run counts for
    // private inputs
    signal input n;           // points used, 2..N
    signal input x[N];
    signal input y[N];
    signal input t[N];
    signal input d[N - 1];
    // public output
    signal output commit;
    signal output total;      // meters proven (>= goal)

    // n in [2, N]
    component nLow = LessEqThan(16); nLow.in[0] <== 2; nLow.in[1] <== n; nLow.out === 1;
    component nHigh = LessEqThan(16); nHigh.in[0] <== n; nHigh.in[1] <== N; nHigh.out === 1;

    // valid[i] = (i < n), as a run of ones then zeros: boolean, never 0 then 1, and adding up to n
    signal input valid[N];
    var count = 0;
    for (var i = 0; i < N; i++) {
        valid[i] * (1 - valid[i]) === 0;
        if (i > 0) { valid[i] * (1 - valid[i - 1]) === 0; }
        count += valid[i];
    }
    count === n;

    // coordinates in range, so squares cannot wrap around the field
    component xb[N]; component yb[N];
    for (var i = 0; i < N; i++) {
        xb[i] = Num2Bits(24); xb[i].in <== x[i];
        yb[i] = Num2Bits(24); yb[i].in <== y[i];
    }

    // the time window, on the first and last used points (time only moves forward in between, checked below)
    signal lastPart[N]; var tLastSum = 0;
    for (var i = 0; i < N; i++) {
        var nextValid = i + 1 < N ? valid[i + 1] : 0;
        lastPart[i] <== (valid[i] - nextValid) * t[i];
        tLastSum += lastPart[i];
    }
    signal tLast; tLast <== tLastSum;
    component t0b = Num2Bits(32); t0b.in <== t[0];
    component tLb = Num2Bits(32); tLb.in <== tLast;
    component afterStart = LessEqThan(32); afterStart.in[0] <== tStart; afterStart.in[1] <== t[0]; afterStart.out === 1;
    component beforeEnd = LessEqThan(32); beforeEnd.in[0] <== tLast; beforeEnd.in[1] <== tEnd; beforeEnd.out === 1;
    component vb = Num2Bits(8); vb.in <== vmax10;

    // segments
    signal dx[N - 1]; signal dy[N - 1]; signal dx2[N - 1]; signal sq[N - 1]; signal dsq[N - 1]; signal lim[N - 1];
    signal dt[N - 1]; signal dtm[N - 1]; signal dm[N - 1]; signal acc[N];
    component db[N - 1]; component dtb[N - 1]; component notLonger[N - 1]; component notFaster[N - 1];
    acc[0] <== 0;
    for (var i = 0; i < N - 1; i++) {
        db[i] = Num2Bits(16); db[i].in <== d[i];
        dx[i] <== x[i + 1] - x[i];
        dy[i] <== y[i + 1] - y[i];
        dx2[i] <== dx[i] * dx[i];
        sq[i] <== dx2[i] + dy[i] * dy[i];
        dsq[i] <== d[i] * d[i];
        notLonger[i] = LessEqThan(50); notLonger[i].in[0] <== dsq[i]; notLonger[i].in[1] <== sq[i];
        valid[i + 1] * (1 - notLonger[i].out) === 0;

        dt[i] <== t[i + 1] - t[i];
        dtm[i] <== valid[i + 1] * dt[i];            // time only moves forward on used segments
        dtb[i] = Num2Bits(20); dtb[i].in <== dtm[i];
        notFaster[i] = LessEqThan(30); notFaster[i].in[0] <== 10 * d[i]; lim[i] <== vmax10 * dtm[i];
        notFaster[i].in[1] <== lim[i];
        valid[i + 1] * (1 - notFaster[i].out) === 0;

        dm[i] <== valid[i + 1] * d[i];
        acc[i + 1] <== acc[i] + dm[i];
    }
    total <== acc[N - 1];
    component reached = LessEqThan(32); reached.in[0] <== goal; reached.in[1] <== total; reached.out === 1;

    // commitment to the points: a chain of Poseidon(16) over 5 points (15 values) at a time
    var CHUNKS = (N + 4) \ 5;
    component h[CHUNKS];
    signal chain[CHUNKS + 1];
    chain[0] <== challenge;
    for (var c = 0; c < CHUNKS; c++) {
        h[c] = Poseidon(16);
        h[c].inputs[0] <== chain[c];
        for (var k = 0; k < 5; k++) {
            var i = c * 5 + k;
            if (i < N) {
                h[c].inputs[1 + 3 * k] <== x[i];
                h[c].inputs[2 + 3 * k] <== y[i];
                h[c].inputs[3 + 3 * k] <== t[i];
            } else {
                h[c].inputs[1 + 3 * k] <== 0;
                h[c].inputs[2 + 3 * k] <== 0;
                h[c].inputs[3 + 3 * k] <== 0;
            }
        }
        chain[c + 1] <== h[c].out;
    }
    commit <== chain[CHUNKS];
}

component main { public [goal, tStart, tEnd, vmax10, challenge] } = RunProof(256);
