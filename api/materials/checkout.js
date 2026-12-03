const { handle, json, method, readJson, getClientIp, getBaseUrl, HttpError } = require('../../lib/http');
const { ensureSchema } = require('../../lib/schema');
const { normalizeDeviceId, normalizeEmail } = require('../../lib/domain');
const { fetchMaterialById } = require('../../lib/utmelab-materials');
const { createPendingMaterialOrder, markMaterialOrderFailed } = require('../../lib/material-orders');
const { isPaystackConfigured, initializeTransaction } = require('../../lib/paystack');
const { enforceRateLimit } = require('../../lib/rate-limit');
const { RATE_LIMITS } = require('../../lib/constants');

module.exports = handle(async function (req, res) {
    if (!method(req, res, ['POST'])) {
        return;
    }

    await ensureSchema();
    await enforceRateLimit(
        'material-checkout:' + getClientIp(req),
        RATE_LIMITS.checkout.limit,
        RATE_LIMITS.checkout.windowSeconds
    );

    if (!isPaystackConfigured()) {
        throw new HttpError(503, 'Payments are not available yet. Please contact support.');
    }

    const payload = await readJson(req, 16 * 1024);
    const materialId = String(payload.materialId || '').trim();
    if (!materialId) {
        throw new HttpError(400, 'A material is required.');
    }
    const deviceId = normalizeDeviceId(payload.deviceId);
    const email = normalizeEmail(payload.email);

    const material = await fetchMaterialById(materialId);
    if (!material) {
        throw new HttpError(404, 'Material not found.');
    }
    if (material.active === false || String(material.status || '').toLowerCase() !== 'published') {
        throw new HttpError(404, 'This material is not available.');
    }

    const amountKobo = Number(material.price_amount || 0);
    if (!Number.isFinite(amountKobo) || amountKobo <= 0) {
        throw new HttpError(400, 'This material is free and does not require payment.');
    }

    const currency = String(material.currency || 'NGN').toUpperCase();
    if (currency !== 'NGN') {
        throw new HttpError(400, 'Only NGN payments are supported right now.');
    }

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
            metadata: {
                orderReference: order.reference,
                materialId: order.materialId,
                productType: 'material'
            }
        });

        if (!transaction || !transaction.authorization_url) {
            throw new HttpError(502, 'Paystack did not return a checkout URL.');
        }

        json(res, 200, {
            success: true,
            reference: order.reference,
            authorizationUrl: transaction.authorization_url,
            accessCode: transaction.access_code || null,
            amount: order.amount / 100,
            currency: order.currency
        });
    } catch (err) {
        try {
            await markMaterialOrderFailed(order.reference);
        } catch (markErr) {
            console.error('[material-checkout] Could not mark order as failed:', markErr.message);
        }
        throw err;
    }
});
