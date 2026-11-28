#!/usr/bin/env node
import { reportAndExit } from '../src/diagnostics.mjs'
import { run } from '../src/main.mjs'

run().catch(() => reportAndExit('WM_UPSTREAM_ERROR'))
