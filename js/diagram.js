/**
 * Modular SVG Topology Diagram Generator
 *
 * Layered (left-to-right) flow layout computed entirely from topology.json + containers.json:
 *   1. Services with identical connections in the same stack (e.g. Sonarr + Radarr) are drawn as one group,
 *      which removes the unavoidable criss-cross between "twin" services.
 *   2. Nodes are placed in columns by their distance to the final sink (storage), so every edge points right.
 *   3. Node order inside each column is optimised to minimise line crossings (barycenter sweeps + swaps).
 *   4. Every edge gets its own port on each card and its own vertical track between columns, so
 *      lines never overlap one another; with no ordering inversion they cannot cross either.
 * Services that take part in no flow are listed under their stack below the flow map.
 * No hardcoded coordinates, no fake telemetry.
 */

const FLOW_COLORS = {
  vpn: '#8b5cf6',
  exterior: '#06b6d4',
  automation: '#f97316',
  ai: '#eab308',
  storage: '#3b82f6'
};

const CARD_W = 152;
const CARD_H = 50;
const GROUP_PAD = 8;
const GROUP_GAP = 6;
const STORAGE_W = 190;
const INGRESS_W = 150;
const INGRESS_H = 40;
const DUMMY_H = 4;
const NODE_GAP = 26;
const PORT_STEP = 11;
const TRACK_STEP = 11;
const MIN_COL_GAP = 120;
const MARGIN = 30;

const esc = (t) => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// "TV Request" + "Movie Request" -> "TV / Movie Request"; identical labels collapse to one.
function mergeLabels(labels) {
  const uniq = [...new Set(labels.filter(Boolean))];
  if (uniq.length <= 1) return uniq[0] || '';
  const split = uniq.map(l => l.split(' '));
  const last = split[0][split[0].length - 1];
  if (split.every(w => w.length > 1 && w[w.length - 1] === last)) {
    return `${split.map(w => w.slice(0, -1).join(' ')).join(' / ')} ${last}`;
  }
  return uniq.join(' / ');
}

function wrapText(text, maxChars) {
  const words = String(text).split(/\s+/);
  const lines = [];
  let cur = '';
  words.forEach(w => {
    if (cur && (cur + ' ' + w).length > maxChars) { lines.push(cur); cur = w; } else { cur = cur ? cur + ' ' + w : w; }
  });
  if (cur) lines.push(cur);
  return lines;
}

// Small deterministic PRNG so the layout is identical on every render.
function prng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

// Least-squares placement of ordered boxes around desired centres with minimum separation (pool adjacent violators).
function packColumn(desired, minSep) {
  const n = desired.length;
  const off = [0];
  for (let i = 1; i < n; i++) off[i] = off[i - 1] + minSep[i - 1];
  const blocks = [];
  for (let i = 0; i < n; i++) {
    blocks.push({ sum: desired[i] - off[i], cnt: 1, start: i });
    while (blocks.length > 1) {
      const b = blocks[blocks.length - 1], a = blocks[blocks.length - 2];
      if (a.sum / a.cnt <= b.sum / b.cnt) break;
      a.sum += b.sum; a.cnt += b.cnt; blocks.pop();
    }
  }
  const out = new Array(n);
  blocks.forEach((b, bi) => {
    const end = bi + 1 < blocks.length ? blocks[bi + 1].start : n;
    for (let i = b.start; i < end; i++) out[i] = b.sum / b.cnt + off[i];
  });
  return out;
}

