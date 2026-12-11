// Cable routing for the Mix window: right-angled paths that go around the boxes. Geometry only,
// so it can be checked without a browser. The search runs on a grid made of the lines beside
// every box and through every end point, not on pixels.
const Route = (() => {
  const GAP = 7; // clearance kept around a box
  const LANES = [0, 8, 16]; // lines offered beside the left and right edges
  const BEND = 24; // a corner costs as much as this many pixels
  const SHARE = 0.7; // extra cost on a stretch that another source's cable already uses
  const uniq = (list) => [...new Set(list.map(Math.round))].sort((a, b) => a - b);

  // boxes: {l, t, r, b}. links: {from: point, to: point, source}. One list of corners per link,
  // or null where there is no way round.
  function all(boxes, links) {
    const xs = uniq([...boxes.flatMap((b) => LANES.flatMap((d) => [b.l - GAP - d, b.r + GAP + d])), ...links.flatMap((k) => [k.from.x, k.to.x])]);
    const ys = uniq([...boxes.flatMap((b) => [b.t - GAP, b.b + GAP]), ...links.flatMap((k) => [k.from.y, k.to.y])]);
    const nx = xs.length, ny = ys.length, n = nx * ny;
    const ix = new Map(xs.map((x, i) => [x, i])), iy = new Map(ys.map((y, i) => [y, i]));
    // Edges of the grid: from vertex v to the right (across) and downwards (down).
    const across = new Uint8Array(n), down = new Uint8Array(n), usedA = new Int32Array(n), usedD = new Int32Array(n);
    for (const b of boxes) {
      const l = Math.round(b.l - GAP), r = Math.round(b.r + GAP), t = Math.round(b.t - GAP), u = Math.round(b.b + GAP);
      for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
        if (i + 1 < nx && ys[j] > t && ys[j] < u && xs[i] < r && xs[i + 1] > l) across[j * nx + i] = 1;
        if (j + 1 < ny && xs[i] > l && xs[i] < r && ys[j] < u && ys[j + 1] > t) down[j * nx + i] = 1;
      }
    }
    // A state is a vertex and how it was reached: 0 start, 1 sideways, 2 up or down.
    const cost = new Float64Array(n * 3), back = new Int32Array(n * 3), seen = new Int32Array(n * 3), done = new Int32Array(n * 3);
    const heap = [], key = [];
    const push = (s, f) => {
      let i = heap.length;
      for (let p; i > 0 && key[(p = (i - 1) >> 1)] > f; i = p) { heap[i] = heap[p]; key[i] = key[p]; }
      heap[i] = s; key[i] = f;
    };
    const pop = () => {
      const top = heap[0], s = heap.pop(), f = key.pop(), len = heap.length;
      if (len) {
        let i = 0;
        for (let c = 1; c < len; c = 2 * i + 1) {
          if (c + 1 < len && key[c + 1] < key[c]) c++;
          if (key[c] >= f) break;
          heap[i] = heap[c]; key[i] = key[c]; i = c;
        }
        heap[i] = s; key[i] = f;
      }
      return top;
    };
    function search(link, stamp) {
      const si = ix.get(Math.round(link.from.x)), sj = iy.get(Math.round(link.from.y)), gi = ix.get(Math.round(link.to.x)), gj = iy.get(Math.round(link.to.y));
      const goal = gj * nx + gi, id = link.source + 1;
      const left = (i, j) => Math.abs(xs[i] - xs[gi]) + Math.abs(ys[j] - ys[gj]) + (i !== gi && j !== gj ? BEND : 0);
      heap.length = key.length = 0;
      const start = (sj * nx + si) * 3;
      seen[start] = stamp; cost[start] = 0; back[start] = -1;
      push(start, left(si, sj));
      while (heap.length) {
        const s = pop();
        if (done[s] === stamp) continue;
        done[s] = stamp;
        const v = (s / 3) | 0, dir = s % 3, i = v % nx, j = (v / nx) | 0;
        if (v === goal) return trace(s);
        const step = (to, way, ti, tj, len, used, edge) => {
          const t = to * 3 + way;
          if (done[t] === stamp) return;
          const c = cost[s] + len * (used[edge] && used[edge] !== id ? 1 + SHARE : 1) + (dir && dir !== way ? BEND : 0);
          if (seen[t] === stamp && cost[t] <= c) return;
          seen[t] = stamp; cost[t] = c; back[t] = s;
          push(t, c + left(ti, tj));
        };
        if (i + 1 < nx && !across[v]) step(v + 1, 1, i + 1, j, xs[i + 1] - xs[i], usedA, v);
        if (i > 0 && !across[v - 1]) step(v - 1, 1, i - 1, j, xs[i] - xs[i - 1], usedA, v - 1);
        if (j + 1 < ny && !down[v]) step(v + nx, 2, i, j + 1, ys[j + 1] - ys[j], usedD, v);
        if (j > 0 && !down[v - nx]) step(v - nx, 2, i, j - 1, ys[j] - ys[j - 1], usedD, v - nx);
      }
      return null;
      function trace(end) {
        const points = [];
        for (let s = end; s >= 0; s = back[s]) {
          const v = (s / 3) | 0;
          points.push({ x: xs[v % nx], y: ys[(v / nx) | 0] });
          const p = back[s];
          if (p < 0) break;
          const u = (p / 3) | 0;
          if (u !== v) { const edge = Math.min(u, v); (Math.abs(u - v) === 1 ? usedA : usedD)[edge] = id; }
        }
        return points.reverse();
      }
    }
    // Short cables first: they have the least choice.
    const order = links.map((k, i) => i).sort((a, b) => span(links[a]) - span(links[b]));
    const found = [];
    order.forEach((i, k) => { found[i] = search(links[i], k + 1); });
    return found;
  }
  const span = (k) => Math.abs(k.to.x - k.from.x) + Math.abs(k.to.y - k.from.y);

  // The corners as an SVG path, rounded.
  function draw(points, radius = 5) {
    const p = points.filter((q, i) => !i || Math.abs(q.x - points[i - 1].x) > 0.5 || Math.abs(q.y - points[i - 1].y) > 0.5);
    const straight = (a, b, c) => (Math.abs(a.x - b.x) < 0.5 && Math.abs(b.x - c.x) < 0.5) || (Math.abs(a.y - b.y) < 0.5 && Math.abs(b.y - c.y) < 0.5);
    const c = p.filter((q, i) => !i || i === p.length - 1 || !straight(p[i - 1], q, p[i + 1]));
    const toward = (a, b, d) => { const len = Math.hypot(b.x - a.x, b.y - a.y) || 1, k = Math.min(d, len / 2) / len; return `${a.x + (b.x - a.x) * k} ${a.y + (b.y - a.y) * k}`; };
    let out = `M${c[0].x} ${c[0].y}`;
    for (let i = 1; i < c.length - 1; i++) out += `L${toward(c[i], c[i - 1], radius)}Q${c[i].x} ${c[i].y} ${toward(c[i], c[i + 1], radius)}`;
    return out + `L${c[c.length - 1].x} ${c[c.length - 1].y}`;
  }
  return { all, draw, GAP };
})();
