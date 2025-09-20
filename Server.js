require('dotenv').config();
const express = require('express');
const { google } = require('googleapis');
const cors = require('cors');
const fs = require('fs');
const fetch = require('node-fetch');
global.Headers = fetch.Headers;

(async () => {
    const FetchBlob = (await import('fetch-blob')).default;
    global.Blob = FetchBlob;
})();

const { FormData } = require('formdata-node');
global.FormData = FormData;

const app = express();
const port = process.env.PORT || 5005;

// Middleware
app.use(cors());
app.use(express.json());

console.log('🚀 Starting server with configuration:');
console.log('📋 Sheet ID:', process.env.GOOGLE_SHEET_ID);
console.log('🔑 Key File:', process.env.GOOGLE_APPLICATION_CREDENTIALS);

// Validate configuration
if (!process.env.GOOGLE_SHEET_ID || !process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    console.log(process.env.GOOGLE_SHEET_ID)
    console.error('❌ Missing required environment variables');
    process.exit(1);
}

if (!fs.existsSync(process.env.GOOGLE_APPLICATION_CREDENTIALS)) {
    console.error('❌ Key file not found:', process.env.GOOGLE_APPLICATION_CREDENTIALS);
    process.exit(1);
}

// Configure Google Auth
let auth;
try {
    auth = new google.auth.GoogleAuth({
        keyFile: process.env.GOOGLE_APPLICATION_CREDENTIALS,
        scopes: ['https://www.googleapis.com/auth/spreadsheets'],
    });
    console.log('✅ Google Auth configured successfully');
} catch (error) {
    console.error('❌ Google Auth failed:', error.message);
    process.exit(1);
}

const spreadsheetId = process.env.GOOGLE_SHEET_ID;




// Routes
app.get('/', (req, res) => {
    res.send('Google Sheets API Server is running!');
});


app.get('/api/soccode/:soccode', async (req, res) => {
    try {
        const soccode = req.params.soccode;
        const sheetName = 'data';
        
        console.log('🔍 Searching for Soccode:', soccode, 'in sheet:', sheetName);

        const authClient = await auth.getClient();
        const sheets = google.sheets({ version: 'v4', auth: authClient });
        
        const response = await sheets.spreadsheets.values.get({
            spreadsheetId,
            range: sheetName,
        });

        const rows = response.data.values || [];
        
        if (rows.length === 0) {
            return res.json({ data: [] });
        }

        const headers = rows[0];
        const soccodeIndex = headers.findIndex(header => 
            header.toLowerCase().includes('soccode') || header.toLowerCase().includes('soc_code')
        );

        if (soccodeIndex === -1) {
            return res.status(400).json({ error: 'Soccode column not found in sheet' });
        }

        const filteredRows = rows.slice(1).filter(row => 
            row[soccodeIndex] && row[soccodeIndex].toString() === soccode.toString()
        );

        const result = filteredRows.map(row => {
            const obj = {};
            headers.forEach((header, index) => {
                obj[header] = row[index] || '';
            });
            return obj;
        });

        console.log('✅ Found', result.length, 'results for Soccode:', soccode);
        res.json({ data: result });
        
    } catch (error) {
        console.error('❌ Error searching by soccode:', error.message);
        res.status(500).json({ error: error.message });
    }
});

const ALLOWED_COLUMNS = [
    'slno',
    'sakshipathram',
    'president name',
    'president name malayalam',
    'phone number'
];

// Helper function to check if column is allowed
function isColumnAllowed(columnName) {
    return ALLOWED_COLUMNS.some(allowed => 
        columnName.toLowerCase().includes(allowed.toLowerCase())
    );
}



