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

async function findOrCreateCustomer(contactInfo, billingAddress) {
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
    
    // Add billing address if available
    if (billingAddress) {
        let stateCode = (billingAddress.province_code || '').toUpperCase().trim();
        if (billingAddress.country_code && billingAddress.country_code !== 'IN') {
            stateCode = 'OT';
        } else {
            // Zoho specific state codes
            if (stateCode === 'AP') stateCode = 'AD';
            if (stateCode === 'OR') stateCode = 'OD';
            if (stateCode === 'UK') stateCode = 'UK';
            if (stateCode === 'CG') stateCode = 'CG';
            if (!stateCode) stateCode = 'MH';
        }
        
        newContact.billing_address = {
            attention: contactName,
            address: billingAddress.address1 || '',
            street2: billingAddress.address2 || '',
            city: billingAddress.city || '',
            state: stateCode,
            zip: billingAddress.zip || '',
            country: billingAddress.country_code || 'IN'
        };
        // Use the same for shipping address
        newContact.shipping_address = newContact.billing_address;
    }

    const createData = await requestZoho('POST', '/contacts', newContact);
    const newCustomerId = createData.contact.contact_id;
    console.log(`Created new customer in Zoho: ${newCustomerId}`);
    
    return newCustomerId;
}

async function createInvoice(customerId, orderData, stateCode) {
    console.log(`Creating invoice for customer: ${customerId}`);
    
    const rawLineItems = orderData.line_items || [];
    
    if (rawLineItems.length === 0) {
        throw new Error('No line items found in the order data');
    }

    console.log('Fetching available taxes to map line items...');
    const taxesData = await requestZoho('GET', '/settings/taxes');
    const taxes = taxesData.taxes || [];
    
    const defaultTax = taxes.find(t => t.tax_percentage === 0 && t.tax_specification === 'intra') 
                       || taxes.find(t => t.tax_percentage === 0) 
                       || taxes[0];

    const isIntraState = stateCode === 'MH';

    const lineItems = rawLineItems.map(item => {
        // Default to 5% GST as requested
        let itemTaxPercentage = 5; 
        if (item.tax_lines && item.tax_lines.length > 0) {
            itemTaxPercentage = item.tax_lines.reduce((sum, tax) => sum + Math.round(parseFloat(tax.rate || 0) * 100), 0);
        }

        const expectedSpecification = isIntraState ? 'intra' : 'inter';

        let matchingTax = taxes.find(t => t.tax_percentage === itemTaxPercentage && t.tax_specification === expectedSpecification) 
                          || taxes.find(t => t.tax_percentage === itemTaxPercentage);
                          
        if (!matchingTax) {
            matchingTax = defaultTax;
        }

        return {
            name: item.title || 'Unknown Item',
            rate: parseFloat(item.price || item.line_price || 0),
            quantity: parseInt(item.quantity || 1, 10),
            tax_id: matchingTax ? matchingTax.tax_id : '',
            hsn_or_sac: '210690' // Default HSN code for food products/supplements
        };
    });

    const invoiceData = {
        customer_id: customerId,
        line_items: lineItems,
        is_inclusive_tax: true,
        place_of_supply: stateCode || 'MH',
        shipping_charge: parseFloat(orderData.shipping_charge || 0),
        discount: parseFloat(orderData.total_discount || 0),
        discount_type: 'entity_level',
        reference_number: orderData.order_name || orderData.name || ''
    };
    
    if (orderData.created_at) {
        // e.g. "2026-07-07 14:21:22" or "2026-07-07T14:21:22"
        const dateParts = orderData.created_at.split(/[\sT]/);
        if (dateParts.length > 0) {
            invoiceData.date = dateParts[0];
        }
    }

    const invoiceResult = await requestZoho('POST', '/invoices', invoiceData);
    console.log(`Successfully created invoice in Zoho: ${invoiceResult.invoice.invoice_id}`);
    
    return invoiceResult.invoice;
}

