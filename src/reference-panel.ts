import {
    ItemView,
    MarkdownView,
    Menu,
    Notice,
    TFile,
    type WorkspaceLeaf,
    type ViewStateResult,
    type CachedMetadata,
    type MenuItem,
} from "obsidian";
import type CodeEmbed from "./main";
import { supportsTarget } from "./settings";
import {
    attachContext,
    noteReferences,
    type SourceReference,
} from "./references";

const type = "embed-code-references";
function references(
    plugin: CodeEmbed,
    cache: CachedMetadata,
    note: string,
    target?: string,
) {
    return noteReferences(
        cache,
        note,
        (link, from) =>
            plugin.app.metadataCache.getFirstLinkpathDest(link, from)?.path,
        (link) =>
            plugin.settings.enabled && supportsTarget(link, plugin.settings),
        target,
        (path) => plugin.app.vault.getAbstractFileByPath(path) !== null,
    );
}
const menuSection = "embed-code";

// Obsidian이 만든 작업 콜백을 그대로 유지하고 파일 작업의 표시 섹션만 지정합니다.
class SourceMenu extends Menu {
    addItem(callback: (item: MenuItem) => unknown): this {
        return super.addItem((item) => {
            let icon: string | null = null;
            const setIcon = item.setIcon;
            item.setIcon = function (value) {
                icon = value?.replace(/^lucide-/, "") ?? null;
                return setIcon.call(this, value);
            };
            try {
                callback(item);
            } finally {
                item.setIcon = setIcon;
            }
            // Obsidian 기본 파일 메뉴의 이름 변경·폴더 이동 아이콘입니다.
            if (
                icon === "pencil" ||
                icon === "edit-3" ||
                icon === "folder-tree"
            )
                item.setSection(menuSection);
        });
    }
}

export function registerReferences(plugin: CodeEmbed) {
    const { workspace, metadataCache } = plugin.app;
    plugin.registerView(type, (leaf) => new ReferencePanel(leaf, plugin));
    const labeled = new WeakSet<Menu>();
    const add = (menu: Menu, path: string) => {
        if (!supportsTarget(path, plugin.settings) || labeled.has(menu)) return;
        labeled.add(menu);
        menu.addItem((item) =>
            item
                .setTitle("Embed Code")
                .setIsLabel(true)
                .setSection(menuSection),
        );
        menu.addItem((item) =>
            item
                .setSection(menuSection)
                .setTitle("참조 문서 보기")
                .setIcon("links-coming-in")
                .onClick(async () => {
                    const leaf =
                        workspace.getLeavesOfType(type)[0] ??
                        workspace.getRightLeaf(false);
                    if (!leaf) return;
                    await leaf.setViewState({ type, state: { path } });
                    await workspace.revealLeaf(leaf);
                }),
        );
    };
    plugin.registerEvent(
        workspace.on("file-menu", (menu, file) => {
            if (file instanceof TFile) add(menu, file.path);
        }),
    );
    plugin.registerEvent(
        workspace.on("editor-menu", (menu, editor, info) => {
            if (!info.file) return;
            const cache = metadataCache.getFileCache(info.file);
            if (!cache) return;
            const offset = editor.posToOffset(editor.getCursor());
            const row = references(plugin, cache, info.file.path).find(
                (r) =>
                    r.offset !== undefined &&
                    r.offset <= offset &&
                    offset < r.offset + r.original.length &&
                    editor.getRange(
                        editor.offsetToPos(r.offset),
                        editor.offsetToPos(r.offset + r.original.length),
                    ) === r.original,
            );
            if (row) add(menu, row.path);
        }),
    );
    plugin.registerDomEvent(
        document,
        "contextmenu",
        (event) => {
            const embed =
                event.target instanceof Element
                    ? event.target.closest<HTMLElement>(
                          ".code-embed[data-source-path]",
                      )
                    : null;
            if (!embed?.dataset.sourcePath) return;
            event.preventDefault();
            event.stopPropagation();
            const menu = new SourceMenu();
            add(menu, embed.dataset.sourcePath);
            const file = plugin.app.vault.getAbstractFileByPath(
                embed.dataset.sourcePath,
            );
            if (file instanceof TFile) {
                workspace.handleLinkContextMenu(
                    menu,
                    "/" + file.path,
                    "",
                    workspace.getMostRecentLeaf(workspace.rootSplit) ??
                        undefined,
                );
            } else {
                menu.addItem((item) =>
                    item
                        .setTitle("이름 변경…")
                        .setSection(menuSection)
                        .setDisabled(true),
                );
                menu.addItem((item) =>
                    item
                        .setTitle("다른 폴더로 이동…")
                        .setSection(menuSection)
                        .setDisabled(true),
                );
            }
            menu.showAtMouseEvent(event);
        },
        true,
    );
}

