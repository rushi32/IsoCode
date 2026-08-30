const { exec } = require('child_process');
const path = require('path');
const fs = require('fs');

const TESTS = [
    { name: 'Anvil Bridge', script: 'tests/anvil-bridge.test.js', timeout: 30000, nodeTest: true },
    { name: 'Anvil Yardstick Fake', script: 'tests/anvil-yardstick.test.js', timeout: 120000, nodeTest: true },
    { name: 'IsoCode Anvil E2E', script: 'tests/isocode-anvil-e2e.test.js', timeout: 60000, nodeTest: true },
    { name: 'Semantic Fallback', script: 'tests/semantic-fallback.test.js', timeout: 60000, nodeTest: true },
    { name: 'Layer 2 Check', script: 'cli/test-layer2.js', timeout: 30000 },
    { name: 'MCP Client', script: 'cli/test-mcp.js', timeout: 30000 },
    { name: 'Safety System', script: 'cli/test-safety.js', timeout: 60000 },
    { name: 'E2E Autonomous', script: 'cli/e2e-test.js', timeout: 180000 },
    { name: 'Regression Suite', script: 'cli/test-regression.js', timeout: 45000 }
];

async function runTest(test) {
    return new Promise((resolve) => {
        console.log(`\n🔵 Running: ${test.name} ...`);
        const cmd = test.nodeTest ? `node --test ${test.script}` : `node ${test.script}`;
        const child = exec(cmd, { cwd: process.cwd(), timeout: test.timeout });

        let output = '';
        child.stdout.on('data', data => { process.stdout.write(data); output += data; });
        child.stderr.on('data', data => { process.stderr.write(data); output += data; });

        child.on('close', (code) => {
            if (code === 0) {
                console.log(`✅ ${test.name} PASSED`);
                resolve(true);
            } else {
                console.log(`❌ ${test.name} FAILED (Exit Code: ${code})`);
                resolve(false);
            }
        });
    });
}

async function runSuite() {
    console.log("=== IsoCode Production Test Suite ===");
    console.log(`Time: ${new Date().toISOString()}\n`);

    let passed = 0;
    for (const test of TESTS) {
        // Ensure script exists
        if (!fs.existsSync(test.script)) {
            console.log(`⚠️  Skipping ${test.name} (File not found: ${test.script})`);
            continue;
        }
        const success = await runTest(test);
        if (success) passed++;
    }

    console.log(`\n=========================================`);
    console.log(`Summary: ${passed}/${TESTS.length} Tests Passed`);
    console.log(`=========================================`);
}

runSuite();
