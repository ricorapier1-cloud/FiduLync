export function createRequestCoalescer<T>() {
  const ordinary = new Map<string, Promise<T>>();
  const forced = new Map<string, Promise<T>>();

  function start(
    requests: Map<string, Promise<T>>,
    key: string,
    load: () => Promise<T>,
  ): Promise<T> {
    const request = Promise.resolve().then(load);
    requests.set(key, request);
    void request.finally(() => {
      if (requests.get(key) === request) requests.delete(key);
    }).catch(() => undefined);
    return request;
  }

  return {
    run(key: string, forceRefresh: boolean, load: () => Promise<T>): Promise<T> {
      const forcedRequest = forced.get(key);
      if (forcedRequest) return forcedRequest;
      if (forceRefresh) return start(forced, key, load);

      const ordinaryRequest = ordinary.get(key);
      if (ordinaryRequest) return ordinaryRequest;
      return start(ordinary, key, load);
    },
  };
}
