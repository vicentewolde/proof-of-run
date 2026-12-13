pragma circom 2.1.6;

include "node_modules/circomlib/circuits/comparators.circom";
include "node_modules/circomlib/circuits/bitify.circom";
include "node_modules/circomlib/circuits/poseidon.circom";

// Proof of a run, v2. Same idea as run.circom (v1), plus:
//
//  - #3  the run's span is public, rounded out to whole minutes: startMin = floor(first point's time / 60) and
//        endMin = ceil(last used point's time / 60). The registry stores [startMin, endMin) per challenge and refuses a
//        run that overlaps one already counted, so the same hours cannot be proven twice from two different files.
//  - #17 an optional heart-rate floor: minHr (public, 0 = off). The circuit sums hr over the used points (0 when the
//        file has none) and requires hrSum >= minHr * n, which is exactly floor(hrSum / n) >= minHr: the average,
//        rounded down, reaches the floor. A car ride exported without a heart rate cannot meet it.
//  - #22 a lighter key with the same N = 256 points as v1: coordinates are no longer range checked per point (only
//        each used segment's dx, dy, which bounds the squares just as well), and the commitment packs one point per
//        field element (x + 2^28 y + 2^56 t), 15 points per Poseidon(16) instead of 5: 56,415 constraints vs 77,017.
//        (An earlier v2 used 128 points; it under-counted tight zig-zag routes, so it went back to 256.)
//  - decimetres: coordinates and per-segment distances are whole decimetres, not metres, so flooring each segment
//        loses ~5 cm instead of ~50 cm (a real 10.06 km run proved 9.88 km with whole metres). The public interface
//        stays in metres: goal is metres and total = floor(total decimetres / 10), a constrained quotient.
//
// The private input is still the run: up to N points projected to decimetres (x, y) with their unix time (t), heart
// rate (hr), and per segment the whole decimetres d[i] claimed, accepted only if d[i]^2 <= dx^2 + dy^2 and
// d[i] <= vmax10 dt (vmax10 is tenths of m/s, i.e. decimetres per second, so this is exact).
template RunProofV2(N) {
    // public inputs
    signal input goal;        // meters
    signal input tStart;      // unix seconds
    signal input tEnd;        // unix seconds
    signal input vmax10;      // max speed, tenths of m/s
    signal input minHr;       // minimum average heart rate over the used points, bpm (0 = no floor)
    signal input challenge;   // the challenge this run counts for
    // private inputs
    signal input n;           // points used, 2..N
    signal input x[N];        // decimetres
    signal input y[N];        // decimetres
    signal input t[N];
    signal input hr[N];
    signal input d[N - 1];    // decimetres per segment
    signal input valid[N];
    // public outputs
    signal output commit;
    signal output total;      // whole meters proven, floor(total decimetres / 10) (>= goal)
    signal output startMin;   // floor(first used time / 60), unix minutes
    signal output endMin;     // ceil(last used time / 60), unix minutes

    // n in [2, N]
    component nLow = LessEqThan(16); nLow.in[0] <== 2; nLow.in[1] <== n; nLow.out === 1;
    component nHigh = LessEqThan(16); nHigh.in[0] <== n; nHigh.in[1] <== N; nHigh.out === 1;

    // valid[i] = (i < n): boolean, ones then zeros, adding up to n
    var count = 0;
    for (var i = 0; i < N; i++) {
        valid[i] * (1 - valid[i]) === 0;
        if (i > 0) { valid[i] * (1 - valid[i - 1]) === 0; }
        count += valid[i];
    }
    count === n;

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

    // #3: the span in whole minutes, rounded outwards. t[0] = 60 startMin + r0 and tLast + r1 = 60 endMin, with
    // r0, r1 in [0, 60) and both minutes range checked, so these are integer equations (no wrap in the field).
    signal r0; signal r1;
    r0 <-- t[0] % 60;
    startMin <-- (t[0] - r0) \ 60;
    r1 <-- (60 - tLast % 60) % 60;
    endMin <-- (tLast + r1) \ 60;
    t[0] === 60 * startMin + r0;
    tLast + r1 === 60 * endMin;
    // r0, r1 get their own 6-bit checks: LessThan(6) alone also passes -4..-1 (field wrap), which would let a run
    // starting in a minute's last seconds claim the next minute (or end one minute early)
    component r0n = Num2Bits(6); r0n.in <== r0;
    component r1n = Num2Bits(6); r1n.in <== r1;
    component r0b = LessThan(6); r0b.in[0] <== r0; r0b.in[1] <== 60; r0b.out === 1;
    component r1b = LessThan(6); r1b.in[0] <== r1; r1b.in[1] <== 60; r1b.out === 1;
    component sMb = Num2Bits(32); sMb.in <== startMin;
    component eMb = Num2Bits(32); eMb.in <== endMin;

    // #17: heart rate. hr in [0, 255] on every slot; the sum over used points must reach minHr * n.
    component hb[N]; signal hrUsed[N]; var hrSum = 0;
    for (var i = 0; i < N; i++) {
        hb[i] = Num2Bits(8); hb[i].in <== hr[i];
        hrUsed[i] <== valid[i] * hr[i];
        hrSum += hrUsed[i];
    }
    component mb = Num2Bits(8); mb.in <== minHr;
    signal hrNeed; hrNeed <== minHr * n;            // <= 255 * 256 < 2^17
    component hrOk = LessEqThan(17); hrOk.in[0] <== hrNeed; hrOk.in[1] <== hrSum; hrOk.out === 1;

    // segments, in decimetres: on a used segment dx, dy are in (-2^20, 2^20) dm (±104 km), so dx^2 + dy^2 < 2^41, and
    // d < 2^20 dm (d^2 < 2^40): both compare exactly, far below the field size (no wrap)
    signal dx[N - 1]; signal dy[N - 1]; signal dxm[N - 1]; signal dym[N - 1]; signal dx2[N - 1]; signal sq[N - 1];
    signal dsq[N - 1]; signal lim[N - 1]; signal dtm[N - 1]; signal dm[N - 1]; signal acc[N];
    component db[N - 1]; component dxb[N - 1]; component dyb[N - 1]; component dtb[N - 1];
    component notLonger[N - 1]; component notFaster[N - 1];
    acc[0] <== 0;
    for (var i = 0; i < N - 1; i++) {
        db[i] = Num2Bits(20); db[i].in <== d[i];
        dx[i] <== x[i + 1] - x[i];
        dy[i] <== y[i + 1] - y[i];
        dxm[i] <== valid[i + 1] * dx[i];
        dym[i] <== valid[i + 1] * dy[i];
        dxb[i] = Num2Bits(21); dxb[i].in <== dxm[i] + 1048576;
        dyb[i] = Num2Bits(21); dyb[i].in <== dym[i] + 1048576;
        dx2[i] <== dxm[i] * dxm[i];
        sq[i] <== dx2[i] + dym[i] * dym[i];
        dsq[i] <== d[i] * d[i];
        notLonger[i] = LessEqThan(42); notLonger[i].in[0] <== dsq[i]; notLonger[i].in[1] <== sq[i];
        valid[i + 1] * (1 - notLonger[i].out) === 0;

        dtm[i] <== valid[i + 1] * (t[i + 1] - t[i]);   // time only moves forward on used segments
        dtb[i] = Num2Bits(20); dtb[i].in <== dtm[i];
        // pace: d (dm) <= vmax10 (dm/s) * dt (s); vmax10 < 2^8 and dt < 2^20, so both sides are < 2^28
        notFaster[i] = LessEqThan(29); notFaster[i].in[0] <== d[i]; lim[i] <== vmax10 * dtm[i];
        notFaster[i].in[1] <== lim[i];
        valid[i + 1] * (1 - notFaster[i].out) === 0;

        dm[i] <== valid[i + 1] * d[i];
        acc[i + 1] <== acc[i] + dm[i];
    }
    // the public total in whole meters: totalDm = 10 total + rem with rem in [0, 10) and total < 2^27. totalDm < 2^28
    // ((N - 1) segments of < 2^20 dm) and 10 total + rem < 2^31, so this is an integer equation with one solution:
    // total = floor(totalDm / 10), never rounded up.
    signal totalDm; totalDm <== acc[N - 1];
    signal rem;
    total <-- totalDm \ 10;
    rem <-- totalDm % 10;
    totalDm === 10 * total + rem;
    // rem needs its own 4-bit check: LessThan alone would also pass rem = -1..-6 (field wrap) and so a rounded-up total
    component remBits = Num2Bits(4); remBits.in <== rem;
    component remb = LessThan(4); remb.in[0] <== rem; remb.in[1] <== 10; remb.out === 1;
    component totb = Num2Bits(27); totb.in <== total;
    component reached = LessEqThan(32); reached.in[0] <== goal; reached.in[1] <== total; reached.out === 1;

    // commitment: a chain of Poseidon(16) over 15 packed points at a time, seeded with the challenge id
    var PER = 15;
    var CHUNKS = (N + PER - 1) \ PER;
    component h[CHUNKS];
    signal chain[CHUNKS + 1];
    chain[0] <== challenge;
    for (var c = 0; c < CHUNKS; c++) {
        h[c] = Poseidon(16);
        h[c].inputs[0] <== chain[c];
        for (var k = 0; k < PER; k++) {
            var i = c * PER + k;
            if (i < N) {
                h[c].inputs[1 + k] <== x[i] + 268435456 * y[i] + 72057594037927936 * t[i];   // x + 2^28 y + 2^56 t
            } else {
                h[c].inputs[1 + k] <== 0;
            }
        }
        chain[c + 1] <== h[c].out;
    }
    commit <== chain[CHUNKS];
}

component main { public [goal, tStart, tEnd, vmax10, minHr, challenge] } = RunProofV2(256);
