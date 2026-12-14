#!/usr/bin/env node

import {getObjectTypedKeys, log} from '@augment-vir/common';
import {parseArgs} from 'cli-vir';
import {loadConfig} from 'config-vir';
import {resolve} from 'node:path';
import {configShape, defaultConfigPath} from './config.js';
import {ensureServices} from './ensure.js';
import {revealFile} from './file.js';
import {createInitParams, initArgs, runInit} from './init.js';
import {runList} from './list.js';
import {runRestart} from './restart.js';
import {installEnsureService} from './setup.js';

const {configPath, serviceNames, ...initArgValues} = parseArgs(
    process.argv,
    {
        configPath: {
            position: 0,
            required: true,
            description: `
                Path to a JSON, YAML, TOML, JavaScript, or TypeScript file containing the service check configuration.
                Pass 'list' instead to list every service in the default config file, with the running processes of services started by ensure-service and the health of the rest.
                Pass 'config' instead to show the default config file in your file explorer.
                Pass 'init' instead to add the current directory as a service in the default config file and run that config once per minute.
                Pass 'install' instead to only run the default config file once per minute.
                Pass 'restart' instead to restart services from the default config file.
            `,
        },
        serviceNames: {
            position: {
                rest: true,
            },
            description: `
                With 'restart', the names of the services to restart. When omitted, asks which service to restart.
            `,
        },
        ...initArgs,
    },
    {
        binName: 'ensure-service',
        importMeta: import.meta,
        packageJsonPath: resolve(import.meta.dirname, '..', 'package.json'),
    },
);

if (configPath === 'list') {
    await runList();
} else if (configPath === 'config') {
    await revealFile(defaultConfigPath);
} else if (configPath === 'init') {
    await runInit(createInitParams(initArgValues));
} else if (configPath === 'install') {
    log.success((await installEnsureService()).join('\n'));
} else if (configPath === 'restart') {
    await runRestart(serviceNames);
} else {
    await ensureConfigServices(resolve(configPath));
}

async function ensureConfigServices(resolvedConfigPath: string) {
    const config = await loadConfig({
        configPath: resolvedConfigPath,
        configShape,
    });

    const results = await ensureServices(config);
    const failedServiceNames = getObjectTypedKeys(results).filter(
        (serviceName) => results[serviceName] instanceof Error,
    );

    if (failedServiceNames.length) {
        throw new AggregateError(
            failedServiceNames.map((serviceName) => results[serviceName]),
            `Failed to ensure services: ${failedServiceNames.join(', ')}.`,
        );
    }
}
