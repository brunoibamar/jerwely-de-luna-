/* ============================================================
   Sugerencias de compra por categoría (Inventario).
   Sólo lee ventas, devoluciones y existencias; no cambia nada.
   Lo único que guarda es si el botón está activado.
   ============================================================ */
class PurchaseSuggestions {
    static BUY_BELOW_DAYS = 20;    // existencia para menos de 20 días: conviene comprar
    static STUCK_ABOVE_DAYS = 90;  // existencia para 90 días o más: dinero detenido
    static TARGET_DAYS = 30;       // se sugiere surtir para un mes
    static MIN_DAYS = 14;
    static MIN_PIECES = 20;

    // Sin valor guardado = activado; así no cambian los ajustes por defecto.
    static isEnabled() { return Settings.getSettings().purchaseSuggestions !== false; }

    static calculate({ sales, returns, products, days, now = new Date(), olderHistory = false }) {
        const end = now.getTime(), start = end - days * 864e5;
        const time = sale => new Date(sale?.date).getTime();
        const dated = sales.filter(s => s && s.status !== 'canceled' && time(s) <= end);
        const first = dated.reduce((min, s) => Math.min(min, time(s)), end);
        // Con menos historial que el período, se divide entre los días reales.
        const observed = olderHistory ? days : Math.min(days, Math.max(1, Math.ceil((end - first) / 864e5)));

        const previous = ReportService.archiveView;
        let ranking;
        ReportService.archiveView = { sales, returns };
        try { ranking = ReportService.getCategoryRanking(dated.filter(s => time(s) >= start)); }
        finally { ReportService.archiveView = previous; }

        const rows = new Map();
        for (const product of products) {
            const name = ReportService.resolveCategory(product, product.description);
            const row = rows.get(name) || { category: name, stock: 0, value: 0, costKnown: true, pieces: 0 };
            const stock = Math.max(0, Number(product.stock) || 0), cost = Number(product.cost) || 0;
            row.stock += stock; row.value += stock * cost;
            if (stock > 0 && cost <= 0) row.costKnown = false;
            rows.set(name, row);
        }
        // Sin producto en inventario no se conoce la existencia: no se sugiere.
        for (const c of ranking.categories) if (rows.has(c.category)) rows.get(c.category).pieces = Math.max(0, c.pieces);

        const result = [];
        for (const row of rows.values()) {
            if (!row.pieces && !row.stock) continue;
            const perDay = row.pieces / observed;
            const need = Math.ceil(perDay * this.TARGET_DAYS);
            const coverage = perDay > 0 ? row.stock / perDay : Infinity;
            const item = { category: row.category, pieces: row.pieces, stock: row.stock, coverage, buy: 0, excess: 0, stuckMoney: null };
            if (coverage < this.BUY_BELOW_DAYS) {
                const missing = need - row.stock;
                item.status = 'buy';
                item.buy = missing > 10 ? Math.ceil(missing / 5) * 5 : missing;
            } else if (coverage >= this.STUCK_ABOVE_DAYS) {
                item.status = 'stuck';
                item.excess = row.stock - need;
                if (row.costKnown && row.stock > 0) item.stuckMoney = row.value / row.stock * item.excess;
            } else item.status = 'ok';
            result.push(item);
        }
        result.sort((a, b) => b.pieces - a.pieces || b.stock - a.stock);
        const pieces = ranking.totalPieces;
        return {
            observed, pieces, enough: observed >= this.MIN_DAYS && pieces >= this.MIN_PIECES,
            december: this._includesHolidays(start, end), items: result
        };
    }

    static _includesHolidays(start, end) {
        for (let t = start; t <= end; t += 864e5) {
            const d = new Date(t), day = d.getMonth() * 100 + d.getDate();
            if (day >= 1110 || day <= 6) return true; // del 10 de diciembre al 6 de enero
        }
        return false;
    }

    // Une meses archivados sólo si el período los necesita; nunca muestra datos parciales.
    static async load(days) {
        const now = new Date();
        const months = MonthlyArchive.state().months;
        const from = MonthlyArchive.monthOf({ date: new Date(now.getTime() - days * 864e5).toISOString() });
        const archived = months.some(m => m >= from) ? await MonthlyArchive.readPeriod(null) : null;
        return this.calculate({
            sales: MonthlyArchive.mergeRecords(archived?.sales || [], SaleService.getHistoricalSales()),
            returns: MonthlyArchive.mergeRecords(archived?.returns || [], Returns.getAll()),
            products: Inventory.getAll(), days, now, olderHistory: months.some(m => m < from)
        });
    }

