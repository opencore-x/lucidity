/** Start the server write immediately; Undo waits for it and restores exactly once. */
export function startTrashOperation(remove: () => Promise<void>, restore: () => Promise<void>) {
  const removed = remove();
  void removed.catch(() => {});
  let restored: Promise<void> | undefined;
  return { removed, undo: () => restored ??= removed.then(restore) };
}
