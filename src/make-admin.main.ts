import 'dotenv/config';
import { makeAdmin } from './make-admin';

void makeAdmin(process.argv.slice(2)).then((exitCode) => {
  process.exitCode = exitCode;
});
