#!/usr/bin/env node

/**
 * Installs the latest `ensure-service` globally, then configures the current directory as a service
 * and schedules ensure-service to run once per minute.
 */

import {log} from '@augment-vir/common';
import {runShellCommand} from '@augment-vir/node';
import {parseArgs} from 'cli-vir';
import {createInitParams, initArgs, runInit} from 'ensure-service';
import {resolve} from 'node:path';

try {
    const initParams = createInitParams(
        parseArgs(process.argv, initArgs, {
            binName: 'create-ensure-service',
            importMeta: import.meta,
            packageJsonPath: resolve(import.meta.dirname, '..', 'package.json'),
        }),
    );

    await runShellCommand('npm install --global ensure-service@latest', {
        hookUpToConsole: true,
        rejectOnError: true,
    });
    log.info('Installed the latest ensure-service globally.');

    await runInit(initParams);

    process.exit(0);
} catch (error) {
    log.error(error);
    process.exit(1);
}