class ReferencePanel extends ItemView {
    private path = "";
    private generation = 0;
    private timer?: ReturnType<typeof setTimeout>;
    private last?: Map<string, SourceReference[]>;
    constructor(
        leaf: WorkspaceLeaf,
        private plugin: CodeEmbed,
    ) {
        super(leaf);
    }
    getViewType() {
        return type;
    }
    getDisplayText() {
        return "소스 참조";
    }
    getIcon() {
        return "links-coming-in";
    }
    getState() {
        return { path: this.path };
    }
    async setState(state: Record<string, unknown>, result: ViewStateResult) {
        const path = typeof state?.path === "string" ? state.path : "";
        if (this.path !== path) {
            this.path = path;
            this.last = undefined;
        }
        await super.setState(state, result);
        this.schedule();
    }
    protected async onOpen() {
        const { vault, metadataCache } = this.app;
        this.registerEvent(metadataCache.on("resolved", () => this.schedule()));
        this.registerEvent(metadataCache.on("changed", () => this.schedule()));
        this.registerEvent(vault.on("create", () => this.schedule()));
        this.registerEvent(vault.on("delete", () => this.schedule()));
        this.registerEvent(
            vault.on("rename", (file, old) => {
                if (this.path === old || this.path.startsWith(old + "/")) {
                    this.path = file.path + this.path.slice(old.length);
                    this.app.workspace.requestSaveLayout();
                }
                this.schedule();
            }),
        );
        this.schedule();
    }
    protected async onClose() {
        clearTimeout(this.timer);
        this.generation++;
    }
    private schedule() {
        const version = ++this.generation;
        clearTimeout(this.timer);
        if (!this.path) return;
        if (this.timer === undefined) this.draw("확인 중…");
        this.timer = setTimeout(() => {
            this.timer = undefined;
            void this.refresh(version).catch(() => {
                if (version === this.generation)
                    this.draw("참조를 확인할 수 없습니다.");
            });
        }, 150);
    }
    private async refresh(version: number) {
        const { vault, metadataCache } = this.app;
        const path = this.path;
        const exists = await vault.adapter.exists(path);
        if (version !== this.generation) return;
        if (!exists) {
            this.draw(
                this.last
                    ? "원본 파일 없음 · 삭제 전 마지막 확인 결과"
                    : "원본 파일 없음",
                this.last,
            );
            return;
        }
        const groups = new Map<string, SourceReference[]>();
        let missing = 0;
        for (const file of vault
            .getMarkdownFiles()
            .sort((a, b) => a.path.localeCompare(b.path))) {
            if (version !== this.generation) return;
            const cache = metadataCache.getFileCache(file);
            if (!cache) {
                missing++;
                continue;
            }
            const rows = references(this.plugin, cache, file.path, path);
            if (!rows.length) continue;
            try {
                attachContext(rows, await vault.cachedRead(file), cache);
                groups.set(file.path, rows);
            } catch {
                missing++;
            }
        }
        if (version !== this.generation) return;
        if (!missing) this.last = groups;
        this.draw(
            missing
                ? `일부 문서 미확인 · ${missing}개`
                : groups.size
                  ? ""
                  : "참조 없음",
            groups,
        );
    }
    private draw(status: string, groups?: Map<string, SourceReference[]>) {
        const el = this.contentEl;
        el.empty();
        el.addClass("code-reference-panel");
        el.createEl("strong", { text: this.path.split("/").pop() });
        if (groups && (groups.size || !status || status === "참조 없음"))
            el.createEl("p", {
                text: `문서 ${groups.size}개 · 참조 ${[...groups.values()].reduce((n, r) => n + r.length, 0)}곳`,
            });
        if (status)
            el.createEl("p", { text: status, attr: { role: "status" } });
        for (const [note, rows] of groups ?? []) {
            for (const row of rows) {
                const button = el.createEl("button", {
                    cls: "code-reference-hit",
                    attr: { title: note },
                });
                button.createEl("strong", {
                    text: `${note}${row.line === undefined ? "" : ` · ${row.line + 1}행`}`,
                });
                button.createEl("span", { text: row.context || row.original });
                button.onclick = () => {
                    void this.jump(row).catch(
                        () => new Notice("참조 위치를 열 수 없습니다."),
                    );
                };
            }
        }
    }
    private async jump(row: SourceReference) {
        const file = this.app.vault.getAbstractFileByPath(row.note);
        if (!(file instanceof TFile)) throw new Error();
        const ws = this.app.workspace;
        const leaf = ws.getMostRecentLeaf(ws.rootSplit) ?? ws.getLeaf("tab");
        const previous =
            leaf.view instanceof MarkdownView ? leaf.view : undefined;
        // 다른 노트를 열 때도 현재 탭의 읽기/편집 모드와 라이브 프리뷰 설정을 이어갑니다.
        await leaf.openFile(file, {
            active: true,
            state: previous
                ? {
                      mode: previous.getMode(),
                      source: previous.getState().source,
                  }
                : undefined,
        });
        const view = leaf.view;
        if (!(view instanceof MarkdownView) || view.file?.path !== row.note)
            return;
        const text = view.getViewData();
        if (
            row.line === undefined ||
            (row.offset !== undefined &&
                !text.startsWith(row.original, row.offset)) ||
            (row.property !== undefined &&
                text.split(/\r\n|\r|\n/)[row.line]?.trim() !== row.context)
        ) {
            this.schedule();
            new Notice("참조 위치를 다시 확인해 주세요.");
            return;
        }
        if (view.getMode() === "preview") {
            leaf.setEphemeralState({ line: row.line });
            return;
        }
        const editor = view.editor;
        const position =
            row.offset === undefined
                ? { line: row.line, ch: 0 }
                : editor.offsetToPos(row.offset);
        editor.setCursor(position);
        editor.scrollIntoView({ from: position, to: position }, true);
        editor.focus();
    }
}
