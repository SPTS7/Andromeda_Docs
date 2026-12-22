/**
 * Andromeda Control Center - Main Modular Application Controller
 * Connects modular data layer, the route map, and tab components.
 * Real system allocations - NO FAKE TELEMETRY.
 */

import { renderRouteMap, mountRouteMap } from './routeMap.js';
import { renderContainersTab } from './components/containersTab.js';
import { renderNetworkTab } from './components/networkTab.js';
import { renderStorageTab } from './components/storageTab.js';

// Application State
const state = {
  currentTab: 'dashboard',
  mapView: { route: 'all', pinned: null },
  searchQuery: '',
  filterTag: 'all',
  detailContainer: null,
  data: {
    system: null,
    containers: {},
    storage: null,
    network: null,
    topology: null
  }
};

// Global Handlers
window.selectTab = (tabId) => {
  state.currentTab = tabId;
  updateUI();
};

window.openContainerDetail = (nameOrKey) => {
  const c = state.data.containers[nameOrKey] || 
            Object.values(state.data.containers).find(item => item.name === nameOrKey);
  if (c) {
    state.detailContainer = c;
    updateUI();
  }
};

window.closeContainerDetail = () => {
  state.detailContainer = null;
  updateUI();
};

window.setSearchQuery = (query) => {
  state.searchQuery = query;
  updateUI();
};

window.setFilterTag = (tag) => {
  state.filterTag = tag;
  updateUI();
};

// Render Main App
function updateUI() {
  const app = document.getElementById('app');
  if (!app) return;

  const sys = state.data.system || {
    hostname: 'server',
    node: 'server',
    kernel: 'unknown',
    pveVersion: 'unknown',
    uptimeFormatted: '4 days'
  };

  app.innerHTML = `
    <!-- Left Navigation Bar -->
    <div class="w-full lg:w-64 glass-panel border-r border-gray-900 flex flex-col p-4 shrink-0 lg:h-screen lg:fixed lg:top-0 lg:left-0 z-30">
      <div class="flex items-center gap-3 mb-8 px-2 mt-2">
        <div class="w-9 h-9 rounded-xl bg-gradient-to-tr from-violet-600 to-indigo-500 flex items-center justify-center shadow-lg shadow-indigo-600/30 text-white font-bold">
          🌌
        </div>
        <div>
          <h1 class="text-base font-bold tracking-wider font-outfit text-white uppercase leading-none">Andromeda</h1>
          <span class="text-[10px] font-mono text-gray-500 font-bold uppercase tracking-widest mt-1 block">Control Center</span>
        </div>
      </div>

      <nav class="flex flex-row lg:flex-col gap-1 w-full overflow-x-auto lg:overflow-x-visible pb-2 lg:pb-0 border-b border-gray-900 lg:border-none">
        ${renderTabButton('dashboard', 'Dashboard', '⚡')}
        ${renderTabButton('containers', 'Containers', '📦')}
        ${renderTabButton('network', 'Network', '🌐')}
        ${renderTabButton('storage', 'Storage', '💽')}
      </nav>

      <div class="hidden lg:flex flex-col mt-auto border-t border-gray-900 pt-4 px-2 font-mono text-[11px] space-y-1.5">
        <div class="flex justify-between items-center text-gray-500">
          <span>Host Node:</span>
          <span class="text-white font-bold">${sys.node}</span>
        </div>
        <div class="flex justify-between items-center text-gray-500">
          <span>PVE Kernel:</span>
          <span class="text-gray-300">${sys.kernel}</span>
        </div>
        <div class="flex justify-between items-center text-gray-500">
          <span>Active LXCs:</span>
          <span class="text-emerald-400 font-bold">${sys.activeContainers ?? Object.keys(state.data.containers).length} / ${sys.totalContainers ?? Object.keys(state.data.containers).length}</span>
        </div>
      </div>
    </div>

    <!-- Main Content Area -->
    <div class="flex-1 lg:pl-64 flex flex-col min-h-screen">
      <!-- Top Header -->
      <header class="border-b border-gray-900 p-4 lg:p-6 bg-[#09090d]/60 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 class="text-xl lg:text-2xl font-extrabold font-outfit text-white tracking-tight flex items-center gap-2">
            <span>Andromeda Infrastructure Panel</span>
            <span class="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 font-bold uppercase tracking-wider">Online</span>
          </h1>
          <p class="text-xs text-gray-500 font-medium mt-1">Dell Precision 3630 Proxmox Hypervisor • Single Source of Truth</p>
        </div>
        <div class="flex items-center gap-2">
          <span class="w-2.5 h-2.5 rounded-full bg-emerald-400"></span>
          <span class="text-xs font-mono text-gray-400 uppercase tracking-wider font-bold">PVE ${(sys.pveVersion || '').split('/')[1] || ''}</span>
        </div>
      </header>

      <!-- Main Tab Body -->
      <main class="p-4 lg:p-6 flex-1 flex flex-col">
        ${renderActiveTab()}
      </main>
    </div>

    <!-- Modal Popup for Container Specs -->
    ${renderModal()}
  `;

  mountRouteMap(state.data, state.mapView);
}

