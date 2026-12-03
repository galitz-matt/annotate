export type SelectionMenuProps = {
    x: number;
    y: number;
    onAnnotate: () => void;
    onAsk: () => void;
};

export function SelectionMenu({ x, y, onAnnotate, onAsk }: SelectionMenuProps) {
    const left = Math.min(x + 8, window.innerWidth - 190);
    const top = Math.min(y + 14, window.innerHeight - 50);
    // mousedown must not steal focus/selection from the document.
    const keep = (e: React.MouseEvent) => e.preventDefault();
    return (
        <div className="selection-menu" style={{ left, top }} onMouseDown={keep}>
            <button onClick={onAnnotate}>✎ Annotate</button>
            <button onClick={onAsk}>✦ Ask AI</button>
        </div>
    );
}
