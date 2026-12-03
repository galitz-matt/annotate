import { useCallback, useRef, useState } from "react";
import { askAI } from "../lib/ai";
import type { LoadedDoc } from "../lib/documents/types";
import type { TextIndex } from "../lib/search";
import { Annotation, ChatMessage, Settings } from "../lib/types";

type Deps = {
    doc: LoadedDoc;
    index: TextIndex;
    settings: Settings;
    annotations: Annotation[];
    update: (id: string, patch: { messages: ChatMessage[] }) => void;
};

/** Chat turns run at app level so switching annotations doesn't kill an in-flight answer. */
export function useChat(deps: Deps) {
    const ref = useRef(deps);
    ref.current = deps;
    const [streaming, setStreaming] = useState<Record<string, string>>({});
    const [errors, setErrors] = useState<Record<string, string>>({});
    const aborts = useRef(new Map<string, AbortController>());

    const send = useCallback(async (id: string, text: string) => {
        const { doc, index, settings, annotations, update } = ref.current;
        const ann = annotations.find((a) => a.id === id);
        if (!ann || aborts.current.has(id)) return;

        const messages: ChatMessage[] = [...ann.messages, { role: "user", text }];
        update(id, { messages });
        setErrors(({ [id]: _, ...rest }) => rest);
        setStreaming((s) => ({ ...s, [id]: "" }));

        const ctl = new AbortController();
        aborts.current.set(id, ctl);
        let answer = "";
        try {
            await askAI(
                { doc, index, settings, annotation: ann, all: annotations, messages },
                (chunk) => {
                    answer += chunk;
                    setStreaming((s) => ({ ...s, [id]: answer }));
                },
                ctl.signal
            );
        } catch (e) {
            if (!ctl.signal.aborted) setErrors((er) => ({ ...er, [id]: e instanceof Error ? e.message : String(e) }));
        } finally {
            aborts.current.delete(id);
            if (answer.trim()) update(id, { messages: [...messages, { role: "assistant", text: answer }] });
            setStreaming(({ [id]: _, ...rest }) => rest);
        }
    }, []);

    const stop = useCallback((id: string) => aborts.current.get(id)?.abort(), []);

    return { streaming, errors, send, stop };
}
