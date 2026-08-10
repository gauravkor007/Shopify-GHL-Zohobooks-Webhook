require('dotenv').config();
const axios = require('axios');

const {
    ZOHO_CLIENT_ID,
    ZOHO_CLIENT_SECRET,
    ZOHO_REFRESH_TOKEN,
    ZOHO_ORGANIZATION_ID
} = process.env;

let accessToken = null;

async function getAccessToken() {
    console.log('Fetching new Zoho Books Access Token...');
    const url = `https://accounts.zoho.in/oauth/v2/token?refresh_token=${ZOHO_REFRESH_TOKEN}&client_id=${ZOHO_CLIENT_ID}&client_secret=${ZOHO_CLIENT_SECRET}&grant_type=refresh_token`;
    
    try {
        const response = await axios.post(url);
        accessToken = response.data.access_token;
        if (!accessToken) {
            throw new Error(`Failed to get access token: ${JSON.stringify(response.data)}`);
        }
        console.log('Successfully fetched new Access Token');
    } catch (error) {
        console.error('Error fetching access token:', error.response ? error.response.data : error.message);
        throw error;
    }
}

async function requestZoho(method, endpoint, data = null) {
    if (!accessToken) {
        await getAccessToken();
    }
    
    const url = `https://www.zohoapis.in/books/v3${endpoint}`;
    const headers = {
        'Authorization': `Zoho-oauthtoken ${accessToken}`,
        'Content-Type': 'application/json'
    };
    
    try {
        const response = await axios({
            method,
            url,
            headers,
            params: { organization_id: ZOHO_ORGANIZATION_ID },
            data
        });
        return response.data;
    } catch (error) {
        if (error.response && error.response.status === 401) {
            await getAccessToken();
            headers['Authorization'] = `Zoho-oauthtoken ${accessToken}`;
            const retryResponse = await axios({
                method,
                url,
                headers,
                params: { organization_id: ZOHO_ORGANIZATION_ID },
                data
            });
            return retryResponse.data;
        }
        throw error;
    }
}

(async () => {
    try {
        const data = await requestZoho('GET', '/settings/taxes');
        console.log(JSON.stringify(data.taxes.map(t => ({
            name: t.tax_name, 
            percentage: t.tax_percentage, 
            type: t.tax_type, 
            spec: t.tax_specification
        })), null, 2));
    } catch (e) {
        console.error(e);
    }
})();
