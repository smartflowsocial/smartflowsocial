/**
 * Observe deferred work immediately. React Router subscribes to streamed
 * promises after the matched loaders settle and may discard them on redirect.
 * Return the original promise so the route's streaming error boundary still
 * receives any failure when the response uses it.
 */
export function streamLoaderData<T>(promise: Promise<T>): Promise<T> {
  // eslint-disable-next-line promise/prefer-await-to-then -- Attach the observer without awaiting or replacing the promise.
  void promise.catch(() => {
    // The original promise still rejects with the same reason.
  });
  return promise;
}
