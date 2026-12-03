/** The program the Docker image runs: starts the CRM server (deploy/contabo/server.ts) and its scheduled runs. */
import { start } from './server.js';

start();
