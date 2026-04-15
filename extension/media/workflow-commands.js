/**
 * Workflow Commands Manager - slash command parsing + workflow prompts.
 */
class WorkflowCommands {
    constructor() {
        this.commands = new Map();
        this.initializeDefaultCommands();
    }

    registerCommand(name, description, handler) {
        this.commands.set(name, { name, description, handler });
    }

    buildWorkflowPrompt(commandName, args) {
        const target = args.join(' ').trim() || 'current task and attached context files';
        if (commandName === 'fix') {
            return (
                'WORKFLOW: FIX\n' +
                `Target: ${target}\n\n` +
                'Goal:\n' +
                '- Identify and fix defects causing incorrect behavior, errors, regressions, or failing checks.\n\n' +
                'Execution Requirements:\n' +
                '1) Diagnose root cause before changing code.\n' +
                '2) Make the smallest correct fix that addresses the cause.\n' +
                '3) Preserve existing behavior outside the bug scope.\n' +
                '4) Add/adjust tests where practical.\n' +
                '5) Run relevant verification (lint/tests) and report outcomes.\n\n' +
                'Output Requirements:\n' +
                '- Explain root cause, changes made, and verification results.'
            );
        }
        if (commandName === 'refactor') {
            return (
                'WORKFLOW: REFACTOR\n' +
                `Target: ${target}\n\n` +
                'Goal:\n' +
                '- Improve code structure, readability, maintainability, and modularity without changing external behavior.\n\n' +
                'Execution Requirements:\n' +
                '1) Preserve public behavior and interfaces.\n' +
                '2) Reduce complexity (duplication, long methods, unclear naming, tight coupling).\n' +
                '3) Keep changes coherent and incremental.\n' +
                '4) Update tests if needed to keep behavior guarantees clear.\n' +
                '5) Run relevant verification and confirm no behavioral regressions.\n\n' +
                'Output Requirements:\n' +
                '- Describe refactoring strategy, key improvements, and validation evidence.'
            );
        }
        if (commandName === 'optimize') {
            return (
                'WORKFLOW: OPTIMIZE\n' +
                `Target: ${target}\n\n` +
                'Goal:\n' +
                '- Improve performance and/or resource usage while preserving correctness.\n\n' +
                'Execution Requirements:\n' +
                '1) Identify bottlenecks or inefficient paths with concrete evidence.\n' +
                '2) Apply targeted optimizations (algorithmic, I/O, memory, caching, batching, rendering, etc.).\n' +
                '3) Avoid speculative micro-optimizations without measurable benefit.\n' +
                '4) Preserve readability and maintainability.\n' +
                '5) Validate with benchmarks/tests or observable runtime evidence.\n\n' +
                'Output Requirements:\n' +
                '- Provide before/after evidence and note trade-offs.'
            );
        }
        return '';
    }

    initializeDefaultCommands() {
        this.registerCommand('help', 'Show available commands', () => this.getHelpText());
        this.registerCommand('clear', 'Clear chat history', () => ({ action: 'clear-chat' }));
        this.registerCommand('new', 'Start a new conversation', () => ({ action: 'new-conversation' }));
        this.registerCommand('export', 'Export current conversation', () => ({ action: 'export-conversation' }));
        this.registerCommand('settings', 'Open settings panel', () => ({ action: 'open-settings' }));
        this.registerCommand('explain', 'Explain selected code', () => ({ action: 'explain-selection' }));
        this.registerCommand('test', 'Generate tests for selected code', () => ({ action: 'test-selection' }));
        this.registerCommand('docs', 'Generate documentation', () => ({ action: 'generate-docs' }));
        this.registerCommand('debug', 'Debug current file', () => ({ action: 'debug-file' }));

        // Command palette workflows (agent-first)
        this.registerCommand('fix', 'Run bug-fix workflow on target scope', (args) => ({
            type: 'workflow',
            workflow: 'fix',
            autoMode: true,
            agentPlus: false,
            prompt: this.buildWorkflowPrompt('fix', args)
        }));
        this.registerCommand('refactor', 'Run refactor workflow on target scope', (args) => ({
            type: 'workflow',
            workflow: 'refactor',
            autoMode: true,
            agentPlus: false,
            prompt: this.buildWorkflowPrompt('refactor', args)
        }));
        this.registerCommand('optimize', 'Run optimization workflow on target scope', (args) => ({
            type: 'workflow',
            workflow: 'optimize',
            autoMode: true,
            agentPlus: false,
            prompt: this.buildWorkflowPrompt('optimize', args)
        }));
    }

    parseCommand(text) {
        const trimmed = text.trim();
        if (!trimmed.startsWith('/')) return null;
        const parts = trimmed.substring(1).split(/\s+/);
        const commandName = parts[0].toLowerCase();
        const args = parts.slice(1);
        const command = this.commands.get(commandName);
        if (!command) return null;
        return { command: commandName, args, handler: command.handler };
    }

    executeCommand(text) {
        const parsed = this.parseCommand(text);
        if (!parsed) return null;
        return parsed.handler(parsed.args);
    }

    getHelpText() {
        let help = '## Available Commands\n\n';
        this.commands.forEach((cmd, name) => {
            help += `- **/${name}** - ${cmd.description}\n`;
        });
        help += '\n### Workflow Commands\n';
        help += '- `/fix <scope>` - diagnose + patch + verify bug fixes\n';
        help += '- `/refactor <scope>` - restructure code without behavior changes\n';
        help += '- `/optimize <scope>` - performance/resource optimization with evidence\n';
        return { type: 'help', content: help };
    }

    getSuggestions(query) {
        const suggestions = [];
        const lowerQuery = (query || '').toLowerCase();
        this.commands.forEach((cmd, name) => {
            if (name.startsWith(lowerQuery)) {
                suggestions.push({ name: `/${name}`, description: cmd.description });
            }
        });
        return suggestions.sort((a, b) => a.name.localeCompare(b.name));
    }
}

window.WorkflowCommands = WorkflowCommands;
