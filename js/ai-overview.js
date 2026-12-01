/**
 * Scamazon AI Overview card (owner + storefront dashboards)
 *
 * Owner page:
 *   initAiOverview({ scope: 'owner', mock: true, getData: () => state });
 * Storefront page:
 *   initAiOverview({ scope: 'storefront', mock: true,
 *                    getData: () => ({ ...state, storefrontName: branchStorefront }) });
 *
 * The card is added to the top of the "Sales & Analytics" tab (#pane-sales).
 * It only sends summary numbers (never raw order rows or customer details) to the AI.
 */

const SUPABASE_URL = 'https://wtcqblyyprofjocksdij.supabase.co';
const LOW_STOCK_BELOW = 10;      // same rule the dashboards use: 0 < stock < 10
const STUCK_AFTER_DAYS = 2;      // "Processing" longer than this counts as stuck
const DAY_MS = 24 * 60 * 60 * 1000;

const num = (v) => {
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : 0;
};
const money = (n) => `$${num(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const normStatus = (s) => (s === 'Ready for Driver' ? 'Shipped' : (s || 'Processing'));

/** Turn raw dashboard data into a small, safe summary object. Exported for testing. */
export function computeStats(data = {}, scope = 'owner', now = Date.now()) {
    const orders = Array.isArray(data.orders) ? data.orders : [];
    const listings = Array.isArray(data.listings) ? data.listings : [];

    const byStatus = {};
    let revenue = 0;
    let stuck = 0;
    let last7 = 0;
    let prev7 = 0;
    const perStorefront = {};

    orders.forEach((o) => {
        const status = normStatus(o.status);
        byStatus[status] = (byStatus[status] || 0) + 1;
        revenue += num(o.total);

        const t = Date.parse(o.created_at);
        if (Number.isFinite(t)) {
            const age = now - t;
            if (status === 'Processing' && age > STUCK_AFTER_DAYS * DAY_MS) stuck++;
            if (age <= 7 * DAY_MS) last7++;
            else if (age <= 14 * DAY_MS) prev7++;
        }
        if (o.storefront) {
            const row = perStorefront[o.storefront] || (perStorefront[o.storefront] = { orders: 0, revenue: 0 });
            row.orders++;
            row.revenue += num(o.total);
        }
    });

    const lowStock = listings
        .filter((l) => num(l.stock) > 0 && num(l.stock) < LOW_STOCK_BELOW)
        .sort((a, b) => num(a.stock) - num(b.stock))
        .slice(0, 8)
        .map((l) => ({ item: String(l.title || l.sku || 'Unnamed').slice(0, 60), stock: num(l.stock) }));
    const outOfStock = listings
        .filter((l) => num(l.stock) <= 0)
        .slice(0, 8)
        .map((l) => String(l.title || l.sku || 'Unnamed').slice(0, 60));

    const stats = {
        scope,
        storefront: scope === 'storefront' ? String(data.storefrontName || '').slice(0, 60) : undefined,
        totalOrders: orders.length,
        revenue: Math.round(revenue * 100) / 100,
        ordersByStatus: byStatus,
        processingOlderThanDays: STUCK_AFTER_DAYS,
        processingStuck: stuck,
        ordersLast7Days: last7,
        ordersPrevious7Days: prev7,
        totalListings: listings.length,
        lowStockThreshold: LOW_STOCK_BELOW,
        lowStock,
        outOfStock,
        outOfStockCount: listings.filter((l) => num(l.stock) <= 0).length
    };

    if (scope === 'owner') {
        stats.storefrontCount = Array.isArray(data.storefronts) ? data.storefronts.length : undefined;
        stats.topStorefronts = Object.entries(perStorefront)
            .sort((a, b) => b[1].revenue - a[1].revenue)
            .slice(0, 5)
            .map(([name, v]) => ({ name: name.slice(0, 60), orders: v.orders, revenue: Math.round(v.revenue * 100) / 100 }));
    }
    return stats;
}

/** Template summary for demo mode (no AI). Exported for testing. */
export function mockSummary(stats) {
    const lines = [];
    const who = stats.scope === 'storefront' && stats.storefront ? stats.storefront : 'all storefronts';

    if (!stats.totalOrders) {
        lines.push(`• No orders yet for ${who}.`);
    } else {
        lines.push(`• **${stats.totalOrders} orders** for ${who}, ${money(stats.revenue)} in order totals.`);
        const diff = stats.ordersLast7Days - stats.ordersPrevious7Days;
        if (stats.ordersLast7Days || stats.ordersPrevious7Days) {
            const trend = diff > 0 ? `up ${diff}` : diff < 0 ? `down ${Math.abs(diff)}` : 'flat';
            lines.push(`• ${stats.ordersLast7Days} orders in the last 7 days (${trend} vs the 7 days before).`);
        }
        const statusText = Object.entries(stats.ordersByStatus).map(([k, v]) => `${v} ${k}`).join(', ');
        if (statusText) lines.push(`• Status: ${statusText}.`);
        if (stats.processingStuck) {
            lines.push(`• **${stats.processingStuck} order${stats.processingStuck === 1 ? ' has' : 's have'}** been in Processing for over ${stats.processingOlderThanDays} days.`);
        }
    }
    if (stats.lowStock.length) {
        lines.push(`• Low stock: ${stats.lowStock.slice(0, 4).map((l) => `${l.item} (${l.stock})`).join(', ')}.`);
    }
    if (stats.outOfStockCount) {
        lines.push(`• ${stats.outOfStockCount} listing${stats.outOfStockCount === 1 ? ' is' : 's are'} out of stock.`);
    }
    if (stats.scope === 'owner' && stats.topStorefronts && stats.topStorefronts.length) {
        const t = stats.topStorefronts[0];
        lines.push(`• Top storefront: **${t.name}** (${t.orders} orders, ${money(t.revenue)}).`);
    }

    let action = 'Things look steady. Keep an eye on new orders.';
    if (stats.processingStuck) action = 'Clear the stuck Processing orders first.';
    else if (stats.lowStock.length || stats.outOfStockCount) action = 'Restock the low and out-of-stock items.';
    lines.push(`\n**Suggested next step:** ${action}`);
    return lines.join('\n');
}

function escapeHtml(s) {
    return String(s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function renderText(s) {
    return escapeHtml(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\n/g, '<br>');
}

async function fetchLiveSummary(stats) {
    const { client } = await import('./supaBase.js');
    const { data: { session } } = await client.auth.getSession();
    if (!session) return 'Please sign in again to generate an overview.';
    const res = await fetch(`${SUPABASE_URL}/functions/v1/ai-overview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ stats })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return data.error || 'The AI overview is unavailable right now.';
    return data.summary || 'No summary was returned. Please try again.';
}

