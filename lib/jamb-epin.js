// JAMB UTME/DE ePIN helpers. The three JAMB ePIN types are stored as child
// result products so they share the result PIN stock, Paystack checkout and
// order ledger with the other exam PIN products.

const {
    JAMB_EPIN_PARENT_ID,
    JAMB_EPIN_PORTAL_URL,
    JAMB_EPIN_TYPES
} = require('./constants');
const { listProducts } = require('./result-products');

function getJambTypeByProductId(productId) {
    return JAMB_EPIN_TYPES.find(function (type) {
        return type.productId === productId;
    }) || null;
}

function getJambTypeByKey(key) {
    return JAMB_EPIN_TYPES.find(function (type) {
        return type.key === key;
    }) || null;
}

function isJambEpinProductId(productId) {
    return productId === JAMB_EPIN_PARENT_ID || Boolean(getJambTypeByProductId(productId));
}

async function getJambConfig(options) {
    const opts = options || {};
    const products = opts.products || await listProducts();
    const parent = products.find(function (product) {
        return product.id === JAMB_EPIN_PARENT_ID;
    }) || null;

    const types = [];
    JAMB_EPIN_TYPES.forEach(function (definition) {
        const product = products.find(function (item) {
            return item.id === definition.productId;
        });
        if (!product) {
            return;
        }
        if (!opts.includeInactive && !product.active) {
            return;
        }
        const item = {
            key: definition.key,
            typeName: definition.typeName,
            optionName: definition.optionName,
            productId: product.id,
            name: product.name,
            price: product.price,
            active: product.active,
            available: product.available,
            sold: product.sold
        };
        if (opts.admin) {
            item.cost = product.cost;
            item.portalUrl = product.portalUrl;
            item.instructions = product.instructions;
            item.imageUrl = product.imageUrl;
        }
        types.push(item);
    });

    return {
        name: parent ? parent.name : 'JAMB UTME/DE ePIN',
        portalUrl: parent ? parent.portalUrl : JAMB_EPIN_PORTAL_URL,
        instructions: parent ? parent.instructions : '',
        imageUrl: parent ? parent.imageUrl : '',
        types: types
    };
}

module.exports = {
    getJambTypeByProductId,
    getJambTypeByKey,
    isJambEpinProductId,
    getJambConfig
};
