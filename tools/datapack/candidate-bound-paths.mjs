#!/usr/bin/env node
import { CANDIDATE_BOUND_PATHSPECS } from "./lib/candidate-bound-paths.mjs";

process.stdout.write(`${CANDIDATE_BOUND_PATHSPECS.join("\n")}\n`);
