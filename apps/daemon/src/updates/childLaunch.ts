/** All operations run under the supervisor's exclusive journal lease. A receipt
 * covers one direct daemon child, never a launcher or arbitrary descendants. */
export interface ChildLaunchJournal {
  assertChildExited(): void;
  reserveChildLaunch(id: string): void;
  recordChildProcess(id: string, pid: number): void;
  /** Only after observed exit/failed spawn, never a shutdown acknowledgement. */
  completeChildLaunch(id: string): void;
}
