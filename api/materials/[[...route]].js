const { handle, json, method, readJson, getClientIp, getBaseUrl, HttpError } = require('../../lib/http');
const { ensureSchema } = require('../../lib/schema');
const { normalizeDeviceId, normalizeEmail } = require('../../lib/domain');
const { fetchMaterials, fetchMaterialById } = require('../../lib/utmelab-materials');
const { applyMaterialPriceOverrides, applyPriceOverride, getMaterialPrice } = require('../../lib/material-prices');
const { normalizeMaterialReference, getMaterialOrder, createPendingMaterialOrder, markMaterialOrderFailed, markMaterialOrderPaid } = require('../../lib/material-orders');
const { isPaystackConfigured, initializeTransaction, verifyTransaction } = require('../../lib/paystack');
const { enforceRateLimit } = require('../../lib/rate-limit');
const { RATE_LIMITS } = require('../../lib/constants');

function getSegment(req) {
    if (req.query && req.query.route) {
        const value = req.query.route;
        return Array.isArray(value) ? value[0] : String(value).split('/')[0];
    }
    try {
        const pathname = new URL(req.url || '/', 'http://localhost').pathname;
        const match = pathname.match(/^\/api\/materials\/([^/]+)/);
        return match ? match[1] : '';
    } catch (_err) {
        return '';
    }
}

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

async function handleList(req, res) {
    if (!method(req, res, ['GET'])) {return;}
    await ensureSchema();
    const materials = await fetchMaterials();
    json(res, 200, await applyMaterialPriceOverrides(materials));
}

async function handleCheckout(req, res) {
    if (!method(req, res, ['POST'])) {return;}
    await ensureSchema();
    await enforceRateLimit('material-checkout:' + getClientIp(req), RATE_LIMITS.checkout.limit, RATE_LIMITS.checkout.windowSeconds);
    if (!isPaystackConfigured()) {throw new HttpError(503, 'Payments are not available yet. Please contact support.');}

    const payload = await readJson(req, 16 * 1024);
    const materialId = String(payload.materialId || '').trim();
    if (!materialId) {throw new HttpError(400, 'A material is required.');}
    const deviceId = normalizeDeviceId(payload.deviceId);
    const email = normalizeEmail(payload.email);

    const sourceMaterial = await fetchMaterialById(materialId);
    if (!sourceMaterial) {throw new HttpError(404, 'Material not found.');}
    if (sourceMaterial.active === false || String(sourceMaterial.status || '').toLowerCase() !== 'published') {
        throw new HttpError(404, 'This material is not available.');
    }

    // The admin dashboard can override the source price in naira.
    const override = await getMaterialPrice(String(sourceMaterial.id || materialId));
    const material = applyPriceOverride(sourceMaterial, override);

    const amountKobo = Number(material.price_amount || 0);
    if (!Number.isFinite(amountKobo) || amountKobo <= 0) {throw new HttpError(400, 'This material is free and does not require payment.');}
    const currency = String(material.currency || 'NGN').toUpperCase();
    if (currency !== 'NGN') {throw new HttpError(400, 'Only NGN payments are supported right now.');}

    const order = await createPendingMaterialOrder({
        materialId: String(material.id || materialId),
        materialTitle: String(material.title || ''),
        deviceId: deviceId,
        email: email,
        amountKobo: Math.round(amountKobo),
        currency: currency
    });

    try {
        const transaction = await initializeTransaction({
            email: email,
            amountKobo: order.amount,
            reference: order.reference,
            callbackUrl: getBaseUrl(req) + '/jamb-novels',
            metadata: { orderReference: order.reference, materialId: order.materialId, productType: 'material' }
        });
        if (!transaction || !transaction.authorization_url) {throw new HttpError(502, 'Paystack did not return a checkout URL.');}
        json(res, 200, {
            success: true,
            reference: order.reference,
            authorizationUrl: transaction.authorization_url,
            accessCode: transaction.access_code || null,
            amount: order.amount / 100,
            currency: order.currency
        });
    } catch (err) {
        try { await markMaterialOrderFailed(order.reference); } catch (markErr) { console.error('[material-checkout] Could not mark order as failed:', markErr.message); }
        throw err;
    }
}

async function handleClaim(req, res) {
    if (!method(req, res, ['POST'])) {return;}
    await ensureSchema();
    await enforceRateLimit('material-claim:' + getClientIp(req), RATE_LIMITS.claim.limit, RATE_LIMITS.claim.windowSeconds);

    const payload = await readJson(req, 16 * 1024);
    const reference = normalizeMaterialReference(payload.reference);
    const deviceId = normalizeDeviceId(payload.deviceId);

    const order = await getMaterialOrder(reference);
    if (!order) {throw new HttpError(404, 'Payment reference not found.');}
    if (order.deviceId !== deviceId) {throw new HttpError(403, 'This payment belongs to a different device.');}

    if (order.status === 'paid') { json(res, 200, await responseForOrder(order)); return; }
    if (order.status !== 'pending') {throw new HttpError(409, 'This payment is no longer pending.');}
    if (!isPaystackConfigured()) {throw new HttpError(503, 'Payments are not configured.');}

    const transaction = await verifyTransaction(reference);
    if (!transaction || transaction.status !== 'success') {throw new HttpError(402, 'The payment has not been completed.');}
    if (String(transaction.reference || '').toUpperCase() !== reference) {throw new HttpError(400, 'Payment reference mismatch.');}
    if (Number(transaction.amount) !== order.amount) {throw new HttpError(400, 'Payment amount mismatch.');}
    if (String(transaction.currency || '').toUpperCase() !== order.currency) {throw new HttpError(400, 'Payment currency mismatch.');}

    await markMaterialOrderPaid(reference);
    const paidOrder = await getMaterialOrder(reference);
    if (!paidOrder) {throw new HttpError(500, 'The order could not be loaded after payment.');}
    json(res, 200, await responseForOrder(paidOrder));
}

module.exports = handle(async function (req, res) {
    const segment = getSegment(req);
    if (!segment || segment === 'list') {
        return handleList(req, res);
    }
    if (segment === 'checkout') {return handleCheckout(req, res);}
    if (segment === 'claim') {return handleClaim(req, res);}
    json(res, 404, { error: 'Not found' });
});
