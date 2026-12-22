// cspell:word plutil

import {assert} from '@augment-vir/assert';
import {isOperatingSystem, OperatingSystem, runShellCommand} from '@augment-vir/node';
import {describe, it} from '@augment-vir/test';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createEnsureServiceLaunchAgentPlist} from './launch-agent.js';

describe(createEnsureServiceLaunchAgentPlist.name, () => {
    /** `plutil` only exists on macOS, the only platform that uses the LaunchAgent. */
    (isOperatingSystem(OperatingSystem.Mac) ? it : it.skip)(
        'creates a plist that launchd reads back with the config path intact',
        async () => {
            const temporaryDirectory = await mkdtemp(join(tmpdir(), 'ensure-service-'));
            const plistPath = join(temporaryDirectory, 'agent.plist');

            try {
                await writeFile(
                    plistPath,
                    createEnsureServiceLaunchAgentPlist({
                        configPath: "/Users/example/a & <b>'s/config.json",
                        homePath: '/Users/example',
                    }),
                );

                const parsed = JSON.parse(
                    (
                        await runShellCommand(`plutil -convert json -o - '${plistPath}'`, {
                            rejectOnError: true,
                        })
                    ).stdout,
                );

                assert.deepEquals(parsed, {
                    EnvironmentVariables: {
                        BASH_ENV: '/Users/example/.bashrc',
                    },
                    Label: 'com.electrovir.ensure-service',
                    ProgramArguments: [
                        '/bin/bash',
                        '-c',
                        "ensure-service ensure '/Users/example/a & <b>'\\''s/config.json'",
                    ],
                    StartInterval: 60,
                });
            } finally {
                await rm(temporaryDirectory, {
                    force: true,
                    recursive: true,
                });
            }
        },
    );
});
