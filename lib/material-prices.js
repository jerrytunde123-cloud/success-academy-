// Admin-editable price overrides for JAMB novel / literature materials.
// Source materials come from the external materials API; a row in
// material_prices replaces the source price shown on the public site and
// charged at checkout.

const { execute, query, queryOne } = require('./db');
const { HttpError } = require('./http');
const { text } = require('./validate');

const MAX_PRICE_NAIRA = 10000000;

function parsePriceRow(row) {
    if (!row) {
        return null;
    }
    return {
        materialId: String(row.materialId),
        title: String(row.title || ''),
        priceKobo: Number(row.priceKobo) || 0,
        currency: String(row.currency || 'NGN').toUpperCase(),
        updatedAt: row.updatedAt || null
    };
}

async function listMaterialPrices() {
    const rows = await query('SELECT * FROM material_prices ORDER BY materialId ASC');
    return rows.map(parsePriceRow);
}

async function getMaterialPriceMap() {
    const prices = await listMaterialPrices();
    const map = new Map();
    prices.forEach(function (price) {
        map.set(price.materialId, price);
    });
    return map;
}

async function getMaterialPrice(materialId) {
    const id = String(materialId || '').trim();
    if (!id) {
        return null;
    }
    return parsePriceRow(await queryOne('SELECT * FROM material_prices WHERE materialId = ?', [id]));
}

function parseNairaPrice(value, field) {
    const number = Number(value);
    if (!Number.isInteger(number) || number < 0 || number > MAX_PRICE_NAIRA) {
        throw new HttpError(400, field + ' must be a whole number of naira between 0 and ' + MAX_PRICE_NAIRA + '.');
    }
    return number;
}

function normalizeMaterialPriceUpdate(payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        throw new HttpError(400, 'Price data must be an object.');
    }
    return {
        id: text(payload.id, 'id', { required: true, max: 128 }),
        title: text(payload.title, 'title', { max: 300, defaultValue: '' }),
        price: parseNairaPrice(payload.price, 'price')
    };
}

async function saveMaterialPrice(update) {
    const updatedAt = new Date().toISOString();
    await execute(
        'INSERT INTO material_prices (materialId, title, priceKobo, currency, updatedAt) VALUES (?, ?, ?, \'NGN\', ?) ' +
        'ON CONFLICT(materialId) DO UPDATE SET ' +
        'title = CASE WHEN excluded.title <> \'\' THEN excluded.title ELSE material_prices.title END, ' +
        'priceKobo = excluded.priceKobo, currency = excluded.currency, updatedAt = excluded.updatedAt',
        [update.id, update.title || '', Math.round(update.price * 100), updatedAt]
    );
    return getMaterialPrice(update.id);
}

async function resetMaterialPrice(materialId) {
    const id = String(materialId || '').trim();
    if (!id) {
        return false;
    }
    const result = await execute('DELETE FROM material_prices WHERE materialId = ?', [id]);
    return Number(result.rowsAffected || 0) > 0;
}

function applyPriceOverride(material, override) {
    if (!material || !override) {
        return material;
    }
    return Object.assign({}, material, {
        price_amount: override.priceKobo,
        currency: override.currency || material.currency || 'NGN'
    });
}

async function applyMaterialPriceOverrides(materials) {
    const list = Array.isArray(materials) ? materials : [];
    if (list.length === 0) {
        return [];
    }
    const overrides = await getMaterialPriceMap();
    if (overrides.size === 0) {
        return list;
    }
    return list.map(function (material) {
        const id = String((material && (material.id || material._id)) || '');
        return applyPriceOverride(material, overrides.get(id));
    });
}

module.exports = {
    listMaterialPrices,
    getMaterialPriceMap,
    getMaterialPrice,
    normalizeMaterialPriceUpdate,
    saveMaterialPrice,
    resetMaterialPrice,
    applyPriceOverride,
    applyMaterialPriceOverrides
};
