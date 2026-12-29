const { HttpError } = require('./http');

const DEFAULT_UTMELAB_MATERIALS_URL = 'https://utmelab.com/api/materials';

function getMaterialsUrl() {
    // Read at call time so local previews and tests can change the endpoint.
    return String(process.env.UTMELAB_MATERIALS_URL || DEFAULT_UTMELAB_MATERIALS_URL).trim().replace(/\/+$/, '');
}

function getApiKey() {
    return String(process.env.UTMELAB_ADMIN_API_KEY || process.env.UTMELAB_API_KEY || '').trim();
}

function authHeaders() {
    const apiKey = getApiKey();
    const headers = { 'Accept': 'application/json' };
    if (apiKey) {
        headers['Authorization'] = 'Bearer ' + apiKey;
        headers['x-api-key'] = apiKey;
    }
    return headers;
}

async function fetchMaterials() {
    const response = await fetch(getMaterialsUrl(), {
        method: 'GET',
        headers: authHeaders(),
        cache: 'no-store'
    });
    if (!response.ok) {
        const text = await response.text().catch(function () { return ''; });
        console.error('[utmelab-materials] list error', response.status, text.slice(0, 300));
        throw new HttpError(502, 'Could not load materials right now.');
    }
    const data = await response.json();
    return Array.isArray(data) ? data : [];
}

async function fetchMaterialById(id) {
    const materialId = String(id || '').trim();
    if (!materialId) {
        throw new HttpError(400, 'A material id is required.');
    }
    const base = getMaterialsUrl();
    const response = await fetch(base + '/' + encodeURIComponent(materialId), {
        method: 'GET',
        headers: authHeaders(),
        cache: 'no-store'
    });
    if (response.status === 404) {
        return null;
    }
    if (!response.ok) {
        const text = await response.text().catch(function () { return ''; });
        console.error('[utmelab-materials] get error', response.status, text.slice(0, 300));
        throw new HttpError(502, 'Could not load material right now.');
    }
    return response.json();
}

module.exports = { fetchMaterials, fetchMaterialById, getApiKey, getMaterialsUrl };
