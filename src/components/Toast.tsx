export type ToastData = { text: string; actionLabel?: string; onAction?: () => void };

export function Toast({ toast, onDismiss }: { toast: ToastData | null; onDismiss: () => void }) {
    if (!toast) return null;
    return (
        <div className="toast" role="status">
            <span>{toast.text}</span>
            {toast.actionLabel && (
                <button
                    className="link"
                    onClick={() => {
                        toast.onAction?.();
                        onDismiss();
                    }}
                >
                    {toast.actionLabel}
                </button>
            )}
        </div>
    );
}