export function initAiOverview(options = {}) {
    const { scope = 'owner', mock = true, getData = () => ({}), mountId = 'pane-sales' } = options;
    if (document.getElementById('ai-overview-card')) return;
    const mount = document.getElementById(mountId);
    if (!mount) { console.warn(`AI Overview: #${mountId} not found`); return; }

    const card = document.createElement('div');
    card.id = 'ai-overview-card';
    card.className = 'bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-5 shadow-sm transition-colors';
    card.innerHTML = `
        <div class="flex items-start justify-between gap-3">
            <div>
                <h2 class="text-lg font-black tracking-tight text-slate-900 dark:text-white flex items-center gap-2">
                    <svg class="w-5 h-5 text-amber-500" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 3v4M3 5h4M6 17v4m-2-2h4m5-16l2.3 6.2L21 11l-5.7 1.8L13 19l-2.3-6.2L5 11l5.7-1.8L13 3z"/></svg>
                    AI Overview
                </h2>
                <p class="text-xs text-slate-500 dark:text-slate-400 mt-0.5">${mock ? 'Demo mode: built from your dashboard numbers' : 'A quick summary of sales, orders, and stock'}</p>
            </div>
            <button id="ai-overview-btn" type="button" class="shrink-0 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 active:bg-amber-600 text-slate-950 text-sm font-bold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 disabled:opacity-50">Generate</button>
        </div>
        <div id="ai-overview-output" class="mt-4 text-sm text-slate-700 dark:text-slate-200 leading-relaxed hidden" aria-live="polite"></div>
        <p id="ai-overview-time" class="mt-3 text-[11px] text-slate-400 dark:text-slate-500 hidden"></p>`;
    mount.prepend(card);

    const btn = card.querySelector('#ai-overview-btn');
    const out = card.querySelector('#ai-overview-output');
    const time = card.querySelector('#ai-overview-time');

    btn.addEventListener('click', async () => {
        btn.disabled = true;
        btn.textContent = 'Generating…';
        out.classList.remove('hidden');
        out.textContent = 'Reading your numbers…';
        let text;
        try {
            const stats = computeStats(getData() || {}, scope);
            if (mock) {
                await new Promise((r) => setTimeout(r, 600));
                text = mockSummary(stats);
            } else {
                text = await fetchLiveSummary(stats);
            }
        } catch (err) {
            console.error('AI Overview error:', err);
            text = 'Sorry, something went wrong. Please try again.';
        }
        out.innerHTML = renderText(text);
        time.textContent = `Generated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
        time.classList.remove('hidden');
        btn.disabled = false;
        btn.textContent = 'Regenerate';
    });
}