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
            const now = new Date(2026, 5, 30, 12), ago = d => new Date(now.getTime() - d * 864e5).toISOString();
            const product = (barcode, description, stock, cost = 30) => ({ barcode, description, category: 'Otros', price: 70, cost, stock });
            const products = [product('1', 'Aretes', 10), product('2', 'Collar', 40), product('3', 'Pulsera', 100), product('4', 'Donita de cabello', 25), product('5', 'Anillo', 0), product('6', 'Joyería de niño', 8, 0)];
            const line = (barcode, description, quantity) => ({ barcode, description, quantity, price: 70, amount: quantity * 70 });
            const sale = (id, date, items, status = 'active') => ({ id, date, status, items, total: 0 });
            const sales = [
                sale('A', ago(29.5), [line('1', 'Aretes', 65), line('2', 'Collar', 30), line('3', 'Pulsera', 15), line('5', 'Anillo', 12)]),
                sale('B', ago(3), [line('4', 'Donita de cabello', 90)], 'canceled'),
                sale('C', ago(60), [line('4', 'Donita de cabello', 90)])
            ];
            const returns = [{ id: 'R', saleId: 'A', refundAmount: 350, items: [line('1', 'Aretes', 5)] }];
            const run = extra => PurchaseSuggestions.calculate({ sales, returns, products, days: 30, now, ...extra });
            const pick = data => Object.fromEntries(data.items.map(i => [i.category, [i.status, i.pieces, i.buy, i.stuckMoney === null ? null : Math.round(i.stuckMoney)]]));
            return {
                main: pick(run()), days90: run({ days: 90 }).observed, older90: run({ days: 90, olderHistory: true }).observed,
                few: run({ sales: [sale('X', ago(2), [line('1', 'Aretes', 300)])] }).enough,
                june: run().december, january: run({ now: new Date(2027, 0, 20) }).december, march: run({ now: new Date(2027, 2, 20) }).december,
                restored: ReportService.archiveView == null
            };
        });
        // Aretes 65-5=60 en 30 días: 2 al día, faltan 50. Anillo agotado: faltan 12 -> 15.
        assert.deepEqual(result.main, {
            Aretes: ['buy', 60, 50, null], Collares: ['ok', 30, 0, null], Pulsera: ['stuck', 15, 0, 2550],
            Anillos: ['buy', 12, 15, null], 'Donitas de cabello': ['stuck', 0, 0, 750], 'Joyería de niño': ['stuck', 0, 0, null]
        });
        assert.equal(result.days90, 60); assert.equal(result.older90, 90);
        assert.equal(result.few, false); assert.equal(result.restored, true);
        assert.deepEqual([result.june, result.january, result.march], [false, true, false]);

        // Pantalla: abrir no guarda nada; el botón se quita y se recupera en Configuración.
        const before = await page.evaluate(async () => {
            Auth.currentUser = { id: 1, role: 'admin', name: 'Prueba' };
            const N = Date.now(), items = [['1', 'Aretes', 86, 12], ['2', 'Collar', 54, 20], ['3', 'Anillo', 41, 45], ['4', 'Pulsera', 9, 80], ['5', 'Donitas de cabello', 0, 40]];
            const sold = items.filter(i => i[2]).map(([barcode, description, quantity]) => ({ barcode, description, quantity, price: 70, amount: quantity * 70 }));
            const sales = [{ id: 'S1', date: new Date(N - 29.5 * 864e5).toISOString(), status: 'active', paymentMethod: 'cash', items: sold, total: 13300 }];
            await AppStorage.transaction(() => {
                Inventory.saveProducts(items.map(([barcode, description, , stock]) => ({ barcode, description, category: 'Otros', price: 70, cost: 30, stock })));
                SaleService.save(sales); SaleService.saveHistorical(sales);
            });
            document.querySelectorAll('.login-screen, #login-screen, .modal-overlay').forEach(e => e.classList.add('hidden'));
            app.showApp?.(); document.querySelector('.nav-item[data-section="inventory"]').click();
            window.snap = () => JSON.stringify([...AppStorage.records]) + JSON.stringify({ ...localStorage });
            return window.snap();
        });
        const gridTop = () => page.evaluate(() => document.getElementById('inventory-grid').getBoundingClientRect().top);
        const top = await gridTop();
        const shot = async name => { if (process.env.POS_SHOT) {
            await page.evaluate(() => document.querySelectorAll('.toast').forEach(e => e.remove()));
            await page.waitForTimeout(400); await page.screenshot({ path: `${process.env.POS_SHOT}-${name}.png` });
        } };
        await shot('cerrada');
        await page.click('#purchase-suggestions-btn');
        await page.waitForSelector('.suggest-headline');
        assert.equal(await page.locator('.suggest-headline').textContent(), 'Compra primero: Aretes y Collares.');
        assert.equal(await page.evaluate(() => window.snap()), before);
        assert.equal(await gridTop(), top); // flota: no mueve el inventario
        await page.keyboard.press('Escape');
        assert.equal(await page.locator('#purchase-suggestions-panel').isVisible(), false);
        await page.click('#purchase-suggestions-btn');
        await page.waitForSelector('.suggest-headline');
        await page.click('#inventory-search');
        assert.equal(await page.locator('#purchase-suggestions-panel').isVisible(), false);
        await page.click('#purchase-suggestions-btn');
        await page.waitForSelector('.suggest-headline');
        await shot('abierta');
        await page.setViewportSize({ width: 390, height: 900 });
        const box = await page.locator('#purchase-suggestions-panel').boundingBox();
        assert.ok(box.x >= 0 && box.x + box.width <= 390);
        await shot('movil');
        await page.setViewportSize({ width: 1366, height: 900 });
        await page.evaluate(() => app.switchSection('sales'));
        assert.equal(await page.locator('#purchase-suggestions-btn').isVisible(), false); // nunca en Ventas
        const records = () => page.evaluate(() => JSON.stringify([Inventory.getAll(), SaleService.getHistoricalSales()]));
        const data = await records();
        await page.evaluate(() => app.switchSection('settings'));
        await page.locator('#purchase-suggestions-active').uncheck();
        await page.locator('#purchase-suggestions-active').scrollIntoViewIfNeeded();
        await shot('config');
        await page.locator('#save-settings-btn').click();
        await page.waitForFunction(() => !PurchaseSuggestions.isEnabled());
        await page.evaluate(() => { app.switchSection('sales'); app.switchSection('inventory'); });
        assert.equal(await page.locator('#purchase-suggestions-btn').isVisible(), false);
        await page.evaluate(() => app.switchSection('settings'));
        assert.equal(await page.locator('#purchase-suggestions-active').isChecked(), false);
        await page.locator('#purchase-suggestions-active').check();
        await page.locator('#save-settings-btn').click();
        await page.waitForFunction(() => PurchaseSuggestions.isEnabled());
        await page.evaluate(() => app.switchSection('inventory'));
        assert.equal(await page.locator('#purchase-suggestions-btn').isVisible(), true);
        assert.equal(await records(), data);
        // El invitado no lo ve.
        await page.evaluate(() => { Auth.currentUser = { id: 2, role: 'guest', name: 'Invitado' }; PurchaseSuggestions.refresh(); });
        assert.equal(await page.locator('#purchase-suggestions-btn').isVisible(), false);
        assert.deepEqual(errors, []);
        console.log('PASS: purchase suggestions by category, net of returns, with real observed days, holiday notice, removable button and no changes to sales or inventory');
    } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
