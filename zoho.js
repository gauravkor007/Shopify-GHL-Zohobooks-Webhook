const axios = require('axios');

// Zoho API Base URL usually depends on the data center (e.g., .com, .eu, .in)
const ZOHO_BOOKS_API_URL = process.env.ZOHO_BOOKS_API_URL || 'https://www.zohoapis.com/books/v3';
const ORGANIZATION_ID = process.env.ZOHO_ORGANIZATION_ID;

let accessToken = process.env.ZOHO_ACCESS_TOKEN || null;

async function getAccessToken() {
    console.log('Fetching new Zoho Books Access Token...');
    // Zoho uses the accounts endpoint for OAuth
    // The domain might be accounts.zoho.com, accounts.zoho.eu, accounts.zoho.in depending on region
    const accountsUrl = process.env.ZOHO_ACCOUNTS_URL || 'https://accounts.zoho.com/oauth/v2/token';
    
    try {
        const response = await axios.post(accountsUrl, null, {
            params: {
                refresh_token: process.env.ZOHO_REFRESH_TOKEN,
                client_id: process.env.ZOHO_CLIENT_ID,
                client_secret: process.env.ZOHO_CLIENT_SECRET,
                grant_type: 'refresh_token'
            }
        });
        accessToken = response.data.access_token;
        console.log('Successfully fetched new Access Token');
        return accessToken;
    } catch (error) {
        console.error('Error getting access token:', error.response ? JSON.stringify(error.response.data) : error.message);
        throw new Error('Failed to obtain Zoho access token. Please check your credentials.');
    }
}

async function requestZoho(method, endpoint, data = null, params = {}) {
    if (!accessToken) {
        await getAccessToken();
    }
    
    // Add organization_id to params
    params.organization_id = ORGANIZATION_ID;

    try {
        const response = await axios({
            method,
            url: `${ZOHO_BOOKS_API_URL}${endpoint}`,
            headers: {
                Authorization: `Zoho-oauthtoken ${accessToken}`,
                'Content-Type': 'application/json'
            },
            data,
            params
        });
        return response.data;
    } catch (error) {
        // If unauthorized (401), token might have expired, try refreshing once
        if (error.response && error.response.status === 401) {
            console.log('Access token might be expired. Refreshing...');
            await getAccessToken();
            const retryResponse = await axios({
                method,
                url: `${ZOHO_BOOKS_API_URL}${endpoint}`,
                headers: {
                    Authorization: `Zoho-oauthtoken ${accessToken}`,
                    'Content-Type': 'application/json'
                },
                data,
                params
            });
            return retryResponse.data;
        }
        
        console.error(`Error calling Zoho Books API (${endpoint}):`, error.response ? JSON.stringify(error.response.data) : error.message);
        throw error;
    }
}

async function findOrCreateCustomer(contactInfo) {
    if (!contactInfo.email) {
        throw new Error('Contact email is required to find or create a customer in Zoho Books');
    }

    console.log(`Searching for Zoho Books customer with email: ${contactInfo.email}`);
    const searchData = await requestZoho('GET', '/contacts', null, { email: contactInfo.email });
    
    if (searchData.contacts && searchData.contacts.length > 0) {
        const customerId = searchData.contacts[0].contact_id;
        console.log(`Found existing customer in Zoho: ${customerId}`);
        return customerId;
    }

    console.log('Customer not found, creating new customer...');
    
    // Create new contact
    const contactName = `${contactInfo.first_name || ''} ${contactInfo.last_name || ''}`.trim() || contactInfo.name || contactInfo.email;
    
    const newContact = {
        contact_name: contactName,
        company_name: contactInfo.company_name || '',
        contact_persons: [
            {
                first_name: contactInfo.first_name || '',
                last_name: contactInfo.last_name || '',
                email: contactInfo.email
            }
        ]
    };

    const createData = await requestZoho('POST', '/contacts', newContact);
    const newCustomerId = createData.contact.contact_id;
    console.log(`Created new customer in Zoho: ${newCustomerId}`);
    
    return newCustomerId;
}

async function createInvoice(customerId, orderData) {
    console.log(`Creating invoice for customer: ${customerId}`);
    
    // Map order line items to Zoho Books format
    // GHL provides line_items as an array
    const rawLineItems = orderData.line_items || [];
    
    if (rawLineItems.length === 0) {
        throw new Error('No line items found in the order data');
    }

    const lineItems = rawLineItems.map(item => ({
        name: item.title || 'Unknown Item',
        rate: parseFloat(item.price || item.line_price || 0),
        quantity: parseInt(item.quantity || 1, 10),
        discount_amount: parseFloat(item.line_discount || 0)
    }));

    const invoiceData = {
        customer_id: customerId,
        line_items: lineItems,
        // Optional: specify date or reference number based on order data
        // reference_number: orderData.order_id || orderData.id,
        // date: new Date().toISOString().split('T')[0],
        
        // Status can be draft, or we could automatically mark it sent depending on config
        // "status" field is implicitly draft on creation. 
        // To send it immediately, there's a separate API or query param (`?send=true`)
    };

    const invoiceResult = await requestZoho('POST', '/invoices', invoiceData);
    console.log(`Successfully created invoice in Zoho: ${invoiceResult.invoice.invoice_id}`);
    
    return invoiceResult.invoice;
}

async function processGHLWebhook(payload) {
    console.log('Processing GHL Webhook payload...');
    
    // Extract contact info
    // GHL might send this under payload.contact, or flat on payload
    const contactInfo = payload.contact || {
        email: payload.email,
        first_name: payload.first_name,
        last_name: payload.last_name,
        name: payload.name,
        company_name: payload.company_name
    };
    
    // Extract order info
    // GHL might send this under payload.order, or flat on payload
    const orderData = payload.order || payload;

    if (!contactInfo.email) {
        throw new Error('Unable to extract customer email from webhook payload');
    }

    if (!orderData.line_items || !Array.isArray(orderData.line_items)) {
        throw new Error('Unable to extract order line items from webhook payload');
    }

    const customerId = await findOrCreateCustomer(contactInfo);
    const invoice = await createInvoice(customerId, orderData);
    
    return {
        customer_id: customerId,
        invoice_id: invoice.invoice_id,
        invoice_number: invoice.invoice_number
    };
}

module.exports = {
    processGHLWebhook
};