export function buildTopologyLayout(topology, containers) {
  const stacks = topology.stacks || [];
  const ingressList = topology.ingress || [];
  const storageNodes = topology.storageNodes || [];
  const flows = topology.flows || {};

  const stackOf = {};
  stacks.forEach(st => (st.containers || []).forEach(k => { stackOf[k] = st; }));

  const kindOf = (key) => {
    if (ingressList.some(i => i.id === key)) return 'ingress';
    if (storageNodes.some(s => s.id === key)) return 'storage';
    if (containers[key]) return 'container';
    return null;
  };

  // ---- 1. Raw edges --------------------------------------------------------
  const rawEdges = [];
  Object.keys(flows).forEach(flowKey => {
    (flows[flowKey] || []).forEach(conn => {
      if (!kindOf(conn.from) || !kindOf(conn.to) || conn.from === conn.to) return;
      rawEdges.push({ flowKey, from: conn.from, to: conn.to, label: conn.label || '' });
    });
  });
  const connected = new Set();
  rawEdges.forEach(e => { connected.add(e.from); connected.add(e.to); });

  // ---- 2. Twin grouping ----------------------------------------------------
  const signature = (key) => {
    const ins = rawEdges.filter(e => e.to === key).map(e => `${e.flowKey}<${e.from}`).sort();
    const outs = rawEdges.filter(e => e.from === key).map(e => `${e.flowKey}>${e.to}`).sort();
    return `${stackOf[key]?.id || ''}|${ins.join(',')}|${outs.join(',')}`;
  };
  const boxOf = {};
  const boxes = {};
  const sigToBox = {};
  [...connected].forEach(key => {
    const kind = kindOf(key);
    let boxId = key;
    if (kind === 'container') {
      const sig = signature(key);
      if (sigToBox[sig]) boxId = sigToBox[sig]; else sigToBox[sig] = key;
    }
    if (!boxes[boxId]) boxes[boxId] = { id: boxId, kind, members: [] };
    boxes[boxId].members.push(key);
    boxOf[key] = boxId;
  });
  Object.values(boxes).forEach(b => {
    if (b.kind === 'container' && b.members.length > 1) {
      b.kind = 'group';
      b.w = CARD_W + GROUP_PAD * 2;
      b.h = b.members.length * CARD_H + (b.members.length - 1) * GROUP_GAP + GROUP_PAD * 2 + 12;
    } else if (b.kind === 'container') {
      b.w = CARD_W; b.h = CARD_H;
    } else if (b.kind === 'ingress') {
      b.w = INGRESS_W; b.h = INGRESS_H;
      b.data = ingressList.find(i => i.id === b.id);
    } else {
      b.data = storageNodes.find(s => s.id === b.id);
      const m = String(b.data.label).match(/^(.*?)\s*\((.*)\)\s*$/);
      b.title = wrapText(m ? m[1] : b.data.label, 30);
      b.detail = m ? wrapText(m[2], 36) : [];
      b.w = STORAGE_W;
      b.h = 22 + b.title.length * 13 + b.detail.length * 11;
    }
  });

  // ---- 3. Box-level edges (twins share one line, labels merged) -------------
  const edgeMap = {};
  rawEdges.forEach(e => {
    const a = boxOf[e.from], b = boxOf[e.to];
    if (a === b) return;
    const k = `${e.flowKey}|${a}|${b}`;
    if (!edgeMap[k]) edgeMap[k] = { id: k, flowKey: e.flowKey, from: a, to: b, labels: [], conns: [] };
    edgeMap[k].labels.push(e.label);
    edgeMap[k].conns.push(e);
  });
  const edges = Object.values(edgeMap);
  edges.forEach(e => { e.label = mergeLabels(e.labels); });

  // ---- 4. Layering: distance to sink (as late as possible), back edges ignored --
  const boxIds = Object.keys(boxes);
  const outE = {}; boxIds.forEach(id => { outE[id] = []; });
  edges.forEach(e => outE[e.from].push(e));
  const depth = {}; const visiting = new Set();
  const dist = (id) => {
    if (depth[id] !== undefined) return depth[id];
    visiting.add(id);
    let d = 0;
    outE[id].forEach(e => {
      if (visiting.has(e.to)) { e.back = true; return; }
      d = Math.max(d, dist(e.to) + 1);
    });
    visiting.delete(id);
    depth[id] = d;
    return d;
  };
  boxIds.forEach(dist);
  const maxDepth = Math.max(0, ...boxIds.map(id => depth[id]));
  const layerOf = {};
  boxIds.forEach(id => { layerOf[id] = maxDepth - depth[id]; });
  // Sources sit one column before their nearest target, keeping their lines short.
  boxIds.forEach(id => {
    if (edges.some(e => e.to === id && !e.back)) return;
    const targets = outE[id].filter(e => !e.back).map(e => layerOf[e.to]);
    if (targets.length) layerOf[id] = Math.min(...targets) - 1;
  });

  // ---- 5. Dummy nodes so every segment spans exactly one column gap ---------
  const nodes = {};
  boxIds.forEach(id => { nodes[id] = { id, box: boxes[id], layer: layerOf[id], h: boxes[id].h, w: boxes[id].w }; });
  const segs = [];
  edges.forEach(e => {
    if (e.back) return;
    e.chain = [e.from];
    for (let l = layerOf[e.from] + 1; l < layerOf[e.to]; l++) {
      const did = `~${e.id}~${l}`;
      nodes[did] = { id: did, dummy: true, edge: e, layer: l, h: DUMMY_H, w: 0 };
      e.chain.push(did);
    }
    e.chain.push(e.to);
    for (let i = 0; i < e.chain.length - 1; i++) segs.push({ edge: e, a: e.chain[i], b: e.chain[i + 1], idx: i });
  });
  const nLayers = maxDepth + 1;
  const layers = Array.from({ length: nLayers }, () => []);
  Object.values(nodes).forEach(n => layers[n.layer].push(n.id));
  const segsBetween = Array.from({ length: nLayers }, () => []);
  segs.forEach(s => segsBetween[nodes[s.a].layer].push(s));
  const upNbrs = {}, downNbrs = {};
  Object.keys(nodes).forEach(id => { upNbrs[id] = []; downNbrs[id] = []; });
  segs.forEach(s => { downNbrs[s.a].push(s.b); upNbrs[s.b].push(s.a); });

  // ---- 6. Crossing minimisation --------------------------------------------
  const countCross = (order) => {
    const pos = {};
    order.forEach(layer => layer.forEach((id, i) => { pos[id] = i; }));
    let c = 0;
    segsBetween.forEach(list => {
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
        const s = list[i], t = list[j];
        if ((pos[s.a] - pos[t.a]) * (pos[s.b] - pos[t.b]) < 0) c++;
      }
    });
    return c;
  };
  const sweep = (order, down) => {
    const range = down ? [...Array(nLayers).keys()].slice(1) : [...Array(nLayers).keys()].reverse().slice(1);
    range.forEach(l => {
      const ref = order[down ? l - 1 : l + 1];
      const pos = {}; ref.forEach((id, i) => { pos[id] = i; });
      const cur = order[l];
      const bary = {};
      cur.forEach((id, i) => {
        const nb = (down ? upNbrs : downNbrs)[id].filter(x => pos[x] !== undefined);
        bary[id] = nb.length ? nb.reduce((s, x) => s + pos[x], 0) / nb.length : i;
      });
      order[l] = [...cur].sort((a, b) => bary[a] - bary[b]);
    });
  };
  const transpose = (order) => {
    let improved = true, guard = 0;
    while (improved && guard++ < 20) {
      improved = false;
      for (let l = 0; l < nLayers; l++) for (let i = 0; i < order[l].length - 1; i++) {
        const before = countCross(order);
        [order[l][i], order[l][i + 1]] = [order[l][i + 1], order[l][i]];
        if (countCross(order) < before) improved = true;
        else [order[l][i], order[l][i + 1]] = [order[l][i + 1], order[l][i]];
      }
    }
  };
  const rand = prng(42);
  let best = null, bestC = Infinity;
  for (let attempt = 0; attempt < 24 && bestC > 0; attempt++) {
    const order = layers.map(l => [...l]);
    if (attempt > 0) order.forEach(l => { for (let i = l.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [l[i], l[j]] = [l[j], l[i]]; } });
    for (let it = 0; it < 8; it++) { sweep(order, it % 2 === 0); }
    transpose(order);
    const c = countCross(order);
    if (c < bestC) { bestC = c; best = order.map(l => [...l]); }
  }
  const order = best;
  const rank = {};
  order.forEach(layer => layer.forEach((id, i) => { rank[id] = i; }));

  // ---- 7. Ports: each segment gets its own slot on its node, sorted by the far end --
  Object.values(nodes).forEach(n => {
    if (n.dummy) return;
    const ins = upNbrs[n.id].length, outs = downNbrs[n.id].length;
    n.h = Math.max(n.h, (Math.max(ins, outs) + 1) * PORT_STEP);
  });
  const portOff = {}; // `${segIndex}:a|b` -> offset from node centre
  const assignPorts = () => {
    Object.values(nodes).forEach(n => {
      const outSegs = segs.filter(s => s.a === n.id).sort((s, t) => (nodes[s.b].y ?? rank[s.b]) - (nodes[t.b].y ?? rank[t.b]) || rank[s.b] - rank[t.b]);
      const inSegs = segs.filter(s => s.b === n.id).sort((s, t) => (nodes[s.a].y ?? rank[s.a]) - (nodes[t.a].y ?? rank[t.a]) || rank[s.a] - rank[t.a]);
      // A dummy is a pass-through: its single in and out share the same y.
      const place = (list, side) => list.forEach((s, i) => {
        portOff[`${segs.indexOf(s)}:${side}`] = n.dummy ? 0 : (i - (list.length - 1) / 2) * PORT_STEP;
      });
      place(outSegs, 'a');
      place(inSegs, 'b');
    });
  };

  // ---- 8. Vertical placement: pull nodes level with their neighbours, keep order --
  order.forEach(layer => {
    let y = 0;
    layer.forEach(id => { nodes[id].y = y + nodes[id].h / 2; y += nodes[id].h + NODE_GAP; });
  });
  const sepFor = (a, b) => (nodes[a].h + nodes[b].h) / 2 + (nodes[a].dummy && nodes[b].dummy ? TRACK_STEP : NODE_GAP);
  for (let iter = 0; iter < 12; iter++) {
    assignPorts();
    const down = iter % 2 === 0;
    const seq = down ? [...Array(nLayers).keys()] : [...Array(nLayers).keys()].reverse();
    seq.forEach(l => {
      const layer = order[l];
      const desired = layer.map(id => {
        const pulls = [];
        segs.forEach((s, si) => {
          if (s.b === id && (down || iter > 6)) pulls.push(nodes[s.a].y + portOff[`${si}:a`] - portOff[`${si}:b`]);
          if (s.a === id && (!down || iter > 6)) pulls.push(nodes[s.b].y + portOff[`${si}:b`] - portOff[`${si}:a`]);
        });
        if (!pulls.length) return nodes[id].y;
        pulls.sort((p, q) => p - q);
        const m = pulls.length >> 1;
        return pulls.length % 2 ? pulls[m] : (pulls[m - 1] + pulls[m]) / 2;
      });
      const sep = layer.slice(0, -1).map((id, i) => sepFor(id, layer[i + 1]));
      const ys = packColumn(desired, sep);
      layer.forEach((id, i) => { nodes[id].y = ys[i]; });
    });
  }
  assignPorts();
  // Snap near-straight segments dead straight, then normalise to positive coordinates.
  let minY = Infinity, maxY = -Infinity;
  Object.values(nodes).forEach(n => { minY = Math.min(minY, n.y - n.h / 2); maxY = Math.max(maxY, n.y + n.h / 2); });

  // ---- 9. Tracks per column gap, gap widths and x positions ----------------
  const portY = (s, si, side) => nodes[side === 'a' ? s.a : s.b].y + portOff[`${si}:${side}`];
  const gapTracks = segsBetween.map(list => {
    const bent = list.filter(s => Math.abs(portY(s, segs.indexOf(s), 'a') - portY(s, segs.indexOf(s), 'b')) > 0.5);
    // Downward lines: the higher start takes the track further right. Upward: the lower start does.
    const downs = bent.filter(s => portY(s, segs.indexOf(s), 'b') > portY(s, segs.indexOf(s), 'a'))
      .sort((s, t) => portY(t, segs.indexOf(t), 'a') - portY(s, segs.indexOf(s), 'a'));
    const ups = bent.filter(s => portY(s, segs.indexOf(s), 'b') < portY(s, segs.indexOf(s), 'a'))
      .sort((s, t) => portY(s, segs.indexOf(s), 'a') - portY(t, segs.indexOf(t), 'a'));
    // Interleave greedily: a track may be reused when vertical spans do not overlap and order allows it.
    const tracks = [];
    [...downs, ...ups].forEach(s => {
      const si = segs.indexOf(s);
      const lo = Math.min(portY(s, si, 'a'), portY(s, si, 'b')) - 4;
      const hi = Math.max(portY(s, si, 'a'), portY(s, si, 'b')) + 4;
      s.span = [lo, hi];
      tracks.push([s]);
    });
    return tracks;
  });
  // Shared-track compaction: merge adjacent tracks whose spans are disjoint (keeps relative order valid).
  gapTracks.forEach(tracks => {
    for (let i = tracks.length - 1; i > 0; i--) {
      const prev = tracks[i - 1], cur = tracks[i];
      const clash = cur.some(s => prev.some(t => s.span[0] < t.span[1] && t.span[0] < s.span[1]));
      if (!clash) { prev.push(...cur); tracks.splice(i, 1); }
    }
  });

  const colW = order.map(layer => Math.max(0, ...layer.map(id => nodes[id].w)));
  const gapW = gapTracks.map(t => Math.max(MIN_COL_GAP, (t.length + 1) * TRACK_STEP + 40));
  const colX = [];
  let x = MARGIN;
  for (let l = 0; l < nLayers; l++) { colX[l] = x; x += colW[l] + (l < nLayers - 1 ? gapW[l] : 0); }
  const flowWidth = x + MARGIN;
  const yShift = MARGIN + 20 - minY;
  Object.values(nodes).forEach(n => {
    n.y += yShift;
    n.cx = colX[n.layer] + colW[n.layer] / 2;
    n.left = n.cx - n.w / 2; n.right = n.cx + n.w / 2;
    n.top = n.y - n.h / 2; n.bottom = n.y + n.h / 2;
  });
  const flowHeight = maxY - minY + MARGIN * 2 + 20;

  // ---- 10. Edge paths ------------------------------------------------------
  gapTracks.forEach((tracks, l) => {
    const gapStart = colX[l] + colW[l];
    const w = gapW[l];
    const n = tracks.length;
    // Tracks are listed left->right (see ordering rules above) and centred in the gap.
    tracks.forEach((track, ti) => {
      const tx = gapStart + w / 2 + (ti - (n - 1) / 2) * TRACK_STEP;
      track.forEach(s => { s.trackX = tx; });
    });
  });
  const edgeGeo = edges.filter(e => !e.back).map(e => {
    const pts = [];
    const hsegs = [];
    e.chain.slice(0, -1).forEach((_, i) => {
      const si = segs.findIndex(s => s.edge === e && s.idx === i);
      const s = segs[si];
      const na = nodes[s.a], nb = nodes[s.b];
      const ya = na.y + portOff[`${si}:a`], yb = nb.y + portOff[`${si}:b`];
      const xa = na.dummy ? na.cx : na.right;
      const xb = nb.dummy ? nb.cx : nb.left;
      if (!pts.length) pts.push([xa, ya]);
      if (Math.abs(ya - yb) > 0.5) {
        pts.push([s.trackX, ya], [s.trackX, yb], [xb, yb]);
        hsegs.push([xa, s.trackX, ya], [s.trackX, xb, yb]);
      } else {
        pts.push([xb, yb]);
        hsegs.push([xa, xb, ya]);
      }
    });
    // Merge consecutive horizontal runs at the same y (through dummies) into one.
    const merged = [];
    hsegs.forEach(h => {
      const p = merged[merged.length - 1];
      if (p && Math.abs(p[2] - h[2]) < 0.5 && Math.abs(p[1] - h[0]) < 0.5) p[1] = h[1]; else merged.push([...h]);
    });
    const last = pts[pts.length - 1];
    last[0] -= 3; // leave room for the arrow head
    const d = pts.map((p, i) => `${i ? 'L' : 'M'} ${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
    return { edge: e, d, hsegs: merged };
  });

  // ---- 11. Services outside any flow, grouped by stack ----------------------
  const standalone = stacks.map(st => ({
    stack: st,
    items: (st.containers || []).filter(k => containers[k] && !connected.has(k))
  })).filter(g => g.items.length);
  const looseStorage = storageNodes.filter(s => !connected.has(s.id));

  return { boxes, nodes, edges, edgeGeo, stackOf, flowWidth, flowHeight, standalone, looseStorage, crossings: bestC };
}

export function renderTopologySvg(topology, containers, activeFlow = 'all', selectedNodeKey = null) {
  if (!topology || !containers) return '<div class="text-gray-500 text-xs p-4">Loading topology...</div>';

  const L = buildTopologyLayout(topology, containers);
  const { boxes, nodes, edgeGeo, stackOf } = L;

  // What is "lit": the active flow channel, narrowed further to the selected node's links if one is selected.
  // A selected service without any flow is just outlined; it does not dim the map.
  const selKey = selectedNodeKey && Object.values(boxes).some(b => b.members.includes(selectedNodeKey)) ? selectedNodeKey : null;
  const edgeLit = (e) => {
    const inFlow = activeFlow === 'all' || activeFlow === e.flowKey;
    if (!selKey) return inFlow;
    return inFlow && e.conns.some(c => c.from === selKey || c.to === selKey);
  };
  const litNodes = new Set();
  edgeGeo.forEach(g => {
    if (!edgeLit(g.edge)) return;
    g.edge.conns.forEach(c => {
      if (selKey && c.from !== selKey && c.to !== selKey) return; // twin's own links stay dim
      litNodes.add(c.from); litNodes.add(c.to);
    });
  });
  if (selKey) litNodes.add(selKey);
  const anyFilter = activeFlow !== 'all' || !!selKey;
  const nodeOpacity = (key) => (!anyFilter || litNodes.has(key) ? 1 : 0.28);

  // ---- Edges ----
  let pathsMarkup = '';
  let labelsMarkup = '';
  const placed = Object.values(nodes).filter(n => !n.dummy).map(n => [n.left - 2, n.top - 2, n.right + 2, n.bottom + 2]);
  const overlaps = (r) => placed.some(p => r[0] < p[2] && p[0] < r[2] && r[1] < p[3] && p[1] < r[3]);
  // Draw dimmed lines first so lit ones sit on top.
  const sorted = [...edgeGeo].sort((a, b) => Number(edgeLit(a.edge)) - Number(edgeLit(b.edge)));
  sorted.forEach(({ edge, d }) => {
    const lit = edgeLit(edge);
    const color = FLOW_COLORS[edge.flowKey] || '#64748b';
    pathsMarkup += `<path d="${d}" fill="none" stroke="${color}" stroke-width="${lit ? 1.8 : 1}" stroke-opacity="${lit ? 0.95 : (anyFilter ? 0.12 : 0.6)}" stroke-linejoin="round" marker-end="url(#marker-${edge.flowKey}${lit ? '' : '-dim'})"><title>${esc(edge.label)}</title></path>`;
  });
  // Labels: on the longest free horizontal run of each lit edge; otherwise left as hover tooltip.
  edgeGeo.forEach(({ edge, hsegs }) => {
    if (!edge.label || !edgeLit(edge)) return;
    const color = FLOW_COLORS[edge.flowKey] || '#64748b';
    const w = edge.label.length * 4.9 + 12;
    const runs = [...hsegs].sort((a, b) => Math.abs(b[1] - b[0]) - Math.abs(a[1] - a[0]));
    for (const [x0, x1, y] of runs) {
      if (Math.abs(x1 - x0) < w + 16) break;
      const cx = (x0 + x1) / 2;
      const r = [cx - w / 2, y - 7, cx + w / 2, y + 7];
      if (overlaps(r)) continue;
      placed.push(r);
      labelsMarkup += `<g class="pointer-events-none select-none"><rect x="${r[0]}" y="${y - 7}" width="${w}" height="14" rx="4" fill="#09090d" stroke="${color}" stroke-opacity="0.45" stroke-width="0.8" /><text x="${cx}" y="${y + 3}" text-anchor="middle" fill="${color}" class="text-[8px] font-mono font-bold">${esc(edge.label)}</text></g>`;
      break;
    }
  });

  // ---- Nodes ----
  const card = (key, x, y, w = CARD_W, h = CARD_H) => {
    const c = containers[key];
    if (!c) return '';
    const isSelected = selectedNodeKey === key;
    const stackColor = stackOf[key]?.color || '#334155';
    return `<g opacity="${nodeOpacity(key)}" transform="translate(${x}, ${y})"><g onclick="window.selectNode('${esc(key)}')" class="svg-node cursor-pointer"><title>${esc(stackOf[key]?.title || '')}</title><rect width="${w}" height="${h}" rx="10" fill="#111117" stroke="${isSelected ? '#ffffff' : '#22222c'}" stroke-width="${isSelected ? 2 : 1.2}" class="transition-all hover:stroke-violet-400" /><rect x="0" y="10" width="3" height="${h - 20}" rx="1.5" fill="${stackColor}" /><path d="M 0 6 Q 0 0 6 0 L 18 0 L 0 18 Z" fill="${c.color || '#3b82f6'}" opacity="0.4" /><circle cx="${w - 12}" cy="12" r="3" fill="${c.status === 'running' ? '#10b981' : '#6b7280'}" /><text x="12" y="22" class="text-[12px] font-bold fill-white tracking-tight pointer-events-none select-none font-outfit">${esc(c.name)}</text><text x="12" y="38" class="text-[8.5px] font-mono fill-gray-400 font-medium pointer-events-none select-none">${esc(c.cpu)}C • ${esc(c.ram)} • ${esc(c.disk)}</text></g></g>`;
  };

  let nodesMarkup = '';
  Object.values(nodes).forEach(n => {
    if (n.dummy) return;
    const b = n.box;
    if (b.kind === 'container') {
      nodesMarkup += card(b.id, n.left, n.top + (n.h - CARD_H) / 2);
    } else if (b.kind === 'group') {
      const st = stackOf[b.members[0]];
      const groupOpacity = Math.max(...b.members.map(nodeOpacity));
      nodesMarkup += `<g opacity="${groupOpacity}"><rect x="${n.left}" y="${n.top}" width="${n.w}" height="${n.h}" rx="13" fill="#0c0c11" stroke="${st?.color || '#334155'}" stroke-opacity="0.45" stroke-dasharray="3 3" /><text x="${n.left + 10}" y="${n.top + 13}" class="text-[8px] font-mono font-bold uppercase tracking-wider select-none" fill="${st?.color || '#64748b'}">${esc(b.members.length)} × same links</text></g>`;
      const innerH = b.members.length * CARD_H + (b.members.length - 1) * GROUP_GAP;
      const y0 = n.top + 12 + (n.h - 12 - innerH) / 2;
      b.members.forEach((k, i) => { nodesMarkup += card(k, n.left + GROUP_PAD, y0 + i * (CARD_H + GROUP_GAP)); });
    } else if (b.kind === 'ingress') {
      const color = b.data.color || '#3b82f6';
      nodesMarkup += `<g opacity="${nodeOpacity(b.id)}" transform="translate(${n.left}, ${n.top + (n.h - INGRESS_H) / 2})"><rect width="${INGRESS_W}" height="${INGRESS_H}" rx="20" fill="#0f1016" stroke="${color}" stroke-width="1.2" /><text x="${INGRESS_W / 2}" y="24" text-anchor="middle" class="text-[11px] font-bold fill-white uppercase tracking-wider font-outfit select-none">${esc(b.data.label)}</text></g>`;
    } else if (b.kind === 'storage') {
      const color = b.data.color || '#3b82f6';
      let t = '';
      let ty = n.top + 18;
      b.title.forEach(line => { t += `<text x="${n.cx}" y="${ty}" text-anchor="middle" class="text-[10px] font-bold fill-gray-300 uppercase tracking-wider font-outfit select-none">${esc(line)}</text>`; ty += 13; });
      ty += 1;
      b.detail.forEach(line => { t += `<text x="${n.cx}" y="${ty}" text-anchor="middle" class="text-[8.5px] font-mono fill-gray-500 select-none">${esc(line)}</text>`; ty += 11; });
      const boxH = b.h;
      const top = n.top + (n.h - boxH) / 2;
      t = t.replace(/y="([\d.]+)"/g, (m, v) => `y="${(+v + (top - n.top)).toFixed(1)}"`);
      nodesMarkup += `<g opacity="${nodeOpacity(b.id)}"><rect x="${n.left}" y="${top}" width="${n.w}" height="${boxH}" rx="10" fill="#0f0f15" stroke="${color}" stroke-width="1.2" stroke-dasharray="4 3" />${t}</g>`;
    }
  });

  // ---- Standalone services (no flows), one panel per stack ----
  const width = Math.max(L.flowWidth, 900);
  let y = L.flowHeight + 10;
  let standaloneMarkup = '';
  if (L.standalone.length || L.looseStorage.length) {
    standaloneMarkup += `<line x1="${MARGIN}" x2="${width - MARGIN}" y1="${y}" y2="${y}" stroke="#1c1c24" stroke-dasharray="4 4" /><text x="${MARGIN}" y="${y + 22}" class="text-[11px] font-bold fill-gray-500 uppercase tracking-widest font-outfit select-none">Standalone services · no traffic flows</text>`;
    y += 38;
    const panelGap = 16;
    const inner = width - MARGIN * 2;
    const perRow = Math.max(1, Math.floor((inner + 12) / (CARD_W + 12)));
    let px = MARGIN, rowH = 0;
    L.standalone.forEach(g => {
      const cols = Math.min(g.items.length, perRow);
      const pw = cols * CARD_W + (cols - 1) * 12 + 24;
      const rows = Math.ceil(g.items.length / cols);
      const ph = 34 + rows * CARD_H + (rows - 1) * 12 + 12;
      if (px + pw > width - MARGIN + 1) { px = MARGIN; y += rowH + panelGap; rowH = 0; }
      standaloneMarkup += `<rect x="${px}" y="${y}" width="${pw}" height="${ph}" rx="14" fill="#0d0d12" stroke="#181820" /><circle cx="${px + 16}" cy="${y + 17}" r="3.5" fill="${g.stack.color || '#64748b'}" /><text x="${px + 26}" y="${y + 21}" class="text-[10px] font-bold fill-gray-400 uppercase tracking-wider font-outfit select-none">${esc(g.stack.title)}</text>`;
      g.items.forEach((k, i) => {
        standaloneMarkup += card(k, px + 12 + (i % cols) * (CARD_W + 12), y + 34 + Math.floor(i / cols) * (CARD_H + 12));
      });
      px += pw + panelGap;
      rowH = Math.max(rowH, ph);
    });
    if (L.looseStorage.length) {
      if (px + STORAGE_W + 24 > width - MARGIN + 1) { px = MARGIN; y += rowH + panelGap; rowH = 0; }
      L.looseStorage.forEach(s => {
        const m = String(s.label).match(/^(.*?)\s*\((.*)\)\s*$/);
        const title = wrapText(m ? m[1] : s.label, 30), detail = m ? wrapText(m[2], 36) : [];
        const h = 22 + title.length * 13 + detail.length * 11;
        let ty = y + 18, t = '';
        title.forEach(line => { t += `<text x="${px + STORAGE_W / 2}" y="${ty}" text-anchor="middle" class="text-[10px] font-bold fill-gray-300 uppercase tracking-wider font-outfit select-none">${esc(line)}</text>`; ty += 13; });
        ty += 1;
        detail.forEach(line => { t += `<text x="${px + STORAGE_W / 2}" y="${ty}" text-anchor="middle" class="text-[8.5px] font-mono fill-gray-500 select-none">${esc(line)}</text>`; ty += 11; });
        standaloneMarkup += `<g opacity="${anyFilter ? 0.28 : 1}"><rect x="${px}" y="${y}" width="${STORAGE_W}" height="${h}" rx="10" fill="#0f0f15" stroke="${s.color || '#3b82f6'}" stroke-width="1.2" stroke-dasharray="4 3" />${t}</g>`;
        px += STORAGE_W + panelGap;
        rowH = Math.max(rowH, h);
      });
    }
    y += rowH + MARGIN;
  }

  // ---- Legend: stack colour bars ----
  let legend = `<text x="${MARGIN}" y="22" class="text-[10px] font-bold fill-gray-500 uppercase tracking-widest font-outfit select-none">Flow map · left to right</text>`;
  let lx = MARGIN + 170;
  (topology.stacks || []).forEach(st => {
    legend += `<rect x="${lx}" y="13" width="3" height="12" rx="1.5" fill="${st.color || '#64748b'}" /><text x="${lx + 8}" y="22" class="text-[9px] font-semibold fill-gray-500 font-outfit select-none">${esc(st.title)}</text>`;
    lx += 16 + st.title.length * 5.6;
  });

  const height = Math.max(y, L.flowHeight + 20);
  const marker = (id, color, op) => `<marker id="marker-${id}" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="${color}" fill-opacity="${op}" /></marker>`;
  const markers = Object.entries(FLOW_COLORS).map(([k, c]) => marker(k, c, 1) + marker(`${k}-dim`, c, anyFilter ? 0.2 : 0.7)).join('');

  return `
    <svg viewBox="0 0 ${width} ${height}" class="w-full h-auto select-none relative z-10 font-sans" data-crossings="${L.crossings}">
      <defs>${markers}</defs>
      ${legend}
      ${pathsMarkup}
      ${nodesMarkup}
      ${labelsMarkup}
      ${standaloneMarkup}
    </svg>
  `;
}
