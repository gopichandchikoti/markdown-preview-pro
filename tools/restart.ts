import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

// Binding the port is the ownership check. An occupied port leaves the listener alone.
const result = spawnSync(process.execPath, [join(__dirname, 'server.js')], { stdio: 'inherit' });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
