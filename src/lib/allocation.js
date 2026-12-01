// 配分の検討（★2026-12-01）の計算
// 池場（元の池つきを含む）の残りの在庫を、生産者の生簀の残りへ、チェックとルールに従って配る案を作る。
//   ・単位は step（1,000kg）。切りの良くない分は「残り」（池）・「不足」（生簀）として置いておく
//   ・在庫が足りないときは、生簀の数は変えず、全員の生簀の量を同じ割合で減らす（多く入る生産者ほど多く減る）
//   ・そろえる組：「必ず同じ」の生産者は、池場ごとの合計（実績＋配分）を同じにする。
//     「だいたい」の生産者は、組の池の割合に合わせ、量は生簀の量の比で（端数はずれてよい）
//   ・案A 均等寄り／案B 生簀をまとめる／案C 残りを少なく
// 入力の数量はすべて kg。

const EPS = 1e-6;

/** 生簀の行 [{count, ton}] → 生簀ごとの量 kg（大きい順） */
export function slotsOf(rows) {
  const out = [];
  (rows || []).forEach((r) => {
    const n = Math.floor(Number(r.count) || 0);
    const kg = Math.round((Number(r.ton) || 0) * 1000);
    for (let i = 0; i < n; i++) if (kg > 0) out.push(kg);
  });
  return out.sort((a, b) => b - a);
}

const sum = (a) => a.reduce((s, x) => s + x, 0);
const floorStep = (kg, step) => Math.floor((kg + EPS) / step) * step;

/** 生簀に実績を順に入れたあとの、生簀ごとの残り（入れた分は除く） */
function fillSlots(slots, kg) {
  let left = kg;
  return slots.map((c) => {
    const used = Math.min(c, Math.max(0, left));
    left -= used;
    return c - used;
  });
}

/**
 * 配分の量を生簀に詰める（表示と「混ぜる生簀」の数え方に使う）
 *   amounts：[{line, kg}]、caps：生簀の残り（kg）
 *   1つの池でまるごと埋まる生簀は先に埋め、残りは「入る所が一番ぴったりの生簀」に入れる。入らなければ分ける
 * 戻り値：[{cap, parts: [{line, kg}]}]
 */
export function packSlots(amounts, caps) {
  const slots = caps.map((c) => ({ cap: c, rem: c, parts: [] }));
  const pieces = amounts.filter((a) => a.kg > EPS).map((a) => ({ ...a })).sort((a, b) => b.kg - a.kg);
  // 1) まるごと埋まる生簀
  pieces.forEach((p) => {
    let again = true;
    while (again) {
      again = false;
      const s = slots.filter((x) => x.parts.length === 0 && x.cap > EPS && x.cap <= p.kg + EPS).sort((a, b) => b.cap - a.cap)[0];
      if (s) {
        s.parts.push({ line: p.line, kg: s.cap });
        s.rem = 0;
        p.kg -= s.cap;
        again = p.kg > EPS;
      }
    }
  });
  // 2) 残りのかけら
  pieces
    .filter((p) => p.kg > EPS)
    .sort((a, b) => b.kg - a.kg)
    .forEach((p) => {
      while (p.kg > EPS) {
        const fit = slots.filter((x) => x.rem >= p.kg - EPS).sort((a, b) => a.rem - b.rem)[0];
        const s = fit || slots.filter((x) => x.rem > EPS).sort((a, b) => b.rem - a.rem)[0];
        if (!s) {
          // 生簀に入りきらない（生簀の量より多く配った）：はみ出しとして足す
          slots.push({ cap: 0, rem: 0, parts: [{ line: p.line, kg: p.kg }], over: true });
          break;
        }
        const kg = Math.min(s.rem, p.kg);
        const same = s.parts.find((x) => x.line === p.line);
        if (same) same.kg += kg;
        else s.parts.push({ line: p.line, kg });
        s.rem -= kg;
        p.kg -= kg;
      }
    });
  return slots;
}