app.put('/api/update', async (req, res) => {
    try {
        // Expect an array of updates in the body
        const { sheet, updates } = req.body;

        console.log('📝 Bulk update request received. Number of updates:', updates?.length || 0);
        console.log('Request body:', JSON.stringify(req.body, null, 2));

        // Validate that updates array exists and has items
        if (!updates || !Array.isArray(updates) || updates.length === 0) {
            return res.status(400).json({
                error: 'The "updates" field is required and must be a non-empty array of update objects'
            });
        }

        // Validate each update object in the array
        for (let i = 0; i < updates.length; i++) {
            const update = updates[i];
            if (!update.soccode || !update.columnName || update.value === undefined) {
                return res.status(400).json({
                    error: `Update at index ${i} is missing required fields (soccode, columnName, or value)`,
                    invalidUpdate: update
                });
            }

            // Check if column is allowed for update
            if (!isColumnAllowed(update.columnName)) {
                return res.status(400).json({
                    error: `Column '${update.columnName}' in update at index ${i} is not allowed for update.`,
                    allowedColumns: ALLOWED_COLUMNS.join(', ')
                });
            }
        }

        // Authenticate with explicit error handling
        let authClient;
        try {
            authClient = await auth.getClient();
        } catch (authError) {
            console.error('❌ Authentication failed:', authError.message);
            return res.status(401).json({
                error: 'Authentication failed',
                details: 'Check service account credentials and ensure Sheets API is enabled'
            });
        }

        const sheets = google.sheets({ version: 'v4', auth: authClient });
        const sheetName = sheet || 'data';

        // First, get all data to find the correct rows and columns
        let response;
        try {
            response = await sheets.spreadsheets.values.get({
                spreadsheetId: process.env.SPREADSHEET_ID || spreadsheetId,
                range: sheetName,
            });
        } catch (getError) {
            console.error('❌ Error accessing spreadsheet:', getError.message);

            // Check if it's a permission error
            if (getError.code === 403 || getError.message.includes('permission')) {
                return res.status(403).json({
                    error: 'Permission denied',
                    details: 'Service account does not have access to this spreadsheet. Share the Google Sheet with the service account email.',
                    solution: 'Share your Google Sheet with: ' + authClient.email
                });
            }

            return res.status(500).json({
                error: 'Failed to access spreadsheet',
                details: getError.message
            });
        }

        const rows = response.data.values || [];

        if (rows.length === 0) {
            return res.status(404).json({ error: 'No data found in sheet' });
        }

        const headers = rows[0];
        
        // Debug: Log available headers
        console.log('📋 Available headers:', headers);
        console.log('📋 Allowed columns:', ALLOWED_COLUMNS);

        // Find soccode column index
        const soccodeIndex = headers.findIndex(header =>
            header.toLowerCase().includes('soccode') || header.toLowerCase().includes('soc_code')
        );

        if (soccodeIndex === -1) {
            return res.status(400).json({ 
                error: 'Soccode column not found in sheet headers',
                availableHeaders: headers
            });
        }

        console.log(`📍 Soccode column found at index: ${soccodeIndex}`);

        // Function to convert column index to letter (handles beyond Z)
        function getColumnLetter(index) {
            if (index < 0) return '@'; // Invalid index
            let letter = '';
            while (index >= 0) {
                letter = String.fromCharCode(65 + (index % 26)) + letter;
                index = Math.floor(index / 26) - 1;
            }
            return letter;
        }

        // Prepare batch update requests
        const updateRequests = [];
        const results = [];
        const failedUpdates = [];

        for (const update of updates) {
            try {
                const { soccode, columnName, value } = update;
                
                console.log(`🔍 Processing update for soccode: ${soccode}, column: ${columnName}`);

                // Find target column index for this update - with better error handling
                let targetColumnIndex = headers.findIndex(header =>
                    header.toLowerCase().trim() === columnName.toLowerCase().trim()
                );

                // If exact match not found, try fuzzy matching
                if (targetColumnIndex === -1) {
                    targetColumnIndex = headers.findIndex(header =>
                        isColumnAllowed(header) && header.toLowerCase().trim().includes(columnName.toLowerCase().trim())
                    );
                }

                // If still not found, try even more flexible matching
                if (targetColumnIndex === -1) {
                    targetColumnIndex = headers.findIndex(header =>
                        header.toLowerCase().trim().includes(columnName.toLowerCase().trim()) ||
                        columnName.toLowerCase().trim().includes(header.toLowerCase().trim())
                    );
                }

                // Final check if column was found
                if (targetColumnIndex === -1) {
                    failedUpdates.push({
                        update,
                        error: `Column '${columnName}' not found. Available columns: ${headers.filter(h => isColumnAllowed(h)).join(', ')}`
                    });
                    continue;
                }

                // Additional safety check for valid column index
                if (targetColumnIndex < 0 || targetColumnIndex >= headers.length) {
                    failedUpdates.push({
                        update,
                        error: `Invalid column index ${targetColumnIndex} for column '${columnName}'`
                    });
                    continue;
                }

                console.log(`📍 Column '${columnName}' found at index: ${targetColumnIndex}`);

                // Find the row with matching soccode
                const rowIndex = rows.findIndex((row, index) =>
                    index > 0 && row[soccodeIndex] && row[soccodeIndex].toString() === soccode.toString()
                );

                if (rowIndex === -1) {
                    failedUpdates.push({
                        update,
                        error: `Soccode '${soccode}' not found.`
                    });
                    continue;
                }

                console.log(`📍 Soccode '${soccode}' found at row: ${rowIndex + 1}`);

                const columnLetter = getColumnLetter(targetColumnIndex);
                console.log(`📊 Converting column index ${targetColumnIndex} to letter: ${columnLetter}`);

                const targetRange = `${columnLetter}${rowIndex + 1}`;
                const fullRange = `${sheetName}!${targetRange}`;

                console.log(`🎯 Target range: ${fullRange}`);

                // Add to batch update
                updateRequests.push({
                    range: fullRange,
                    values: [[value]]
                });

                results.push({
                    success: true,
                    range: fullRange,
                    value: value,
                    soccode: soccode,
                    column: columnName
                });

            } catch (error) {
                console.error(`❌ Error processing update:`, error);
                failedUpdates.push({
                    update,
                    error: `Processing error: ${error.message}`
                });
            }
        }

        // If all updates failed, return error
        if (updateRequests.length === 0 && failedUpdates.length > 0) {
            return res.status(400).json({
                error: 'All updates failed',
                failedUpdates: failedUpdates,
                availableHeaders: headers.filter(h => isColumnAllowed(h))
            });
        }

        // Execute batch update if there are successful requests
        if (updateRequests.length > 0) {
            try {
                console.log(`🔄 Executing batch update for ${updateRequests.length} cells`);
                
                const batchUpdateResponse = await sheets.spreadsheets.values.batchUpdate({
                    spreadsheetId: process.env.SPREADSHEET_ID || spreadsheetId,
                    resource: {
                        valueInputOption: 'RAW',
                        data: updateRequests
                    }
                });

                console.log('✅ Batch update successful. Updated', updateRequests.length, 'cells');

                res.json({
                    success: true,
                    message: `Batch update completed. ${results.length} successful, ${failedUpdates.length} failed.`,
                    updatedCount: results.length,
                    failedCount: failedUpdates.length,
                    results: results,
                    failures: failedUpdates.length > 0 ? failedUpdates : undefined,
                    serviceAccount: authClient.email,
                    availableHeaders: headers.filter(h => isColumnAllowed(h))
                });

            } catch (batchError) {
                console.error('❌ Error in batch update:', batchError.message);
                console.error('Batch error details:', batchError);

                if (batchError.code === 403) {
                    return res.status(403).json({
                        error: 'Update permission denied',
                        details: 'Service account has read access but cannot write. Ensure proper permissions.',
                        serviceAccount: authClient.email,
                        solution: 'Share the Google Sheet with edit permissions for: ' + authClient.email
                    });
                }

                res.status(500).json({
                    error: 'Failed to execute batch update',
                    details: batchError.message,
                    internalError: batchError.toString()
                });
            }
        } else {
            res.status(400).json({
                error: 'No valid updates to process',
                failedUpdates: failedUpdates,
                availableHeaders: headers.filter(h => isColumnAllowed(h))
            });
        }

    } catch (error) {
        console.error('❌ Unexpected error:', error.message);
        console.error('Stack trace:', error.stack);
        res.status(500).json({
            error: 'Internal server error',
            details: error.message,
            stack: process.env.NODE_ENV === 'development' ? error.stack : undefined
        });
    }
});
// app.put('/api/update', async (req, res) => {
//     try {
//         const { sheet, soccode, columnName, value } = req.body;
        
