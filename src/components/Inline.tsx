/** Renders `backticked` spans as code, so instructions like "run `claude`" read as commands. */
export function Inline({ text }: { text: string }) {
    return (
        <>
            {text.split("`").map((part, i) => (i % 2 === 1 ? <code key={i}>{part}</code> : part))}
        </>
    );
}
