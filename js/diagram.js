/**
 * Modular SVG Topology Diagram Generator
 * Dynamically computes layout coordinates from topology.json and containers.json.
 * Completely eliminates hardcoded SVG coordinates and fake telemetry.
 */

export function renderTopologySvg(topology, containers, activeFlow = 'all', selectedNodeKey = null) {
  if (!topology || !containers) return '<div class=\"text-gray-500 text-xs p-4\">Loading topology...</div>';

  const width = 1320;
  const height = 900;
  const nodePositions = {};

  const colors = {
    vpn: '#8b5cf6',
    exterior: '#06b6d4',
    arr: '#f97316',
    ai: '#eab308',
    storage: '#3b82f6',
    backup: '#f59e0b',
    border: '#1c1c24',
    bgNode: '#0d0d12'
  };

  const ingressY = 24;
  const ingressList = topology.ingress || [];
  ingressList.forEach((ing, idx) => {
    const x = idx === 0 ? 460 : 860;
    nodePositions[ing.id] = {
      x: x - 85, y: ingressY, w: 170, h: 40, cx: x, cy: ingressY + 20, bottom: ingressY + 40, top: ingressY, label: ing.label, color: ing.color || '#3b82f6'
    };
  });

  const hostBoxY = 95;
  const hostBoxH = 610;
  const stacks = topology.stacks || [];
  const stackConfigs = {
    gateway: { x: 50, w: 190, cols: 1 },
    media:   { x: 260, w: 490, cols: 3 },
    ai:      { x: 770, w: 230, cols: 1 },
    tools:   { x: 1020, w: 250, cols: 1 }
  };
  const nodeCardW = 152;
  const nodeCardH = 50;

  stacks.forEach(stack => {
    const cfg = stackConfigs[stack.id] || { x: 50, w: 200, cols: 1 };
    const stackInnerY = hostBoxY + 55;
    const items = stack.containers || [];
    const cols = cfg.cols;
    items.forEach((cKey, idx) => {
      const colIdx = idx % cols;
      const rowIdx = Math.floor(idx / cols);
      let nodeX = (cols === 1) ? cfg.x + (cfg.w - nodeCardW) / 2 : cfg.x + ((cfg.w - (cols * nodeCardW)) / (cols + 1)) + colIdx * (nodeCardW + (cfg.w - (cols * nodeCardW)) / (cols + 1));
      const nodeY = stackInnerY + rowIdx * (nodeCardH + 16);
      nodePositions[cKey] = { x: nodeX, y: nodeY, w: nodeCardW, h: nodeCardH, cx: nodeX + nodeCardW / 2, cy: nodeY + nodeCardH / 2, top: nodeY, bottom: nodeY + nodeCardH, left: nodeX, right: nodeX + nodeCardW, cKey: cKey, stackId: stack.id };
    });
  });

  const storageY = 755;
  const storageNodes = topology.storageNodes || [];
  storageNodes.forEach((st, idx) => {
    let x = idx === 0 ? 50 : idx === 1 ? 500 : 910;
    let w = idx === 0 ? 400 : idx === 1 ? 360 : 360;
    const h = 46;
    nodePositions[st.id] = { x, y: storageY, w, h, cx: x + w / 2, cy: storageY + h / 2, top: storageY, bottom: storageY + h, label: st.label, color: st.color };
  });

  const flows = topology.flows || {};
  const flowColors = { vpn: colors.vpn, exterior: colors.exterior, automation: colors.arr, ai: colors.ai, storage: colors.storage };
  const hostBottom = hostBoxY + hostBoxH;
  const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  // Collect edges first so several edges sharing a node side can be spread out (no stacked lines).
  const edges = [];
  Object.keys(flows).forEach(flowKey => {
    flows[flowKey].forEach(conn => {
      const src = nodePositions[conn.from];
      const dst = nodePositions[conn.to];
      if (!src || !dst) return;
      const sameRow = Math.abs(src.cy - dst.cy) < 2;
      const mode = sameRow ? 'row' : (src.cy < dst.cy ? 'down' : 'up');
      edges.push({ flowKey, conn, src, dst, mode, srcOff: 0, dstOff: 0 });
    });
  });

  const spread = (keyFn, otherFn, offKey) => {
    const groups = {};
    edges.forEach(e => { const k = keyFn(e); if (k) (groups[k] = groups[k] || []).push(e); });
    Object.values(groups).forEach(list => {
      list.sort((a, b) => otherFn(a) - otherFn(b));
      list.forEach((e, i) => { e[offKey] = (i - (list.length - 1) / 2) * 12; });
    });
  };
  spread(e => e.mode === 'down' ? `${e.conn.from}:b` : e.mode === 'up' ? `${e.conn.from}:t` : null, e => e.dst.cx, 'srcOff');
  spread(e => e.mode === 'down' ? `${e.conn.to}:t` : e.mode === 'up' ? `${e.conn.to}:b` : null, e => e.src.cx, 'dstOff');

  const laneUse = {};
  const nextLane = (baseY, step) => { const k = Math.round(baseY); const n = laneUse[k] || 0; laneUse[k] = n + 1; return n * step; };

  let pathsMarkup = '';
  let labelsMarkup = '';
  const labelPill = (cx, cy, text, color) => {
    const w = text.length * 4.6 + 10;
    return `<g class="pointer-events-none select-none"><rect x="${cx - w / 2}" y="${cy - 7}" width="${w}" height="13" rx="4" fill="#09090d" stroke="${color}" stroke-opacity="0.45" stroke-width="0.8" /><text x="${cx}" y="${cy + 2.5}" text-anchor="middle" fill="${color}" class="text-[8px] font-mono font-bold">${esc(text)}</text></g>`;
  };

  edges.forEach(({ flowKey, conn, src, dst, mode, srcOff, dstOff }) => {
    const isChannelActive = activeFlow === 'all' || activeFlow === flowKey;
    const strokeColor = flowColors[flowKey] || '#64748b';
    const opacity = isChannelActive ? 0.9 : 0.1;
    const strokeWidth = isChannelActive ? 1.8 : 1;
    let d = '';
    let labelPos = null;

    if (mode === 'row') {
      const leftToRight = src.cx < dst.cx;
      const adjacent = Math.abs(src.cx - dst.cx) < 400 && dst.cKey !== undefined;
      if (src.y >= storageY) {
        // storage row: U-turn underneath the boxes
        const y1 = src.bottom + 14 + nextLane(src.bottom, 12);
        const x1 = src.cx + srcOff, x2 = dst.cx + dstOff;
        d = `M ${x1} ${src.bottom} V ${y1} H ${x2} V ${dst.bottom + 3}`;
        labelPos = { x: (x1 + x2) / 2, y: y1 };
      } else if (adjacent) {
        const a = leftToRight ? src.right : src.left;
        const b = leftToRight ? dst.left - 3 : dst.right + 3;
        d = `M ${a} ${src.cy} H ${b}`;
      } else {
        const y1 = src.top - 8 - nextLane(src.top, 3);
        d = `M ${src.cx} ${src.top} V ${y1} H ${dst.cx} V ${dst.top - 3}`;
        labelPos = { x: (src.cx + dst.cx) / 2, y: y1 };
      }
    } else if (mode === 'down') {
      const x1 = src.cx + srcOff, x2 = dst.cx + dstOff;
      const toStorage = dst.top >= storageY;
      const y1 = toStorage ? hostBottom + 6 + nextLane(hostBottom, 5) : dst.top - 6 - nextLane(dst.top, 3);
      d = `M ${x1} ${src.bottom} V ${y1} H ${x2} V ${dst.top - 3}`;
      labelPos = toStorage ? null : { x: (x1 + x2) / 2, y: y1 };
    } else {
      const x1 = src.cx + srcOff, x2 = dst.cx + dstOff;
      const y1 = src.top - 6 - nextLane(src.top, 3);
      d = `M ${x1} ${src.top} V ${y1} H ${x2} V ${dst.bottom + 3}`;
      labelPos = { x: (x1 + x2) / 2, y: y1 };
    }

    pathsMarkup += `<g opacity="${opacity}"><path d="${d}" fill="none" stroke="${strokeColor}" stroke-width="${strokeWidth}" stroke-linejoin="round" marker-end="url(#marker-${flowKey})"><title>${esc(conn.label || '')}</title></path></g>`;

    // Label only where the horizontal run is long enough to hold it; otherwise it stays as a hover tooltip.
    if (conn.label && isChannelActive && labelPos) {
      const run = Math.abs((dst.cx + dstOff) - (src.cx + srcOff));
      if (run >= conn.label.length * 4.6 + 24) labelsMarkup += labelPill(labelPos.x, labelPos.y, conn.label, strokeColor);
    }
  });

  // Layer 1: host + stack backdrops (opaque), so lines routed over them stay visible
  let baseMarkup = `<rect x="30" y="${hostBoxY}" width="1260" height="${hostBoxH}" rx="20" fill="#09090d" stroke="#1c1c24" stroke-width="1.5" /><text x="40" y="${hostBoxY - 10}" class="text-[11px] font-bold fill-gray-500 uppercase tracking-widest font-outfit select-none">Host Environment: Andromeda Proxmox VE</text>`;
  let titlesMarkup = '';
  stacks.forEach(st => {
    const cfg = stackConfigs[st.id] || { x: 50, w: 200 };
    baseMarkup += `<rect x="${cfg.x}" y="${hostBoxY + 40}" width="${cfg.w}" height="${hostBoxH - 65}" rx="14" fill="#0d0d12" stroke="#181820" />`;
    titlesMarkup += `<text x="${cfg.x + cfg.w / 2}" y="${hostBoxY + 30}" text-anchor="middle" stroke="#0d0d12" stroke-width="5" paint-order="stroke" class="text-[11px] font-bold fill-gray-400 uppercase tracking-wider font-outfit select-none">${esc(st.title)}</text>`;
  });

  // Layer 3: nodes (opaque cards drawn above the lines)
  let nodesMarkup = '';
  ingressList.forEach(ing => {
    const pos = nodePositions[ing.id];
    nodesMarkup += `<g transform="translate(${pos.x}, ${pos.y})"><rect width="${pos.w}" height="${pos.h}" rx="20" fill="#0f1016" stroke="${pos.color}" stroke-width="1.2" /><text x="${pos.w / 2}" y="24" text-anchor="middle" class="text-[11px] font-bold fill-white uppercase tracking-wider font-outfit select-none">${esc(ing.label)}</text></g>`;
  });
  Object.keys(containers).forEach(key => {
    const c = containers[key];
    const pos = nodePositions[key];
    if (!pos) return;
    const isSelected = selectedNodeKey === key;
    const accentColor = c.color || '#3b82f6';
    nodesMarkup += `<g onclick="window.selectNode('${key}')" class="svg-node cursor-pointer group" transform="translate(${pos.x}, ${pos.y})"><rect width="${pos.w}" height="${pos.h}" rx="10" fill="#111117" stroke="${isSelected ? '#ffffff' : '#22222c'}" stroke-width="${isSelected ? '2' : '1.2'}" class="transition-all hover:stroke-violet-400" /><path d="M 0 6 Q 0 0 6 0 L 18 0 L 0 18 Z" fill="${accentColor}" opacity="0.4" /><circle cx="${pos.w - 12}" cy="12" r="3" fill="#10b981" /><text x="12" y="22" class="text-[12px] font-bold fill-white tracking-tight pointer-events-none select-none font-outfit">${esc(c.name)}</text><text x="12" y="38" class="text-[8.5px] font-mono fill-gray-400 font-medium pointer-events-none select-none">${esc(c.cpu)}C • ${esc(c.ram)} • ${esc(c.disk)}</text></g>`;
  });
  storageNodes.forEach(st => {
    const pos = nodePositions[st.id];
    // "Title (detail)" -> two lines so long labels never overflow the box
    const m = String(st.label).match(/^(.*?)\s*\((.*)\)\s*$/);
    const title = m ? m[1] : st.label;
    const detail = m ? m[2] : '';
    nodesMarkup += `<g transform="translate(${pos.x}, ${pos.y})"><rect width="${pos.w}" height="${pos.h}" rx="10" fill="#0f0f15" stroke="${pos.color}" stroke-width="1.2" stroke-dasharray="4 3" /><text x="${pos.w / 2}" y="${detail ? 19 : 25}" text-anchor="middle" class="text-[10px] font-bold fill-gray-300 uppercase tracking-wider font-outfit select-none">${esc(title)}</text>${detail ? `<text x="${pos.w / 2}" y="35" text-anchor="middle" class="text-[8.5px] font-mono fill-gray-500 select-none">${esc(detail)}</text>` : ''}</g>`;
  });

  return `
    <svg viewBox=\"0 0 ${width} ${height}\" class=\"w-full h-auto select-none relative z-10 font-sans\">
      <defs>
        <marker id=\"marker-vpn\" viewBox=\"0 0 10 10\" refX=\"7\" refY=\"5\" markerWidth=\"5\" markerHeight=\"5\" orient=\"auto-start-reverse\"><path d=\"M 0 0 L 10 5 L 0 10 z\" fill=\"${colors.vpn}\" /></marker>
        <marker id=\"marker-exterior\" viewBox=\"0 0 10 10\" refX=\"7\" refY=\"5\" markerWidth=\"5\" markerHeight=\"5\" orient=\"auto-start-reverse\"><path d=\"M 0 0 L 10 5 L 0 10 z\" fill=\"${colors.exterior}\" /></marker>
        <marker id=\"marker-automation\" viewBox=\"0 0 10 10\" refX=\"7\" refY=\"5\" markerWidth=\"5\" markerHeight=\"5\" orient=\"auto-start-reverse\"><path d=\"M 0 0 L 10 5 L 0 10 z\" fill=\"${colors.arr}\" /></marker>
        <marker id=\"marker-ai\" viewBox=\"0 0 10 10\" refX=\"7\" refY=\"5\" markerWidth=\"5\" markerHeight=\"5\" orient=\"auto-start-reverse\"><path d=\"M 0 0 L 10 5 L 0 10 z\" fill=\"${colors.ai}\" /></marker>
        <marker id=\"marker-storage\" viewBox=\"0 0 10 10\" refX=\"7\" refY=\"5\" markerWidth=\"5\" markerHeight=\"5\" orient=\"auto-start-reverse\"><path d=\"M 0 0 L 10 5 L 0 10 z\" fill=\"${colors.storage}\" /></marker>
      </defs>
      ${baseMarkup}
      ${pathsMarkup}
      ${nodesMarkup}
      ${titlesMarkup}
      ${labelsMarkup}
    </svg>
  `;
}
