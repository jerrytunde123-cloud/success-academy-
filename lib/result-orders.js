// Orders for result-checker PINs. Payment is verified by the claim handler;
// this module owns the order/pin state transitions.

const crypto = require('crypto');
const { batch, execute, query, queryOne } = require('./db');
const { HttpError } = require('./http');
const { isUniqueError } = require('./pins');
const {
    tryReservePin,
    releasePin,
    normalizeResultPin,
    normalizeSerial
} = require('./result-pins');
const { getProduct } = require('./result-products');
const { getJambTypeByProductId } = require('./jamb-epin');

function newReference(prefix) {
    const code = prefix === 'JAM' ? 'JAM' : 'RES';
    return code + '_' + crypto.randomBytes(8).toString('hex').toUpperCase();
}

function normalizeResultReference(raw) {
    const value = String(raw || '').trim().toUpperCase();
    if (!/^(?:RES|JAM)_[A-F0-9]{16}$/.test(value)) {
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
        productId: String(row.productId),
        pinId: row.pinId === null || row.pinId === undefined ? null : Number(row.pinId),
        pin: String(row.pin || ''),
        serial: String(row.serial || ''),
        deviceId: String(row.deviceId),
        email: String(row.email),
        phone: String(row.phone || ''),
        profileCode: String(row.profileCode || ''),
        imageUrl: String(row.imageUrl || ''),
        amount: Number(row.amountKobo),
        currency: String(row.currency || 'NGN'),
        status: String(row.status),
        claimToken: row.claimToken || null,
        createdAt: row.createdAt,
        paidAt: row.paidAt || null,
        emailedAt: row.emailedAt || null
    };
}

async function getResultOrder(reference) {
    return parseOrder(await queryOne('SELECT * FROM result_orders WHERE reference = ?', [reference]));
}

async function listResultOrders(limit) {
    const safeLimit = Math.min(Math.max(Number(limit) || 500, 1), 2000);
    const rows = await query(
        'SELECT o.*, p.name AS productName FROM result_orders o LEFT JOIN result_products p ON p.id = o.productId ORDER BY o.createdAt DESC LIMIT ?',
        [safeLimit]
    );
    return rows.map(function (row) {
        const order = parseOrder(row);
        order.productName = row.productName || null;
        return order;
    });
}

// Paid orders without a PIN need admin action: JAMB ePINs are entered
// manually using the buyer's Profile Code, and other products are waiting for
// new stock after an out-of-stock payment.
async function listAwaitingResultOrders() {
    const rows = await query(
        "SELECT o.*, p.name AS productName FROM result_orders o LEFT JOIN result_products p ON p.id = o.productId WHERE o.status = 'paid' AND (o.pin IS NULL OR o.pin = '') ORDER BY COALESCE(o.paidAt, o.createdAt) ASC, o.createdAt ASC"
    );
    return rows.map(function (row) {
        const order = parseOrder(row);
        order.productName = row.productName || null;
        order.isJamb = Boolean(getJambTypeByProductId(order.productId));
        return order;
    });
}

async function createPendingResultOrder(input) {
    const createdAt = new Date().toISOString();
    const isJamb = Boolean(getJambTypeByProductId(input.product.id));
    const referencePrefix = isJamb ? 'JAM' : 'RES';
    const phone = String(input.phone || '').trim();
    const profileCode = String(input.profileCode || '').trim().toUpperCase();

    for (let attempt = 0; attempt < 5; attempt += 1) {
        const reference = newReference(referencePrefix);
        let reserved = null;
        try {
            // JAMB ePINs are generated manually by the admin after payment, so
            // they never reserve stock up front. Other products reserve when
            // stock exists and stay pending for fulfilment if it is empty.
            if (!isJamb) {
                reserved = await tryReservePin(input.product.id, reference);
            }
            await execute(
                'INSERT INTO result_orders (reference, productId, pinId, pin, serial, imageUrl, deviceId, email, phone, profileCode, amountKobo, currency, status, createdAt, paidAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, \'NGN\', \'pending\', ?, NULL)',
                [
                    reference,
                    input.product.id,
                    reserved ? reserved.id : null,
                    reserved ? reserved.pin : '',
                    reserved ? reserved.serial : '',
                    reserved ? reserved.imageUrl : '',
                    input.deviceId,
                    input.email,
                    phone,
                    profileCode,
                    input.product.priceKobo,
                    createdAt
                ]
            );
            return getResultOrder(reference);
        } catch (err) {
            if (reserved) {
                try {
                    await releasePin(reserved.id, reference);
                } catch (releaseErr) {
                    console.error('[result-orders] Could not release reserved PIN:', releaseErr.message);
                }
            }
            if (!isUniqueError(err)) {
                throw err;
            }
        }
    }
    throw new HttpError(500, 'Could not create a unique order. Please try again.');
}

