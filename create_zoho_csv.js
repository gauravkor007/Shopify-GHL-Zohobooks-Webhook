const fs = require('fs');
const csv = require('csv-parser');

const INPUT_CSV = process.argv[2] || 'orders_export_1.csv';
const OUTPUT_CSV = 'zoho_invoices_import_v4.csv';

const stateNameMapping = {
    'AP': 'Andhra Pradesh', 'AR': 'Arunachal Pradesh', 'AS': 'Assam', 'BR': 'Bihar', 'CG': 'Chhattisgarh',
    'GA': 'Goa', 'GJ': 'Gujarat', 'HR': 'Haryana', 'HP': 'Himachal Pradesh', 'JH': 'Jharkhand',
    'KA': 'Karnataka', 'KL': 'Kerala', 'MP': 'Madhya Pradesh', 'MH': 'Maharashtra', 'MN': 'Manipur',
    'ML': 'Meghalaya', 'MZ': 'Mizoram', 'NL': 'Nagaland', 'OR': 'Odisha', 'PB': 'Punjab',
    'RJ': 'Rajasthan', 'SK': 'Sikkim', 'TN': 'Tamil Nadu', 'TS': 'Telangana', 'TR': 'Tripura',
    'UP': 'Uttar Pradesh', 'UK': 'Uttarakhand', 'WB': 'West Bengal', 'AN': 'Andaman and Nicobar Islands',
    'CH': 'Chandigarh', 'DN': 'Dadra and Nagar Haveli and Daman and Diu', 'DL': 'Delhi',
    'JK': 'Jammu and Kashmir', 'LA': 'Ladakh', 'LD': 'Lakshadweep', 'PY': 'Puducherry'
};

const CONTACTS_HEADERS = [
    'Contact Name',
    'Company Name',
    'Email',
    'Phone',
    'Billing Address',
    'Billing City',
    'Billing State',
    'Billing Zip',
    'Billing Country'
];

const INVOICES_HEADERS = [
    'Customer Name',
    'Invoice Number',
    'Invoice Date',
    'Item Name',
    'HSN/SAC',
    'Item Price',
    'Quantity',
    'Item Tax %',
    'Item Tax',
    'Place of Supply',
    'Discount Amount',
    'Discount Type',
    'Shipping Charge',
    'Invoice Status',
    'Is Inclusive Tax'
];

function escapeCsv(value) {
    if (value === null || value === undefined) return '';
    const str = String(value);
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
        return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
}

const orders = {};
const uniqueCustomers = new Set();

fs.createReadStream(INPUT_CSV)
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
        let contactsCsvContent = CONTACTS_HEADERS.join(',') + '\n';
        let invoicesCsvContent = INVOICES_HEADERS.join(',') + '\n';

        for (const [orderName, rows] of Object.entries(orders)) {
            const firstRow = rows[0];
            
            const invoiceNumber = orderName.replace('#', '');
            let customerName = (firstRow['Billing Name'] || firstRow['Shipping Name'] || '').trim();
            if (!customerName) customerName = 'Unknown Customer';
            
            let email = firstRow['Email'] || '';
            let phone = firstRow['Phone'] || firstRow['Billing Phone'] || firstRow['Shipping Phone'] || '';
            let company = firstRow['Billing Company'] || firstRow['Shipping Company'] || '';
            let address = `${firstRow['Billing Address1'] || ''} ${firstRow['Billing Address2'] || ''}`.trim();
            let city = firstRow['Billing City'] || '';
            let stateCode = (firstRow['Billing Province'] || '').toUpperCase().trim();
            // Zoho Books uses specific 2-letter codes that sometimes differ from Shopify
            if (stateCode === 'AP') stateCode = 'AD'; // Andhra Pradesh
            if (stateCode === 'OR') stateCode = 'OD'; // Odisha
            if (stateCode === 'UK') stateCode = 'UK'; // Uttarakhand
            if (stateCode === 'CG') stateCode = 'CG'; // Chhattisgarh
            
            if (!stateCode) stateCode = 'MH'; // Default to Maharashtra if empty
            
            let zip = firstRow['Billing Zip'] || '';
            let country = firstRow['Billing Country'] || '';

            if (!uniqueCustomers.has(customerName)) {
                uniqueCustomers.add(customerName);
                const contactRow = [
                    customerName, company, email, phone, address, city, stateCode, zip, country
                ];
                contactsCsvContent += contactRow.map(escapeCsv).join(',') + '\n';
            }

            let invoiceDate = firstRow['Created at'];
            if (invoiceDate) {
                invoiceDate = invoiceDate.split(' ')[0];
            }

            const discount = firstRow['Discount Amount'] || 0;
            const shipping = firstRow['Shipping'] || 0;
            const status = (firstRow['Financial Status'] === 'paid' || firstRow['Financial Status'] === 'partially_paid') ? 'Paid' : 'Draft';

            rows.forEach((row, index) => {
                const itemName = row['Lineitem name'] || 'Unknown Item';
                if (itemName === 'Shipping') return;

                const itemPrice = row['Lineitem price'] || 0;
                const itemQty = row['Lineitem quantity'] || 1;
                
                const taxPercent = '5';
                
                let taxName = 'IGST5';
                let placeOfSupply = stateCode;
                if (stateCode === 'MH') {
                    taxName = 'GST5';
                }
                
                const invoiceRow = [
                    customerName,
                    invoiceNumber,
                    invoiceDate,
                    itemName,
                    '210690',
                    itemPrice,
                    itemQty,
                    taxPercent,
                    taxName,
                    placeOfSupply,
                    index === 0 ? discount : 0,
                    'entity_level',
                    index === 0 ? shipping : 0,
                    status,
                    'true'
                ];
                
                invoicesCsvContent += invoiceRow.map(escapeCsv).join(',') + '\n';
            });
        }
        
        fs.writeFileSync('zoho_contacts_import.csv', contactsCsvContent);
        fs.writeFileSync('zoho_invoices_import_v12.csv', invoicesCsvContent);
        
        console.log(`\nSuccessfully created TWO files:`);
        console.log(`1. zoho_contacts_import.csv (Upload this FIRST in Sales -> Customers -> Import Customers)`);
        console.log(`2. zoho_invoices_import_v12.csv (Upload this SECOND in Sales -> Invoices -> Import Invoices)`);
    });
