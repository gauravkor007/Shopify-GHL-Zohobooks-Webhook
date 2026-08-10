require('dotenv').config();
const { requestZoho } = require('./zoho');

async function test() {
    try {
        console.log('Fetching tax exemptions...');
        const exemptions = await requestZoho('GET', '/settings/taxexemptions');
        console.log(JSON.stringify(exemptions, null, 2));
    } catch (e) {
        console.error(e);
    }
}

test();