async function processGHLWebhook(payload) {
    console.log('Processing Shopify Webhook payload...');
    
    // Extract contact info from Shopify's native payload structure
    const contactInfo = {
        email: payload.email || (payload.customer && payload.customer.email) || payload.contact_email,
        first_name: payload.customer && payload.customer.first_name,
        last_name: payload.customer && payload.customer.last_name,
        company_name: payload.billing_address && payload.billing_address.company
    };
    
    const billingAddress = payload.billing_address;
    let stateCode = 'MH';
    
    // Shopify test webhooks use a Canadian address (ON, Canada).
    // Also handles real international orders for Zoho India edition.
    if (billingAddress && billingAddress.country_code && billingAddress.country_code !== 'IN') {
        stateCode = 'OT'; // "Other Territory" for export/international
    } else if (billingAddress && billingAddress.province_code) {
        stateCode = billingAddress.province_code.toUpperCase().trim();
        if (stateCode === 'AP') stateCode = 'AD';
        if (stateCode === 'OR') stateCode = 'OD';
        if (stateCode === 'UK') stateCode = 'UK';
        if (stateCode === 'CG') stateCode = 'CG';
    }
    
    // In Shopify, line_items is at the root of the payload
    const orderData = payload;

    if (!contactInfo.email) {
        throw new Error('Unable to extract customer email from webhook payload');
    }

    if (!orderData.line_items || !Array.isArray(orderData.line_items)) {
        throw new Error('Unable to extract order line items from webhook payload');
    }

    const customerId = await findOrCreateCustomer(contactInfo, billingAddress);
    
    // Use the exact reference number logic we use to create the invoice
    const referenceNumber = orderData.order_name || orderData.name || orderData.id.toString();
    
    let invoice = null;
    if (referenceNumber) {
        console.log(`Checking if invoice already exists for order ${referenceNumber}...`);
        const encodedRef = encodeURIComponent(referenceNumber);
        try {
            const searchResponse = await requestZoho('GET', `/invoices?reference_number=${encodedRef}`);
            if (searchResponse && searchResponse.invoices && searchResponse.invoices.length > 0) {
                invoice = searchResponse.invoices[0];
                console.log(`Found existing invoice: ${invoice.invoice_id} with status: ${invoice.status}`);
            }
        } catch (err) {
            console.log(`Error searching for existing invoice, proceeding to create: ${err.message}`);
        }
    }
    
    let isNewInvoice = false;
    if (!invoice) {
        console.log(`Creating new invoice for customer: ${customerId}`);
        invoice = await createInvoice(customerId, orderData, stateCode);
        isNewInvoice = true;
        
        // Mark the invoice as sent so we can record a payment against it
        console.log(`Marking invoice ${invoice.invoice_id} as sent...`);
        await requestZoho('POST', `/invoices/${invoice.invoice_id}/status/sent`);
        
        // After sending, the status becomes 'sent'
        invoice.status = 'sent';
    }
    
    let finalStatus = invoice.status || 'Sent (Unpaid)';
    
    // Only record a payment if the financial status is exactly 'paid' AND the invoice isn't already paid
    if (orderData.financial_status === 'paid' && invoice.status !== 'paid') {
        console.log(`Recording payment for invoice ${invoice.invoice_id}...`);
        
        const invoiceTotal = invoice.total;
        
        const paymentData = {
            customer_id: customerId,
            payment_mode: 'Shopify Payment',
            amount: invoiceTotal,
            date: invoice.date || new Date().toISOString().split('T')[0],
            invoices: [
                {
                    invoice_id: invoice.invoice_id,
                    amount_applied: invoiceTotal
                }
            ]
        };
        
        try {
            await requestZoho('POST', '/customerpayments', paymentData);
            console.log(`Payment recorded successfully for invoice ${invoice.invoice_id}`);
            finalStatus = 'Paid';
        } catch (e) {
            console.log(`Failed to record payment: ${e.response ? JSON.stringify(e.response.data) : e.message}`);
        }
    } else {
        console.log(`Skipping payment record because financial status is: ${orderData.financial_status || 'unknown'} or invoice is already paid (${invoice.status}).`);
    }
    
    return {
        customer_id: customerId,
        invoice_id: invoice.invoice_id,
        invoice_number: invoice.invoice_number,
        status: finalStatus
    };
}

module.exports = {
    processGHLWebhook,
    requestZoho
};
