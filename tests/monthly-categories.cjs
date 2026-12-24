const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

(async () => {
    const browser = await chromium.launch({ channel: 'msedge', headless: true });
    try {
        const page = await browser.newPage({ timezoneId: 'America/Mexico_City', viewport: { width: 1366, height: 900 } });
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.route('https://api.telegram.org/**', route => route.abort());
        await page.goto(pathToFileURL(path.resolve('index.html')).href);
        await page.waitForFunction(() => window.app?.isInitialized);
        const result = await page.evaluate(async () => {
            Auth.currentUser = { id: 1, role: 'admin', name: 'Prueba' };
            const now = new Date();
            const old = new Date(now.getFullYear(), now.getMonth() - 1, 15, 12);
            const product = (barcode, description, category) => ({ barcode, description, category, price: 100, cost: 40, stock: 50 });
            const line = (barcode, description, quantity, extra = {}) => ({ barcode, description, quantity, price: 100, amount: (quantity - (extra.buenFinFreeQty || 0)) * 100, ...extra });
            const sale = (id, date, items, status = 'active') => ({ id, date: date.toISOString(), status, paymentMethod: 'cash', items, total: items.reduce((n, i) => n + i.amount, 0) });
            const sales = [
                sale('S1', now, [line('AR1', 'Aretes <b>luna</b>', 6), line('CO1', 'Collar sol', 4)]),
                sale('S2', now, [line('AN1', 'Anillo mar', 5, { buenFinFreeQty: 1 }), line('AR2', 'Aretes flor', 2)]),
                sale('S3', now, [line('BORRADO', 'Pieza retirada', 1)]),
                sale('CANCELADA', now, [line('AN1', 'Anillo mar', 40)], 'canceled'),
                sale('PASADA', old, [line('CO1', 'Collar sol', 30)])
            ];
            await AppStorage.transaction(() => {
                Inventory.saveProducts([product('AR1', 'Aretes <b>luna</b>', 'Aretes'), product('AR2', 'Aretes flor', 'Aretes'), product('CO1', 'Collar sol', 'Collares'), product('AN1', 'Anillo mar', 'Anillos')]);
                SaleService.save(sales); SaleService.saveHistorical(sales);
                Returns.save([{ id: 'R1', saleId: 'S1', date: now.toISOString(), refundAmount: 300, items: [line('AR1', 'Aretes <b>luna</b>', 3)] }]);
            });
            document.querySelectorAll('.modal-overlay').forEach(m => m.classList.add('hidden'));
            const snapshot = () => JSON.stringify([...AppStorage.records]) + JSON.stringify(AppStorage.originals) + JSON.stringify({ ...localStorage });
            const before = snapshot();
            const read = () => ({
                winner: [...document.getElementById('monthly-category-winner').children].map(e => e.textContent).join(' | '),
                bars: [...document.querySelectorAll('.month-rank-row')].map(r => [r.querySelector('.month-rank-category').textContent, r.querySelector('.month-rank-fill').style.width, r.classList.contains('is-best')]),
                rows: [...document.querySelectorAll('#monthly-category-table tbody tr')].map(r => [...r.cells].map(c => c.textContent)),
                injected: !!document.querySelector('#monthly-category-section b'),
                pieces: document.getElementById('monthly-pieces').textContent, sales: document.getElementById('monthly-sales').textContent
            });
            const select = document.getElementById('report-month-select');
            const show = async value => { select.value = value; await app.updateSelectedMonthly(); return read(); };
            const month = MonthlyArchive.monthOf(sales[0]);
            const previous = await show(MonthlyArchive.monthOf(sales[4]));
            const empty = await show('2001-01');
            const current = await show(month);
            // Una lectura fallida no debe dejar a la vista los datos de otro mes.
            const original = ReportService.getMonthlySales;
            ReportService.getMonthlySales = () => { throw new Error('prueba'); };
            const failed = await show(month);
            ReportService.getMonthlySales = original;
            await show(month);
            await app.updateAllTimeReport();
            const text = id => document.getElementById(id).textContent;
            const all = { sales: text('all-sales'), count: text('all-transactions'), pieces: text('all-pieces'), months: document.querySelectorAll('#all-months > li').length, winner: document.querySelector('#all-category-winner strong').textContent, status: text('report-all-status') };
            const category = (saved, name) => ReportService.resolveCategory(saved && { category: saved, description: name }, name);
            const names = [category('Otros', 'Collar'), category('Otros', 'ANILLO'), category('Otros', 'arete inoxidable chico'), category(null, 'pulseras'), category('Otros', 'Bolsa'), category('Anillos', 'Collar'), category(null, 'Bolsa')];
            const cart = new Cart();
            cart.render = cart.updateTotals = () => {};
            const promo = { barcode: 'V', description: 'Collar', price: 70, stock: 99, aplicaPromocion: true };
            for (let i = 0; i < 40; i++) cart.addItem(promo);
            const lowered = cart.getItems();
            const rank = ReportService.getCategoryRanking([{ id: 'V1', status: 'active', items: lowered }]).categories[0];
            const volume = { discounted: lowered[0].price < 70, same: rank.amount === cart.getSubtotal(), category: rank.category };
            const notes = [...document.querySelectorAll('#monthly-category-bars li')].map(r => [...r.querySelectorAll('.month-rank-product, .month-rank-value *')].map(e => e.textContent));
            // Con meses archivados y sin carpeta no se muestra un total incompleto.
            const state = MonthlyArchive.state;
            MonthlyArchive.state = () => ({ months: ['2020-01'] });
            await app.updateAllTimeReport();
            const missing = [text('all-sales'), text('report-all-status'), document.querySelectorAll('#all-months > li').length];
            MonthlyArchive.state = state;
            return { volume, all, names, notes, missing, previous, empty, current, failed, unchanged: before === snapshot() };
        });
        // Aretes 6+2-3 devueltas = 5; Anillos 5-1 gratis = 4; Collares = 4.
        assert.equal(result.current.winner, 'Lo más vendido | Aretes | 5 piezas de 14 vendidas en el mes (36%) · $500.00');
        assert.deepEqual(result.current.rows.map(r => r.slice(0, 2)), [['Aretes', '5'], ['Collares', '4'], ['Anillos', '4'], ['Ya no está en inventario', '1'], ['Total', '14']]);
        assert.deepEqual(result.current.rows[0], ['Aretes', '5', '35.7%', '$500.00']);
        assert.equal(result.current.injected, false);
        assert.equal(result.current.pieces, '14');
        assert.equal(result.current.rows.at(-1)[3].replace(/,/g, ''), result.current.sales.replace(/,/g, ''));
        assert.equal(result.previous.winner, 'Lo más vendido | Collares | 30 piezas de 30 vendidas en el mes (100%) · $3,000.00');
        assert.equal(result.empty.winner, 'Sin ventas en el mes.');
        assert.equal(result.failed.winner, ''); assert.equal(result.failed.rows.length, 0);
        assert.deepEqual(result.volume, { discounted: true, same: true, category: 'Collares' });
        assert.deepEqual(result.all, { sales: '$4,400.00', count: '4', pieces: '44', months: 2, winner: 'Collares', status: 'Consulta de los registros disponibles en este navegador.' });
        assert.deepEqual(result.names, ['Collares', 'Anillos', 'Aretes inoxidables', 'Pulsera', 'Otros', 'Anillos', 'Ya no está en inventario']);
        assert.deepEqual(result.notes[1], ['4 piezas · 29%', '$400.00']);
        assert.equal(result.missing[0], '—'); assert.match(result.missing[1], /no disponible/); assert.equal(result.missing[2], 0);
        assert.equal(result.unchanged, true);
        assert.deepEqual(result.current.bars, [['Aretes', '100%', true], ['Collares', '80%', false], ['Anillos', '80%', false], ['Ya no está en inventario', '20%', false]]);
        assert.equal(result.failed.bars.length, 0);
        assert.deepEqual(errors, []);
        if (process.env.POS_SHOT) {
            for (const [name, width] of [['pc', 1366], ['movil', 390]]) {
                await page.setViewportSize({ width, height: 900 });
                await page.evaluate(async () => {
                    document.querySelectorAll('.login-screen, #login-screen').forEach(e => e.classList.add('hidden'));
                    app.showApp?.(); app.switchSection('reports'); app.switchReportTab('mes'); await app.updateSelectedMonthly();
                });
                await page.waitForTimeout(1200);
                await page.locator('#monthly-category-section').screenshot({ path: `${process.env.POS_SHOT}-${name}.png` });
            }
        }
        console.log('PASS: monthly category ranking nets returns, skips cancellations and free pieces, matches the monthly totals, isolates months, escapes names, clears on failure and changes no stored record');
    } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
