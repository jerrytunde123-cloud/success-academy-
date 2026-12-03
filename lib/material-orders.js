const crypto = require('crypto');
const { execute, queryOne } = require('./db');
const { HttpError } = require('./http');
const { isUniqueError } = require('./pins');

function newReference() {
    return 'MAT_' + crypto.randomBytes(8).toString('hex').toUpperCase();
}

function normalizeMaterialReference(raw) {
    const value = String(raw || '').trim().toUpperCase();
    if (!/^MAT_[A-F0-9]{16}$/.test(value)) {
        throw new HttpError(400, 'A valid payment reference is required.');
    }
    return value;
}

function parseOrder(row) {
    if (!row) {
        return null;
    }
    return {
        reference: String(row.reference),
        materialId: String(row.materialId),
        materialTitle: String(row.materialTitle || ''),
        deviceId: String(row.deviceId),
        email: String(row.email),
        amount: Number(row.amountKobo),
        currency: String(row.currency || 'NGN'),
        status: String(row.status),
        claimToken: row.claimToken || null,
        createdAt: row.createdAt,
        paidAt: row.paidAt || null
    };
}

async function getMaterialOrder(reference) {
    return parseOrder(await queryOne('SELECT * FROM material_orders WHERE reference = ?', [reference]));
}

async function createPendingMaterialOrder(input) {
    const createdAt = new Date().toISOString();
    for (let attempt = 0; attempt < 5; attempt += 1) {
        const reference = newReference();
        try {
            await execute(
                'INSERT INTO material_orders (reference, materialId, materialTitle, deviceId, email, amountKobo, currency, status, claimToken, createdAt, paidAt) VALUES (?, ?, ?, ?, ?, ?, ?, \'pending\', NULL, ?, NULL)',
                [
                    reference,
                    input.materialId,
                    input.materialTitle || '',
                    input.deviceId,
                    input.email,
                    input.amountKobo,
                    input.currency || 'NGN',
                    createdAt
                ]
            );
            return getMaterialOrder(reference);
        } catch (err) {
            if (!isUniqueError(err)) {
                throw err;
            }
        }
    }
    throw new HttpError(500, 'Could not create a unique order. Please try again.');
}

async function markMaterialOrderFailed(reference) {
    await execute(
        "UPDATE material_orders SET status = 'failed' WHERE reference = ? AND status = 'pending'",
        [reference]
    );
}

async function markMaterialOrderPaid(reference) {
    const order = await getMaterialOrder(reference);
    if (!order) {
        throw new HttpError(404, 'Material order not found.');
    }
    if (order.status === 'paid') {
        return order;
    }
    if (order.status !== 'pending') {
        throw new HttpError(409, 'This order can no longer be completed.');
    }

    const paidAt = new Date().toISOString();
    const claimToken = crypto.randomBytes(16).toString('hex');
    const result = await execute(
        "UPDATE material_orders SET status = 'paid', paidAt = ?, claimToken = ? WHERE reference = ? AND status = 'pending'",
        [paidAt, claimToken, reference]
    );
    if (Number(result.rowsAffected || 0) === 0) {
        throw new HttpError(409, 'This order was updated by another request. Please refresh and try again.');
    }
    const paidOrder = await getMaterialOrder(reference);
    if (!paidOrder) {
        throw new HttpError(500, 'The order could not be loaded after payment.');
    }
    return paidOrder;
}

async function findMaterialOrderByClaimToken(reference, token) {
    if (!token || !/^[a-f0-9]{32}$/i.test(String(token))) {
        return null;
    }
    const order = await getMaterialOrder(reference);
    if (!order || order.status !== 'paid' || !order.claimToken) {
        return null;
    }
    const a = Buffer.from(order.claimToken, 'hex');
    const b = Buffer.from(String(token), 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b) ? order : null;
}

module.exports = {
    newReference,
    normalizeMaterialReference,
    parseOrder,
    getMaterialOrder,
    createPendingMaterialOrder,
    markMaterialOrderFailed,
    markMaterialOrderPaid,
    findMaterialOrderByClaimToken
};
