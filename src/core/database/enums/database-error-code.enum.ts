/** The PostgreSQL error codes that the application reacts to. */
export enum DatabaseErrorCode {
  DeadlockDetected = '40P01',
  LockNotAvailable = '55P03',
}