async function markResultOrderFailed(reference) {
    const order = await getResultOrder(reference);
    if (!order || order.status !== 'pending') {
        return;
    }
    await execute(
        "UPDATE result_orders SET status = 'failed' WHERE reference = ? AND status = 'pending'",
        [reference]
    );
    if (order.pinId !== null) {
        await releasePin(order.pinId, reference);
    }
}

async function markResultOrderPaid(reference) {
    const order = await getResultOrder(reference);
    if (!order) {
        throw new HttpError(404, 'Result order not found.');
    }
    if (order.status === 'paid') {
        return order;
    }
    if (order.status !== 'pending') {
        throw new HttpError(409, 'This order can no longer be completed.');
    }

    const paidAt = new Date().toISOString();
    const claimToken = crypto.randomBytes(16).toString('hex');
    if (order.pinId !== null) {
        const results = await batch([
            {
                sql: "UPDATE result_orders SET status = 'paid', paidAt = ?, claimToken = ? WHERE reference = ? AND status = 'pending'",
                args: [paidAt, claimToken, reference]
            },
            {
                sql: "UPDATE result_pins SET status = 'sold', email = ?, deviceId = ?, soldAt = ?, reservedAt = NULL WHERE id = ? AND orderRef = ? AND status IN ('reserved', 'available')",
                args: [order.email, order.deviceId, paidAt, order.pinId, reference]
            }
        ]);

        if (Number(results[0].rowsAffected || 0) === 0 || Number(results[1].rowsAffected || 0) === 0) {
            throw new HttpError(409, 'This order was updated by another request. Please refresh and try again.');
        }
    } else {
        const updated = await execute(
            "UPDATE result_orders SET status = 'paid', paidAt = ?, claimToken = ? WHERE reference = ? AND status = 'pending'",
            [paidAt, claimToken, reference]
        );
        if (Number(updated.rowsAffected || 0) === 0) {
            throw new HttpError(409, 'This order was updated by another request. Please refresh and try again.');
        }
    }
    const paidOrder = await getResultOrder(reference);
    if (!paidOrder) {
        throw new HttpError(500, 'The order could not be loaded after payment.');
    }
    return paidOrder;
}