    static bind() {
        const byId = id => document.getElementById(id);
        byId('purchase-suggestions-btn')?.addEventListener('click', () => {
            if (byId('purchase-suggestions-panel').classList.contains('hidden')) this.open(); else this.close();
        });
        byId('purchase-suggestions-days')?.addEventListener('change', () => this.open());
        byId('purchase-suggestions-close')?.addEventListener('click', () => this.close());
        byId('purchase-suggestions-off')?.addEventListener('click', async () => {
            if (!Auth.hasAdminAccess()) return;
            try {
                await AppStorage.transaction(() => Settings.saveSettings({ ...Settings.getSettings(), purchaseSuggestions: false }));
                const box = byId('purchase-suggestions-active'); if (box) box.checked = false;
                this.refresh();
                Toast.success('Sugerencias desactivadas. Puede volver a activarlas en Configuración.');
            } catch (error) { Toast.error('No se pudo guardar el cambio.'); }
        });
    }

    // Al entrar a Inventario: panel cerrado y botón según la configuración.
    static refresh() {
        this.close();
        document.getElementById('purchase-suggestions-btn')?.classList.toggle('hidden', !(Auth.hasAdminAccess() && this.isEnabled()));
    }

    static close() {
        this._request = (this._request || 0) + 1;
        document.getElementById('purchase-suggestions-panel')?.classList.add('hidden');
        document.getElementById('purchase-suggestions-content')?.replaceChildren();
        document.getElementById('purchase-suggestions-btn')?.setAttribute('aria-expanded', 'false');
    }

    static async open() {
        if (!Auth.hasAdminAccess() || !this.isEnabled()) return;
        const request = this._request = (this._request || 0) + 1;
        const content = document.getElementById('purchase-suggestions-content');
        const days = Number(document.getElementById('purchase-suggestions-days').value) || 30;
        content.replaceChildren();
        document.getElementById('purchase-suggestions-panel').classList.remove('hidden');
        document.getElementById('purchase-suggestions-btn').setAttribute('aria-expanded', 'true');
        try {
            const data = await this.load(days);
            if (this._request === request) this.render(content, data);
        } catch (error) {
            if (this._request === request) content.replaceChildren(MonthlyArchiveView.node('p', 'Sugerencias no disponibles: ' + error.message, 'suggest-note'));
        }
    }

    static render(root, data) {
        const node = (tag, text, className) => MonthlyArchiveView.node(tag, text, className);
        const pieces = n => `${n} ${n === 1 ? 'pieza' : 'piezas'}`;
        const names = list => list.length > 1 ? `${list.slice(0, -1).join(', ')} y ${list.at(-1)}` : list[0];
        const money = value => MonthlyArchiveView.money(value);
        root.replaceChildren();
        if (!data.enough) {
            root.appendChild(node('p', `Todavía hay pocas ventas para sugerir compras (${pieces(data.pieces)} en ${data.observed} ${data.observed === 1 ? 'día' : 'días'}). Se necesitan al menos ${this.MIN_DAYS} días y ${this.MIN_PIECES} piezas vendidas.`, 'suggest-note'));
            return;
        }
        const group = status => data.items.filter(i => i.status === status);
        const buy = group('buy'), stuck = group('stuck');
        root.appendChild(node('p', buy.length ? `Compra primero: ${names(buy.slice(0, 3).map(i => i.category))}.` : 'Por ahora no te urge comprar nada.', 'suggest-headline'));

        const reason = i => {
            const sold = i.pieces ? `Vendiste ${i.pieces} en ${data.observed} días` : `Sin ventas en ${data.observed} días`;
            if (!i.stock) return `${sold} · ya no te quedan`;
            const lasts = Math.max(1, Math.round(i.coverage));
            return `${sold} · te quedan ${i.stock}` + (i.pieces && lasts <= 365 ? ` · alcanza para ${lasts} ${lasts === 1 ? 'día' : 'días'}` : i.pieces ? ' · alcanza para más de un año' : '');
        };
        const section = (title, items, action) => {
            if (!items.length) return;
            const list = node('ul', undefined, 'suggest-list');
            for (const i of items) {
                const row = node('li'), text = node('div');
                text.append(node('strong', i.category), node('span', reason(i)));
                row.append(text, node('span', action(i), 'suggest-action'));
                list.appendChild(row);
            }
            root.append(node('h4', title, 'suggest-group'), list);
        };
        section('Conviene comprar', buy, i => `Compra unas ${i.buy}`.replace(/^Compra unas 1$/, 'Compra 1'));
        section('No compres por ahora, está detenido', stuck, i => i.stuckMoney ? `${money(i.stuckMoney)} detenidos` : `${pieces(i.excess)} de más`);
        section('Vas bien con lo que tienes', group('ok'), () => 'Suficiente');

        if (data.december) root.appendChild(node('p', 'Estos días incluyen la temporada navideña, en la que se puede vender más de lo normal. Antes de comprar mucho, compara con “Últimos 90 días”.', 'suggest-note'));
        root.appendChild(node('p', 'Se calcula para surtir un mes, con tus ventas y la existencia registrada en Inventario. Si algo acaba de llegar, espera unos días antes de tomarlo como detenido.', 'suggest-note'));
    }
}
if (typeof window !== 'undefined') window.PurchaseSuggestions = PurchaseSuggestions;
