const { handle, json, method, readJson, getClientIp, HttpError } = require('../../lib/http');
const { ensureSchema } = require('../../lib/schema');
const { normalizeDeviceId } = require('../../lib/domain');
const { fetchMaterialById } = require('../../lib/utmelab-materials');
const { normalizeMaterialReference, getMaterialOrder, markMaterialOrderPaid } = require('../../lib/material-orders');
const { isPaystackConfigured, verifyTransaction } = require('../../lib/paystack');
const { enforceRateLimit } = require('../../lib/rate-limit');
const { RATE_LIMITS } = require('../../lib/constants');

function pickAssets(material) {
    const assets = Array.isArray(material && material.assets) ? material.assets : [];
    return assets
        .filter(function (a) { return a && a.ref; })
        .map(function (a) {
            return {
                id: a.id || null,
                label: a.label || a.filename || 'File',
                ref: a.ref,
                filename: a.filename || null,
                mime_type: a.mime_type || null,
                size_bytes: a.size_bytes || null,
                is_primary: Boolean(a.is_primary)
            };
        });
}

async function responseForOrder(order) {
    const material = await fetchMaterialById(order.materialId);
    const assets = pickAssets(material);
    return {
        success: true,
        reference: order.reference,
        materialId: order.materialId,
        materialTitle: (material && material.title) || order.materialTitle || 'Material',
        coverImage: (material && material.cover_image) || null,
        assets: assets,
        date: order.paidAt || order.createdAt
    };
}

module.exports = handle(async function (req, res) {
    if (!method(req, res, ['POST'])) {
        return;
    }

    await ensureSchema();
    await enforceRateLimit(
        'material-claim:' + getClientIp(req),
        RATE_LIMITS.claim.limit,
        RATE_LIMITS.claim.windowSeconds
    );

    const payload = await readJson(req, 16 * 1024);
    const reference = normalizeMaterialReference(payload.reference);
    const deviceId = normalizeDeviceId(payload.deviceId);

    const order = await getMaterialOrder(reference);
    if (!order) {
        throw new HttpError(404, 'Payment reference not found.');
    }
    if (order.deviceId !== deviceId) {
        throw new HttpError(403, 'This payment belongs to a different device.');
    }

    if (order.status === 'paid') {
        json(res, 200, await responseForOrder(order));
        return;
    }
    if (order.status !== 'pending') {
        throw new HttpError(409, 'This payment is no longer pending.');
    }

    if (!isPaystackConfigured()) {
        throw new HttpError(503, 'Payments are not configured.');
    }

    const transaction = await verifyTransaction(reference);
    if (!transaction || transaction.status !== 'success') {
        throw new HttpError(402, 'The payment has not been completed.');
    }
    if (String(transaction.reference || '').toUpperCase() !== reference) {
        throw new HttpError(400, 'Payment reference mismatch.');
    }
    if (Number(transaction.amount) !== order.amount) {
        throw new HttpError(400, 'Payment amount mismatch.');
    }
    if (String(transaction.currency || '').toUpperCase() !== order.currency) {
        throw new HttpError(400, 'Payment currency mismatch.');
    }

    await markMaterialOrderPaid(reference);
    const paidOrder = await getMaterialOrder(reference);
    if (!paidOrder) {
        throw new HttpError(500, 'The order could not be loaded after payment.');
    }

    json(res, 200, await responseForOrder(paidOrder));
});
