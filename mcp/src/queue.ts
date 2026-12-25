/** Runs async jobs one at a time, in order; a failed one does not stop the next. */
export function serial(): <T>(job: () => Promise<T>) => Promise<T> {
  let last: Promise<unknown> = Promise.resolve();
  return job => {
    const next = last.then(job, job);
    last = next.catch(() => {});
    return next;
  };
}
