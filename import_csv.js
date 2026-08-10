require('dotenv').config();
const fs = require('fs');
const csv = require('csv-parser');
const { processGHLWebhook } = require('./zoho');

const CSV_FILE_PATH = process.argv[2] || 'orders.csv';

function delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

async function processOrders(ordersMap) {
    const orderNames = Object.keys(ordersMap);
    console.log(`Found ${orderNames.length} unique orders to process.`);

    for (let i = 0; i < orderNames.length; i++) {
        const orderName = orderNames[i];
        const rows = ordersMap[orderName];
        
        // Extract basic order info from the first row of this order
        const firstRow = rows[0];
        
        let firstName = '';
        let lastName = '';
        if (firstRow['Billing Name']) {
            const nameParts = firstRow['Billing Name'].split(' ');
            firstName = nameParts[0] || '';
            lastName = nameParts.slice(1).join(' ') || '';
        }

        const payload = {
            order_name: orderName,
            email: firstRow['Email'],
            financial_status: (firstRow['Financial Status'] || '').toLowerCase(),
            shipping_charge: firstRow['Shipping'] || 0,
            total_discount: firstRow['Discount Amount'] || 0,
            created_at: firstRow['Created at'] || '',
            customer: {
                first_name: firstName,
                last_name: lastName
            },
            billing_address: {
                company: firstRow['Billing Company'] || '',
                address1: firstRow['Billing Address1'] || '',
                address2: firstRow['Billing Address2'] || '',
                city: firstRow['Billing City'] || '',
                province_code: firstRow['Billing Province'] || '',
                zip: firstRow['Billing Zip'] || '',
                country_code: firstRow['Billing Country'] || ''
            },
            line_items: rows.map(row => {
                return {
                    title: row['Lineitem name'],
                    price: row['Lineitem price'],
                    quantity: row['Lineitem quantity'],
                    total_discount: row['Lineitem discount'] || 0,
                    tax_lines: [] // This will force zoho.js to use the default 5% tax we setup
                };
            })
        };

        console.log(`\n--- Processing Order ${orderName} (${i + 1}/${orderNames.length}) ---`);
        
        try {
            // Ignore orders that don't have an email or are missing line items
            if (!payload.email) {
                console.log(`Skipping order ${orderName} - No email found.`);
                continue;
            }

            const result = await processGHLWebhook(payload);
            console.log(`Successfully processed order ${orderName}: Invoice ${result.invoice_number}`);
        } catch (error) {
            console.error(`Failed to process order ${orderName}:`, error.message);
        }

        // Wait 1.5 seconds between orders to respect Zoho Books API rate limits (100 per minute max)
        await delay(1500);
    }
    
    console.log('\n--- Batch Import Complete ---');
}

function startImport() {
    console.log(`Reading CSV file from: ${CSV_FILE_PATH}`);
    
    if (!fs.existsSync(CSV_FILE_PATH)) {
        console.error(`Error: File ${CSV_FILE_PATH} not found.`);
        console.log('Usage: node import_csv.js <path_to_csv_file>');
        return;
    }

    const orders = {};

    fs.createReadStream(CSV_FILE_PATH)
        .pipe(csv())
        .on('data', (row) => {
            const orderName = row['Name'];
            if (!orderName) return; // Skip empty rows

            // Filter out shipping or tax rows if Shopify includes them as line items (usually they don't have a lineitem name)
            if (!row['Lineitem name'] && row['Lineitem quantity'] === '') return;

            if (!orders[orderName]) {
                orders[orderName] = [];
            }
            orders[orderName].push(row);
        })
        .on('end', () => {
            console.log('CSV reading complete. Starting upload to Zoho Books...');
            processOrders(orders);
        })
        .on('error', (error) => {
            console.error('Error reading CSV:', error);
        });
}

startImport();
