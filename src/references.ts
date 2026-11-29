import type { CachedMetadata, Reference } from "obsidian";
import { isMap, isScalar, isSeq, LineCounter, parseDocument } from "yaml";
import { parseEmbedTarget, resolveSourcePath } from "./core";

export interface SourceReference {
    path: string;
    note: string;
    kind: "링크" | "임베드" | "속성";
    range?: string;
    property?: string;
    original: string;
    offset?: number;
    line?: number;
    context?: string;
}

export function noteReferences(
    cache: CachedMetadata,
    note: string,
    resolveLink: (path: string, note: string) => string | undefined,
    isCodeEmbed: (link: string) => boolean,
    target?: string,
    exists: (path: string) => boolean = () => true,
): SourceReference[] {
    const results: SourceReference[] = [];
    function add(
        ref: Reference,
        kind: SourceReference["kind"],
        position?: { line: number; offset: number },
        property?: string,
    ) {
        let path: string | undefined;
        let range: string | undefined;
        if (kind === "임베드" && isCodeEmbed(ref.link)) {
            try {
                const parsed = parseEmbedTarget(ref.link);
                path = resolveSourcePath(
                    parsed.path,
                    note,
                    exists,
                    resolveLink,
                );
                if (parsed.range) range = ref.link.split("|")[0].split("#")[1];
            } catch {
                return;
            }
        } else {
            const link = ref.link.split("#")[0];
            if (/^[\w+.-]+:/.test(link)) return;
            path = link ? resolveLink(link, note) : note;
        }
        if (!path || (target !== undefined && path !== target)) return;
        results.push({
            path,
            note,
            kind,
            original: ref.original,
            offset: position?.offset,
            line: position?.line,
            property,
            range,
        });
    }
    for (const ref of cache.links ?? []) add(ref, "링크", ref.position.start);
    for (const ref of cache.embeds ?? [])
        add(ref, "임베드", ref.position.start);
    for (const ref of cache.frontmatterLinks ?? [])
        add(ref, "속성", undefined, ref.key);
    return results;
}

// 속성 링크 캐시에는 본문 오프셋이 없으므로 YAML 키의 실제 위치를 사용합니다.
export function attachContext(
    rows: SourceReference[],
    text: string,
    cache: CachedMetadata,
) {
    const lines = text.split(/\r\n|\r|\n/);
    const keys = new Map<string, number>();
    const bounds = cache.frontmatterPosition;
    if (bounds && rows.some((row) => row.property !== undefined)) {
        const start = bounds.start.line + 1;
        const lineCounter = new LineCounter();
        const map = parseDocument(
            lines.slice(start, bounds.end.line).join("\n"),
            { logLevel: "silent", lineCounter },
        ).contents;
        if (isMap(map))
            for (const pair of map.items) {
                if (isScalar(pair.key) && pair.key.range) {
                    const key = String(pair.key.value);
                    const value = pair.value;
                    const lineAt = (offset: number) =>
                        start + lineCounter.linePos(offset).line - 1;
                    keys.set(
                        key,
                        lineAt(
                            isScalar(value) && value.range
                                ? value.range[0]
                                : pair.key.range[0],
                        ),
                    );
                    if (isSeq(value)) {
                        value.items.forEach((item, index) => {
                            if (isScalar(item) && item.range)
                                keys.set(
                                    `${key}.${index}`,
                                    lineAt(item.range[0]),
                                );
                        });
                    }
                }
            }
    }
    for (const row of rows) {
        if (row.property !== undefined) {
            // 목록 속성은 Obsidian이 key.0 형식으로 전달합니다.
            const key = [...keys.keys()]
                .filter(
                    (k) =>
                        row.property === k || row.property!.startsWith(k + "."),
                )
                .sort((a, b) => b.length - a.length)[0];
            row.line = key === undefined ? undefined : keys.get(key);
        } else if (
            row.offset === undefined ||
            !text.startsWith(row.original, row.offset)
        ) {
            throw new Error("문서 변경 중");
        }
        row.context =
            row.line === undefined ? row.original : lines[row.line]?.trim();
    }
    rows.sort(
        (a, b) =>
            (a.line ?? 0) - (b.line ?? 0) || (a.offset ?? 0) - (b.offset ?? 0),
    );
}
