// Hand a finished slot directly to the oldest waiter. Expired work never runs.
export function createWorkQueue({ concurrency, maxWaiting, maxWaitMs }) {
  let free = concurrency;
  const waiting = new Set();

  function wait() {
    if (waiting.size >= maxWaiting) return false;
    return new Promise((resolve) => {
      const finish = (admitted) => {
        waiting.delete(finish);
        clearTimeout(timer);
        resolve(admitted);
      };
      const timer = setTimeout(() => finish(false), maxWaitMs);
      waiting.add(finish);
    });
  }

  return async function run(operation, onBusy) {
    if (free > 0) free -= 1;
    else if (!(await wait())) return onBusy();
    try {
      return await operation();
    } finally {
      const next = waiting.values().next().value;
      if (next) next(true);
      else free += 1;
    }
  };
}
