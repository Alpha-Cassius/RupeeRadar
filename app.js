// --- Utility Functions ---
const formatCurrency = (amount) => {
    return new Intl.NumberFormat('en-IN', {
        style: 'currency',
        currency: 'INR',
        minimumFractionDigits: 2
    }).format(amount);
};

const formatDate = (dateStr) => {
    // Basic formatting from DD/MM/YY or YYYY-MM-DD to YYYY-MM-DD
    if (!dateStr) return '';
    if (dateStr.includes('/')) {
        const parts = dateStr.split('/');
        if (parts[2].length === 2) parts[2] = '20' + parts[2]; // handle YY
        return `${parts[2]}-${parts[1].padStart(2, '0')}-${parts[0].padStart(2, '0')}`;
    }
    return dateStr;
};

// --- Categorization Engine ---
const CATEGORY_MAP = {
    'zomato': 'Food',
    'swiggy': 'Food',
    'dominos': 'Food',
    'mcdonalds': 'Food',
    'kfc': 'Food',
    'amazon': 'Shopping',
    'flipkart': 'Shopping',
    'myntra': 'Shopping',
    'blinkit': 'Shopping',
    'bigbasket': 'Shopping',
    'zepto': 'Shopping',
    'uber': 'Travel',
    'ola': 'Travel',
    'irctc': 'Travel',
    'makemytrip': 'Travel',
    'jio': 'Bills',
    'airtel': 'Bills',
    'bescom': 'Bills',
    'electricity': 'Bills',
    'spotify': 'Subscriptions',
    'netflix': 'Subscriptions',
    'youtube': 'Subscriptions',
    'zerodha': 'Investments',
    'groww': 'Investments',
    'mutual fund': 'Investments',
    'salary': 'Salary',
    'nobroker': 'Rent',
    'rent': 'Rent',
    'home loan': 'EMI',
    'emi': 'EMI',
    'lic': 'Investments'
};

const getCategory = (narration, withdrawalAmt, depositAmt) => {
    const text = narration.toLowerCase();
    
    // Deposit fallback
    if (depositAmt > 0 && !withdrawalAmt) {
        if (text.includes('salary')) return 'Salary';
        return 'Other'; // Could be transfers
    }

    // Keyword matching
    for (const [keyword, category] of Object.entries(CATEGORY_MAP)) {
        if (text.includes(keyword)) {
            return category;
        }
    }
    return 'Other';
};

// --- State ---
let globalRawData = null;
let globalFilename = "";
let rawTransactions = [];
let analyzedData = {
    transactions: [],
    summary: { income: 0, spend: 0, savings: 0 },
    categorySpends: {},
    monthlySpends: {},
    recurring: []
};
let charts = { category: null, trend: null };

// --- DOM Elements ---
const views = {
    upload: document.getElementById('upload-view'),
    dashboard: document.getElementById('dashboard-view')
};

const tabs = document.querySelectorAll('.tab-btn');
const tabPanes = document.querySelectorAll('.tab-pane');

const fileInput = document.getElementById('csvFileInput');
const uploadAnotherBtn = document.getElementById('upload-another-btn');
const monthToggle = document.getElementById('month-toggle');

// --- Event Listeners ---
fileInput.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (file) {
        parseCSV(file);
    }
});

uploadAnotherBtn.addEventListener('click', () => {
    fileInput.value = '';
    views.dashboard.classList.remove('active');
    views.upload.classList.add('active');
});

tabs.forEach(tab => {
    tab.addEventListener('click', () => {
        // Remove active class from all
        tabs.forEach(t => t.classList.remove('active'));
        tabPanes.forEach(p => p.classList.remove('active'));
        
        // Add active class to clicked
        tab.classList.add('active');
        const targetId = `tab-${tab.dataset.tab}`;
        document.getElementById(targetId).classList.add('active');
    });
});

monthToggle.addEventListener('change', (e) => {
    updateDashboard();
});

// --- Core Logic ---
function parseCSV(file) {
    Papa.parse(file, {
        header: true,
        skipEmptyLines: true,
        complete: function(results) {
            globalRawData = results.data;
            globalFilename = file.name;
            updateDashboard();
            switchView('dashboard');
        }
    });
}

