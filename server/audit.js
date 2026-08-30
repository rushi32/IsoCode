const fs = require('fs');
const path = require('path');
const { AUDIT_LOG_FILE } = require('./config');

function writeAuditEvent(event) {
    try {
        const file = AUDIT_LOG_FILE || path.join(process.cwd(), '.isocode', 'audit.log');
        const dir = path.dirname(file);
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        const line = JSON.stringify({
            ts: new Date().toISOString(),
            ...event
        });
        fs.appendFileSync(file, line + '\n', 'utf8');
    } catch {
        // best effort
    }
}

function logAction(toolName, input, result, status = 'SUCCESS') {
    writeAuditEvent({
        kind: 'legacy_log_action',
        tool: toolName,
        input,
        status,
        result: result ? String(result).slice(0, 500) : null
    });
}

module.exports = { writeAuditEvent, logAction };
