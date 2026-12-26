import * as assert from 'assert';
import * as path from 'path';
import * as vscode from 'vscode';

suite('OAS Local Preview', () => {
    async function previewTabs(): Promise<vscode.Tab[]> {
        return vscode.window.tabGroups.all.flatMap(group => group.tabs).filter(tab =>
            tab.input instanceof vscode.TabInputWebview &&
            (tab.input.viewType === 'oasPreview' || tab.input.viewType.endsWith('-oasPreview'))
        );
    }

    async function waitForTabs(count: number): Promise<vscode.Tab[]> {
        const deadline = Date.now() + 5000;
        do {
            const tabs = await previewTabs();
            if (tabs.length === count) {
                return tabs;
            }
            await new Promise(resolve => setTimeout(resolve, 50));
        } while (Date.now() < deadline);
        const tabs = vscode.window.tabGroups.all.flatMap(group => group.tabs);
        assert.fail(`Expected ${count} preview tabs, got: ${tabs.map(tab =>
            `${tab.label} (${tab.input instanceof vscode.TabInputWebview ? tab.input.viewType : typeof tab.input})`
        ).join(', ')}`);
    }

    teardown(async () => {
        await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    });

    test('opens, reuses, closes and reopens a preview', async () => {
        const extension = vscode.extensions.getExtension('raicerk.oas-local-preview');
        assert.ok(extension);
        await extension.activate();

        const first = await vscode.workspace.openTextDocument(
            vscode.Uri.file(path.resolve(__dirname, '..', '..', 'src', 'test', 'fixtures', 'first.yaml'))
        );
        await vscode.window.showTextDocument(first);
        await vscode.commands.executeCommand('oasPreview.open');
        const [original] = await waitForTabs(1);

        const second = await vscode.workspace.openTextDocument(
            vscode.Uri.file(path.resolve(__dirname, '..', '..', 'src', 'test', 'fixtures', 'second.yaml'))
        );
        await vscode.window.showTextDocument(second, vscode.ViewColumn.One);
        await vscode.commands.executeCommand('oasPreview.open');
        const [reused] = await waitForTabs(1);
        assert.strictEqual(reused, original);

        assert.strictEqual(await vscode.window.tabGroups.close(reused), true);
        await waitForTabs(0);
        await vscode.window.showTextDocument(second, vscode.ViewColumn.One);
        await vscode.commands.executeCommand('oasPreview.open');
        await waitForTabs(1);
    });
});
