import { useCallback, useEffect, useRef, useState } from "react";
import { loadDocStore, saveDocStore } from "../lib/backend";
import { Anchor, Annotation, ChatMessage, DocStore } from "../lib/types";

export function useAnnotations(docId: string, path: string, title: string) {
    const [annotations, setAnnotations] = useState<Annotation[]>([]);
    const [lastSection, setLastSection] = useState<number | undefined>();
    const [loaded, setLoaded] = useState(false);
    const dirty = useRef(false);
    const latest = useRef<DocStore | null>(null);

    useEffect(() => {
        let live = true;
        setLoaded(false);
        loadDocStore(docId)
            .then((store) => {
                if (!live) return;
                setAnnotations(store?.annotations ?? []);
                setLastSection(store?.lastSection);
            })
            .catch((e) => console.error("Failed to load annotations:", e))
            .finally(() => live && setLoaded(true));
        return () => {
            live = false;
        };
    }, [docId]);

    latest.current = { version: 1, path, title, annotations, lastSection };

    const flush = useCallback(() => {
        if (!dirty.current || !latest.current) return;
        dirty.current = false;
        saveDocStore(docId, latest.current).catch((e) => console.error("Failed to save annotations:", e));
    }, [docId]);

    // Debounced autosave; also flushed when the window is hidden/closed or the document changes.
    useEffect(() => {
        if (!loaded) return;
        const t = window.setTimeout(flush, 300);
        return () => window.clearTimeout(t);
    }, [annotations, lastSection, loaded, flush]);
    useEffect(() => {
        window.addEventListener("pagehide", flush);
        document.addEventListener("visibilitychange", flush);
        return () => {
            window.removeEventListener("pagehide", flush);
            document.removeEventListener("visibilitychange", flush);
            flush();
        };
    }, [flush]);

    const mutate = useCallback((fn: (prev: Annotation[]) => Annotation[]) => {
        dirty.current = true;
        setAnnotations(fn);
    }, []);

    const create = useCallback(
        (kind: "note" | "ai", anchor: Anchor): Annotation => {
            const now = Date.now();
            const a: Annotation = { id: crypto.randomUUID(), kind, anchor, note: "", messages: [], createdAt: now, updatedAt: now };
            mutate((prev) => [...prev, a]);
            return a;
        },
        [mutate]
    );

    const update = useCallback(
        (id: string, patch: { note?: string; messages?: ChatMessage[] }) =>
            mutate((prev) => prev.map((a) => (a.id === id ? { ...a, ...patch, updatedAt: Date.now() } : a))),
        [mutate]
    );

    /** Puts a deleted annotation back (undo). */
    const restore = useCallback(
        (a: Annotation) => mutate((prev) => (prev.some((x) => x.id === a.id) ? prev : [...prev, a])),
        [mutate]
    );

    const remove = useCallback((id: string) => mutate((prev) => prev.filter((a) => a.id !== id)), [mutate]);

    const setProgress = useCallback((section: number) => {
        dirty.current = true;
        setLastSection(section);
    }, []);

    return { annotations, loaded, lastSection, create, update, remove, restore, setProgress };
}