/** 連続の配分（均等の目安）：行＝単位の必要量、列＝池の在庫（上限）。チェックの無い所は0 */
function ipf(units, lineKeys, S) {
  const x = units.map((u) => lineKeys.map((l) => (u.elig.has(l) && S[l] > EPS && u.need > EPS ? S[l] : 0)));
  for (let it = 0; it < 400; it++) {
    units.forEach((u, i) => {
      const s = sum(x[i]);
      if (s > EPS) x[i] = x[i].map((v) => (v * u.need) / s);
    });
    lineKeys.forEach((l, j) => {
      const s = sum(units.map((u, i) => u.mult * x[i][j]));
      if (s > S[l] + EPS) units.forEach((u, i) => (x[i][j] = (x[i][j] * S[l]) / s));
    });
  }
  return x;
}

/** 案A 均等寄り：連続の配分を step に丸める（端数の大きい所から足す） */
function caseA(units, lineKeys, S, step) {
  const x = ipf(units, lineKeys, S);
  const y = x.map((row) => row.map((v) => floorStep(v, step)));
  const left = { ...S };
  lineKeys.forEach((l, j) => units.forEach((u, i) => (left[l] -= u.mult * y[i][j])));
  const needLeft = units.map((u, i) => u.need - sum(y[i]));
  const cand = [];
  units.forEach((u, i) => lineKeys.forEach((l, j) => x[i][j] > EPS && cand.push({ i, j, frac: x[i][j] - y[i][j] })));
  cand.sort((a, b) => b.frac - a.frac);
  cand.forEach(({ i, j }) => {
    const l = lineKeys[j];
    if (needLeft[i] >= step - EPS && left[l] >= units[i].mult * step - EPS) {
      y[i][j] += step;
      needLeft[i] -= step;
      left[l] -= units[i].mult * step;
    }
  });
  // まだ足りない単位は、チェックの付いた池のうち在庫の多い所から
  units.forEach((u, i) => {
    let guard = 1000;
    while (needLeft[i] >= step - EPS && guard-- > 0) {
      const j = lineKeys
        .map((l, jj) => jj)
        .filter((jj) => u.elig.has(lineKeys[jj]) && left[lineKeys[jj]] >= u.mult * step - EPS)
        .sort((a, b) => left[lineKeys[b]] - left[lineKeys[a]])[0];
      if (j === undefined) break;
      y[i][j] += step;
      needLeft[i] -= step;
      left[lineKeys[j]] -= u.mult * step;
    }
  });
  return y;
}

/** 案C 残りを少なく：在庫の少ない池から、必要の残りの割合が大きい生産者へ順に配り、池を使い切る */
function caseC(units, lineKeys, S, step) {
  const y = units.map(() => lineKeys.map(() => 0));
  const left = { ...S };
  const needLeft = units.map((u) => u.need);
  const order = lineKeys.map((l, j) => j).filter((j) => S[lineKeys[j]] > EPS).sort((a, b) => S[lineKeys[a]] - S[lineKeys[b]]);
  order.forEach((j) => {
    const l = lineKeys[j];
    let guard = 5000;
    while (guard-- > 0) {
      const i = units
        .map((u, ii) => ii)
        .filter((ii) => units[ii].elig.has(l) && needLeft[ii] >= step - EPS && left[l] >= units[ii].mult * step - EPS)
        .sort((a, b) => needLeft[b] / (units[b].need || 1) - needLeft[a] / (units[a].need || 1))[0];
      if (i === undefined) break;
      y[i][j] += step;
      needLeft[i] -= step;
      left[l] -= units[i].mult * step;
    }
  });
  return y;
}

/**
 * 案B 生簀をまとめる：生簀を大きい順に、1つの池でまるごと埋める。池は「均等の目安より少ない池」を優先。
 * まるごと埋まる池が無い生簀だけ、在庫の多い池から step ごとに分けて入れる
 */
