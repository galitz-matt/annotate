// WKWebView lacks ReadableStream async iteration, which pdf.js relies on.
/* eslint-disable @typescript-eslint/no-explicit-any */
const proto = ReadableStream.prototype as any;

if (!proto[Symbol.asyncIterator]) {
    proto[Symbol.asyncIterator] = function <T>(this: ReadableStream<T>) {
        const reader = this.getReader();
        return {
            async next(): Promise<IteratorResult<T>> {
                try {
                    const result = await reader.read();
                    if (result.done) {
                        reader.releaseLock();
                        return { done: true, value: undefined };
                    }
                    return { done: false, value: result.value };
                } catch (error) {
                    reader.releaseLock();
                    throw error;
                }
            },
            async return(): Promise<IteratorResult<T>> {
                try {
                    await reader.cancel();
                } finally {
                    reader.releaseLock();
                }
                return { done: true, value: undefined };
            },
            [Symbol.asyncIterator]() {
                return this;
            },
        };
    };
}
