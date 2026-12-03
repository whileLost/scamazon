// Shared, read-only realtime invalidation and polling. RLS remains authoritative.
export function startLiveSync({ client, name, tables, refresh, onConnection = () => {}, fallbackMs = 3000 }) {
    let stopped = false, busy = false, queued = false, connected = false;
    let timer = null, debounce = null, channel = null;
    async function run() {
        if (stopped || document.hidden) return;
        if (busy) { queued = true; return; }
        busy = true;
        try { await refresh(); }
        catch (err) { console.warn(`${name} sync:`, err); }
        finally {
            busy = false;
            if (queued) { queued = false; requestRefresh(); }
        }
    }
    function requestRefresh() {
        if (stopped || document.hidden) return;
        clearTimeout(debounce);
        debounce = setTimeout(run, 150);
    }
    function schedule() {
        clearInterval(timer);
        if (!stopped && !document.hidden) {
            // Even when subscribed, periodically reconcile missed events or unpublished tables.
            timer = setInterval(run, connected ? 10000 : fallbackMs);
        }
    }
    function visibility() {
        schedule();
        if (!document.hidden) requestRefresh();
    }
    function stop() {
        if (stopped) return;
        stopped = true;
        clearInterval(timer); clearTimeout(debounce);
        window.removeEventListener('focus', requestRefresh);
        window.removeEventListener('online', requestRefresh);
        window.removeEventListener('pagehide', pageHide);
        document.removeEventListener('visibilitychange', visibility);
        if (channel) client.removeChannel(channel).catch(console.warn);
    }
    function pageHide(event) { if (!event.persisted) stop(); }
    window.addEventListener('focus', requestRefresh);
    window.addEventListener('online', requestRefresh);
    window.addEventListener('pagehide', pageHide);
    document.addEventListener('visibilitychange', visibility);
    onConnection(false);
    schedule();
    try {
        channel = client.channel(`scamazon-${name}-${Math.random().toString(36).slice(2)}`);
        for (const table of tables) {
            channel.on('postgres_changes', { event: '*', schema: 'public', table }, requestRefresh);
        }
        channel.subscribe(status => {
            if (stopped) return;
            connected = status === 'SUBSCRIBED';
            onConnection(connected);
            schedule();
            if (connected) requestRefresh();
        });
    } catch (err) { console.warn(`${name} realtime unavailable:`, err); }
    return { stop, refresh: requestRefresh };
}
