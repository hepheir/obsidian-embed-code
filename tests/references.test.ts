import assert from "node:assert/strict";
import { test } from "node:test";
import type { CachedMetadata } from "obsidian";
import { noteReferences, attachContext } from "../src/references";

test("일반 링크·속성은 Obsidian의 대상, 코드 임베드는 렌더러의 경로를 사용한다", () => {
    const text =
        '---\nsources:\n  - "[[a.ts]]"\n---\n[[a.ts]] ![[a.ts]] ![[/code/a.ts#L1]] ![[../code/a.ts#L2]]\n`[[a.ts]]`';
    const ref = (original: string, link: string) => ({
        original,
        link,
        position: {
            start: {
                offset: text.indexOf(original, text.indexOf("---", 3) + 3),
                line: 4,
            },
        },
    });
    const cache = {
        frontmatterPosition: { start: { line: 0 }, end: { line: 3 } },
        frontmatterLinks: [
            { key: "sources.0", original: "[[a.ts]]", link: "a.ts" },
        ],
        links: [ref("[[a.ts]]", "a.ts")],
        embeds: [
            ref("![[a.ts]]", "a.ts"),
            ref("![[/code/a.ts#L1]]", "/code/a.ts#L1"),
            ref("![[../code/a.ts#L2]]", "../code/a.ts#L2"),
        ],
    } as unknown as CachedMetadata;
    const rows = noteReferences(
        cache,
        "notes/test.md",
        () => "code/a.ts",
        () => true,
        "code/a.ts",
    );
    attachContext(rows, text, cache);
    assert.deepEqual(
        rows.map((r) => [r.kind, r.line, r.range]),
        [
            ["속성", 2, undefined],
            ["링크", 4, undefined],
            ["임베드", 4, "L1"],
            ["임베드", 4, "L2"],
        ],
    );
    assert.throws(() => attachContext(rows, "changed", cache));
});

test("자동 갱신된 축약 임베드는 렌더러와 같은 파일로 집계한다", () => {
    const cache = {
        embeds: [
            {
                original: "![[renamed.ts#L1..2]]",
                link: "renamed.ts#L1..2",
                position: { start: { line: 0, offset: 0 } },
            },
        ],
    } as unknown as CachedMetadata;
    const rows = noteReferences(
        cache,
        "notes/n.md",
        () => "sources/renamed.ts",
        () => true,
        "sources/renamed.ts",
        () => false,
    );
    assert.equal(rows.length, 1);
    assert.equal(rows[0].range, "L1..2");
});
