/**
 * Route map: the whole server and how it connects to the public web, the VPN and the tailnet.
 *
 * Drawn like a transit map: one thick line per route, services are stops on it. No infrastructure facts live here:
 *   - containers.json decides the line of each container through its `route`:
 *       "vpn" -> WireGuard line, "isolated" -> no way out, anything else -> straight to the web;
 *   - containers.json `mounts` decides who uses the media disk; system.json lists the virtual machines;
 *   - topology.json holds the readable names, order, disks and the explanation of each route.
 * A new container therefore appears by itself. No fake telemetry: the moving dots only show direction.
 */

const COLOR = { vpn: 'var(--rm-vpn)', web: 'var(--rm-web)', shared: 'var(--rm-tail)', private: 'var(--rm-tail)', disk: 'var(--rm-disk)', blocked: 'var(--rm-stop)' };
const esc = (t) => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const clip = (t, max) => (t.length > max ? `${t.slice(0, max - 1)}…` : t);

function buildModel({ system, containers, topology }) {
  const roles = topology.roles, special = Object.values(roles);
  const vms = Object.fromEntries((system?.vms || []).map(v => [v.name, { ...v, isVm: true }]));
  const guests = { ...containers, ...vms };
  const order = Object.keys(topology.services);
  const rank = (k) => (order.includes(k) ? order.indexOf(k) : order.length);
  const keys = Object.keys(guests).filter(k => !special.includes(k)).sort((a, b) => rank(a) - rank(b));
  const laneOf = (k) => (['vpn', 'isolated'].includes(guests[k].route) ? guests[k].route : 'web');
  const lane = { vpn: [], web: [], isolated: [] };
  keys.forEach(k => lane[laneOf(k)].push(k));
  const media = Object.keys(guests).filter(k => (guests[k].mounts || []).some(m => m.startsWith(`${topology.mediaMount} `)));
  const text = (k) => ({ label: topology.services[k]?.label || guests[k]?.name || k, note: topology.services[k]?.note || (guests[k]?.tags || [])[0] || '' });
  return { roles, guests, lane, media, text, topology, system };
}

