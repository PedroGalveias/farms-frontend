// Tab-local FIFO for requests that change the session cookie (login, logout).
// Module scope on purpose: a remounted AuthProvider still waits for an older
// provider's in-flight request. Ordering is per tab. Concurrent login/logout in
// different tabs of the same browser keeps the pre-existing last-response-wins
// cookie behaviour, and other tabs do not update until their next session
// check — see the PR's follow-ups for cross-tab ordering.
let tail: Promise<unknown> = Promise.resolve();

export function runSessionMutation<T>(operation: () => Promise<T>): Promise<T> {
  const result = tail.then(operation);
  tail = result.catch(() => undefined); // a failure never blocks later mutations
  return result;
}
