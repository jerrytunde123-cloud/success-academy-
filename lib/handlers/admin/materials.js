const { handle, json, method, readJson, HttpError } = require('../../http');
const { ensureSchema } = require('../../schema');
const { requireAdmin } = require('../../auth');
const { fetchMaterials } = require('../../utmelab-materials');
const {
    listMaterialPrices,
    getMaterialPriceMap,
    normalizeMaterialPriceUpdate,
    saveMaterialPrice,
    resetMaterialPrice
} = require('../../material-prices');

function materialIdOf(material) {
    return String((material && (material.id || material._id)) || '').trim();
}

function isJambMaterial(material) {
    return String((material && material.collection) || '').toLowerCase() === 'jamb';
}

function sourcePriceInfo(material) {
    const currency = String((material && material.currency) || 'NGN').toUpperCase();
    const amount = Number(material && material.price_amount);
    if (!Number.isFinite(amount) || amount < 0) {
        return { price: 0, currency: currency };
    }
    // NGN prices are stored in kobo by the materials API.
    return { price: currency === 'NGN' ? amount / 100 : amount, currency: currency };
}

function buildPriceItem(source, override) {
    const sourceInfo = source ? sourcePriceInfo(source) : null;
    const hasOverride = Boolean(override);
    const title = (source && (source.title || source.name))
        || (override && override.title)
        || 'Untitled material';
    return {
        id: (source && materialIdOf(source)) || (override && override.materialId) || '',
        title: String(title),
        collection: String((source && source.collection) || ''),
        category: String((source && source.category) || ''),
        subject: String((source && source.subject) || ''),
        coverImage: String((source && (source.cover_image || source.coverImage)) || ''),
        active: source ? source.active !== false : true,
        status: String((source && source.status) || ''),
        sourcePrice: sourceInfo ? sourceInfo.price : null,
        sourceCurrency: sourceInfo ? sourceInfo.currency : null,
        price: hasOverride ? override.priceKobo / 100 : (sourceInfo ? sourceInfo.price : 0),
        currency: hasOverride ? override.currency : ((sourceInfo && sourceInfo.currency) || 'NGN'),
        hasOverride: hasOverride,
        updatedAt: override ? override.updatedAt : null
    };
}

async function loadAdminMaterials() {
    let sourceMaterials = [];
    let sourceAvailable = true;
    let sourceError = '';
    try {
        sourceMaterials = await fetchMaterials();
    } catch (err) {
        sourceAvailable = false;
        sourceError = err && err.message ? err.message : 'Could not load source materials.';
    }

    const overrides = await getMaterialPriceMap();
    const sourceById = new Map();
    const orderedIds = [];
    const seen = new Set();

    sourceMaterials.forEach(function (material) {
        const id = materialIdOf(material);
        if (!id) {
            return;
        }
        sourceById.set(id, material);
        if (isJambMaterial(material) || overrides.has(id)) {
            if (!seen.has(id)) {
                seen.add(id);
                orderedIds.push(id);
            }
        }
    });

    overrides.forEach(function (_override, id) {
        if (!seen.has(id)) {
            seen.add(id);
            orderedIds.push(id);
        }
    });

    return {
        sourceAvailable: sourceAvailable,
        sourceError: sourceError,
        materials: orderedIds.map(function (id) {
            return buildPriceItem(sourceById.get(id) || null, overrides.get(id) || null);
        })
    };
}

module.exports = handle(async function (req, res) {
    if (!method(req, res, ['GET', 'POST'])) {
        return;
    }
    if (!requireAdmin(req, res)) {
        return;
    }
    await ensureSchema();

    if (req.method === 'GET') {
        const data = await loadAdminMaterials();
        json(res, 200, {
            success: true,
            sourceAvailable: data.sourceAvailable,
            sourceError: data.sourceError,
            materials: data.materials
        });
        return;
    }

    const payload = await readJson(req, 128 * 1024);
    const action = String(payload.action || 'save').trim().toLowerCase();

    if (action === 'resetprice' || action === 'reset') {
        const id = String(payload.id || '').trim();
        if (!id || id.length > 128) {
            throw new HttpError(400, 'A valid material id is required.');
        }
        await resetMaterialPrice(id);
        json(res, 200, { success: true, prices: await listMaterialPrices() });
        return;
    }

    if (action !== 'save') {
        throw new HttpError(400, 'Unknown action.');
    }

    const updates = payload.prices;
    if (!Array.isArray(updates) || updates.length === 0 || updates.length > 100) {
        throw new HttpError(400, 'Provide between 1 and 100 novel prices.');
    }

    const normalized = updates.map(normalizeMaterialPriceUpdate);
    for (const update of normalized) {
        await saveMaterialPrice(update);
    }

    json(res, 200, {
        success: true,
        prices: await listMaterialPrices()
    });
});