function buildMap(m) {
  const { roles, lane, guests } = m, pos = {}, out = [];
  const add = (s) => out.push(s);
  const GX = 652, PITCH = 132, cols = Math.max(6, Math.ceil(lane.web.length / 2)), RIGHT = GX + cols * PITCH - 6;
  const RX = RIGHT + 40, W = RX + 38, H = 674;
  const yA = 80, yB = 290, yC = 462, yD = 548;

  const T = (x, y, t, c, a = 'start') => `<text x="${x}" y="${y}" class="${c}" text-anchor="${a}">${esc(t)}</text>`;
  const card = (id, x, y, w, h, label, note, o = {}) => {
    pos[id] = { x, y, w, h, cx: x + w / 2 };
    const small = w < 130, px = small ? 11 : 13, num = guests[id]?.id;
    add(`<g class="rm-node" data-node="${esc(id)}" role="button" tabindex="0" aria-label="${esc(label)}: ${esc(note)}"><rect class="rm-box" x="${x}" y="${y}" width="${w}" height="${h}" rx="8"${o.stroke ? ` style="stroke:${o.stroke}${o.fill ? `;fill:${o.fill}` : ''}"` : ''}/>`
      + T(x + px, y + (o.big ? 27 : 22), small ? clip(label, 15) : label, o.big ? 'rm-big' : small ? 'rm-name rm-tight' : 'rm-name')
      + T(x + px, y + (o.big ? 48 : 41), small ? clip(note, 13) : note, 'rm-sub')
      + (num ? T(x + w - 10, y + h - 9, num, 'rm-num', 'end') : '')
      + (m.media.includes(id) ? `<rect class="rm-deco rm-dim" data-media="1" x="${x + w - 21}" y="${y + 10}" width="11" height="11" rx="2.5" fill="var(--rm-disk)"/>` : '') + `</g>`);
  };
  const track = (d, r, tube) => add((tube ? `<path class="rm-track rm-tube rm-dim" d="${d}" stroke="${COLOR[r]}"/>` : '') + `<path class="rm-track rm-dim" d="${d}" stroke="${COLOR[r]}"/>`);
  const stem = (x, y1, y2, r) => add(`<path class="rm-deco rm-dim" d="M${x} ${y1} V${y2}" stroke="${COLOR[r]}" stroke-width="3"/>`);
  const stop = (x, y, r, ks) => add(`<circle class="rm-deco rm-stop rm-dim" data-stop="${esc(ks.join(' '))}" cx="${x}" cy="${y}" r="6" stroke="${COLOR[r]}"/>`);
  const tip = (x, y, dir, r) => add(`<path class="rm-deco rm-dim" data-tip="${r}" d="M${x} ${y - 10} l${dir * 17} 10 l${dir * -17} 10z" fill="${COLOR[r]}"/>`);
  const wall = (id, x1, x2, y, label = '', lx = 0, ly = 0) => { const s = x2 > x1 ? 1 : -1; add(`<g class="rm-deco rm-dim rm-wall" data-wall="${id}"><path d="M${x1} ${y} H${x2 - s * 8}"/><path class="rm-end" d="M${x2} ${y - 9} V${y + 9}"/>${label ? `<text x="${lx}" y="${ly}">${esc(label)}</text>` : ''}</g>`); };
  const tail = 'stroke:var(--rm-tail);stroke-opacity:.5;fill:var(--rm-tail);fill-opacity:.03';

  // Areas
  const nCt = Object.values(guests).filter(g => !g.isVm).length, nVm = Object.values(guests).length - nCt;
  add(`<rect class="rm-area" x="424" y="8" width="${RX + 22 - 424}" height="656" rx="14" style="stroke:#4a4860"/>` + T(442, 35, 'Andromeda', 'rm-big') + T(558, 35, `Proxmox server, ${nCt} containers and ${nVm} virtual machine${nVm === 1 ? '' : 's'}`, 'rm-zone'));
  add(`<rect class="rm-area" x="634" y="48" width="${RIGHT + 16 - 634}" height="124" rx="10" style="stroke:var(--rm-vpn);stroke-opacity:.45;fill:var(--rm-vpn);fill-opacity:.035"/><rect class="rm-area" x="634" y="188" width="${RIGHT + 16 - 634}" height="204" rx="10"/>`);
  add(`<rect class="rm-area" x="16" y="408" width="260" height="182" rx="12" style="${tail}"/>` + T(30, 429, 'Tailnet, private and encrypted', 'rm-zone'));
  pos.web = {}; pos.router = {};
  add(`<g class="rm-node" data-node="web" role="button" tabindex="0" aria-label="Public web"><rect class="rm-box" x="16" y="48" width="120" height="344" rx="12"/><g fill="none" stroke="#6f6c84" stroke-width="1.4"><circle cx="76" cy="170" r="34"/><ellipse cx="76" cy="170" rx="14" ry="34"/><path d="M42 170H110M47 153H105M47 187H105"/></g>` + T(76, 232, 'Public web', 'rm-big', 'middle') + T(76, 253, 'every site', 'rm-sub', 'middle') + T(76, 269, 'and service', 'rm-sub', 'middle') + `</g>`);
  add(`<g class="rm-node" data-node="router" role="button" tabindex="0" aria-label="Home router"><rect class="rm-box" x="324" y="48" width="72" height="542" rx="10" style="fill:#101019;stroke:#5a5870"/>` + T(360, 180, 'Home', 'rm-name', 'middle') + T(360, 199, 'router', 'rm-name', 'middle') + `</g>`);

  // Lines
  const vpnW = (RIGHT - GX + 14) / Math.max(1, lane.vpn.length), vpnX = (i) => GX + i * vpnW;
  const vpnEnd = lane.vpn.length ? vpnX(lane.vpn.length - 1) + (vpnW - 14) / 2 : 600;
  const colX = (i) => GX - 2 + i * PITCH, colC = (i) => colX(i) + 63, top = lane.web.slice(0, Math.ceil(lane.web.length / 2)), low = lane.web.slice(top.length);
  const webEnd = top.length ? colC(top.length - 1) : 618, jel = `M${GX} ${yC - 14} H628 Q618 ${yC - 14} 618 ${yC - 24} V${yB}`;
  track(`M160 ${yA} H600`, 'vpn', true); track(`M600 ${yA} H${vpnEnd}`, 'vpn'); tip(154, yA, -1, 'vpn');
  track(`M162 ${yB} H${webEnd}`, 'web'); track(jel, 'web'); tip(156, yB, -1, 'web');
  track(`M250 ${yC + 6} H${GX - 16}`, 'shared', true); tip(GX - 19, yC + 6, 1, 'shared');
  const riser = `M250 ${yD} H${RX - 12} Q${RX} ${yD} ${RX} ${yD - 12} V145 Q${RX} 133 ${RX - 12} 133 H${RIGHT + 32}`;
  track(`M250 ${yD} H460`, 'private', true); track(riser, 'private');
  [yB, yC + 6].forEach(y => track(`M${RX} ${y} H${RIGHT + 32}`, 'private'));
  [133, yB, yC + 6].forEach(y => tip(RIGHT + 34, y, -1, 'private'));
  add(`<g class="rm-deco rm-dim">` + T(440, yB - 13, 'asks out, answers return', 'rm-sub') + T(440, yC - 8, `only ${m.text(roles.sharedService).label} gets through`, 'rm-sub') + T(GX, yD - 12, 'reaches everything on the server', 'rm-sub') + `</g>`);
  add('<g class="rm-trace"></g>');

  // New connections that get stopped, and where
  wall('web', 144, 314, yB + 38, 'new calls from outside', 148, yB + 60);
  wall('vpn', 144, 178, yA + 20);
  wall('shared', 258, GX - 8, yC + 24, 'any other door: blocked', 440, yC + 43);
  const isoX = GX + 528, isoW = (RIGHT - isoX + 8) / Math.max(1, lane.isolated.length);
  if (lane.isolated.length) wall('isolated', isoX - 8, isoX - 84, yC, 'no way out', isoX - 86, yC - 17);

  // Stops
  const vio = { stroke: 'var(--rm-vpn)', fill: '#1a1628' }, cy = { stroke: 'var(--rm-tail)', fill: '#101d23' }, svc = (k) => [m.text(k).label, m.text(k).note];
  card('vpnserver', 188, yA - 26, 116, 52, 'VPN server', 'hides home', vio);
  card('viewers', 30, yC - 24, 232, 52, 'Shared viewers', 'family and friends', { stroke: '#2f6573' });
  card('admin', 30, yD - 26, 232, 52, 'Administrator', 'phone and laptop', { stroke: '#2f6573' });
  card(roles.vpnGateway, 442, yA - 32, 158, 62, ...svc(roles.vpnGateway), { big: 1, ...vio });
  card(roles.privateAccess, 442, yD - 31, 158, 62, ...svc(roles.privateAccess), { big: 1, ...cy });
  card(roles.sharedService, GX, yC - 31, 392, 62, ...svc(roles.sharedService), { big: 1, ...cy });
  lane.vpn.forEach((k, i) => { card(k, vpnX(i), 106, vpnW - 14, 54, ...svc(k)); stem(pos[k].cx, yA, 106, 'vpn'); stop(pos[k].cx, yA, 'vpn', [k]); });
  top.forEach((k, i) => { card(k, colX(i), 200, 126, 54, ...svc(k)); stem(colC(i), 254, yB, 'web'); });
  low.forEach((k, i) => { card(k, colX(i), 326, 126, 54, ...svc(k)); stem(colC(i), yB, 326, 'web'); });
  top.forEach((k, i) => stop(colC(i), yB, 'web', [k, low[i]].filter(Boolean)));
  lane.isolated.forEach((k, i) => card(k, isoX + i * isoW, yC - 31, isoW - 8, 62, ...svc(k), { big: isoW > 170 }));
  const disks = m.topology.disks, dW = (RIGHT - GX + 10) / disks.length;
  disks.forEach((d, i) => card(d.id, GX + i * dW, 600, dW - 10, 52, d.label, d.note, d.media ? { stroke: '#38507c' } : {}));
  add(T(442, 621, 'Disks', 'rm-zone') + `<g class="rm-deco rm-dim"><rect x="442" y="633" width="11" height="11" rx="2.5" fill="var(--rm-disk)"/>` + T(461, 643, 'uses the media disk', 'rm-sub') + '</g>');

  const webPath = (k) => (k === roles.sharedService ? `${jel} H162` : `M${pos[k].cx} ${top.includes(k) ? 254 : 326} V${yB} H162`);
  const paths = {
    vpn: [`M${vpnEnd} ${yA} H160`, ...lane.vpn.map(k => `M${pos[k].cx} 106 V${yA}`)],
    web: [`M${webEnd} ${yB} H162`, ...lane.web.map(k => `M${pos[k].cx} ${top.includes(k) ? 254 : 326} V${yB}`), jel],
    shared: [`M250 ${yC + 6} H${GX - 14}`],
    private: [riser, `M${RX} ${yB} H${RIGHT + 34}`, `M${RX} ${yC + 6} H${RIGHT + 34}`]
  };
  const single = (k) => (lane.vpn.includes(k) ? `M${pos[k].cx} 106 V${yA} H160` : webPath(k));
  const svg = `<svg class="rm-svg" viewBox="0 0 ${W} ${H}" role="group" aria-label="Route map of the server: the public web, the VPN and the tailnet">${out.join('')}</svg>`;
  return { svg, pos, paths, single };
}