//         console.log('📝 Update request received:', req.body);

//         // Validate required fields
//         if (!soccode || !columnName || value === undefined) {
//             return res.status(400).json({ 
//                 error: 'soccode, columnName, and value are required' 
//             });
//         }

//         // Check if column is allowed for update
//         if (!isColumnAllowed(columnName)) {
//             return res.status(400).json({ 
//                 error: `Column '${columnName}' is not allowed for update. Allowed columns: ${ALLOWED_COLUMNS.join(', ')}` 
//             });
//         }

//         // Authenticate with explicit error handling
//         let authClient;
//         try {
//             authClient = await auth.getClient();
//         } catch (authError) {
//             console.error('❌ Authentication failed:', authError.message);
//             return res.status(401).json({ 
//                 error: 'Authentication failed',
//                 details: 'Check service account credentials and ensure Sheets API is enabled'
//             });
//         }

//         const sheets = google.sheets({ version: 'v4', auth: authClient });
//         const sheetName = sheet || 'data';

//         console.log(`🔍 Finding cell for Soccode: ${soccode}, Column: ${columnName}`);
        
//         // First, get all data to find the correct row and column
//         let response;
//         try {
//             response = await sheets.spreadsheets.values.get({
//                 spreadsheetId: process.env.SPREADSHEET_ID || spreadsheetId,
//                 range: sheetName,
//             });
//         } catch (getError) {
//             console.error('❌ Error accessing spreadsheet:', getError.message);
            
