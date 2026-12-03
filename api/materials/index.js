const { handle, json, method } = require('../../lib/http');
const { fetchMaterials } = require('../../lib/utmelab-materials');

module.exports = handle(async function (req, res) {
    if (!method(req, res, ['GET'])) {
        return;
    }
    const materials = await fetchMaterials();
    json(res, 200, materials);
});