function caseB(units, lineKeys, S, step) {
  const ideal = ipf(units, lineKeys, S);
  const y = units.map(() => lineKeys.map(() => 0));
  const left = { ...S };
  const queues = units.map((u) => [...u.slots].sort((a, b) => b - a));
  const order = units.map((u, i) => i).sort((a, b) => units[b].need - units[a].need);
  let progressed = true;
  while (progressed) {
    progressed = false;
    order.forEach((i) => {
      const u = units[i];
      if (!queues[i].length) return;
      let cr = queues[i].shift();
      progressed = true;
      const whole = lineKeys
        .map((l, j) => j)
        .filter((j) => u.elig.has(lineKeys[j]) && left[lineKeys[j]] >= u.mult * cr - EPS)
        .sort((a, b) => ideal[i][b] - y[i][b] - (ideal[i][a] - y[i][a]) || left[lineKeys[b]] - left[lineKeys[a]])[0];
      if (whole !== undefined && ideal[i][whole] - y[i][whole] > -cr / 2) {
        y[i][whole] += cr;
        left[lineKeys[whole]] -= u.mult * cr;
        return;
      }
      let guard = 100;
      while (cr >= step - EPS && guard-- > 0) {
        const j = lineKeys
          .map((l, jj) => jj)
          .filter((jj) => u.elig.has(lineKeys[jj]) && left[lineKeys[jj]] >= u.mult * step - EPS)
          .sort((a, b) => ideal[i][b] - y[i][b] - (ideal[i][a] - y[i][a]) || left[lineKeys[b]] - left[lineKeys[a]])[0];
        if (j === undefined) break;
        const can = floorStep(left[lineKeys[j]] / u.mult, step);
        const amt = Math.min(floorStep(cr, step), can);
        if (amt <= 0) break;
        y[i][j] += amt;
        left[lineKeys[j]] -= u.mult * amt;
        cr -= amt;
      }
    });
  }
  return y;
}

/** 合計を total（step の倍数）にそろえて step に丸める（端数の大きい所から） */
function roundTo(values, total, step) {
  const y = values.map((v) => floorStep(Math.max(0, v), step));
  let rest = total - sum(y);
  const idx = values.map((v, i) => i).sort((a, b) => values[b] - y[b] - (values[a] - y[a]));
  for (let k = 0; rest >= step - EPS && k < idx.length * 10; k++) {
    const i = idx[k % idx.length];
    if (values[i] > EPS) {
      y[i] += step;
      rest -= step;
    }
  }
  return y;
}

export const CASES = [
  { id: 'A', name: '案A 均等寄り', fn: caseA, note: 'どの生産者にも、池の割合ができるだけ同じになるように配ります' },
  { id: 'B', name: '案B 生簀をまとめる', fn: caseB, note: '1つの生簀には、なるべく1つの池からまるごと入れます' },
  { id: 'C', name: '案C 残りを少なく', fn: caseC, note: '在庫の少ない池から使い切り、池の半端が残りにくいようにします' },
];

/**
 * 案を作る
 * input：{
 *   lines: [{key, ikeba, origin}], supply: {lineKey: kg}, kaimens: [海面業者ID]（並び順）,
 *   ikesu: {海面業者ID: [{count, ton}]}, checks: {海面業者ID: [lineKey]}, groups: [{name, members: [{kaimen, strict}]}],
 *   fixed: {"海面業者ID|lineKey": kg}, step
 * }
 * 戻り値：{ base, cases: [{id, name, note, cells, members, lineRest, metrics}], warnings }
 */