// Admin-only: fulfil a pending/paid-awaiting order using its reserved PIN, a
// specific available PIN from stock, or a manually generated ePIN.
async function assignResultOrderPin(reference, requestedPinId, manualPin, manualSerial, manualImageUrl) {
    const order = await getResultOrder(reference);
    if (!order) {
        throw new HttpError(404, 'Result order not found.');
    }
    const awaitingPaid = order.status === 'paid' && !order.pin;
    if (order.status !== 'pending' && !awaitingPaid) {
        if (order.status === 'paid') {
            throw new HttpError(409, 'This order already has a PIN.');
        }
        throw new HttpError(409, 'This order can no longer be fulfilled.');
    }

    const product = await getProduct(order.productId);
    if (!product) {
        throw new HttpError(404, 'Result product not found.');
    }

    const hasManualPin = manualPin !== undefined && manualPin !== null && String(manualPin).trim() !== '';
    const hasPinId = requestedPinId !== undefined && requestedPinId !== null && requestedPinId !== '';
    if (hasManualPin && hasPinId) {
        throw new HttpError(400, 'Choose either a stock PIN or a custom PIN, not both.');
    }

    const manualImage = String(manualImageUrl || '');
    let target = null;
    if (hasManualPin) {
        const normalized = normalizeResultPin(manualPin, product);
        const serial = manualSerial ? normalizeSerial(manualSerial) : '';
        const duplicate = await queryOne(
            'SELECT reference FROM result_orders WHERE productId = ? AND pin = ? AND reference <> ? LIMIT 1',
            [order.productId, normalized, reference]
        );
        if (duplicate) {
            throw new HttpError(409, 'This PIN has already been assigned to another order.');
        }
        const stockRow = await queryOne(
            'SELECT * FROM result_pins WHERE productId = ? AND pin = ?',
            [order.productId, normalized]
        );
        if (stockRow) {
            if (stockRow.status === 'reserved' && stockRow.orderRef !== reference) {
                throw new HttpError(409, 'This PIN is reserved for another order.');
            }
            if (stockRow.status === 'sold' && stockRow.orderRef !== reference) {
                throw new HttpError(409, 'This PIN is already sold to another order.');
            }
            const alreadySold = stockRow.status === 'sold' && stockRow.orderRef === reference && awaitingPaid;
            const preReserved = stockRow.status === 'reserved' && stockRow.orderRef === reference;
            target = {
                id: Number(stockRow.id),
                pin: String(stockRow.pin),
                serial: String(stockRow.serial || '') || serial,
                imageUrl: manualImage || String(stockRow.imageUrl || '') || order.imageUrl || '',
                alreadySold: alreadySold,
                preReserved: preReserved
            };
        } else {
            target = {
                id: null,
                pin: normalized,
                serial: serial,
                imageUrl: manualImage || order.imageUrl || '',
                alreadySold: false,
                preReserved: false
            };
        }
    } else if (hasPinId) {
        const numericId = Number(requestedPinId);
        if (!Number.isInteger(numericId) || numericId <= 0) {
            throw new HttpError(400, 'PIN id is invalid.');
        }
        const row = await queryOne('SELECT * FROM result_pins WHERE id = ?', [numericId]);
        if (!row) {
            throw new HttpError(404, 'PIN not found.');
        }
        if (String(row.productId) !== order.productId) {
            throw new HttpError(400, 'PIN does not match this order type.');
        }
        if (row.status === 'reserved' && row.orderRef !== reference) {
            throw new HttpError(409, 'This PIN is reserved for another order.');
        }
        if (row.status === 'sold' && !(row.orderRef === reference && awaitingPaid)) {
            throw new HttpError(409, 'This PIN is already sold to another order.');
        }
        const duplicate = await queryOne(
            'SELECT reference FROM result_orders WHERE productId = ? AND pin = ? AND reference <> ? LIMIT 1',
            [order.productId, String(row.pin), reference]
        );
        if (duplicate) {
            throw new HttpError(409, 'This PIN has already been assigned to another order.');
        }
        target = {
            id: numericId,
            pin: String(row.pin),
            serial: String(row.serial || ''),
            imageUrl: String(row.imageUrl || '') || order.imageUrl || '',
            alreadySold: row.status === 'sold',
            preReserved: row.status === 'reserved' && row.orderRef === reference
        };
    } else if (order.pinId !== null && order.pin) {
        target = {
            id: order.pinId,
            pin: order.pin,
            serial: order.serial || '',
            imageUrl: order.imageUrl || '',
            alreadySold: false,
            preReserved: true
        };
    } else {
        const reserved = await tryReservePin(order.productId, reference);
        if (!reserved) {
            throw new HttpError(
                409,
                getJambTypeByProductId(order.productId)
                    ? 'Enter the JAMB ePIN generated for this order.'
                    : 'No PIN is available in stock. Add PINs first.'
            );
        }
        target = {
            id: reserved.id,
            pin: reserved.pin,
            serial: reserved.serial || '',
            imageUrl: reserved.imageUrl || '',
            alreadySold: false,
            preReserved: true
        };
    }

    if (order.status === 'pending' && order.pinId !== null && order.pinId !== target.id) {
        await releasePin(order.pinId, reference);
    }

    if (order.status === 'pending') {
        if (target.id !== null && !target.alreadySold && !target.preReserved) {
            const reservedResult = await execute(
                "UPDATE result_pins SET status = 'reserved', orderRef = ?, reservedAt = ? WHERE id = ? AND status = 'available'",
                [reference, new Date().toISOString(), target.id]
            );
            if (Number(reservedResult.rowsAffected || 0) === 0) {
                throw new HttpError(409, 'This PIN is no longer available.');
            }
        }
        const updated = await execute(
            "UPDATE result_orders SET pinId = ?, pin = ?, serial = ?, imageUrl = ? WHERE reference = ? AND status = 'pending'",
            [target.id, target.pin, target.serial || '', target.imageUrl || '', reference]
        );
        if (Number(updated.rowsAffected || 0) === 0) {
            throw new HttpError(409, 'This order was updated by another request. Please refresh and try again.');
        }
        return markResultOrderPaid(reference);
    }

    if (target.id !== null && !target.alreadySold) {
        const sold = await execute(
            "UPDATE result_pins SET status = 'sold', email = ?, deviceId = ?, soldAt = ?, reservedAt = NULL, orderRef = ? WHERE id = ? AND status IN ('available', 'reserved') AND (orderRef IS NULL OR orderRef = ?)",
            [order.email, order.deviceId, new Date().toISOString(), reference, target.id, reference]
        );
        if (Number(sold.rowsAffected || 0) === 0) {
            throw new HttpError(409, 'This PIN is no longer available.');
        }
    }
    const updated = await execute(
        "UPDATE result_orders SET pinId = ?, pin = ?, serial = ?, imageUrl = ? WHERE reference = ? AND status = 'paid' AND (pin IS NULL OR pin = '')",
        [target.id, target.pin, target.serial || '', target.imageUrl || '', reference]
    );
    if (Number(updated.rowsAffected || 0) === 0) {
        throw new HttpError(409, 'This order was updated by another request. Please refresh and try again.');
    }
    return getResultOrder(reference);
}