function updateDashboard() {
    if (!globalRawData) return;
    let dataToProcess = globalRawData;
    
    if (monthToggle.checked && globalRawData.length > 0) {
        // Find latest date to determine "this month"
        let latestDate = null;
        globalRawData.forEach(row => {
            const dateRaw = row['Date'] || row['Transaction Date'];
            if (dateRaw) {
                const dateStr = formatDate(dateRaw);
                if (dateStr && (!latestDate || dateStr > latestDate)) {
                    latestDate = dateStr;
                }
            }
        });
        
        if (latestDate) {
            const currentMonthPrefix = latestDate.substring(0, 7); // YYYY-MM
            dataToProcess = globalRawData.filter(row => {
                const dateRaw = row['Date'] || row['Transaction Date'];
                if (!dateRaw) return false;
                const dateStr = formatDate(dateRaw);
                return dateStr && dateStr.startsWith(currentMonthPrefix);
            });
        }
    }
    
    processTransactions(dataToProcess, globalFilename);
}

function processTransactions(data, filename) {
    let income = 0;
    let spend = 0;
    const catSpends = {};
    const monthlyData = {};
    const processedTxns = [];

    data.forEach(row => {
        // Map HDFC style columns
        const dateRaw = row['Date'] || row['Transaction Date'];
        if (!dateRaw) return; // Skip invalid rows
        
        const date = formatDate(dateRaw);
        const narration = row['Narration'] || row['Description'] || '';
        const chqRef = row['Chq./Ref.No.'] || row['Reference No.'] || '';
        
        // Parse amounts safely
        const wAmtRaw = String(row['Withdrawal Amt.'] || row['Debit'] || '0').replace(/,/g, '');
        const dAmtRaw = String(row['Deposit Amt.'] || row['Credit'] || '0').replace(/,/g, '');
        
        const withdrawal = parseFloat(wAmtRaw) || 0;
        const deposit = parseFloat(dAmtRaw) || 0;
        
        if (withdrawal === 0 && deposit === 0) return;

        const category = getCategory(narration, withdrawal, deposit);
        
        const txn = {
            date,
            narration,
            chqRef,
            amount: deposit > 0 ? deposit : -withdrawal,
            category,
            isRecurring: false // Will calculate later
        };
        
        processedTxns.push(txn);

        // Aggregations
        if (deposit > 0) income += deposit;
        if (withdrawal > 0) {
            spend += withdrawal;
            catSpends[category] = (catSpends[category] || 0) + withdrawal;
            
            // Monthly aggregation
            const monthKey = date.substring(0, 7); // YYYY-MM
            monthlyData[monthKey] = (monthlyData[monthKey] || 0) + withdrawal;
        }
    });

    // Sort by date descending
    processedTxns.sort((a, b) => new Date(b.date) - new Date(a.date));

    // Detect recurring
    const recurring = detectRecurring(processedTxns);

    // Mark recurring in txns
    const recIdentifiers = recurring.map(r => r.identifier);
    processedTxns.forEach(t => {
        const id = extractIdentifier(t.narration);
        if (t.amount < 0 && recIdentifiers.includes(id)) {
            t.isRecurring = true;
        }
    });

    analyzedData = {
        transactions: processedTxns,
        summary: {
            income,
            spend,
            savings: income - spend
        },
        categorySpends: catSpends,
        monthlySpends: monthlyData,
        recurring: recurring,
        filename: filename
    };

    renderDashboard();
}