//             // Check if it's a permission error
//             if (getError.code === 403 || getError.message.includes('permission')) {
//                 return res.status(403).json({ 
//                     error: 'Permission denied',
//                     details: 'Service account does not have access to this spreadsheet. Share the Google Sheet with the service account email.',
//                     solution: 'Share your Google Sheet with: ' + authClient.email
//                 });
//             }
            
//             return res.status(500).json({ 
//                 error: 'Failed to access spreadsheet',
//                 details: getError.message 
//             });
//         }

//         const rows = response.data.values || [];
        
//         if (rows.length === 0) {
//             return res.status(404).json({ error: 'No data found in sheet' });
//         }

//         const headers = rows[0];
        
//         // Find soccode column
//         const soccodeIndex = headers.findIndex(header => 
//             header.toLowerCase().includes('soccode') || header.toLowerCase().includes('soc_code')
//         );
        
//         if (soccodeIndex === -1) {
//             return res.status(400).json({ error: 'Soccode column not found' });
//         }

//         // Find target column
//         const targetColumnIndex = headers.findIndex(header => 
//             header.toLowerCase() === columnName.toLowerCase()
//         );

//         if (targetColumnIndex === -1) {
//             // Try fuzzy matching for allowed columns
//             const fuzzyMatchIndex = headers.findIndex(header => 
//                 isColumnAllowed(header) && header.toLowerCase().includes(columnName.toLowerCase())
//             );
            
//             if (fuzzyMatchIndex === -1) {
//                 return res.status(400).json({ 
//                     error: `Column '${columnName}' not found. Available columns: ${headers.filter(h => isColumnAllowed(h)).join(', ')}` 
//                 });
//             }
//         }

//         // Find the row with matching soccode
//         const rowIndex = rows.findIndex((row, index) => 
//             index > 0 && row[soccodeIndex] && row[soccodeIndex].toString() === soccode.toString()
//         );

//         if (rowIndex === -1) {
//             return res.status(404).json({ error: `Soccode '${soccode}' not found` });
//         }

//         // Convert to A1 notation
//         const columnLetter = String.fromCharCode(65 + targetColumnIndex);
//         const targetRange = `${columnLetter}${rowIndex + 1}`;
//         const fullRange = `${sheetName}!${targetRange}`;

//         console.log(`🔄 Updating range: ${fullRange} with value: ${value}`);

//         // Update the cell
//         try {
//             const updateResponse = await sheets.spreadsheets.values.update({
//                 spreadsheetId: process.env.SPREADSHEET_ID || spreadsheetId,
//                 range: fullRange,
//                 valueInputOption: 'RAW',
//                 resource: {
//                     values: [[value]]
//                 }
//             });

//             console.log('✅ Update successful');
            
//             res.json({ 
//                 success: true, 
//                 message: 'Cell updated successfully',
//                 updatedRange: fullRange,
//                 updatedValue: value,
//                 soccode: soccode,
//                 column: columnName,
//                 serviceAccount: authClient.email // Include service account email for sharing
//             });

//         } catch (updateError) {
//             console.error('❌ Error updating cell:', updateError.message);
            
//             if (updateError.code === 403) {
//                 return res.status(403).json({ 
//                     error: 'Update permission denied',
//                     details: 'Service account has read access but cannot write. Ensure proper permissions.',
//                     serviceAccount: authClient.email,
//                     solution: 'Share the Google Sheet with edit permissions for: ' + authClient.email
//                 });
//             }
            
//             res.status(500).json({ 
//                 error: 'Failed to update cell',
//                 details: updateError.message 
//             });
//         }

//     } catch (error) {
//         console.error('❌ Unexpected error:', error.message);
//         res.status(500).json({ 
//             error: 'Internal server error',
//             details: error.message
//         });
//     }
// });

app.get('/api/read', async (req, res) => {
    try {
        const sheetName = req.query.sheet || 'Sheet1';
        console.log('📖 Reading from sheet:', sheetName);

        const authClient = await auth.getClient();
        const sheets = google.sheets({ version: 'v4', auth: authClient });
        const response = await sheets.spreadsheets.values.get({
            spreadsheetId,
            range: sheetName,
        });

        const rows = response.data.values || [];
        console.log('✅ Read', rows.length, 'rows');
        res.json({ data: rows });
    } catch (error) {
        console.error('❌ Error reading sheet:', error.message);
        res.status(500).json({ error: error.message });
    }
});



// Start server
app.listen(port, () => {
    console.log(`✅ Server is running on http://localhost:${port}`);
    console.log(`📚 API endpoint: http://localhost:${port}/api/read?sheet=data`);
});

// Handle graceful shutdown
process.on('SIGINT', () => {
    console.log('\n🛑 Shutting down server...');
    process.exit(0);
});
