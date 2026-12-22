import {
    getObjectTypedEntries,
    getObjectTypedKeys,
    getObjectTypedValues,
    type MaybePromise,
    wrapInTry,
} from '@augment-vir/common';
import {writeJsonFile} from '@augment-vir/node';
import {existsSync} from 'node:fs';
import {basename} from 'node:path';
import {assertValidShape, readJsonWithShape} from 'object-shape-tester';
import {
    configShape,
    type EnsureServiceConfig,
    serviceNameShape,
    type ServiceOptions,
} from './config.js';
import {assertValidPort} from './port.js';

/**
 * How {@link createEnsureServiceConfig} changed the config file.
 *
 * @category Internal
 */
export enum ConfigUpdate {
    /**
     * A new config file was written containing only the current service. This replaces any existing
     * file that is not a valid config.
     */
    Created = 'created',
    /** The current service was added to an existing config file. */
    Added = 'added',
    /** The current service was already in the config file. */
    Unchanged = 'unchanged',
}

/**
 * Create a config file with no services if the file does not exist. An existing file is left alone,
 * even if it is not a valid config.
 *
 * @category Internal
 * @returns Whether the file was created.
 */
export async function ensureConfigFile(configPath: string) {
    if (existsSync(configPath)) {
        return false;
    }

    await writeJsonFile(
        configPath,
        {
            services: {},
        } satisfies EnsureServiceConfig,
        {
            includeTrailingNewLine: true,
        },
    );

    return true;
}

/**
 * Convert a directory path into a valid service name using its last path segment.
 *
 * @category Internal
 * @example
 *
 * ```ts
 * createServiceName('/home/example/My_Service'); // 'my-service'
 * ```
 */
export function createServiceName(directoryPath: string) {
    return (
        basename(directoryPath)
            .toLowerCase()
            .replaceAll(/[^a-z0-9]+/g, '-')
            .slice(0, 63)
            .replace(/^-/, '')
            .replace(/-$/, '') || 'service'
    );
}

/**
 * Add a service for `cwd` to the config file. The file is replaced with a new config if it does not
 * exist, is not a valid config, or if replacement is permitted. Running this again from a directory
 * that already has a service leaves the config unchanged without calling any of the `get*`
 * callbacks.
 *
 * @category Internal
 * @throws Error if `getServiceName` returns a name that is invalid or already in use, or if
 *   `getServicePort` returns a port that is invalid or already in use.
 */
export async function createEnsureServiceConfig({
    configPath,
    cwd,
    getServiceName,
    getServiceOptions,
    getServicePort,
    shouldOverwrite,
}: Readonly<{
    configPath: string;
    cwd: string;
    /** Chooses the new service's name. `defaultName` is derived from `cwd`'s directory name. */
    getServiceName: (
        params: Readonly<{
            defaultName: string;
            usedNames: ReadonlyArray<string>;
        }>,
    ) => MaybePromise<string>;
    /**
     * Chooses the new service's port. `defaultPort` is one more than the highest port in the
     * config, or 3000 if there are none.
     */
    getServicePort: (
        params: Readonly<{
            defaultPort: number;
            usedPorts: ReadonlyArray<number>;
        }>,
    ) => MaybePromise<number>;
    /**
     * Chooses the new service's remaining options. `isTailscaleSetByConfig` is true when the
     * config's top-level `useTailscaleService` is set. The service's `startServiceCwd` defaults to
     * `cwd` when omitted.
     */
    getServiceOptions: (
        params: Readonly<{
            isTailscaleSetByConfig: boolean;
            serviceName: string;
            servicePort: number;
        }>,
    ) => MaybePromise<Omit<ServiceOptions, 'servicePort'>>;
    shouldOverwrite?: boolean | undefined;
}>) {
    const existingConfig = shouldOverwrite
        ? undefined
        : await wrapInTry(() => readJsonWithShape(configPath, configShape), {
              fallbackValue: undefined,
          });
    const existingEntry = getObjectTypedEntries(existingConfig?.services || {}).find(
        ([
            ,
            service,
        ]) => service.startServiceCwd === cwd,
    );

    if (existingEntry) {
        return {
            configUpdate: ConfigUpdate.Unchanged,
            serviceName: existingEntry[0],
            servicePort: existingEntry[1].servicePort,
        };
    }

    const usedNames = existingConfig ? getObjectTypedKeys(existingConfig.services) : [];
    const serviceName = await getServiceName({
        defaultName: createServiceName(cwd),
        usedNames,
    });

    assertValidShape(serviceName, serviceNameShape);

    if (usedNames.includes(serviceName)) {
        throw new Error(`Service '${serviceName}' already exists in '${configPath}'.`);
    }

    const usedPorts = existingConfig
        ? getObjectTypedValues(existingConfig.services).map((service) => service.servicePort)
        : [];
    const servicePort = await getServicePort({
        defaultPort: usedPorts.length ? Math.max(...usedPorts) + 1 : 3000,
        usedPorts,
    });

    assertValidPort(servicePort);

    if (usedPorts.includes(servicePort)) {
        throw new Error(`Port ${servicePort} is already used by a service in '${configPath}'.`);
    }

    const serviceOptions = await getServiceOptions({
        isTailscaleSetByConfig: existingConfig?.useTailscaleService != undefined,
        serviceName,
        servicePort,
    });

    await writeJsonFile(
        configPath,
        {
            ...existingConfig,
            services: {
                ...existingConfig?.services,
                [serviceName]: {
                    ...serviceOptions,
                    servicePort,
                    startServiceCwd: serviceOptions.startServiceCwd || cwd,
                } satisfies ServiceOptions,
            },
        },
        {
            includeTrailingNewLine: true,
        },
    );

    return {
        configUpdate: existingConfig ? ConfigUpdate.Added : ConfigUpdate.Created,
        serviceName,
        servicePort,
    };
}
