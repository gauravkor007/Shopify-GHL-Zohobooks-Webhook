require('dotenv').config();
const express = require('express');
const { processGHLWebhook } = require('./zoho');

const app = express();
app.use(express.json());

// Basic health check endpoint
app.get('/', (req, res) => {
    res.send('GHL to Zoho Books Webhook Service is running.');
});

// Webhook endpoint for Shopify
app.post('/webhook/shopify-order', async (req, res) => {
    try {
        const payload = req.body;
        const topic = req.get('x-shopify-topic') || 'unknown';
        console.log(`\n=== Received Shopify Webhook: ${topic} ===`);
        console.log(`Order Name/ID: ${payload.name || payload.id}`);

        // Pass payload to our Zoho integration handler
        const result = await processGHLWebhook(payload);
        
        res.status(200).json({ success: true, data: result });
    } catch (error) {
        console.error('Error processing webhook:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
    console.log(`Server is running on port ${PORT}`);
});