export function renderRouteMap(data, view) {
  const buttons = [['all', 'Everything'], ...Object.entries(data.topology.routes).map(([k, r]) => [k, r.label])];
  return `<div class="rm" id="route-map">
      <div class="rm-bar" role="group" aria-label="Highlight a route">${buttons.map(([k, l]) => `<button type="button" data-route="${k}" aria-pressed="${k === view.route}">${esc(l)}</button>`).join('')}</div>
      <div class="rm-frame">${buildMap(buildModel(data)).svg}</div>
      <section class="rm-info" aria-live="polite"></section>
    </div>`;
}

let clearCurrent = null;
window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && clearCurrent) clearCurrent(); });

/** Wires up the map after it was put in the page. `view` ({route, pinned}) survives re-renders of the app. */
export function mountRouteMap(data, view) {
  const root = document.getElementById('route-map');
  if (!root) { clearCurrent = null; return; }
  const m = buildModel(data), map = buildMap(m), { roles, lane } = m, routes = data.topology.routes;
  const svg = root.querySelector('.rm-svg'), info = root.querySelector('.rm-info'), trace = svg.querySelector('.rm-trace');
  const all = (sel) => [...svg.querySelectorAll(sel)];
  const mediaDisk = data.topology.disks.find(d => d.media)?.id;
  const shared = roles.sharedService;
  const lit = {
    vpn: [...lane.vpn, roles.vpnGateway, 'router', 'vpnserver', 'web'],
    web: [...lane.web, shared, 'router', 'web'],
    shared: ['viewers', 'router', shared],
    private: ['admin', 'router', roles.privateAccess, shared, ...lane.isolated, ...lane.web, ...lane.vpn],
    blocked: ['web', 'router', 'vpnserver', 'viewers', shared, ...lane.isolated],
    disk: [...m.media, mediaDisk]
  };
  const line = (d, r) => `<path d="${d}" stroke="${COLOR[r]}"/><path class="rm-run" d="${d}"/>`;

  function light({ nodes = null, lines = [], tips = [], walls = [], media = false, picked = null, color }) {
    root.style.setProperty('--rm-route', color || 'var(--rm-soft)');
    svg.classList.toggle('rm-focus', !!nodes);
    const dim = (el, on) => el.classList.toggle('rm-dim', !on);
    all('.rm-node').forEach(n => { dim(n, !nodes || nodes.includes(n.dataset.node)); n.classList.toggle('rm-picked', n.dataset.node === picked); });
    all('[data-media]').forEach(n => dim(n, media));
    all('[data-stop]').forEach(n => dim(n, lines.length && !tips.includes('private') && n.dataset.stop.split(' ').some(k => nodes?.includes(k))));
    all('[data-tip]').forEach(n => dim(n, tips.includes(n.dataset.tip)));
    all('[data-wall]').forEach(n => dim(n, walls.includes(n.dataset.wall)));
    trace.innerHTML = lines.map(([d, r]) => line(d, r)).join('');
  }
  const say = (title, body, side = '') => { info.innerHTML = `<div><h2>${esc(title)}</h2>${side}</div><div>${body}</div>`; };
  const p = (t) => `<p>${esc(t)}</p>`;

  function showRoute(r) {
    if (r === 'all' || !routes[r]) {
      const s = data.system || {}, hw = s.hardware || {}, nCt = Object.keys(data.containers).length;
      light({});
      say('Host', p('Each thick line is one route in or out of the home, and the services are stops on it. A glowing tube is encrypted, and a red bar is where a connection gets stopped. Pick a route above, or point at a service to trace its path. Click to keep it selected.')
        + `<div class="rm-facts rm-row"><span>${hw.cores ?? '?'} cores, ${hw.threads ?? '?'} threads</span><span>${Math.round(hw.ramTotalGiB || 0)} GiB RAM</span><span>kernel ${esc(s.kernel)}</span></div>`,
        `<div class="rm-facts">${esc(hw.model)}<br>Proxmox VE ${esc((s.pveVersion || '').split('/')[1])}<br>${s.activeContainers ?? nCt} of ${s.totalContainers ?? nCt} containers running</div>`);
      return;
    }
    light({ nodes: lit[r], lines: (map.paths[r] || []).map(d => [d, r]), tips: [r], walls: r === 'blocked' ? ['web', 'vpn', 'shared', 'isolated'] : [r], media: r === 'disk', color: COLOR[r] });
    say(routes[r].label, p(routes[r].text));
  }

  function showNode(k) {
    const g = m.guests[k], disk = data.topology.disks.find(d => d.id === k);
    const all4 = (r) => map.paths[r].map(d => [d, r]);
    let o = { nodes: [k] }, title = g ? m.text(k).label : k, text = '';
    if (lane.vpn.includes(k)) { o = { nodes: [k, roles.vpnGateway, 'router', 'vpnserver', 'web'], lines: [[map.single(k), 'vpn']], tips: ['vpn'], color: COLOR.vpn }; text = 'Leaves only through the VPN. If the tunnel drops, it loses internet instead of using the home connection.'; }
    else if (lane.web.includes(k)) { o = { nodes: [k, 'router', 'web'], lines: [[map.single(k), 'web']], tips: ['web'], color: COLOR.web }; text = 'Goes straight out through the home router. Nobody on the public web can start a connection to it.'; }
    else if (lane.isolated.includes(k)) { o = { nodes: [k], walls: ['isolated'], color: COLOR.blocked }; text = 'Works inside the home network only. It has no gateway, so it cannot reach the web.'; }
    else if (k === shared) { o = { nodes: [k, 'router', 'web', 'viewers'], lines: [[map.single(k), 'web'], ...all4('shared')], tips: ['web', 'shared'], walls: ['shared'], color: COLOR.shared }; text = 'Shared viewers come in over Tailscale and see only the movie page. It goes straight to the web itself for posters and descriptions.'; }
    else if (k === 'web') { o = { nodes: [...lit.vpn, ...lit.web], lines: [...all4('web'), ...all4('vpn')], tips: ['web', 'vpn'], walls: ['web', 'vpn'], color: COLOR.web }; title = 'Public web'; text = 'Everything outside the home. Services reach it in two ways: from the VPN address, or from the home connection. New connections in the other direction are stopped.'; }
    else if (k === 'router') { o = { nodes: null, tips: ['vpn', 'web', 'shared', 'private'], color: COLOR.web }; title = 'Home router'; text = 'Every route passes through it. It lets answers back in, but stops new connections from the public web. The only way in from outside is Tailscale.'; }
    else if (disk) { o = disk.media ? { nodes: lit.disk, media: true, color: COLOR.disk } : { nodes: disk.id === 'disk-system' ? [k, ...Object.keys(m.guests)] : [k], color: COLOR.disk }; title = disk.label; text = disk.text || routes.disk.text; }
    else {
      const r = k === roles.vpnGateway || k === 'vpnserver' ? 'vpn' : k === 'viewers' ? 'shared' : 'private';
      o = { nodes: lit[r], lines: all4(r), tips: [r], walls: [r], color: COLOR[r] };
      if (!g) title = { vpnserver: 'VPN server', viewers: 'Shared viewers', admin: 'Administrator' }[k];
      text = k === 'vpnserver' ? 'The far end of the WireGuard tunnel. Websites see this address, and calls to it from outside stop here.' : routes[r].text;
    }
    light({ ...o, picked: k });
    const c = data.containers[k];
    say(title, (g?.desc ? p(g.desc) : '') + p(text) + (c ? `<div class="rm-links"><button type="button" data-act="details">Full details</button>${c.docLink ? `<a href="${esc(c.docLink)}" target="_blank" rel="noopener">Documentation</a>` : ''}</div>` : ''),
      g ? `<div class="rm-facts">${g.isVm ? 'Virtual machine' : 'Container'} ${esc(g.id)}<br>${esc(g.cpu)} core${g.cpu === 1 ? '' : 's'}, ${esc(g.ram)} RAM<br>${esc(g.disk)} disk</div>` : '');
    info.querySelector('[data-act="details"]')?.addEventListener('click', () => window.openContainerDetail(k));
  }

  function draw(hovered = null) {
    const k = hovered || view.pinned;
    if (k && map.pos[k]) showNode(k); else showRoute(view.route);
    info.classList.toggle('rm-active', !!k || view.route !== 'all');
    info.classList.toggle('rm-hover', !!hovered);
    root.querySelectorAll('.rm-bar button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.route === view.route && !view.pinned)));
  }
  clearCurrent = () => { view.route = 'all'; view.pinned = null; draw(); };
  root.querySelectorAll('.rm-bar button').forEach(b => b.addEventListener('click', () => { view.route = b.dataset.route; view.pinned = null; draw(); }));
  const pin = (k) => { view.pinned = view.pinned === k ? null : k; draw(); };
  const canHover = () => !view.pinned && view.route === 'all';
  all('.rm-node').forEach(n => {
    const k = n.dataset.node;
    n.addEventListener('pointerenter', (e) => { if (e.pointerType !== 'touch' && canHover()) draw(k); });
    n.addEventListener('pointerleave', () => { if (canHover()) draw(); });
    n.addEventListener('click', (e) => { e.stopPropagation(); pin(k); });
    n.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pin(k); } });
  });
  svg.addEventListener('click', clearCurrent);
  draw();
}
