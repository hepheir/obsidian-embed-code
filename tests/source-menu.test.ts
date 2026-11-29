import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";

test("원본 파일 작업은 언어와 무관하게 섹션을 이동하고 기본 콜백을 유지한다", async () => {
    const bundle = await build({
        entryPoints: ["src/reference-panel.ts"],
        bundle: true,
        write: false,
        platform: "node",
        format: "esm",
        banner: {
            js: 'import { createRequire } from "node:module"; const require = createRequire(process.cwd() + "/package.json");',
        },
        plugins: [
            {
                name: "obsidian-host",
                setup(builder) {
                    builder.onResolve({ filter: /^obsidian$/ }, () => ({
                        path: "obsidian",
                        namespace: "stub",
                    }));
                    builder.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
                        contents: `
                    class Item {
                        setIcon(icon) { this.icon = icon; return this; }
                        setTitle(title) { this.title = title; return this; }
                        setSection(section) { this.section = section; return this; }
                        onClick(callback) { this.callback = callback; return this; }
                    }
                    export class Menu {
                        items = [];
                        addItem(callback) { const item = new Item(); callback(item); this.items.push(item); return this; }
                    }
                    export class ItemView {} export class MarkdownView {}
                    export class Notice {} export class TFile {} export class TFolder {}
                    export class AbstractInputSuggest {} export class PluginSettingTab {} export class Setting {}
                    `,
                    }));
                },
            },
        ],
    });
    const code = bundle.outputFiles[0].text + "\nexport { SourceMenu };";
    const { SourceMenu } = await import(
        `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`
    );
    const menu = new SourceMenu();
    let renamed = false;
    menu.addItem((item: any) =>
        item
            .setTitle("任意の名前")
            .setIcon("lucide-edit-3")
            .setSection("action")
            .onClick(() => {
                renamed = true;
            }),
    );
    menu.addItem((item: any) =>
        item.setIcon("folder-tree").setSection("action"),
    );
    menu.addItem((item: any) => item.setIcon("file-plus").setSection("open"));
    assert.deepEqual(
        menu.items.map((item: any) => item.section),
        ["embed-code", "embed-code", "open"],
    );
    menu.items[0].callback();
    assert.equal(renamed, true);
    menu.items[0].setIcon("other");
    assert.equal(menu.items[0].icon, "other");
});
