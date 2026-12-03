/* Historical financial figures must not be reconstructed from current listings. */
(function (root) {
    function amount(value) {
        if (value == null || String(value).trim() === '') return null;
        const n = Number(value);
        return Number.isFinite(n) && n >= 0 ? n : null;
    }
    function round(n) { return Math.round((n + Number.EPSILON) * 100) / 100; }
    function read(order) {
        const raw = typeof order.items === 'string' ? order.items : '';
        const coupon = raw.match(/\s*\[Coupon:\s*([^\]]+?)\s*\(-?\$?([\d.]+)\)\]\s*$/i);
        const items = (coupon ? raw.slice(0, coupon.index) : raw).trim()
            .split(/,\s*(?=\d+\s*x\s)/i).filter(Boolean).map(part => {
                const match = part.match(/^(\d+)\s*x\s+(.*)$/i);
                return { quantity: match ? Number(match[1]) : null, title: match ? match[2] : part };
            });
        const total = amount(order.total);
        const tax = amount(order.tax_amount);
        const discount = amount(order.discount_amount) ?? (coupon ? amount(coupon[2]) : null);
        const subtotal = amount(order.subtotal) ?? (total !== null && tax !== null && discount !== null ? amount(round(total - tax + discount)) : null);
        const revenue = subtotal !== null && discount !== null ? round(Math.max(0, subtotal - discount)) : total !== null && tax !== null ? amount(round(total - tax)) : null;
        return { items, subtotal, discount, tax, total, revenue, coupon: order.coupon_code || (coupon ? coupon[1].trim() : '') };
    }
    function summarize(orders) {
        let cents = 0, units = 0, missingRevenue = 0, missingUnits = 0;
        for (const order of orders) {
            const data = read(order);
            if (data.revenue === null) missingRevenue++; else cents += Math.round(data.revenue * 100);
            if (!data.items.length || data.items.some(item => item.quantity === null)) missingUnits++;
            units += data.items.reduce((sum, item) => sum + (item.quantity ?? 0), 0);
        }
        return { revenue: cents / 100, units, missingRevenue, missingUnits };
    }
    function money(n) { return n === null ? 'Unavailable' : '$' + n.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2}); }
    function revenueLabel(data) { return money(data.revenue) + (data.missingRevenue ? ' (partial)' : ''); }
    function unitsLabel(data) { return String(data.units) + (data.missingUnits ? ' (partial)' : ''); }
    root.OrderFinance = Object.freeze({ read, summarize, money, revenueLabel, unitsLabel });
})(globalThis);
