require('dotenv').config();
const fs = require('fs');
const csv = require('csv-parser');
const { requestZoho } = require('./zoho');

const CSV_FILE_PATH = process.argv[2] || 'paid_orders.csv';

function delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

async function markPaid(ordersMap) {
    const orderNames = Object.keys(ordersMap);
    console.log(`Found ${orderNames.length} orders to check for payment...`);

    for (let i = 0; i < orderNames.length; i++) {
        const orderName = orderNames[i];
        const row = ordersMap[orderName][0];
        
        // Only process if the financial status in the CSV is actually paid
        if ((row['Financial Status'] || '').toLowerCase() !== 'paid') {
            console.log(`Skipping order ${orderName} - Financial status is not paid.`);
            continue;
        }

        console.log(`\n--- Checking Order ${orderName} (${i + 1}/${orderNames.length}) ---`);
        
        try {
            // 1. Find the invoice in Zoho Books
            const searchResult = await requestZoho('GET', '/invoices', null, { reference_number: orderName });
            
            if (!searchResult.invoices || searchResult.invoices.length === 0) {
                console.log(`No existing invoice found for order ${orderName}.`);
                continue;
            }

            const invoice = searchResult.invoices[0];
            
            // 2. Check if it's already paid
            if (invoice.status.toLowerCase() === 'paid') {
                console.log(`Invoice ${invoice.invoice_id} is already marked as paid in Zoho Books.`);
                continue;
            }

            // 3. Mark it as paid
            console.log(`Recording payment for invoice ${invoice.invoice_id}...`);
            const paymentData = {
                customer_id: invoice.customer_id,
                payment_mode: 'Shopify Payment',
                amount: invoice.total,
                date: new Date().toISOString().split('T')[0],
                invoices: [
                    {
                        invoice_id: invoice.invoice_id,
                        amount_applied: invoice.total
                    }
                ]
            };
            await requestZoho('POST', '/customerpayments', paymentData);
            console.log(`Payment recorded successfully for invoice ${invoice.invoice_id}`);
            
        } catch (error) {
            console.error(`Failed to process payment for order ${orderName}:`, error.message);
        }

        // Wait 1.5 seconds to respect rate limits
        await delay(1500);
    }
    
    console.log('\n--- Payment Update Complete ---');
}

console.log(`Reading CSV file from: ${CSV_FILE_PATH}`);

if (!fs.existsSync(CSV_FILE_PATH)) {
    console.error(`Error: File ${CSV_FILE_PATH} not found.`);
    console.log('Usage: node mark_csv_paid.js <path_to_csv_file>');
    process.exit(1);
}

const orders = {};

fs.createReadStream(CSV_FILE_PATH)
    .pipe(csv())
    .on('data', (row) => {
        const orderName = row['Name'];
        if (!orderName) return;
        
        if (!orders[orderName]) {
            orders[orderName] = [];
        }
        orders[orderName].push(row);
    })
    .on('end', () => {
        markPaid(orders);
    });
