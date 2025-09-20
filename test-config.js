require('dotenv').config();
const fs = require('fs');

console.log('🔍 Testing configuration...');
console.log('PORT:', process.env.PORT);
console.log('GOOGLE_SHEET_ID:', process.env.GOOGLE_SHEET_ID);
console.log('GOOGLE_APPLICATION_CREDENTIALS:', process.env.GOOGLE_APPLICATION_CREDENTIALS);
console.log('CLIENT_URL:', process.env.CLIENT_URL);

// Check if key file exists
if (fs.existsSync(process.env.GOOGLE_APPLICATION_CREDENTIALS)) {
    console.log('✅ Key file exists');
    try {
        const keyData = JSON.parse(fs.readFileSync(process.env.GOOGLE_APPLICATION_CREDENTIALS, 'utf8'));
        console.log('✅ Key file is valid JSON');
        console.log('Service Account Email:', keyData.client_email);
    } catch (e) {
        console.log('❌ Key file JSON is invalid:', e.message);
    }
} else {
    console.log('❌ Key file does not exist');
}

console.log('Configuration test completed');