// When admin stock is added, assign it to paid orders that were waiting for
// stock (oldest first). JAMB products are deliberately excluded because their
// ePINs are fulfilled manually.
async function fulfillPaidResultOrders(productId) {
    if (getJambTypeByProductId(productId)) {
        return [];
    }
    const rows = await query(
        "SELECT * FROM result_orders WHERE productId = ? AND status = 'paid' AND (pin IS NULL OR pin = '') ORDER BY COALESCE(paidAt, createdAt) ASC, createdAt ASC",
        [productId]
    );
    const fulfilled = [];
    for (const row of rows) {
        const order = parseOrder(row);
        const reserved = await tryReservePin(productId, order.reference);
        if (!reserved) {
            break;
        }
        const soldAt = new Date().toISOString();
        const results = await batch([
            {
                sql: "UPDATE result_pins SET status = 'sold', email = ?, deviceId = ?, soldAt = ?, reservedAt = NULL WHERE id = ? AND orderRef = ? AND status = 'reserved'",
                args: [order.email, order.deviceId, soldAt, reserved.id, order.reference]
            },
            {
                sql: "UPDATE result_orders SET pinId = ?, pin = ?, serial = ?, imageUrl = ? WHERE reference = ? AND status = 'paid' AND (pin IS NULL OR pin = '')",
                args: [reserved.id, reserved.pin, reserved.serial || '', reserved.imageUrl || '', order.reference]
            }
        ]);
        if (Number(results[0].rowsAffected || 0) === 0 || Number(results[1].rowsAffected || 0) === 0) {
            try {
                await releasePin(reserved.id, order.reference);
            } catch (releaseErr) {
                console.error('[result-orders] Could not release unused PIN:', releaseErr.message);
            }
            continue;
        }
        const updated = await getResultOrder(order.reference);
        if (updated) {
            fulfilled.push(updated);
        }
    }
    return fulfilled;
}

async function findByClaimToken(reference, token) {
    if (!token || !/^[a-f0-9]{32}$/i.test(String(token))) {
        return null;
    }
    const order = await getResultOrder(reference);
    if (!order || order.status !== 'paid' || !order.claimToken) {
        return null;
    }
    const a = Buffer.from(order.claimToken, 'hex');
    const b = Buffer.from(String(token), 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b) ? order : null;
}

async function recordEmailed(reference, token) {
    const order = await findByClaimToken(reference, token);
    if (!order) {
        throw new HttpError(404, 'Order not found.');
    }
    await execute(
        'UPDATE result_orders SET emailedAt = ? WHERE reference = ? AND emailedAt IS NULL',
        [new Date().toISOString(), reference]
    );
}

async function markResultOrderEmailed(reference) {
    const order = await getResultOrder(reference);
    if (!order) {
        throw new HttpError(404, 'Order not found.');
    }
    await execute(
        'UPDATE result_orders SET emailedAt = COALESCE(emailedAt, ?) WHERE reference = ?',
        [new Date().toISOString(), reference]
    );
    return getResultOrder(reference);
}

async function deleteResultOrder(reference) {
    const order = await getResultOrder(reference);
    if (!order) {
        return false;
    }
    if (order.status === 'pending') {
        throw new HttpError(409, 'Pending orders cannot be deleted while payment may still complete.');
    }
    await execute('DELETE FROM result_orders WHERE reference = ?', [reference]);
    return true;
}

module.exports = {
    newReference,
    normalizeResultReference,
    parseOrder,
    getResultOrder,
    listResultOrders,
    listAwaitingResultOrders,
    createPendingResultOrder,
    markResultOrderFailed,
    markResultOrderPaid,
    assignResultOrderPin,
    fulfillPaidResultOrders,
    findByClaimToken,
    recordEmailed,
    markResultOrderEmailed,
    deleteResultOrder
};