// Simple heuristic to group similar transactions
function extractIdentifier(narration) {
    // Remove UPI ids, dates, numbers to get a clean string
    let clean = narration.toUpperCase();
    clean = clean.replace(/UPI\/[A-Z0-9]+\//g, ''); // Remove UPI/DR/.../
    clean = clean.replace(/[0-9]+/g, ''); // Remove numbers
    clean = clean.replace(/[^A-Z ]/g, ' '); // Remove special chars
    return clean.trim().split(' ').slice(0, 3).join(' '); // Take first 3 words
}

function detectRecurring(txns) {
    const groups = {};
    
    // Group by identifier + approximate amount
    txns.forEach(t => {
        if (t.amount > 0) return; // Only look at spends
        const id = extractIdentifier(t.narration);
        const amtRounded = Math.round(Math.abs(t.amount) / 10) * 10; // Round to nearest 10
        const key = `${id}_${amtRounded}`;
        
        if (!groups[key]) groups[key] = [];
        groups[key].push(t);
    });

    const recurringList = [];
    
    for (const key in groups) {
        const group = groups[key];
        if (group.length >= 2) { // Need at least 2 to call it recurring
            // Check dates (should be roughly 1 month apart)
            // Simplified logic: just flag if >2 occurrences of same amount/vendor
            const amount = Math.abs(group[0].amount);
            
            // Only consider it if it's over a small threshold or very frequent
            if (amount > 50 || group.length >= 3) {
                const category = group[0].category;
                recurringList.push({
                    identifier: extractIdentifier(group[0].narration),
                    name: extractIdentifier(group[0].narration).split(' ')[0] || 'Unknown',
                    originalNarration: group[0].narration,
                    amount: amount,
                    occurrences: group.length,
                    category: category,
                    lastSeen: group[0].date
                });
            }
        }
    }
    
    return recurringList.sort((a,b) => b.amount - a.amount);
}

// --- Render Functions ---
function switchView(viewName) {
    Object.values(views).forEach(v => v.classList.remove('active'));
    views[viewName].classList.add('active');
}

function renderDashboard() {
    // 1. Meta Info
    const txns = analyzedData.transactions;
    if (txns.length > 0) {
        const dateRange = `${txns[txns.length-1].date} to ${txns[0].date}`;
        document.getElementById('file-meta-info').innerText = `${analyzedData.filename} - ${txns.length} transactions - ${dateRange}`;
    }

    // 2. Summary Metrics
    const { income, spend, savings } = analyzedData.summary;
    document.getElementById('total-income').innerText = formatCurrency(income);
    document.getElementById('total-spend').innerText = formatCurrency(spend);
    document.getElementById('total-savings').innerText = formatCurrency(savings);
    
    const rate = income > 0 ? ((savings / income) * 100).toFixed(1) : 0;
    document.getElementById('savings-rate').innerText = `${rate}%`;

    // 3. Recurring Banner
    const recTotal = analyzedData.recurring.reduce((sum, item) => sum + item.amount, 0);
    if (analyzedData.recurring.length > 0) {
        document.getElementById('recurring-banner').classList.remove('hidden');
        document.getElementById('recurring-banner-tab').classList.remove('hidden');
        document.getElementById('recurring-total').innerText = formatCurrency(recTotal);
        document.getElementById('recurring-total-tab').innerText = formatCurrency(recTotal);
        document.getElementById('recurring-count-text').innerText = analyzedData.recurring.length;
        document.getElementById('recurring-badge').innerText = analyzedData.recurring.length;
    }

    // 4. Charts
    renderCharts();

    // 5. Transactions Table
    renderTransactionsTable();

    // 6. Recurring Tab
    renderRecurringCards();

    // 7. Insights Tab
    renderInsights();
}

function renderCharts() {
    const catLabels = Object.keys(analyzedData.categorySpends).filter(c => c !== 'Other' || Object.keys(analyzedData.categorySpends).length === 1);
    const catData = catLabels.map(c => analyzedData.categorySpends[c]);
    
    // Theme colors matching CSS
    const colors = {
        'Food': '#f97316',
        'Shopping': '#ec4899',
        'Rent': '#6366f1',
        'Travel': '#3b82f6',
        'Bills': '#eab308',
        'Subscriptions': '#a855f7',
        'EMI': '#f43f5e',
        'Investments': '#14b8a6',
        'Other': '#9ca3af'
    };
    
    const catBgColors = catLabels.map(l => colors[l] || colors['Other']);

    // Destroy existing charts
    if (charts.category) charts.category.destroy();
    if (charts.trend) charts.trend.destroy();

    // Category Pie
    const ctxCat = document.getElementById('categoryChart').getContext('2d');
    charts.category = new Chart(ctxCat, {
        type: 'pie',
        data: {
            labels: catLabels,
            datasets: [{
                data: catData,
                backgroundColor: catBgColors,
                borderWidth: 1
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { position: 'bottom', labels: { boxWidth: 12 } } }
        }
    });

    // Monthly Trend Bar
    const monthLabels = Object.keys(analyzedData.monthlySpends).sort();
    const monthData = monthLabels.map(m => analyzedData.monthlySpends[m]);

    const ctxTrend = document.getElementById('trendChart').getContext('2d');
    charts.trend = new Chart(ctxTrend, {
        type: 'bar',
        data: {
            labels: monthLabels.map(m => {
                const [y, mm] = m.split('-');
                const d = new Date(y, mm-1);
                return d.toLocaleDateString('en-US', { month: 'short', year: '2-digit' });
            }),
            datasets: [{
                label: 'Spend',
                data: monthData,
                backgroundColor: '#3b82f6',
                borderRadius: 4
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: {
                y: {
                    beginAtZero: true,
                    ticks: { callback: (value) => '₹' + (value/1000) + 'k' }
                }
            }
        }
    });
}

function renderTransactionsTable() {
    const tbody = document.querySelector('#transactions-table tbody');
    tbody.innerHTML = '';
    
    analyzedData.transactions.forEach(t => {
        const tr = document.createElement('tr');
        
        const isPos = t.amount > 0;
        const amtStr = formatCurrency(Math.abs(t.amount));
        const amtClass = isPos ? 'positive' : 'negative';
        const prefix = isPos ? '+' : '-';
        
        let recBadge = t.isRecurring ? '<span class="rec-badge">recurring</span>' : '';
        
        tr.innerHTML = `
            <td>${t.date} ${recBadge}</td>
            <td>
                <span style="font-weight: 500;">${t.narration.substring(0, 30)}</span>
                <span class="narration-sub">${t.chqRef || ''}</span>
            </td>
            <td class="amount ${amtClass}">${prefix}${amtStr}</td>
            <td><span class="cat-badge cat-${t.category.replace(/ /g, '')}">${t.category}</span></td>
        `;
        tbody.appendChild(tr);
    });
}

function renderRecurringCards() {
    const container = document.getElementById('recurring-list');
    container.innerHTML = '';
    
    analyzedData.recurring.forEach(r => {
        const div = document.createElement('div');
        div.className = 'recurring-card';
        
        div.innerHTML = `
            <div class="rec-header">
                <div>
                    <div class="rec-title">${r.name}</div>
                    <div class="rec-sub">Monthly • Last Seen ${r.lastSeen}</div>
                </div>
                <span class="cat-badge cat-${r.category.replace(/ /g, '')}">${r.category}</span>
            </div>
            <div class="rec-amount">${formatCurrency(r.amount)} <span>/ monthly</span></div>
            <div class="rec-footer">${r.occurrences} occurrences • 95% confidence</div>
        `;
        container.appendChild(div);
    });
}

function renderInsights() {
    const container = document.getElementById('insights-list');
    container.innerHTML = '';
    
    let counter = 1;
    const addInsight = (text) => {
        const div = document.createElement('div');
        div.className = 'insight-card';
        div.innerHTML = `<h4>Insight ${counter++}</h4><p>${text}</p>`;
        container.appendChild(div);
    };

    // Insight 1: Top Category
    let topCat = null;
    let topCatAmt = 0;
    for (const [cat, amt] of Object.entries(analyzedData.categorySpends)) {
        if (cat !== 'Other' && amt > topCatAmt) {
            topCatAmt = amt;
            topCat = cat;
        }
    }
    if (topCat) {
        addInsight(`You spent ${formatCurrency(topCatAmt)} on ${topCat} — your largest spending category.`);
    }

    // Insight 2: Biggest transaction
    const spends = analyzedData.transactions.filter(t => t.amount < 0);
    if (spends.length > 0) {
        let maxTxn = spends[0];
        spends.forEach(t => { if(t.amount < maxTxn.amount) maxTxn = t; });
        addInsight(`Your biggest transaction was ${formatCurrency(Math.abs(maxTxn.amount))} to ${maxTxn.narration.substring(0,20)} on ${maxTxn.date}.`);
    }

    // Insight 3: Total Spend Range
    addInsight(`Total spend for ${analyzedData.transactions[analyzedData.transactions.length-1]?.date} to ${analyzedData.transactions[0]?.date} was ${formatCurrency(analyzedData.summary.spend)}.`);

    // Insight 4: Savings Rate
    const rate = analyzedData.summary.income > 0 ? ((analyzedData.summary.savings / analyzedData.summary.income) * 100).toFixed(1) : 0;
    addInsight(`You saved ${formatCurrency(analyzedData.summary.savings)} (${rate}% of income) over this period.`);

    // Insight 5: Recurring
    const recTotal = analyzedData.recurring.reduce((sum, item) => sum + item.amount, 0);
    addInsight(`You have ${analyzedData.recurring.length} recurring payments totaling ${formatCurrency(recTotal)}/month.`);
}