function renderTabButton(id, label, icon) {
  const isActive = state.currentTab === id;
  return `
    <button
      onclick="window.selectTab('${id}')"
      class="flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-semibold font-outfit transition-all duration-150 shrink-0 ${
        isActive
          ? 'bg-violet-600/15 border border-violet-500/30 text-violet-400 font-bold shadow-md'
          : 'border border-transparent text-gray-400 hover:text-gray-200 hover:bg-gray-900/50'
      }"
    >
      <span>${icon}</span>
      <span>${label}</span>
    </button>
  `;
}

function renderActiveTab() {
  switch (state.currentTab) {
    case 'dashboard':
      return renderDashboardView();
    case 'containers':
      return renderContainersTab(state.data.containers, state.searchQuery, state.filterTag);
    case 'network':
      return renderNetworkTab(state.data.network, state.data.containers);
    case 'storage':
      return renderStorageTab(state.data.storage);
    default:
      return '';
  }
}

// Render Dashboard View: the route map with its own route buttons and details panel
function renderDashboardView() {
  return renderRouteMap(state.data, state.mapView);
}

function renderModal() {
  if (!state.detailContainer) return '';
  const c = state.detailContainer;

  return `
    <div class="fixed inset-0 bg-black/80 backdrop-filter backdrop-blur-sm flex items-center justify-center p-4 z-50">
      <div class="bg-[#111116] border border-gray-800 w-full max-w-xl rounded-2xl p-6 shadow-2xl relative overflow-hidden">
        <div class="absolute top-0 left-0 w-full h-1" style="background-color: ${c.color || '#3b82f6'}"></div>

        <button 
          onclick="window.closeContainerDetail()"
          class="absolute top-4 right-4 text-gray-400 hover:text-white transition-colors text-xs font-bold bg-gray-900 border border-gray-800 px-2.5 py-1 rounded-lg"
        >
          ✕ Close
        </button>

        <div class="flex items-center gap-3 mb-4">
          <div>
            <h2 class="text-xl font-bold font-outfit text-white">${c.name}</h2>
            <div class="text-xs font-mono text-gray-500">CT ID: ${c.id}</div>
          </div>
        </div>

        <p class="text-xs text-gray-300 font-outfit leading-relaxed mb-4">${c.desc}</p>

        <div class="flex flex-wrap gap-1.5 mb-5">
          ${(c.tags || []).map(t => `<span class="text-[10px] font-mono font-bold bg-gray-900 border border-gray-800 text-gray-400 px-2 py-0.5 rounded">#${t}</span>`).join('')}
        </div>

        <div class="grid grid-cols-3 gap-3 bg-[#09090d] border border-gray-900 rounded-xl p-3 text-xs font-mono mb-5">
          <div>
            <span class="text-gray-500 text-[10px] block">CPU</span>
            <span class="text-white font-bold">${c.cpu} Cores</span>
          </div>
          <div>
            <span class="text-gray-500 text-[10px] block">RAM</span>
            <span class="text-white font-bold">${c.ram}</span>
          </div>
          <div>
            <span class="text-gray-500 text-[10px] block">DISK</span>
            <span class="text-white font-bold">${c.disk}</span>
          </div>
        </div>

        ${c.mounts ? `
          <div class="bg-[#09090d] border border-gray-900 rounded-xl p-3 text-xs font-mono mb-5">
            <span class="text-gray-500 text-[10px] block mb-1">STORAGE MOUNTPOINTS</span>
            <span class="text-cyan-400 font-bold">${c.mounts.join(', ')}</span>
          </div>
        ` : ''}

        <div class="flex gap-3 pt-2">
          ${c.docLink ? `
            <a href="${c.docLink}" target="_blank" class="flex-1 py-2 rounded-xl bg-violet-600/20 border border-violet-500/30 text-violet-300 font-outfit text-xs font-bold text-center hover:bg-violet-600/30 transition-all">
              Documentation ↗
            </a>
          ` : ''}
          ${c.scriptLink ? `
            <a href="${c.scriptLink}" target="_blank" class="flex-1 py-2 rounded-xl bg-gray-900 border border-gray-800 text-gray-300 font-outfit text-xs font-bold text-center hover:bg-gray-800 transition-all">
              Proxmox Helper Scripts ↗
            </a>
          ` : ''}
        </div>
      </div>
    </div>
  `;
}

// Data Loader
async function init() {
  try {
    const [sysRes, contRes, storRes, netRes, topoRes] = await Promise.all([
      fetch('data/system.json').then(r => r.json()),
      fetch('data/containers.json').then(r => r.json()),
      fetch('data/storage.json').then(r => r.json()),
      fetch('data/network.json').then(r => r.json()),
      fetch('data/topology.json').then(r => r.json())
    ]);

    state.data.system = sysRes;
    state.data.containers = contRes;
    state.data.storage = storRes;
    state.data.network = netRes;
    state.data.topology = topoRes;

    updateUI();
  } catch (err) {
    console.error("Failed to load modular configuration:", err);
    document.getElementById('app').innerHTML = `
      <div class="p-8 text-red-400 font-mono text-xs">
        Failed to load data layer files from /data/*. Please check that data/containers.json and data/system.json exist.
      </div>
    `;
  }
}

// Start application
init();