export function buildCases(input) {
  const step = input.step || 1000;
  const lineKeys = input.lines.map((l) => l.key);
  const warnings = [];
  const fixedOf = (k, l) => Number(input.fixed[`${k}|${l}`] || 0);

  // 生産者ごとの土台
  const base = {};
  input.kaimens.forEach((k) => {
    const slots = slotsOf(input.ikesu[k]);
    const target = sum(slots);
    const fixedTotal = sum(lineKeys.map((l) => fixedOf(k, l)));
    base[k] = {
      kaimen: k,
      slots,
      target,
      fixedTotal,
      rem: fillSlots(slots, fixedTotal),
      elig: new Set(input.checks[k] || []),
    };
    if (target > 0 && fixedTotal > target + EPS) warnings.push({ kaimen: k, text: '実績（固定）が生簀の合計を超えています' });
  });
  const active = input.kaimens.filter((k) => base[k].target > 0);
  input.kaimens.forEach((k) => {
    if (base[k].target <= 0 && base[k].fixedTotal > 0) warnings.push({ kaimen: k, text: '生簀が入っていないので配りません（実績はあります）' });
  });
  active.forEach((k) => {
    if (base[k].elig.size === 0) warnings.push({ kaimen: k, text: 'チェックの付いた池がないので配れません' });
  });

  // 池の残り（出荷見込み − 固定した分）
  const S0 = {};
  lineKeys.forEach((l) => {
    const fixedLine = sum(input.kaimens.map((k) => fixedOf(k, l)));
    S0[l] = Math.max(0, Number(input.supply[l] || 0) - fixedLine);
    if (Number(input.supply[l] || 0) > 0 && fixedLine > Number(input.supply[l] || 0) + EPS) {
      warnings.push({ line: l, text: '実績（固定）が出荷見込みを超えています' });
    }
  });
  const S = { ...S0 };

  // 単位（そろえる組はまとめて1つ）
  const inGroup = new Set();
  const units = [];
  const catchUp = {}; // kaimen → {line: kg}（必ず同じ の生産者を、池ごとの実績の多い人にそろえる分）
  (input.groups || []).forEach((g) => {
    const mem = g.members.filter((m) => active.includes(m.kaimen));
    if (mem.length < 2) return;
    let strict = mem.filter((m) => m.strict).map((m) => m.kaimen);
    let loose = mem.filter((m) => !m.strict).map((m) => m.kaimen);
    if (strict.length === 0) {
      strict = [loose[0]];
      loose = loose.slice(1);
    }
    const t0 = base[strict[0]].target;
    const diff = strict.filter((k) => Math.abs(base[k].target - t0) > EPS);
    if (diff.length) {
      warnings.push({ group: g.name, text: '「必ず同じ」の生産者の生簀の合計が違うので、そろえずに配ります' });
      return;
    }
    const elig = new Set([...base[strict[0]].elig].filter((l) => mem.every((m) => base[m.kaimen].elig.has(l))));
    if (mem.some((m) => base[m.kaimen].elig.size !== elig.size)) {
      warnings.push({ group: g.name, text: '組の中でチェックが違うので、全員にチェックの付いた池だけで配ります' });
    }
    // 実績のそろえ：池ごとに、必ず同じ の生産者の実績の一番多い人に合わせる
    let cuTotal = 0;
    strict.forEach((k) => (catchUp[k] = {}));
    lineKeys.forEach((l) => {
      const top = Math.max(...strict.map((k) => fixedOf(k, l)));
      strict.forEach((k) => {
        const c = top - fixedOf(k, l);
        if (c > EPS) {
          catchUp[k][l] = c;
          cuTotal += c;
        }
      });
    });
    if (cuTotal > EPS) {
      lineKeys.forEach((l) => {
        const need = sum(strict.map((k) => catchUp[k][l] || 0));
        if (need > S[l] + EPS) warnings.push({ group: g.name, line: l, text: '実績をそろえる分の在庫が足りません' });
        S[l] = Math.max(0, S[l] - need);
      });
    }
    const cuPer = sum(Object.values(catchUp[strict[0]] || {}));
    units.push({
      id: `G:${g.name}`,
      group: g.name,
      strict,
      loose: loose.map((k) => ({ kaimen: k, r: base[k].target / t0, need: 0 })),
      head: strict[0],
      pre: base[strict[0]].fixedTotal + cuPer, // 実績＋そろえる分
      elig,
    });
    mem.forEach((m) => inGroup.add(m.kaimen));
  });
  active
    .filter((k) => !inGroup.has(k))
    .forEach((k) => units.push({ id: k, strict: [k], loose: [], head: k, pre: base[k].fixedTotal, elig: base[k].elig }));

  // 在庫が足りないとき：生簀の数は変えずに、全員の生簀の量（シーズン全体）を同じ割合 f で減らす。
  // 多く入る生産者ほど多く減る。実績がすでに f の量を超えている人は、それ以上は配らない
  const headNeed = (u, f) => Math.max(0, base[u.head].target * f - u.pre);
  const looseNeed = (k, f) => Math.max(0, base[k].target * f - base[k].fixedTotal);
  const consumption = (f) => sum(units.map((u) => u.strict.length * headNeed(u, f) + sum(u.loose.map((x) => looseNeed(x.kaimen, f)))));
  const totalSupply = sum(lineKeys.map((l) => S[l]));
  const totalNeed = consumption(1);
  let scale = 1;
  if (totalNeed > totalSupply + EPS && totalNeed > 0) {
    let lo = 0;
    let hi = 1;
    for (let it = 0; it < 60; it++) {
      const mid = (lo + hi) / 2;
      if (consumption(mid) > totalSupply) hi = mid;
      else lo = mid;
    }
    scale = lo;
  }
  units.forEach((u) => {
    u.need = floorStep(headNeed(u, scale), step);
    u.loose.forEach((x) => (x.need = floorStep(looseNeed(x.kaimen, scale), step)));
    // 在庫を取っておく重み：だいたい の生産者の分も、組の配分といっしょに取っておく
    u.mult = u.strict.length + (u.need > EPS ? sum(u.loose.map((x) => x.need / u.need)) : 0);
    if (u.mult <= EPS) u.mult = 1;
    // 生簀の残り（減らしたときは、生簀ごとの量も同じ割合で減らし、1t単位に切り下げる）
    const caps = base[u.head].slots.map((c) => (scale < 1 ? c * scale : c));
    u.slots = fillSlots(caps, u.pre)
      .map((c) => (scale < 1 ? floorStep(c, step) : c))
      .filter((c) => c > EPS);
  });

  const cases = CASES.map((c) => {
    const y = c.fn(units, lineKeys, S, step);
    // 生産者ごとの配分に戻す
    const alloc = {}; // kaimen → {line: kg}
    units.forEach((u, i) => {
      u.strict.forEach((k) => {
        alloc[k] = {};
        lineKeys.forEach((l, j) => {
          const v = y[i][j] + (catchUp[k]?.[l] || 0);
          if (v > EPS) alloc[k][l] = v;
        });
      });
      // だいたい の生産者：組の池の割合（実績＋配分）× 生簀の量の比 − 自分の実績
      u.loose.forEach(({ kaimen, r, need }) => {
        const k0 = u.strict[0];
        const want = lineKeys.map((l, j) => {
          if (!u.elig.has(l) && !(fixedOf(k0, l) > 0)) return 0;
          const groupTotal = fixedOf(k0, l) + (catchUp[k0]?.[l] || 0) + y[i][j];
          return Math.max(0, groupTotal * r - fixedOf(kaimen, l));
        });
        const total = need;
        const wantSum = sum(want);
        const scaled = wantSum > EPS ? want.map((v) => (v * total) / wantSum) : want;
        const rounded = roundTo(scaled, Math.min(total, floorStep(wantSum + step / 2, step)), step);
        alloc[kaimen] = {};
        lineKeys.forEach((l, j) => rounded[j] > EPS && (alloc[kaimen][l] = rounded[j]));
      });
    });

    // 池の残り（だいたい の生産者の丸めで足りなくなった池は、その分を減らす）
    const lineRest = {};
    lineKeys.forEach((l) => {
      lineRest[l] = S0[l] - sum(Object.keys(alloc).map((k) => alloc[k][l] || 0));
    });
    lineKeys.forEach((l) => {
      if (lineRest[l] < -EPS) {
        // だいたい の生産者から減らす
        let over = -lineRest[l];
        units.forEach((u) =>
          u.loose.forEach(({ kaimen }) => {
            const v = alloc[kaimen]?.[l] || 0;
            const cut = Math.min(v, Math.ceil((over - EPS) / step) * step);
            if (cut > 0 && over > EPS) {
              alloc[kaimen][l] = v - cut;
              over -= cut;
              lineRest[l] += cut;
            }
          })
        );
      }
    });
    // だいたい の生産者でまだ足りない分は、組のチェックの付いた池のうち、残りの多い池から埋める
    units.forEach((u) =>
      u.loose.forEach(({ kaimen, need }) => {
        let lack = need - sum(Object.values(alloc[kaimen] || {}));
        let guard = 500;
        while (lack >= step - EPS && guard-- > 0) {
          const l = lineKeys.filter((x) => u.elig.has(x) && lineRest[x] >= step - EPS).sort((p, q) => lineRest[q] - lineRest[p])[0];
          if (!l) break;
          alloc[kaimen][l] = (alloc[kaimen][l] || 0) + step;
          lineRest[l] -= step;
          lack -= step;
        }
      })
    );
    // 最後に：まだ足りない単位を、残った在庫で埋める（必ず同じ の生産者は全員に同じ量を足す）
    units.forEach((u) => {
      const k0 = u.strict[0];
      let lack = u.need - sum(lineKeys.map((l) => (alloc[k0]?.[l] || 0) - (catchUp[k0]?.[l] || 0)));
      let guard = 500;
      while (lack >= step - EPS && guard-- > 0) {
        const n = u.strict.length;
        const l = lineKeys.filter((x) => u.elig.has(x) && lineRest[x] >= n * step - EPS).sort((p, q) => lineRest[q] - lineRest[p])[0];
        if (!l) break;
        u.strict.forEach((k) => (alloc[k][l] = (alloc[k][l] || 0) + step));
        lineRest[l] -= n * step;
        lack -= step;
      }
    });

    // 生産者ごとのまとめ
    const members = {};
    const cells = {};
    let mixed = 0;
    let short = 0;
    input.kaimens.forEach((k) => {
      const b = base[k];
      const a = alloc[k] || {};
      const allocTotal = sum(Object.values(a));
      lineKeys.forEach((l) => a[l] > EPS && (cells[`${k}|${l}`] = a[l]));
      const slots = packSlots(
        lineKeys.map((l) => ({ line: l, kg: a[l] || 0 })),
        b.rem.filter((c) => c > EPS)
      );
      const mix = slots.filter((s) => s.parts.length > 1).length;
      mixed += mix;
      // 減らした分（在庫不足で生簀の量を減らした分）と、それでも配れなかった分（不足）を分ける
      const reduced = scale < 1 ? b.target * (1 - scale) : 0;
      const lack = Math.max(0, b.target - reduced - b.fixedTotal - allocTotal);
      short += lack;
      members[k] = {
        target: b.target,
        fixed: b.fixedTotal,
        alloc: allocTotal,
        short: lack,
        reduced,
        slots,
        mixed: mix,
        lines: a,
      };
    });

    // 均等のずれ：生産者ごとに、池の割合（実績＋配分）と、チェックの付いた池の在庫の割合との差（%）
    const devs = [];
    input.kaimens.forEach((k) => {
      const m = members[k];
      const tot = m.fixed + m.alloc;
      if (tot <= EPS) return;
      const el = lineKeys.filter((l) => base[k].elig.has(l) || fixedOf(k, l) > 0);
      const supTot = sum(el.map((l) => Number(input.supply[l] || 0)));
      if (supTot <= EPS) return;
      const d = sum(el.map((l) => Math.abs((fixedOf(k, l) + (m.lines[l] || 0)) / tot - Number(input.supply[l] || 0) / supTot))) / 2;
      devs.push(d);
    });

    return {
      id: c.id,
      name: c.name,
      note: c.note,
      cells,
      members,
      lineRest,
      metrics: {
        allocTotal: sum(Object.values(cells)),
        restTotal: sum(lineKeys.map((l) => Math.max(0, lineRest[l]))),
        shortTotal: short,
        mixedSlots: mixed,
        evenness: devs.length ? Math.round((sum(devs) / devs.length) * 100) : 0,
      },
    };
  });

  if (scale < 1) {
    warnings.unshift({
      text: `在庫が ${Math.round((totalNeed - totalSupply) / 100) / 10}t 足りないため、生簀の数は変えずに、各生簀の量を ${Math.round(scale * 1000) / 10}% に減らして配りました`,
    });
  }
  return { base, cases, warnings, scale, supplyLeft: S0 };
}
